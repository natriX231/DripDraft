/** Every garment is drawn in a 1000×1000 box of editor units. */
export const S = 1000;
/** The paint layer is stored at 1.5× the editor units for crisp strokes. */
export const PS = 1.5;
export const TAU = Math.PI * 2;
export const DARK = '#141414';

export interface Pt {
  x: number;
  y: number;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function $<T extends HTMLElement = HTMLElement>(selector: string): T {
  const el = document.querySelector<T>(selector);
  if (!el) throw new Error(`Missing element: ${selector}`);
  return el;
}

export function $$<T extends Element = HTMLElement>(selector: string): T[] {
  return [...document.querySelectorAll<T>(selector)];
}

export function mkC(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}

export function ctx2d(c: HTMLCanvasElement, opts?: CanvasRenderingContext2DSettings): CanvasRenderingContext2D {
  const g = c.getContext('2d', opts);
  if (!g) throw new Error('Canvas 2D is not available');
  return g;
}

export const P = (d: string): Path2D => new Path2D(d);

export function join(paths: Path2D[]): Path2D {
  const out = new Path2D();
  paths.forEach((p) => out.addPath(p));
  return out;
}

/** Mirrors an SVG path string (absolute "x y" pairs only) around the vertical centre line. */
export const mirX = (d: string): string =>
  d.replace(/(-?\d+(?:\.\d+)?) (-?\d+(?:\.\d+)?)/g, (_m, x: string, y: string) => `${S - Number(x)} ${y}`);

export function circ(x: number, y: number, r: number): Path2D {
  const p = new Path2D();
  p.moveTo(x + r, y);
  p.arc(x, y, r, 0, TAU);
  return p;
}

/** Adds a closed ellipse sub-path without a connecting line from the previous point. */
export function ell(p: Path2D, x: number, y: number, rx: number, ry: number, a: number): void {
  p.moveTo(x + rx * Math.cos(a), y + rx * Math.sin(a));
  p.ellipse(x, y, rx, ry, a, 0, TAU);
  p.closePath();
}

export function starP(R: number, r: number, n: number): Path2D {
  const p = new Path2D();
  for (let i = 0; i < n * 2; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / n;
    const q = i % 2 ? r : R;
    if (i) p.lineTo(Math.cos(a) * q, Math.sin(a) * q);
    else p.moveTo(Math.cos(a) * q, Math.sin(a) * q);
  }
  p.closePath();
  return p;
}

/** Darkens a #rrggbb colour by a factor 0..1. */
export function darken(hex: string, a: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgb(${[16, 8, 0].map((b) => Math.round(((n >> b) & 255) * (1 - a))).join(',')})`;
}

export const midP = (a: Pt, b: Pt): Pt => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

export const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

export const isHex = (s: string): boolean => /^#[0-9a-f]{6}$/i.test(s);
