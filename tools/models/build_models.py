#!/usr/bin/env python3
"""
Builds optimized 3D garment models (GLB) from the app's 2D outlines.

Every model has two materials, "Front" and "Back" (for sneakers: outer and inner side). Their UVs
are planar projections that match the editor's 2D views exactly (front: u = x / 1000, back:
u = 1 - x / 1000), so every design drawn in 2D lands in the same place on the model. Ambient
occlusion is baked into the COLOR_0 vertex attribute.

Two ways of building the shape:

* Garment bodies (tees, sweatshirt, hoodie body) are inflated from the outline: two surfaces joined
  along the closed seams and left open at the neck, hem, cuffs and armholes. The silhouette is the
  2D outline; the volume comes from round cross-sections sized by the local half-width of the
  shape (the distance field is extended through the openings, so the garment stays a tube there),
  and procedural folds are displaced along the depth axis only. The mesh is adaptive: dense near
  the edges, sparse in flat areas.
* Hoods and sneakers are real 3D forms. The hood is an asymmetric ellipsoid shell with a face
  opening, a peak, a drape over the shoulders and a rolled rim. A sneaker is lofted along the
  outline: a rounded last for the upper with a collar opening and a padded collar, on a flat sole
  slab. Their triangles go to Front or Back by which way they face.

Each model stays under about 15 thousand triangles.

Usage (from the repository root):
    npm run build
    node tools/models/export-outlines.mjs
    python3 tools/models/build_models.py

Requires numpy, scipy, Pillow and scikit-image.
"""
from __future__ import annotations

import json
import re
import struct
import zlib
from dataclasses import dataclass
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage, sparse
from scipy.spatial import Delaunay
from skimage import measure

ROOT = Path(__file__).resolve().parents[2]
OUTLINES = Path(__file__).with_name("outlines.json")
OUT_DIR = ROOT / "public" / "models"

S = 1000.0  # editor units
RES = 1024  # distance-field resolution
K = RES / S


# ---------------------------------------------------------------- outlines

TOKEN = re.compile(r"[MLQCZmlqcz]|-?\d+(?:\.\d+)?")


def flatten(d: str, seg: int = 14) -> list[np.ndarray]:
    """Absolute M/L/Q/C/Z SVG paths to polygons."""
    toks = TOKEN.findall(d)
    polys: list[list[tuple[float, float]]] = []
    cur: list[tuple[float, float]] = []
    i, cmd, pos = 0, "M", (0.0, 0.0)

    def nums(n: int) -> list[float]:
        nonlocal i
        vals = [float(v) for v in toks[i : i + n]]
        i += n
        return vals

    while i < len(toks):
        if toks[i].isalpha():
            cmd = toks[i].upper()
            i += 1
            if cmd == "Z":
                if cur:
                    polys.append(cur)
                cur = []
                continue
        if cmd == "M":
            x, y = nums(2)
            if cur:
                polys.append(cur)
            cur, pos, cmd = [(x, y)], (x, y), "L"
        elif cmd == "L":
            x, y = nums(2)
            cur.append((x, y))
            pos = (x, y)
        elif cmd == "Q":
            cx, cy, x, y = nums(4)
            for k in range(1, seg + 1):
                t = k / seg
                a, b, c = (1 - t) ** 2, 2 * (1 - t) * t, t * t
                cur.append((a * pos[0] + b * cx + c * x, a * pos[1] + b * cy + c * y))
            pos = (x, y)
        elif cmd == "C":
            c1x, c1y, c2x, c2y, x, y = nums(6)
            for k in range(1, seg + 1):
                t = k / seg
                a, b, c, e = (1 - t) ** 3, 3 * (1 - t) ** 2 * t, 3 * (1 - t) * t * t, t**3
                cur.append(
                    (a * pos[0] + b * c1x + c * c2x + e * x, a * pos[1] + b * c1y + c * c2y + e * y)
                )
            pos = (x, y)
        else:
            raise ValueError(f"Unsupported path command {cmd}")
    if cur:
        polys.append(cur)
    return [np.array(p) for p in polys if len(p) > 2]


def rasterize(paths: list[str] = (), polys: list = ()) -> np.ndarray:
    img = Image.new("L", (RES, RES), 0)
    draw = ImageDraw.Draw(img)
    shapes = [poly for d in paths for poly in flatten(d)] + [np.asarray(p, float) for p in polys]
    for poly in shapes:
        draw.polygon([(x * K, y * K) for x, y in poly], fill=255)
    return np.asarray(img) > 127


# ---------------------------------------------------------------- distance field


class Field:
    """Signed distance to the outline (editor units, positive inside) with bilinear sampling."""

    def __init__(self, mask: np.ndarray):
        din = ndimage.distance_transform_edt(mask)
        dout = ndimage.distance_transform_edt(~mask)
        self.sdf = np.where(mask, din - 0.5, -(dout - 0.5)) / K
        gy, gx = np.gradient(self.sdf)
        self.gx, self.gy = gx, gy

    def _sample(self, arr: np.ndarray, p: np.ndarray) -> np.ndarray:
        coords = np.vstack([p[:, 1] * K - 0.5, p[:, 0] * K - 0.5])
        return ndimage.map_coordinates(arr, coords, order=1, mode="nearest")

    def d(self, p: np.ndarray) -> np.ndarray:
        return self._sample(self.sdf, p)

    def grad(self, p: np.ndarray) -> np.ndarray:
        g = np.stack([self._sample(self.gx, p), self._sample(self.gy, p)], 1)
        return g / np.maximum(np.linalg.norm(g, axis=1, keepdims=True), 1e-9)


