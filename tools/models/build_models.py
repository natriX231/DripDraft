#!/usr/bin/env python3
"""
Builds optimized 3D garment models (GLB) from the app's 2D outlines.

Each model is two surfaces, "Front" and "Back", joined along the outline. Their UVs are planar
projections that match the editor's 2D views exactly (front: u = x / 1000, back: u = 1 - x / 1000),
so every design drawn in 2D lands in the same place on the model. The silhouette is the 2D
outline; the volume comes from round cross-sections sized by the local half-width of the
shape, and procedural folds are displaced along the depth axis only, so the 2D look is kept.

The mesh is adaptive: dense near the edges where the surface curves, sparse in flat areas,
a few thousand triangles per model.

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
from dataclasses import dataclass, field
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


def rasterize(paths: list[str]) -> np.ndarray:
    img = Image.new("L", (RES, RES), 0)
    draw = ImageDraw.Draw(img)
    for d in paths:
        for poly in flatten(d):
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
    sole: tuple[float, float, float, float] | None = None  # y0, y1, half, edge
    width: tuple[float, float, float] | None = None  # sneaker: narrower heel (min, x0, x1)
    folds: str = "tee"
    rmin: float = 8.0
    rmax: float = 24.0
    extra: dict = field(default_factory=dict)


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
        if kind != "sweat":
            # hood: a soft crease along its centre
            g, _ = line_falloff(p, (500, 95), (500, 300), 14)
            f -= 6.0 * g
    elif kind in ("low", "high", "slip"):
        # raised lacing / elastic area
        if kind == "slip":
            g, _ = line_falloff(p, (600, 440), (650, 440), 26)
            f += 5.0 * g
        else:
            top = (452, 210) if kind == "high" else (520, 355)
            g, _ = line_falloff(p, top, (786, 485), 26)
            f += 8.0 * g
        # flex creases across the vamp
        g, t = line_falloff(p, (690, 460), (740, 560), 30)
        f -= 5.0 * g * np.sin(t * np.pi * 3)
        # firmer heel counter
        f += 5.0 * smoothstep(300, 150, x) * smoothstep(380, 470, y) * (1 - smoothstep(590, 610, y))
    if kind not in ("low", "high", "slip"):
        # low-frequency unevenness so the cloth does not look machine-perfect
        f += 3.5 * np.sin(x / 73 + 1.3) * np.sin(y / 91 + 0.4) + 2.5 * np.sin((x + y) / 57)
    return f


def build(name: str, sides: dict[str, list[str]], prof: Profile) -> dict:
    paths = [d for ds in sides.values() for d in ds]
    field_ = Field(rasterize(paths))
    bnd = boundary_points(field_, prof.rmin)
    inner = interior_points(field_, bnd, prof.rmin, prof.rmax, seed=zlib.crc32(name.encode()))
    pts = np.concatenate([bnd, inner])
    nb = len(bnd)
    tri = triangulate(field_, pts)
    used = np.unique(tri)
    remap = -np.ones(len(pts), int)
    remap[used] = np.arange(len(used))
    pts, tri = pts[used], remap[tri]
    is_edge = np.zeros(len(pts), bool)
    edge_ids = remap[:nb]
    is_edge[edge_ids[edge_ids >= 0]] = True
    n = len(pts)
    adj = adjacency(n, tri)
    deg = np.asarray(adj.sum(1)).ravel()

    dd = np.where(is_edge, 0.0, np.maximum(field_.d(pts), 0.0))
    # local radius: climb the distance field to its ridge
    q = pts.copy()
    dq = np.maximum(field_.d(q), 0)
    active = np.ones(n, bool)
    for _ in range(220):
        g = field_.grad(q[active])
        cand = q[active] + g * 3
        dc = field_.d(cand)
        better = dc > dq[active] + 0.05
        idx = np.flatnonzero(active)
        q[idx[better]] = cand[better]
        dq[idx[better]] = dc[better]
        active[idx[~better]] = False
        if not active.any():
            break
    rad = np.maximum(dq, 4.0)
    for _ in range(60):
        rad = (2 * rad + adj @ rad) / (2 + deg)
    rad = np.maximum(rad, dd + 0.5)

    k = prof.round_thin + (prof.round_wide - prof.round_thin) * smoothstep(prof.r_thin, prof.r_wide, rad)
    u = rad - dd
    zc = np.sqrt(np.maximum(0, rad**2 - u**2))
    h = soft_cap(k * zc, prof.max_half)
    if prof.sole:
        y0, y1, half, edge = prof.sole
        w = smoothstep(y0 - 20, y0 + 6, pts[:, 1]) * (1 - smoothstep(y1, y1 + 10, pts[:, 1]))
        t = np.minimum(dd / edge, 1)
        h = np.maximum(h, half * np.sqrt(1 - (1 - t) ** 2) * w)
    if prof.width:
        lo, x0, x1 = prof.width
        h *= lo + (1 - lo) * smoothstep(x0, x1, pts[:, 0])

    # relax interior heights to remove creases along the ridge lines; edges stay round
    wgt = smoothstep(0.25, 0.7, dd / rad) * (~is_edge)
    for _ in range(18):
        avg = (adj @ h) / np.maximum(deg, 1)
        h = h + (avg - h) * 0.8 * wgt
    h = h + folds(prof.folds, pts) * smoothstep(3, 30, dd)
    h[is_edge] = 0.0
    h = np.maximum(h, 0)

    lateral = -field_.grad(pts)
    prims = []
    normals = []
    for back in (False, True):
        pos = np.stack([(pts[:, 0] - 500) / 500, (500 - pts[:, 1]) / 500, (-h if back else h) / 500], 1)
        faces = tri[:, [0, 2, 1]] if back else tri
        # orient so that front faces point to +z
        a, b, c = pos[faces[:, 0]], pos[faces[:, 1]], pos[faces[:, 2]]
        fn = np.cross(b - a, c - a)
        flip = (fn[:, 2] < 0) if not back else (fn[:, 2] > 0)
        faces = faces.copy()
        faces[flip] = faces[flip][:, [0, 2, 1]]
        a, b, c = pos[faces[:, 0]], pos[faces[:, 1]], pos[faces[:, 2]]
        fn = np.cross(b - a, c - a)
        nor = np.zeros_like(pos)
        for j in range(3):
            np.add.at(nor, faces[:, j], fn)
        nor /= np.maximum(np.linalg.norm(nor, axis=1, keepdims=True), 1e-12)
        # glTF convention: v points down the image, so v = y / 1000
        uv = np.stack([(S - pts[:, 0]) / S if back else pts[:, 0] / S, pts[:, 1] / S], 1)
        prims.append({"name": "Back" if back else "Front", "pos": pos, "uv": uv, "idx": faces})
        normals.append(nor)
    # seam: both surfaces share one outward normal along the outline
    seam = normals[0][is_edge] + normals[1][is_edge]
    lat3 = np.stack([lateral[is_edge, 0], -lateral[is_edge, 1], np.zeros(is_edge.sum())], 1)
    seam = seam + lat3 * 0.5
    seam /= np.maximum(np.linalg.norm(seam, axis=1, keepdims=True), 1e-12)
    for nor in normals:
        nor[is_edge] = seam
    for p, nor in zip(prims, normals):
        p["nor"] = nor
    return {"prims": prims, "verts": n, "tris": len(tri) * 2}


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
SNEAKER = dict(
    round_thin=0.9,
    round_wide=0.82,
    r_thin=60,
    r_wide=200,
    max_half=135,
    sole=(592, 716, 138, 24),
    width=(0.8, 160, 520),
    rmin=7.0,
    rmax=20.0,
)

PROFILES = {
    "tee-classic": Profile(**TEE, folds="tee"),
    "tee-oversize": Profile(**TEE, folds="oversize"),
    "tee-long": Profile(**TEE, folds="long"),
    "tee-tank": Profile(**TEE, folds="tank"),
    "hoodie-hoodie": Profile(**HOODIE, folds="hoodie"),
    "hoodie-zip": Profile(**HOODIE, folds="zip"),
    "hoodie-sweat": Profile(**HOODIE, folds="sweat"),
    "sneaker-low": Profile(**SNEAKER, folds="low"),
    "sneaker-high": Profile(**SNEAKER, folds="high"),
    "sneaker-slip": Profile(**SNEAKER, folds="slip"),
}


def main() -> None:
    outlines = json.loads(OUTLINES.read_text())
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    print(f"{'model':16} {'verts':>6} {'tris':>6} {'size':>8}")
    for name, info in outlines.items():
        model = build(name, info["sides"], PROFILES[name])
        size = write_glb(OUT_DIR / f"{name}.glb", name, model["prims"])
        print(f"{name:16} {model['verts']:6d} {model['tris']:6d} {size / 1024:7.0f}K")


if __name__ == "__main__":
    main()
