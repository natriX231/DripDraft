// Builds a closed 3D surface from a 2D garment outline ("inflated silhouette").
// The outline is rasterised, a signed distance field gives the thickness at every point,
// and two surfaces (front and back) are joined along the outline.
import { S, ctx2d, mkC } from '../core/util.js';

/**
 * How a silhouette is inflated. Each point gets an elliptical cross-section whose width is the
 * local half-width of the shape (the distance to the edge at the nearest ridge), so thin parts
 * become round tubes and wide parts become flatter, oval bodies.
 */
export interface InflateProfile {
  /** depth-to-width ratio of the cross-section for thin parts (sleeves, laces) */
  roundThin: number;
  /** depth-to-width ratio for wide parts (torso) */
  roundWide: number;
  /** local radius at which the ratio starts moving from thin to wide */
  rThin: number;
  /** local radius at which the wide ratio is reached */
  rWide: number;
  /** soft cap on half-thickness, in editor units */
  maxHalf: number;
  /** optional flat slab, e.g. a sneaker sole: rows y0..y1 get a constant half-thickness with rounded edges */
  sole?: { y0: number; y1: number; half: number; edge: number };
}

export interface SideMesh {
  pos: Float32Array<ArrayBuffer>;
  nor: Float32Array<ArrayBuffer>;
  uv: Float32Array<ArrayBuffer>;
  ind: Uint16Array<ArrayBuffer>;
  /** baked ambient occlusion, 0..1 (optional; 1 when missing) */
  ao?: Float32Array<ArrayBuffer>;
}