def smoothstep(a: float, b: float, x):
    t = np.clip((np.asarray(x, dtype=float) - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


# ---------------------------------------------------------------- sampling and triangulation


def boundary_points(field: Field, spacing: float) -> np.ndarray:
    pts = []
    for c in measure.find_contours(field.sdf, 0.0):
        xy = np.stack([(c[:, 1] + 0.5) / K, (c[:, 0] + 0.5) / K], 1)
        seg = np.linalg.norm(np.diff(xy, axis=0), axis=1)
        length = seg.sum()
        if length < 40:
            continue
        s = np.concatenate([[0], np.cumsum(seg)])
        n = max(8, int(length / spacing))
        t = np.linspace(0, length, n, endpoint=False)
        pts.append(np.stack([np.interp(t, s, xy[:, 0]), np.interp(t, s, xy[:, 1])], 1))
    return np.concatenate(pts)


def interior_points(field: Field, fixed: np.ndarray, rmin: float, rmax: float, seed: int) -> np.ndarray:
    """Variable-radius Poisson-disk sampling: spacing grows from rmin at the edge to rmax inside."""
    rng = np.random.default_rng(seed)
    cand = rng.uniform(0, S, size=(90000, 2))
    dist = field.d(cand)
    keep = dist > rmin * 0.7
    cand, dist = cand[keep], dist[keep]
    radius = rmin + (rmax - rmin) * smoothstep(12, 170, dist)
    cell = rmin
    grid: dict[tuple[int, int], list[int]] = {}
    pts: list[np.ndarray] = []

    def insert(p: np.ndarray) -> None:
        grid.setdefault((int(p[0] // cell), int(p[1] // cell)), []).append(len(pts))
        pts.append(p)

    for p in fixed:
        insert(p)
    reach = int(np.ceil(rmax / cell))
    for p, r in zip(cand, radius):
        cx, cy = int(p[0] // cell), int(p[1] // cell)
        n = int(np.ceil(r / cell))
        n = min(n, reach)
        ok = True
        for gx in range(cx - n, cx + n + 1):
            for gy in range(cy - n, cy + n + 1):
                for j in grid.get((gx, gy), ()):
                    q = pts[j]
                    if (q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2 < r * r:
                        ok = False
                        break
                if not ok:
                    break
            if not ok:
                break
        if ok:
            insert(p)
    return np.array(pts[len(fixed) :])


def triangulate(field: Field, pts: np.ndarray) -> np.ndarray:
    tri = Delaunay(pts).simplices
    a, b, c = pts[tri[:, 0]], pts[tri[:, 1]], pts[tri[:, 2]]
    inside = field.d((a + b + c) / 3) > 0.5
    # drop slivers across concave notches: also test edge midpoints
    for u, v in ((a, b), (b, c), (c, a)):
        inside &= field.d((u + v) / 2) > -1.5
    return tri[inside]


def adjacency(n: int, tri: np.ndarray) -> sparse.csr_matrix:
    i = np.concatenate([tri[:, 0], tri[:, 1], tri[:, 2], tri[:, 1], tri[:, 2], tri[:, 0]])
    j = np.concatenate([tri[:, 1], tri[:, 2], tri[:, 0], tri[:, 0], tri[:, 1], tri[:, 2]])
    m = sparse.coo_matrix((np.ones(len(i)), (i, j)), shape=(n, n)).tocsr()
    m.data[:] = 1
    return m


# ---------------------------------------------------------------- shape


@dataclass
class Profile:
    round_thin: float
    round_wide: float
    r_thin: float
    r_wide: float
    max_half: float
    folds: str = "tee"
    rmin: float = 8.0
    rmax: float = 24.0


def soft_cap(h: np.ndarray, m: float) -> np.ndarray:
    return np.where(h <= 0.8 * m, h, m - 0.2 * m * np.exp(-(h - 0.8 * m) / (0.2 * m)))


def line_falloff(p: np.ndarray, a, b, width: float) -> tuple[np.ndarray, np.ndarray]:
    """Gaussian falloff around segment a-b and the position along it (0..1)."""
    a, b = np.array(a, float), np.array(b, float)
    ab = b - a
    t = np.clip(((p - a) @ ab) / (ab @ ab), 0, 1)
    perp = np.linalg.norm(p - (a + t[:, None] * ab), axis=1)
    return np.exp(-((perp / width) ** 2)), t


def folds(kind: str, p: np.ndarray) -> np.ndarray:
    """Depth displacement in editor units. Positive pushes towards the viewer on each side."""
    x, y = p[:, 0], p[:, 1]
    f = np.zeros(len(p))
    if kind in ("tee", "tank", "long", "oversize"):
        torso = smoothstep(240, 290, x) * (1 - smoothstep(710, 760, x))
        # drape folds growing towards the hem
        f += 10.0 * smoothstep(480, 860, y) * np.sin((x - 500) / 500 * np.pi * 4.6 + 0.7 * np.sin(y / 85)) * torso
        # soft hem roll
        f += 5.0 * smoothstep(800, 870, y) * torso
        # diagonal pulls from the armpits
        if kind != "tank":
            for sx in (-1, 1):
                g, t = line_falloff(p, (500 + sx * 250, 395), (500 + sx * 120, 600), 20)
                f -= 7.0 * g * np.sin(t * np.pi)
        # rings across the sleeves
        if kind != "tank":
            for sx in (-1, 1):
                if kind == "long":
                    a, b = (500 + sx * 250, 240), (500 + sx * 385, 790)
                elif kind == "oversize":
                    a, b = (500 + sx * 290, 210), (500 + sx * 400, 430)
                else:
                    a, b = (500 + sx * 245, 215), (500 + sx * 360, 400)
                g, t = line_falloff(p, a, b, 120)
                sleeve = g
                side = smoothstep(0, 30, (x - 500) * sx - 255)
                freq = 7 if kind != "long" else 13
                amp = 5.0 + (6.0 * smoothstep(0.55, 0.95, t) if kind == "long" else 0)
                f += amp * np.sin(t * np.pi * freq) * sleeve * side
    elif kind in ("hoodie", "zip", "sweat"):
        torso = smoothstep(255, 300, x) * (1 - smoothstep(700, 745, x))
        f += 8.0 * smoothstep(460, 760, y) * np.sin((x - 500) / 500 * np.pi * 3.6 + 0.6 * np.sin(y / 110)) * torso
        # waistband hugs the body a little
        f -= 10.0 * smoothstep(745, 770, y) * torso
        # sleeves: elbow fold and bunching above the cuffs
        for sx in (-1, 1):
            g, t = line_falloff(p, (500 + sx * 225, 260), (500 + sx * 340, 770), 110)
            side = smoothstep(0, 30, (x - 500) * sx - 240)
            bunch = 11.0 * smoothstep(0.62, 0.92, t) * np.sin(t * np.pi * 16)
            elbow = -8.0 * np.exp(-(((t - 0.45) / 0.08) ** 2))
            f += (bunch + elbow + 4.0 * np.sin(t * np.pi * 9)) * g * side
        if kind == "hoodie":
            pocket = smoothstep(330, 360, x) * (1 - smoothstep(640, 670, x)) * smoothstep(575, 600, y) * (
                1 - smoothstep(715, 740, y)
            )
            f += 10.0 * pocket
    # low-frequency unevenness so the cloth does not look machine-perfect
    f += 3.5 * np.sin(x / 73 + 1.3) * np.sin(y / 91 + 0.4) + 2.5 * np.sin((x + y) / 57)
    return f


def dedupe(points: np.ndarray, radius: float) -> np.ndarray:
    """Drops points closer than `radius` to an earlier one (merges the shared seams of two outlines)."""
    cell = radius
    grid: dict[tuple[int, int], list[np.ndarray]] = {}
    keep = []
    for p in points:
        cx, cy = int(p[0] // cell), int(p[1] // cell)
        near = any(
            (q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2 < radius * radius
            for gx in (cx - 1, cx, cx + 1)
            for gy in (cy - 1, cy, cy + 1)
            for q in grid.get((gx, gy), ())
        )
        if not near:
            grid.setdefault((cx, cy), []).append(p)
            keep.append(p)
    return np.array(keep)


def inside(field_: Field, pts: np.ndarray, tri: np.ndarray) -> np.ndarray:
    a, b, c = pts[tri[:, 0]], pts[tri[:, 1]], pts[tri[:, 2]]
    ok = field_.d((a + b + c) / 3) > 0.5
    for u, v in ((a, b), (b, c), (c, a)):
        ok &= field_.d((u + v) / 2) > -1.5
    return ok


def build(name: str, sides: dict[str, list[str]], prof: Profile, opening: dict) -> dict:
    front_paths, back_paths = list(sides.values())
    if opening.get("body_only"):  # the hood is modelled separately
        front_paths, back_paths = front_paths[:1], back_paths[:1]
    m_front = rasterize(front_paths)
    m_back = rasterize(back_paths)
    m_union = m_front | m_back
    # The shape field is extended through the openings, so the cloth stays a tube there.
    m_tube = m_union | rasterize(polys=opening.get("ext", []))
    f_front, f_back, f_union, f_tube = Field(m_front), Field(m_back), Field(m_union), Field(m_tube)

    bnd = dedupe(np.concatenate([boundary_points(f_front, prof.rmin), boundary_points(f_back, prof.rmin)]), 3.5)
    inner = interior_points(f_union, bnd, prof.rmin, prof.rmax, seed=zlib.crc32(name.encode()))
    pts = np.concatenate([bnd, inner])
    nb = len(bnd)
    tri = Delaunay(pts).simplices
    tri_front = tri[inside(f_front, pts, tri)]
    tri_back = tri[inside(f_back, pts, tri)]
    used = np.unique(np.concatenate([tri_front, tri_back]))
    remap = -np.ones(len(pts), int)
    remap[used] = np.arange(len(used))
    on_boundary = np.zeros(len(pts), bool)
    on_boundary[:nb] = True
    pts, on_boundary = pts[used], on_boundary[used]
    tri_front, tri_back = remap[tri_front], remap[tri_back]
    n = len(pts)
    adj = adjacency(n, np.concatenate([tri_front, tri_back]))
    deg = np.asarray(adj.sum(1)).ravel()

    d_tube = f_tube.d(pts)
    seam = on_boundary & (d_tube < 1.5)  # closed seams: front and back meet here
    dd = np.where(seam, 0.0, np.maximum(d_tube, 0.0))

    # local radius: climb the (extended) distance field to its ridge, then smooth
    q = pts.copy()
    dq = np.maximum(f_tube.d(q), 0)
    active = np.ones(n, bool)
    for _ in range(240):
        idx = np.flatnonzero(active)
        if not len(idx):
            break
        cand = q[idx] + f_tube.grad(q[idx]) * 3
        dc = f_tube.d(cand)
        better = dc > dq[idx] + 0.05
        q[idx[better]] = cand[better]
        dq[idx[better]] = dc[better]
        active[idx[~better]] = False
    rad = np.maximum(dq, 4.0)
    for _ in range(60):
        rad = (2 * rad + adj @ rad) / (2 + deg)
    rad = np.maximum(rad, dd + 0.5)

    k = prof.round_thin + (prof.round_wide - prof.round_thin) * smoothstep(prof.r_thin, prof.r_wide, rad)
    u = rad - dd
    zc = np.sqrt(np.maximum(0, rad**2 - u**2))
    h = soft_cap(k * zc, prof.max_half)

    wgt = smoothstep(0.25, 0.7, dd / rad) * (~on_boundary)
    for _ in range(18):
        avg = (adj @ h) / np.maximum(deg, 1)
        h = h + (avg - h) * 0.8 * wgt
    h = h + folds(prof.folds, pts) * smoothstep(3, 30, dd)
    h[seam] = 0.0
    h = np.maximum(h, 0)

    # baked ambient occlusion: concave corners of the outline (armpits, neck) and fold valleys
    du = np.clip(f_union.sdf, 0, None)
    corner_map = np.clip((ndimage.gaussian_filter(du, 24 * K) - du) / 14, 0, 1) * (f_union.sdf > 0)
    corner = f_union._sample(corner_map, pts)
    # fold valleys relative to a heavily smoothed surface (ignores sampling noise)
    smooth_h = h.copy()
    for _ in range(30):
        smooth_h = (smooth_h + adj @ smooth_h) / (1 + deg)
    valley = smooth_h - h
    ao = {
        False: np.clip(1 - 0.26 * corner - 0.24 * smoothstep(2, 8, valley), 0.65, 1),
        True: np.clip(1 - 0.26 * corner - 0.24 * smoothstep(2, 8, -valley), 0.65, 1),
    }

    lateral = -f_tube.grad(pts)
    surf = {}
    for back, faces in ((False, tri_front), (True, tri_back)):
        pos = np.stack([(pts[:, 0] - 500) / 500, (500 - pts[:, 1]) / 500, (-h if back else h) / 500], 1)
        a, b, c = pos[faces[:, 0]], pos[faces[:, 1]], pos[faces[:, 2]]
        fn = np.cross(b - a, c - a)
        flip = fn[:, 2] > 0 if back else fn[:, 2] < 0
        faces = faces.copy()
        faces[flip] = faces[flip][:, [0, 2, 1]]
        a, b, c = pos[faces[:, 0]], pos[faces[:, 1]], pos[faces[:, 2]]
        fn = np.cross(b - a, c - a)
        nor = np.zeros_like(pos)
        for j in range(3):
            np.add.at(nor, faces[:, j], fn)
        nor /= np.maximum(np.linalg.norm(nor, axis=1, keepdims=True), 1e-12)
        surf[back] = (pos, faces, nor)
    # along closed seams both surfaces share one outward normal
    joint = surf[False][2][seam] + surf[True][2][seam]
    joint += np.stack([lateral[seam, 0], -lateral[seam, 1], np.zeros(seam.sum())], 1) * 0.5
    joint /= np.maximum(np.linalg.norm(joint, axis=1, keepdims=True), 1e-12)
    pieces = []
    for back in (False, True):
        pos, faces, nor = surf[back]
        nor[seam] = joint
        pieces.append(Piece(pos, faces, nor, ao[back]).compact())
    return pieces


# ---------------------------------------------------------------- pieces and assembly


@dataclass
class Piece:
    """Part of a model: positions in model units, triangles, vertex normals and occlusion."""

    pos: np.ndarray
    faces: np.ndarray
    nor: np.ndarray
    ao: np.ndarray
    tex: np.ndarray | None = None  # editor (x, y) to sample the texture at, if not the vertex's own

    def compact(self) -> "Piece":
        keep = np.unique(self.faces)
        local = -np.ones(len(self.pos), int)
        local[keep] = np.arange(len(keep))
        tex = None if self.tex is None else self.tex[keep]
        return Piece(self.pos[keep], local[self.faces], self.nor[keep], self.ao[keep], tex)

    def subset(self, mask: np.ndarray) -> "Piece":
        return Piece(self.pos, self.faces[mask], self.nor, self.ao, self.tex).compact()


def to_model(p: np.ndarray) -> np.ndarray:
    """Editor coordinates (x right, y down, z towards the viewer) to model units."""
    return np.stack([(p[:, 0] - 500) / 500, (500 - p[:, 1]) / 500, p[:, 2] / 500], 1)


def normalize(v: np.ndarray) -> np.ndarray:
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-12)


def vertex_normals(pos: np.ndarray, faces: np.ndarray) -> np.ndarray:
    fn = np.cross(pos[faces[:, 1]] - pos[faces[:, 0]], pos[faces[:, 2]] - pos[faces[:, 0]])
    nor = np.zeros_like(pos)
    for j in range(3):
        np.add.at(nor, faces[:, j], fn)
    return normalize(nor)


def orient_outward(pos: np.ndarray, faces: np.ndarray, centre_of) -> np.ndarray:
    """Flips triangles whose normal points towards `centre_of(centroids)`."""
    a, b, c = pos[faces[:, 0]], pos[faces[:, 1]], pos[faces[:, 2]]
    fn = np.cross(b - a, c - a)
    cen = (a + b + c) / 3
    inward = np.einsum("ij,ij->i", fn, cen - centre_of(cen)) < 0
    faces = faces.copy()
    faces[inward] = faces[inward][:, [0, 2, 1]]
    return faces


def piece_from_grid(pos_editor: np.ndarray, faces: np.ndarray, ao: np.ndarray, centre_of) -> Piece:
    pos = to_model(pos_editor)
    faces = orient_outward(pos, faces, lambda c: to_model(centre_of(from_model(c))))
    return Piece(pos, faces, vertex_normals(pos, faces), ao)


def from_model(p: np.ndarray) -> np.ndarray:
    return np.stack([p[:, 0] * 500 + 500, 500 - p[:, 1] * 500, p[:, 2] * 500], 1)


def split_by_facing(piece: Piece) -> tuple[Piece, Piece]:
    """Front material for triangles facing +z, Back for the rest (planar projection along z)."""
    a, b, c = (piece.pos[piece.faces[:, j]] for j in range(3))
    front = np.cross(b - a, c - a)[:, 2] >= 0
    return piece.subset(front), piece.subset(~front)


def grid_faces(rows: int, cols: int, wrap: bool = False, skip_col: int | None = None) -> np.ndarray:
    """Quads of a rows×cols vertex grid (row-major) as triangles."""
    out = []
    last = cols if wrap else cols - 1
    for r in range(rows - 1):
        for k in range(last):
            if k == skip_col:
                continue
            k2 = (k + 1) % cols
            a, b, c, d = r * cols + k, r * cols + k2, (r + 1) * cols + k, (r + 1) * cols + k2
            out += [(a, c, b), (b, c, d)]
    return np.array(out, int)


def tube(points: np.ndarray, radius: float, segs: int = 8, closed: bool = True) -> tuple[np.ndarray, np.ndarray]:
    """A round tube along a polyline (editor units)."""
    n = len(points)
    nxt = np.roll(points, -1, 0) if closed else np.vstack([points[1:], points[-1:] * 2 - points[-2:-1]])
    prv = np.roll(points, 1, 0) if closed else np.vstack([points[:1] * 2 - points[1:2], points[:-1]])
    tan = normalize(nxt - prv)
    ref = np.where(np.abs(tan[:, 1:2]) > 0.9, [[1.0, 0, 0]], [[0, 1.0, 0]])
    b1 = normalize(np.cross(tan, ref))
    b2 = np.cross(tan, b1)
    ang = np.linspace(0, 2 * np.pi, segs, endpoint=False)
    ring = points[:, None, :] + radius * (np.cos(ang)[None, :, None] * b1[:, None, :] + np.sin(ang)[None, :, None] * b2[:, None, :])
    faces = grid_faces(n + (1 if closed else 0), segs, wrap=True)
    pos = ring.reshape(-1, 3)
    if closed:
        faces = faces % (n * segs)
    return pos, faces


def nearest_on(line: np.ndarray):
    """centre_of() for tubes: the closest point of the centre line."""

    def centre(q: np.ndarray) -> np.ndarray:
        d = ((q[:, None, :] - line[None, :, :]) ** 2).sum(-1)
        return line[np.argmin(d, 1)]

    return centre


def assemble(pieces: list[Piece]) -> list[dict]:
    """Merges pieces into the Front and Back primitives with planar UVs."""
    groups: dict[bool, list[Piece]] = {False: [], True: []}
    for i, piece in enumerate(pieces):
        if i < 2 and getattr(piece, "side", None) is not None:
            groups[piece.side].append(piece)
        else:
            f, b = split_by_facing(piece)
            groups[False].append(f)
            groups[True].append(b)
    prims = []
    for back in (False, True):
        pos, nor, ao, idx, tex, base = [], [], [], [], [], 0
        for pc in groups[back]:
            if not len(pc.faces):
                continue
            tex.append(from_model(pc.pos)[:, :2] if pc.tex is None else pc.tex)
            pos.append(pc.pos)
            nor.append(pc.nor)
            ao.append(pc.ao)
            idx.append(pc.faces + base)
            base += len(pc.pos)
        P = np.concatenate(pos)
        # glTF convention: v points down the image, so v = y / 1000 = (1 - Y) / 2
        T = np.concatenate(tex) / S
        uv = np.stack([1 - T[:, 0] if back else T[:, 0], T[:, 1]], 1)
        A = np.concatenate(ao)
        prims.append(
            {
                "name": "Back" if back else "Front",
                "pos": P,
                "nor": np.concatenate(nor),
                "uv": uv,
                "ao": np.repeat(A[:, None], 3, 1),
                "idx": np.concatenate(idx),
            }
        )
    return prims


# ---------------------------------------------------------------- hood


def nearest_inside(mask: np.ndarray, inset: float = 3.0):
    """Maps editor points to the closest point at least `inset` units inside the mask."""
    core = ndimage.distance_transform_edt(mask) > inset * K
    _, (iy, ix) = ndimage.distance_transform_edt(~core, return_indices=True)

    def lookup(p: np.ndarray) -> np.ndarray:
        cx = np.clip((p[:, 0] * K).astype(int), 0, RES - 1)
        cy = np.clip((p[:, 1] * K).astype(int), 0, RES - 1)
        inside = core[cy, cx]
        snapped = np.stack([(ix[cy, cx] + 0.5) / K, (iy[cy, cx] + 0.5) / K], 1)
        return np.where(inside[:, None], p[:, :2], snapped)

    return lookup


def hood_pieces(front_hood: str, back_hood: str) -> list[Piece]:
    """A hood worn up: a tall ellipsoid shell around the head with a vertical face opening,
    a peak at the crown, the chin part lying on the chest, a drape over the back and a rolled rim."""
    c = np.array([500.0, 170.0, 0.0])
    rx, ry, rzf, rzb = 160.0, 148.0, 112.0, 168.0
    segs, rings = 88, 32
    s = np.linspace(0, 2 * np.pi, segs, endpoint=False)
    # face opening: a vertical oval, as in the 2D view, lifted onto the front of the shell
    ex, ey = 500 + 72 * np.cos(s), 178 + 100 * np.sin(s)
    ez = rzf * np.sqrt(np.clip(1 - ((ex - c[0]) / rx) ** 2 - ((ey - c[1]) / ry) ** 2, 0.02, 1))
    edge = np.stack([ex, ey, ez], 1)
    pole = c + np.array([0, -10, -rzb])
    t = (np.arange(rings + 1) / rings) ** 1.25

    def project(L: np.ndarray) -> np.ndarray:
        q = L - c
        rz = np.where(q[..., 2] > 0, rzf, rzb)
        rho = np.sqrt((q[..., 0] / rx) ** 2 + (q[..., 1] / ry) ** 2 + (q[..., 2] / rz) ** 2)
        return c + q / rho[..., None]

    L = (1 - t)[:, None, None] * edge[None] + t[:, None, None] * pole[None, None]
    P = project(L)
    x, y, z = P[..., 0], P[..., 1], P[..., 2]
    radial = normalize(P - c)
    # the crown rises into a soft peak at the back
    peak = smoothstep(-20, -130, z) * smoothstep(150, 30, y)
    y = y - 14 * peak
    z = z - 24 * peak
    # the chin part comes forward and lies on the chest, where the drawstrings come out
    chin = smoothstep(215, 295, y) * smoothstep(-10, 60, z)
    z = z + 38 * chin
    # the lower back lies on the shoulders instead of ending in a round ball
    drape = smoothstep(-30, -120, z) * smoothstep(190, 300, y)
    y = y + 30 * drape
    z = z + 14 * drape
    # the base widens onto the shoulders
    x = 500 + (x - 500) * (1 + 0.32 * smoothstep(215, 305, y))
    P = np.stack([x, y, z], -1)
    # soft folds radiating from the opening, and the centre seam over the crown
    # (they fade out before the crown, so no star forms where the grid closes at the back)
    fade = np.sin(np.pi * np.clip(t / 0.8, 0, 1)) * (1 - smoothstep(0.5, 0.8, t))
    fold = 4.0 * np.sin(5 * s[None, :] + 0.8)[..., None] * fade[:, None, None]
    seam = 2.5 * np.exp(-(((x - 500) / 7) ** 2))[..., None] * (z < -20)[..., None]
    P = P + radial * (fold + seam)

    pos = P.reshape(-1, 3)
    faces = grid_faces(rings + 1, segs, wrap=True)
    ao = np.clip(1 - 0.3 * smoothstep(265, 320, pos[:, 1]), 0.64, 1)
    shell = piece_from_grid(pos, faces, ao, lambda q: np.broadcast_to(c, q.shape))
    pole_ring = np.arange(rings * segs, (rings + 1) * segs)
    shell.nor[pole_ring] = normalize(shell.nor[pole_ring].mean(0))

    # rolled rim around the face opening
    rim_line = P[0] - radial[0] * 5
    rp, rf = tube(rim_line, 9, 10)
    rim = piece_from_grid(rp, rf, np.ones(len(rp)), nearest_on(rim_line))

    # sample the hood's own colours even where the 3D shape reaches past the 2D outline
    front_tex, back_tex = nearest_inside(rasterize([front_hood])), nearest_inside(rasterize([back_hood]))
    for piece, editor in ((shell, pos), (rim, rp)):
        facing_front = piece.nor[:, 2] >= 0
        piece.tex = np.where(facing_front[:, None], front_tex(editor), back_tex(editor))
    return [shell, rim]


# ---------------------------------------------------------------- sneakers


def column_profile(mask: np.ndarray, sigma: float = 2.0) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Per pixel column: whether the shape is present, and its top and bottom (editor units)."""
    present = mask.any(0)
    cols = np.arange(RES)
    top = np.argmax(mask, 0).astype(float)
    bottom = (RES - np.argmax(mask[::-1], 0)).astype(float)
    # columns outside the shape repeat the nearest edge so smoothing does not pull the ends away
    top = np.interp(cols, cols[present], top[present])
    bottom = np.interp(cols, cols[present], bottom[present])
    return present, ndimage.gaussian_filter1d(top, sigma) / K, ndimage.gaussian_filter1d(bottom, sigma) / K


def at(arr: np.ndarray, x: np.ndarray) -> np.ndarray:
    return np.interp(x, (np.arange(RES) + 0.5) / K, arr)


def footprint(u: np.ndarray) -> np.ndarray:
    """Half-width of a shoe last, relative, along its length u = 0 (heel) .. 1 (toe)."""
    base = np.interp(u, [0, 0.14, 0.45, 0.7, 1], [0.66, 0.66, 0.76, 1.0, 1.0])
    heel = np.sqrt(np.clip(1 - ((0.14 - u) / 0.14) ** 2, 0, 1))
    toe = np.clip(1 - ((u - 0.7) / 0.3) ** 2, 0, 1) ** 0.45
    return base * np.where(u < 0.14, heel, 1) * np.where(u > 0.7, toe, 1)


def shoe_pieces(paths: list[str], throat_x: float) -> list[Piece]:
    """A lofted sneaker: rounded last, flat sole slab, collar opening, padded collar and tongue."""
    tongue_upper, sole_paths = (paths[:2], paths[2:]) if len(paths) == 4 else (paths[:1], paths[1:])
    up_present, up_top, up_bot = column_profile(rasterize(tongue_upper))
    so_present, so_top, so_bot = column_profile(rasterize(sole_paths))
    cols_x = (np.arange(RES) + 0.5) / K
    # stay a few units inside the outline so the ends sample the fill, not the outline stroke
    ux0, ux1 = cols_x[up_present][[0, -1]] + [8, -8]
    sx0, sx1 = cols_x[so_present][[0, -1]] + [6, -6]
    W = 136.0
    width = lambda x: W * footprint(np.clip((x - sx0) / (sx1 - sx0), 0, 1))  # noqa: E731

    # ---- upper
    N, M, n = 90, 16, 2.3
    xs = ux0 + 1 + (ux1 - ux0 - 2) * (0.5 - 0.5 * np.cos(np.linspace(0, np.pi, N)))
    y_top, y_base = at(up_top, xs), at(so_top, xs) + 8
    w = 0.97 * W * footprint((xs - xs[0]) / (xs[-1] - xs[0]))  # exactly 0 at both ends: closed
    opening = 0.56 * smoothstep(ux0, ux0 + 70, xs) * (1 - smoothstep(throat_x - 60, throat_x + 5, xs))
    tc = (1 - np.clip(opening, 0, 0.999) ** n) ** (1 / n)
    tau = np.sin(np.pi / 2 * np.arange(M + 1) / M)
    H = np.maximum(y_base - y_top, 2)
    zz = w[:, None] * (1 - (tau[None, :] * tc[:, None]) ** n) ** (1 / n) * (1 + 0.05 * np.sin(np.pi * tau))[None, :]
    yy = y_base[:, None] - tau[None, :] * H[:, None]
    left = np.stack([np.repeat(xs[:, None], M + 1, 1), yy, -zz], -1)
    right = left[:, ::-1].copy()
    right[..., 2] *= -1
    grid = np.concatenate([left, right], 1)  # N × (2M+2)
    pos = grid.reshape(-1, 3)
    faces = grid_faces(N, 2 * M + 2, skip_col=M)
    t_all = np.concatenate([tau, tau[::-1]])
    ao_up = np.tile(np.clip(1 - 0.28 * smoothstep(0.2, 0.0, t_all), 0.7, 1), N)
    # a point inside the shoe for every face; clamped along x so the rounded ends point outwards too
    def axis(q: np.ndarray) -> np.ndarray:
        xc = np.clip(q[:, 0], ux0 + 0.2 * (ux1 - ux0), ux1 - 0.2 * (ux1 - ux0))
        return np.stack([xc, at(up_top, xc) * 0.4 + at(so_top, xc) * 0.6, np.zeros(len(q))], 1)

    upper = piece_from_grid(pos, faces, ao_up, axis)
    # below the rounded toe the side view shows background: sample the upper's own colours there
    upper.tex = np.stack([pos[:, 0], np.minimum(pos[:, 1], at(up_bot, pos[:, 0]) - 3)], 1)
    # closed stations: the two top vertices coincide, give them one normal
    top_l = np.arange(N) * (2 * M + 2) + M
    top_r = top_l + 1
    closed = opening < 0.02
    nn = normalize(upper.nor[top_l] + upper.nor[top_r])
    upper.nor[top_l[closed]] = nn[closed]
    upper.nor[top_r[closed]] = nn[closed]

    # ---- padded collar roll along the opening
    open_idx = np.flatnonzero(opening >= 0.02)
    pieces = [upper]
    if len(open_idx) > 3:
        lt = grid[open_idx, M]
        rt = grid[open_idx[::-1], M + 1]
        loop = np.concatenate([lt, rt])
        loop = loop + np.array([0, 4, 0]) - np.c_[np.zeros(len(loop)), np.zeros(len(loop)), np.sign(loop[:, 2]) * 3]
        cp, cf = tube(loop, 8, 8)
        pieces.append(piece_from_grid(cp, cf, np.ones(len(cp)), nearest_on(loop)))

    # ---- sole slab
    NS, A, ns = 80, 36, 4.5
    xs2 = sx0 + 0.5 + (sx1 - sx0 - 1) * (0.5 - 0.5 * np.cos(np.linspace(0, np.pi, NS)))
    top2, bot2 = at(so_top, xs2), at(so_bot, xs2)
    ws = width(xs2) + 7
    ang = np.linspace(0, 2 * np.pi, A, endpoint=False)
    ca, sa = np.cos(ang), np.sin(ang)
    zr = np.sign(ca) * np.abs(ca) ** (2 / ns)
    yr = np.sign(sa) * np.abs(sa) ** (2 / ns)
    mid = (top2 + bot2) / 2
    half = (bot2 - top2) / 2
    sole = np.stack(
        [np.repeat(xs2[:, None], A, 1), mid[:, None] - half[:, None] * yr[None, :], ws[:, None] * zr[None, :]], -1
    )
    # end caps: a fan around the centre of the first and last ring
    caps = np.array([sole[0].mean(0), sole[-1].mean(0)])
    spos = np.vstack([sole.reshape(-1, 3), caps])
    ring = np.arange(A)
    c0, c1 = NS * A, NS * A + 1
    sfaces = np.vstack(
        [
            grid_faces(NS, A, wrap=True),
            np.stack([np.full(A, c0), (ring + 1) % A, ring], 1),
            np.stack([np.full(A, c1), (NS - 1) * A + ring, (NS - 1) * A + (ring + 1) % A], 1),
        ]
    )
    # the insole (top of the slab inside the shoe) is in shadow
    inside_floor = (yr[None, :] > 0.6) & (np.abs(zr[None, :]) < 0.8)
    sao = np.append(np.where(np.repeat(inside_floor, NS, 0), 0.55, 1.0).reshape(-1), [1.0, 1.0])
    def sole_axis(q: np.ndarray) -> np.ndarray:
        xc = np.clip(q[:, 0], sx0 + 0.2 * (sx1 - sx0), sx1 - 0.2 * (sx1 - sx0))
        return np.stack([xc, at((so_top + so_bot) / 2, xc), np.zeros(len(q))], 1)

    pieces.append(piece_from_grid(spos, sfaces, sao, sole_axis))
    return pieces


# ---------------------------------------------------------------- GLB


def write_glb(path: Path, name: str, prims: list[dict]) -> int:
    blob = bytearray()
    views: list[dict] = []
    accessors: list[dict] = []

    def add(arr: np.ndarray, target: int, comp: int, kind: str, bounds: bool = False) -> int:
        while len(blob) % 4:
            blob.append(0)
        data = arr.tobytes()
        views.append({"buffer": 0, "byteOffset": len(blob), "byteLength": len(data), "target": target})
        blob.extend(data)
        acc = {"bufferView": len(views) - 1, "componentType": comp, "count": int(arr.shape[0]), "type": kind}
        if bounds:
            acc["min"] = [float(v) for v in arr.min(0)]
            acc["max"] = [float(v) for v in arr.max(0)]
        accessors.append(acc)
        return len(accessors) - 1

    primitives, materials = [], []
    for i, p in enumerate(prims):
        assert len(p["pos"]) < 65536, "too many vertices for 16-bit indices"
        primitives.append(
            {
                "attributes": {
                    "POSITION": add(p["pos"].astype(np.float32), 34962, 5126, "VEC3", True),
                    "NORMAL": add(p["nor"].astype(np.float32), 34962, 5126, "VEC3"),
                    "TEXCOORD_0": add(p["uv"].astype(np.float32), 34962, 5126, "VEC2"),
                    "COLOR_0": add(p["ao"].astype(np.float32), 34962, 5126, "VEC3"),
                },
                "indices": add(p["idx"].astype(np.uint16).reshape(-1), 34963, 5123, "SCALAR"),
                "material": i,
                "mode": 4,
            }
        )
        materials.append(
            {
                "name": p["name"],
                "pbrMetallicRoughness": {"baseColorFactor": [1, 1, 1, 1], "metallicFactor": 0, "roughnessFactor": 0.9},
            }
        )
    gltf = {
        "asset": {"version": "2.0", "generator": "DripDraft model builder"},
        "scene": 0,
        "scenes": [{"nodes": [0]}],
        "nodes": [{"mesh": 0, "name": name}],
        "meshes": [{"name": name, "primitives": primitives}],
        "materials": materials,
        "buffers": [{"byteLength": len(blob)}],
        "bufferViews": views,
        "accessors": accessors,
    }
    js = json.dumps(gltf, separators=(",", ":")).encode()
    js += b" " * (-len(js) % 4)
    blob.extend(b"\0" * (-len(blob) % 4))
    total = 12 + 8 + len(js) + 8 + len(blob)
    out = struct.pack("<4sII", b"glTF", 2, total) + struct.pack("<I4s", len(js), b"JSON") + js
    out += struct.pack("<I4s", len(blob), b"BIN\0") + bytes(blob)
    path.write_bytes(out)
    return total


# ---------------------------------------------------------------- models

TEE = dict(round_thin=0.95, round_wide=0.44, r_thin=70, r_wide=240, max_half=118)
HOODIE = dict(round_thin=0.95, round_wide=0.46, r_thin=75, r_wide=250, max_half=132)

PROFILES = {
    "tee-classic": Profile(**TEE, folds="tee"),
    "tee-oversize": Profile(**TEE, folds="oversize"),
    "tee-long": Profile(**TEE, folds="long"),
    "tee-tank": Profile(**TEE, folds="tank"),
    "hoodie-hoodie": Profile(**HOODIE, folds="hoodie"),
    "hoodie-zip": Profile(**HOODIE, folds="zip"),
    "hoodie-sweat": Profile(**HOODIE, folds="sweat"),
}




def qcurve(p0, c, p1, n: int = 12, dy: float = 0.0) -> list[tuple[float, float]]:
    out = []
    for i in range(n + 1):
        t = i / n
        x = (1 - t) ** 2 * p0[0] + 2 * t * (1 - t) * c[0] + t * t * p1[0]
        y = (1 - t) ** 2 * p0[1] + 2 * t * (1 - t) * c[1] + t * t * p1[1]
        out.append((x, y + dy))
    return out


def cuff(a, b, outward, length: float = 240, overlap: float = 4) -> list[tuple[float, float]]:
    """A strip that continues a sleeve past its cuff edge a-b."""
    a, b, d = np.array(a, float), np.array(b, float), np.array(outward, float)
    d /= np.linalg.norm(d)
    return [tuple(a - overlap * d), tuple(b - overlap * d), tuple(b + length * d), tuple(a + length * d)]


def mirror(poly) -> list[tuple[float, float]]:
    return [(S - x, y) for x, y in poly]


def up(x0: float, x1: float, y: float) -> list[tuple[float, float]]:
    return [(x0, y), (x1, y), (x1, -200), (x0, -200)]


def down(x0: float, x1: float, y: float) -> list[tuple[float, float]]:
    return [(x0, y), (x1, y), (x1, 1200), (x0, 1200)]


def both_cuffs(a, b, outward, **kw):
    left = cuff(a, b, outward, **kw)
    return [left, mirror(left)]


TANK_ARM = [(x + 3, y) for x, y in qcurve((320, 160), (310, 300), (240, 380))] + [(40, 384), (40, 150), (323, 150)]

# Where each garment is open: "ext" polygons extend the shape through an opening.
# "body_only" builds just the body outline (the first path of each side); "hood" adds hood_pieces().
OPENINGS = {
    "tee-classic": {"ext": [down(248, 752, 830), up(380, 620, 200), *both_cuffs((95, 335), (180, 430), (-0.746, 0.668))]},
    "tee-oversize": {
        "ext": [down(218, 782, 850), up(385, 615, 195), *both_cuffs((65, 390), (160, 470), (-0.645, 0.766))]
    },
    "tee-long": {"ext": [down(248, 752, 830), up(380, 620, 200), *both_cuffs((75, 790), (150, 805), (-0.196, 0.98))]},
    "tee-tank": {"ext": [down(248, 752, 830), up(395, 605, 200), TANK_ARM, mirror(TANK_ARM)]},
    "hoodie-hoodie": {
        "ext": [down(262, 738, 790), up(375, 625, 270), *both_cuffs((118, 790), (200, 796), (-0.073, 0.997))],
        "body_only": True,
        "hood": True,
    },
    "hoodie-zip": {
        "ext": [down(262, 738, 790), up(375, 625, 270), *both_cuffs((118, 790), (200, 796), (-0.073, 0.997))],
        "body_only": True,
        "hood": True,
    },
    "hoodie-sweat": {"ext": [down(262, 738, 790), up(380, 620, 230), *both_cuffs((118, 790), (200, 796), (-0.073, 0.997))]},
}


THROAT = {"sneaker-low": 508, "sneaker-high": 445, "sneaker-slip": 600}


def model_pieces(name: str, info: dict) -> list[Piece]:
    if name.startswith("sneaker"):
        return shoe_pieces(info["sides"]["out"], THROAT[name])
    opening = OPENINGS[name]
    front, back = build(name, info["sides"], PROFILES[name], opening)
    front.side, back.side = False, True
    pieces = [front, back]
    if opening.get("hood"):
        pieces += hood_pieces(info["sides"]["front"][1], info["sides"]["back"][1])
    return pieces


def main() -> None:
    outlines = json.loads(OUTLINES.read_text())
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    print(f"{'model':16} {'verts':>6} {'tris':>6} {'size':>8}")
    for name, info in outlines.items():
        prims = assemble(model_pieces(name, info))
        size = write_glb(OUT_DIR / f"{name}.glb", name, prims)
        verts = sum(len(p["pos"]) for p in prims)
        tris = sum(len(p["idx"]) for p in prims)
        print(f"{name:16} {verts:6d} {tris:6d} {size / 1024:7.0f}K")


if __name__ == "__main__":
    main()
