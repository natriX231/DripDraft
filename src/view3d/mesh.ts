// Builds a closed 3D surface from a 2D garment outline ("inflated silhouette").
// The outline is rasterised, a signed distance field gives the thickness at every point,
// and two surfaces (front and back) are joined along the outline.
import { S, ctx2d, mkC } from '../core/util.js';

export interface InflateProfile {
  D1: number;
  H1: number;
  D2: number;
  H2: number;
}

export interface SideMesh {
  pos: Float32Array<ArrayBuffer>;
  nor: Float32Array<ArrayBuffer>;
  uv: Float32Array<ArrayBuffer>;
  ind: Uint16Array<ArrayBuffer>;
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

export function inflate(mask: Path2D, prof: InflateProfile): [SideMesh, SideMesh] {
  const sample = signedDistance(mask);
  const G = 128;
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

  const height = (dd: number) => {
    const t1 = Math.min(dd / prof.D1, 1);
    const t2 = Math.min(dd / prof.D2, 1);
    return prof.H1 * Math.sqrt(1 - (1 - t1) ** 2) + prof.H2 * t2 * t2 * (3 - 2 * t2);
  };
  const remap = new Int32Array(W * W).fill(-1);
  const xs: number[] = [];
  const ys: number[] = [];
  const hs: number[] = [];
  for (let idx = 0; idx < W * W; idx++) {
    if (!used[idx]) continue;
    let x = (idx % W) * step;
    let y = ((idx / W) | 0) * step;
    let s = sd[idx];
    for (let it = 0; it < 3 && s < 0; it++) {
      const gx = sample(x + 2, y) - sample(x - 2, y);
      const gy = sample(x, y + 2) - sample(x, y - 2);
      const l = Math.hypot(gx, gy) || 1;
      x -= (gx / l) * s;
      y -= (gy / l) * s;
      s = sample(x, y);
    }
    remap[idx] = xs.length;
    xs.push(x);
    ys.push(y);
    hs.push(height(Math.max(0, s)));
  }

  const nv = xs.length;
  const side = (back: boolean): SideMesh => {
    const pos = new Float32Array(nv * 3);
    const uv = new Float32Array(nv * 2);
    const nor = new Float32Array(nv * 3);
    const ind = new Uint16Array(cells.length * 6);
    for (let i = 0; i < nv; i++) {
      pos[i * 3] = (xs[i] - 500) / 500;
      pos[i * 3 + 1] = (500 - ys[i]) / 500;
      pos[i * 3 + 2] = (back ? -hs[i] : hs[i]) / 500;
      uv[i * 2] = back ? (S - xs[i]) / S : xs[i] / S;
      uv[i * 2 + 1] = 1 - ys[i] / S;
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