/** Felzenszwalb–Huttenlocher exact Euclidean distance transform, in pixels. */
export function distanceTransform(bin: Uint8Array, R: number, target: number): Float64Array {
  const INF = 1e20;
  const f = new Float64Array(R * R);
  const tmp = new Float64Array(R);
  const d = new Float64Array(R);
  const v = new Int32Array(R);
  const z = new Float64Array(R + 1);
  for (let i = 0; i < R * R; i++) f[i] = bin[i] === target ? INF : 0;
  const pass = (off: number, stride: number) => {
    for (let q = 0; q < R; q++) tmp[q] = f[off + q * stride];
    let k = 0;
    v[0] = 0;
    z[0] = -INF;
    z[1] = INF;
    for (let q = 1; q < R; q++) {
      let s = (tmp[q] + q * q - (tmp[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
      while (s <= z[k]) {
        k--;
        s = (tmp[q] + q * q - (tmp[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
      }
      k++;
      v[k] = q;
      z[k] = s;
      z[k + 1] = INF;
    }
    k = 0;
    for (let q = 0; q < R; q++) {
      while (z[k + 1] < q) k++;
      d[q] = (q - v[k]) ** 2 + tmp[v[k]];
    }
    for (let q = 0; q < R; q++) f[off + q * stride] = d[q];
  };
  for (let x = 0; x < R; x++) pass(x, R);
  for (let y = 0; y < R; y++) pass(y * R, 1);
  for (let i = 0; i < R * R; i++) f[i] = Math.sqrt(f[i]);
  return f;
}

/** Signed distance to the outline in editor units (positive inside), sampled bilinearly. */
export function signedDistance(mask: Path2D, R = 256): (x: number, y: number) => number {
  const k = R / S;
  const g = ctx2d(mkC(R, R), { willReadFrequently: true });
  g.scale(k, k);
  g.fillStyle = '#000';
  g.fill(mask);
  const px = g.getImageData(0, 0, R, R).data;
  const inside = new Uint8Array(R * R);
  for (let i = 0; i < R * R; i++) inside[i] = px[i * 4 + 3] > 127 ? 1 : 0;
  const din = distanceTransform(inside, R, 1);
  const dout = distanceTransform(inside, R, 0);
  const sdf = new Float32Array(R * R);
  for (let i = 0; i < R * R; i++) sdf[i] = (inside[i] ? din[i] - 0.5 : -(dout[i] - 0.5)) / k;
  return (x, y) => {
    const fx = Math.max(0, Math.min(R - 1.001, x * k - 0.5));
    const fy = Math.max(0, Math.min(R - 1.001, y * k - 0.5));
    const x0 = fx | 0;
    const y0 = fy | 0;
    const ax = fx - x0;
    const ay = fy - y0;
    const i = y0 * R + x0;
    return (sdf[i] * (1 - ax) + sdf[i + 1] * ax) * (1 - ay) + (sdf[i + R] * (1 - ax) + sdf[i + R + 1] * ax) * ay;
  };
}

const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Soft cap: identity up to 80% of max, then eases towards max. */
const softCap = (h: number, max: number) =>
  h <= 0.8 * max ? h : max - 0.2 * max * Math.exp(-(h - 0.8 * max) / (0.2 * max));

export function inflate(mask: Path2D, prof: InflateProfile): [SideMesh, SideMesh] {
  const sample = signedDistance(mask, 384);
  const grad = (x: number, y: number): [number, number] => {
    const gx = sample(x + 2, y) - sample(x - 2, y);
    const gy = sample(x, y + 2) - sample(x, y - 2);
    const l = Math.hypot(gx, gy) || 1;
    return [gx / l, gy / l];
  };

  const G = 176;
  const step = S / G;
  const W = G + 1;
  const sd = new Float32Array(W * W);
  for (let j = 0; j <= G; j++) for (let i = 0; i <= G; i++) sd[j * W + i] = sample(i * step, j * step);

  const used = new Uint8Array(W * W);
  const cells: number[] = [];
  for (let j = 0; j < G; j++)
    for (let i = 0; i < G; i++) {
      const a = j * W + i;
      if (sd[a] > 0 || sd[a + 1] > 0 || sd[a + W] > 0 || sd[a + W + 1] > 0) {
        cells.push(a);
        used[a] = used[a + 1] = used[a + W] = used[a + W + 1] = 1;
      }
    }

  // Vertex positions: outside points are pulled onto the outline.
  const xs = new Float32Array(W * W);
  const ys = new Float32Array(W * W);
  const dist = new Float32Array(W * W);
  for (let idx = 0; idx < W * W; idx++) {
    if (!used[idx]) continue;
    let x = (idx % W) * step;
    let y = ((idx / W) | 0) * step;
    let s = sd[idx];
    for (let it = 0; it < 4 && s < 0; it++) {
      const [gx, gy] = grad(x, y);
      x -= gx * s;
      y -= gy * s;
      s = sample(x, y);
    }
    xs[idx] = x;
    ys[idx] = y;
    dist[idx] = Math.max(0, sd[idx] > 0 ? sd[idx] : 0);
  }

  // Local radius: climb the distance field to the ridge (medial axis), then smooth.
  let rad = new Float32Array(W * W);
  for (let idx = 0; idx < W * W; idx++) {
    if (!used[idx]) continue;
    let x = xs[idx];
    let y = ys[idx];
    let d = Math.max(0, sample(x, y));
    for (let k = 0; k < 160; k++) {
      const [gx, gy] = grad(x, y);
      const nx = x + gx * 3;
      const ny = y + gy * 3;
      const nd = sample(nx, ny);
      if (nd <= d + 0.05) break;
      x = nx;
      y = ny;
      d = nd;
    }
    rad[idx] = Math.max(d, 4);
  }
  for (let pass = 0; pass < 36; pass++) {
    const next = rad.slice();
    for (let idx = 0; idx < W * W; idx++) {
      if (!used[idx]) continue;
      let sum = rad[idx] * 2;
      let n = 2;
      for (const nb of [idx - 1, idx + 1, idx - W, idx + W])
        if (nb >= 0 && nb < W * W && used[nb]) {
          sum += rad[nb];
          n++;
        }
      next[idx] = sum / n;
    }
    rad = next;
  }

  // Height and an analytic normal from the cross-section (smooth shading even on a coarse grid).
  const remap = new Int32Array(W * W).fill(-1);
  const vx: number[] = [];
  const vy: number[] = [];
  const vh: number[] = [];
  const an: number[] = []; // analytic normal: lateral (towards the edge), z, blend weight
  const lat: number[] = []; // lateral direction in editor coordinates
  const hg = new Float32Array(W * W);
  const wg = new Float32Array(W * W);
  for (let idx = 0; idx < W * W; idx++) {
    if (!used[idx]) continue;
    const dd = dist[idx];
    const R = Math.max(rad[idx], dd + 0.5);
    const k = prof.roundThin + (prof.roundWide - prof.roundThin) * smoothstep(prof.rThin, prof.rWide, R);
    const u = R - dd; // distance from the cross-section centre towards the edge
    const zc = Math.sqrt(Math.max(0, R * R - u * u));
    let h = softCap(k * zc, prof.maxHalf);
    // ellipse normal ∝ (u / R², z / (kR)²)
    let nl = u / (R * R);
    let nz = (k * zc) / (k * R) ** 2;
    if (prof.sole) {
      const { y0, y1, half, edge } = prof.sole;
      const w = smoothstep(y0 - 20, y0 + 6, ys[idx]) * (1 - smoothstep(y1, y1 + 10, ys[idx]));
      const t = Math.min(dd / edge, 1);
      const hs = half * Math.sqrt(1 - (1 - t) ** 2) * w;
      if (hs > h) {
        h = hs;
        const e = Math.max(0, edge - dd);
        nl = e / edge;
        nz = Math.sqrt(Math.max(0, 1 - nl * nl));
      }
    }
    const l = Math.hypot(nl, nz) || 1;
    const [gx, gy] = grad(xs[idx], ys[idx]);
    remap[idx] = vx.length;
    vx.push(xs[idx]);
    vy.push(ys[idx]);
    vh.push(h);
    hg[idx] = h;
    wg[idx] = smoothstep(0.25, 0.7, dd / R);
    an.push(nl / l, nz / l, smoothstep(0.35, 0.85, dd / R));
    lat.push(-gx, -gy);
  }

  // Relax the interior heights to remove creases along the medial axis; the rounded edges stay fixed.
  for (let pass = 0; pass < 14; pass++) {
    const next = hg.slice();
    for (let idx = 0; idx < W * W; idx++) {
      if (!used[idx] || !wg[idx]) continue;
      let sum = 0;
      let n = 0;
      for (const nb of [idx - 1, idx + 1, idx - W, idx + W])
        if (nb >= 0 && nb < W * W && used[nb]) {
          sum += hg[nb];
          n++;
        }
      if (n) next[idx] = hg[idx] + (sum / n - hg[idx]) * 0.8 * wg[idx];
    }
    hg.set(next);
  }
  for (let idx = 0; idx < W * W; idx++) if (remap[idx] >= 0) vh[remap[idx]] = hg[idx];

  const nv = vx.length;
  const side = (back: boolean): SideMesh => {
    const pos = new Float32Array(nv * 3);
    const uv = new Float32Array(nv * 2);
    const nor = new Float32Array(nv * 3);
    const ind = new Uint16Array(cells.length * 6);
    for (let i = 0; i < nv; i++) {
      pos[i * 3] = (vx[i] - 500) / 500;
      pos[i * 3 + 1] = (500 - vy[i]) / 500;
      pos[i * 3 + 2] = (back ? -vh[i] : vh[i]) / 500;
      uv[i * 2] = back ? (S - vx[i]) / S : vx[i] / S;
      uv[i * 2 + 1] = 1 - vy[i] / S;
    }
    let o = 0;
    for (const a of cells) {
      const A = remap[a];
      const B = remap[a + 1];
      const C = remap[a + W];
      const D = remap[a + W + 1];
      if (back) ind.set([A, B, C, B, D, C], o);
      else ind.set([A, C, B, B, C, D], o);
      o += 6;
    }
    computeNormals(pos, ind, nor);
    // Blend face normals (interior) with analytic cross-section normals (towards the edges).
    for (let i = 0; i < nv; i++) {
      const w = an[i * 3 + 2];
      const ax = lat[i * 2] * an[i * 3];
      const ay = -lat[i * 2 + 1] * an[i * 3];
      const az = (back ? -1 : 1) * an[i * 3 + 1];
      const x = nor[i * 3] * w + ax * (1 - w);
      const y = nor[i * 3 + 1] * w + ay * (1 - w);
      const z = nor[i * 3 + 2] * w + az * (1 - w);
      const l = Math.hypot(x, y, z) || 1;
      nor[i * 3] = x / l;
      nor[i * 3 + 1] = y / l;
      nor[i * 3 + 2] = z / l;
    }
    return { pos, nor, uv, ind };
  };
  return [side(false), side(true)];
}

export function computeNormals(pos: Float32Array, ind: Uint16Array, nor: Float32Array): void {
  nor.fill(0);
  for (let t = 0; t < ind.length; t += 3) {
    const a = ind[t] * 3;
    const b = ind[t + 1] * 3;
    const c = ind[t + 2] * 3;
    const ux = pos[b] - pos[a];
    const uy = pos[b + 1] - pos[a + 1];
    const uz = pos[b + 2] - pos[a + 2];
    const vx = pos[c] - pos[a];
    const vy = pos[c + 1] - pos[a + 1];
    const vz = pos[c + 2] - pos[a + 2];
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    for (const q of [a, b, c]) {
      nor[q] += nx;
      nor[q + 1] += ny;
      nor[q + 2] += nz;
    }
  }
  for (let i = 0; i < nor.length; i += 3) {
    const l = Math.hypot(nor[i], nor[i + 1], nor[i + 2]) || 1;
    nor[i] /= l;
    nor[i + 1] /= l;
    nor[i + 2] /= l;
  }
}
