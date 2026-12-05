// Small painting helpers shared by the garment specs (shading, folds, seams, ribbing).
import { P, S } from '../core/util.js';

export function radial(g: CanvasRenderingContext2D, x: number, y: number, r: number, a: number, rgb = '0,0,0'): void {
  const gr = g.createRadialGradient(x, y, 0, x, y, r);
  gr.addColorStop(0, `rgba(${rgb},${a})`);
  gr.addColorStop(1, `rgba(${rgb},0)`);
  g.fillStyle = gr;
  g.fillRect(x - r, y - r, 2 * r, 2 * r);
}

/** Soft fabric folds: the same curve stroked several times with decreasing width. */
export function folds(g: CanvasRenderingContext2D, list: string[]): void {
  g.lineCap = 'round';
  for (const w of [64, 46, 30, 16]) {
    g.lineWidth = w;
    g.strokeStyle = 'rgba(0,0,0,.016)';
    list.forEach((d) => g.stroke(P(d)));
  }
}

/** Vertical light falloff: white at y0, the given colour at y1 (used with multiply). */
export function vgrad(g: CanvasRenderingContext2D, y0: number, y1: number, color: string): void {
  const gr = g.createLinearGradient(0, y0, 0, y1);
  gr.addColorStop(0, '#fff');
  gr.addColorStop(1, color);
  g.fillStyle = gr;
  g.fillRect(0, 0, S, S);
}

export function dashed(g: CanvasRenderingContext2D, list: string[], a = 0.28): void {
  g.save();
  g.setLineDash([7, 6]);
  g.lineWidth = 2;
  g.strokeStyle = `rgba(0,0,0,${a})`;
  list.forEach((d) => g.stroke(P(d)));
  g.restore();
}

export function ribs(g: CanvasRenderingContext2D, x0: number, x1: number, y0: number, y1: number): void {
  g.save();
  g.lineWidth = 2;
  g.strokeStyle = 'rgba(0,0,0,.12)';
  for (let x = x0; x <= x1; x += 13) {
    g.beginPath();
    g.moveTo(x, y0);
    g.lineTo(x, y1);
    g.stroke();
  }
  g.restore();
}

export function ribsIn(g: CanvasRenderingContext2D, d: string, x0: number, x1: number, y0: number, y1: number): void {
  g.save();
  g.clip(P(d));
  ribs(g, x0, x1, y0, y1);
  g.restore();
}
