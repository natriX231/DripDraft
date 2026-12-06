// Image utilities: loading, scaling, background removal, trimming and die-cut sticker borders.
import { TAU, ctx2d, mkC } from './core/util.js';

export class ImageError extends Error {
  constructor(readonly reason: 'not-image' | 'too-big' | 'decode') {
    super(reason);
  }
}

/** Raster formats only. SVG is refused: it can contain scripts and references to other sites. */
export const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
export const MAX_FILE_BYTES = 20 * 1024 * 1024;
/** Guards against "decompression bombs": tiny files that decode into gigantic bitmaps. */
const MAX_PIXELS = 40_000_000;
const MAX_SIDE = 12_000;

/**
 * Reads an uploaded image. Callers always redraw it into a canvas and re-encode it, which also
 * drops metadata such as the GPS position of a phone photo.
 */
export function readImage(file: File | undefined | null): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    if (!file || !IMAGE_TYPES.includes(file.type)) {
      reject(new ImageError('not-image'));
      return;
    }
    if (file.size > MAX_FILE_BYTES) {
      reject(new ImageError('too-big'));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const im = new Image();
      im.onload = () => {
        const { naturalWidth: w, naturalHeight: h } = im;
        if (!w || !h) reject(new ImageError('decode'));
        else if (w * h > MAX_PIXELS || Math.max(w, h) > MAX_SIDE) reject(new ImageError('too-big'));
        else resolve(im);
      };
      im.onerror = () => reject(new ImageError('decode'));
      im.src = String(reader.result);
    };
    reader.onerror = () => reject(new ImageError('decode'));
    reader.readAsDataURL(file);
  });
}

export function scaled(im: CanvasImageSource & { width: number; height: number }, max: number): HTMLCanvasElement {
  const w = im instanceof HTMLImageElement ? im.naturalWidth : im.width;
  const h = im instanceof HTMLImageElement ? im.naturalHeight : im.height;
  const k = Math.min(1, max / Math.max(w, h));
  const c = mkC(w * k, h * k);
  ctx2d(c).drawImage(im, 0, 0, c.width, c.height);
  return c;
}

export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/**
 * Marks background pixels (1) by flood-filling from the edges of `r` with colours close to the
 * median edge colour. Pixels outside `r` or nearly transparent count as background too.
 * The result is eroded by one pixel to remove the halo around the object.
 */
export function floodBackground(d: Uint8ClampedArray, w: number, h: number, r: Box, tol: number): Uint8Array {
  const bg = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (x < r.x0 || x > r.x1 || y < r.y0 || y > r.y1 || d[i * 4 + 3] < 16) bg[i] = 1;
    }
  const R: number[] = [];
  const G: number[] = [];
  const B: number[] = [];
  const take = (i: number) => {
    if (d[i * 4 + 3] >= 16) {
      R.push(d[i * 4]);
      G.push(d[i * 4 + 1]);
      B.push(d[i * 4 + 2]);
    }
  };
  for (let x = r.x0; x <= r.x1; x++) {
    take(r.y0 * w + x);
    take(r.y1 * w + x);
  }
  for (let y = r.y0; y <= r.y1; y++) {
    take(y * w + r.x0);
    take(y * w + r.x1);
  }
  if (!R.length) return bg;
  const median = (a: number[]) => a.sort((p, q) => p - q)[a.length >> 1];
  const br = median(R);
  const bgc = median(G);
  const bb = median(B);
  const T = (tol * 1.7) ** 2;
  const stack: number[] = [];
  const seed = (i: number) => {
    if (bg[i]) return;
    const j = i * 4;
    const a = d[j] - br;
    const b = d[j + 1] - bgc;
    const c = d[j + 2] - bb;
    if (a * a + b * b + c * c < T) {
      bg[i] = 1;
      stack.push(i);
    }
  };
  for (let x = r.x0; x <= r.x1; x++) {
    seed(r.y0 * w + x);
    seed(r.y1 * w + x);
  }
  for (let y = r.y0; y <= r.y1; y++) {
    seed(y * w + r.x0);
    seed(y * w + r.x1);
  }
  while (stack.length) {
    const i = stack.pop() as number;
    const x = i % w;
    const y = (i / w) | 0;
    if (x > r.x0) seed(i - 1);
    if (x < r.x1) seed(i + 1);
    if (y > r.y0) seed(i - w);
    if (y < r.y1) seed(i + w);
  }
  const out = bg.slice();
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      if (!bg[i] && (bg[i - 1] || bg[i + 1] || bg[i - w] || bg[i + w])) out[i] = 1;
    }
  return out;
}

export function removeBackground(c: HTMLCanvasElement, tol: number): HTMLCanvasElement {
  const g = ctx2d(c, { willReadFrequently: true });
  const id = g.getImageData(0, 0, c.width, c.height);
  const bg = floodBackground(id.data, c.width, c.height, { x0: 0, y0: 0, x1: c.width - 1, y1: c.height - 1 }, tol);
  for (let i = 0; i < bg.length; i++) if (bg[i]) id.data[i * 4 + 3] = 0;
  g.putImageData(id, 0, 0);
  return c;
}

/** Crops transparent margins; returns null if nothing is left. */
export function trim(c: HTMLCanvasElement): HTMLCanvasElement | null {
  const d = ctx2d(c, { willReadFrequently: true }).getImageData(0, 0, c.width, c.height).data;
  let x0 = c.width;
  let y0 = c.height;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < c.height; y++)
    for (let x = 0; x < c.width; x++)
      if (d[(y * c.width + x) * 4 + 3] > 20) {
        x0 = Math.min(x0, x);
        x1 = Math.max(x1, x);
        y0 = Math.min(y0, y);
        y1 = Math.max(y1, y);
      }
  if (x1 < 0) return null;
  const o = mkC(x1 - x0 + 1, y1 - y0 + 1);
  ctx2d(o).drawImage(c, -x0, -y0);
  return o;
}

/** Adds a white sticker border (with a faint grey edge) around the opaque pixels. */
export function dieCut(src: HTMLCanvasElement, pad: number): HTMLCanvasElement {
  const w = src.width + pad * 2;
  const h = src.height + pad * 2;
  const silhouette = (r: number, color: string) => {
    const c = mkC(w, h);
    const g = ctx2d(c);
    for (let a = 0; a < 20; a++) {
      const t = (a / 20) * TAU;
      g.drawImage(src, pad + Math.cos(t) * r, pad + Math.sin(t) * r);
    }
    g.globalCompositeOperation = 'source-in';
    g.fillStyle = color;
    g.fillRect(0, 0, w, h);
    return c;
  };
  const out = mkC(w, h);
  const g = ctx2d(out);
  g.drawImage(silhouette(pad, 'rgba(0,0,0,.18)'), 0, 0);
  g.drawImage(silhouette(pad - 2, '#ffffff'), 0, 0);
  g.drawImage(src, pad, pad);
  return out;
}
