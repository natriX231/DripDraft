// Brush engine. A stroke is drawn into temporary layers (base + top) and merged into the paint
// layer when it ends, so semi-transparent and glowing brushes stay even where a stroke overlaps itself.
import { PS, S, TAU, circ, ctx2d, mkC, midP, starP, type Pt } from './core/util.js';

export type BrushId = 'round' | 'marker' | 'spray' | 'neon' | 'calli' | 'stitch' | 'rainbow' | 'drip' | 'confetti';

export interface Stroke {
  brush: BrushId;
  color: string;
  size: number;
  last: Pt;
  mid: Pt;
  /** walk position, for brushes that stamp at fixed spacing */
  wp: Pt;
  /** previous stamp point */
  np: Pt;
  acc: number;
  ph: number;
  dist: number;
}

export interface Layers {
  b: CanvasRenderingContext2D;
  t: CanvasRenderingContext2D;
}

interface Brush {
  alpha?: number;
  glow?: number;
  start?(L: Layers, s: Stroke, p: Pt): void;
  seg(L: Layers, s: Stroke, p: Pt): void;
}

type G = CanvasRenderingContext2D;
const CONFETTI = ['#ff2e74', '#ffd400', '#16b8f3', '#36d17a', '#7b5cff', '#ff6a00'];

const fillDot = (g: G, p: Pt, r: number, c: string) => {
  g.fillStyle = c;
  g.fill(circ(p.x, p.y, r));
};

const quad = (g: G, s: Stroke, p: Pt, w: number, c: string) => {
  const m = midP(s.last, p);
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.lineWidth = w;
  g.strokeStyle = c;
  g.beginPath();
  g.moveTo(s.mid.x, s.mid.y);
  g.quadraticCurveTo(s.last.x, s.last.y, m.x, m.y);
  g.stroke();
};

const line = (g: G, a: Pt, b: Pt, w: number, c: string) => {
  g.lineCap = 'round';
  g.lineWidth = w;
  g.strokeStyle = c;
  g.beginPath();
  g.moveTo(a.x, a.y);
  g.lineTo(b.x, b.y);
  g.stroke();
};

/** Calls fn at fixed spacing along the path, carrying the remainder between segments. */
function walk(s: Stroke, p: Pt, step: number, fn: (q: Pt) => void): void {
  const a = s.wp;
  const dx = p.x - a.x;
  const dy = p.y - a.y;
  const len = Math.hypot(dx, dy);
  if (!len) return;
  let t = step - s.acc;
  while (t <= len) {
    fn({ x: a.x + (dx * t) / len, y: a.y + (dy * t) / len });
    t += step;
  }
  s.acc = len - (t - step);
  s.wp = p;
}

/** Flat nib swept from a to b: calligraphy and marker. */
const nib = (g: G, a: Pt, b: Pt, w: number, ang: number, c: string) => {
  const nx = (Math.cos(ang) * w) / 2;
  const ny = (Math.sin(ang) * w) / 2;
  g.fillStyle = c;
  g.strokeStyle = c;
  g.lineWidth = 1.2;
  g.beginPath();
  g.moveTo(a.x + nx, a.y + ny);
  g.lineTo(b.x + nx, b.y + ny);
  g.lineTo(b.x - nx, b.y - ny);
  g.lineTo(a.x - nx, a.y - ny);
  g.closePath();
  g.fill();
  g.stroke();
};

const spray = (g: G, q: Pt, s: Stroke) => {
  const R = s.size * 1.3;
  const n = Math.round(6 + s.size * 0.7);
  g.fillStyle = s.color;
  for (let i = 0; i < n; i++) {
    const a = Math.random() * TAU;
    const r = R * Math.sqrt(Math.random());
    g.globalAlpha = 0.5 + Math.random() * 0.5;
    g.beginPath();
    g.arc(q.x + Math.cos(a) * r, q.y + Math.sin(a) * r, 0.5 + Math.random() * (s.size * 0.05 + 0.7), 0, TAU);
    g.fill();
  }
  g.globalAlpha = 1;
};

const drip = (g: G, q: Pt, s: Stroke) => {
  const len = s.size * (1.5 + Math.random() * 5);
  const w = s.size * (0.35 + Math.random() * 0.2);
  line(g, q, { x: q.x, y: q.y + len }, w * 0.7, s.color);
  fillDot(g, { x: q.x, y: q.y + len }, w * 0.55, s.color);
};

const confetti = (g: G, q: Pt, s: Stroke) => {
  const z = s.size * (0.5 + Math.random() * 0.7) + 3;
  const r = Math.random();
  g.save();
  g.translate(q.x + (Math.random() - 0.5) * s.size, q.y + (Math.random() - 0.5) * s.size);
  g.rotate(Math.random() * TAU);
  g.fillStyle = CONFETTI[Math.floor(Math.random() * CONFETTI.length)];
  if (r < 0.33) g.fill(starP(z, z * 0.45, 5));
  else if (r < 0.66) g.fill(circ(0, 0, z * 0.6));
  else g.fillRect(-z * 0.6, -z * 0.25, z * 1.2, z * 0.5);
  g.restore();
};

const rainbow = (s: Stroke) => `hsl(${Math.round(s.dist * 0.9) % 360} 90% 55%)`;

export const BRUSHES: Record<BrushId, Brush> = {
  round: { seg: (L, s, p) => quad(L.b, s, p, s.size, s.color) },
  marker: {
    alpha: 0.55,
    start: (L, s, p) => nib(L.b, p, p, s.size * 1.3, -0.5, s.color),
    seg: (L, s, p) =>
      walk(s, p, 1.5, (q) => {
        nib(L.b, s.np, q, s.size * 1.3, -0.5, s.color);
        s.np = q;
      }),
  },
  spray: {
    start: (L, s, p) => spray(L.b, p, s),
    seg: (L, s, p) => walk(s, p, 3, (q) => spray(L.b, q, s)),
  },
  neon: {
    glow: 1.4,
    start: (L, s, p) => {
      fillDot(L.b, p, s.size / 2, s.color);
      fillDot(L.t, p, Math.max(0.8, s.size * 0.16), '#fff');
    },
    seg: (L, s, p) => {
      quad(L.b, s, p, s.size, s.color);
      quad(L.t, s, p, Math.max(1.5, s.size * 0.32), '#ffffff');
    },
  },
  calli: {
    start: (L, s, p) => nib(L.b, p, p, s.size, -0.78, s.color),
    seg: (L, s, p) =>
      walk(s, p, 1, (q) => {
        nib(L.b, s.np, q, s.size, -0.78, s.color);
        s.np = q;
      }),
  },
  stitch: {
    start: () => undefined,
    seg: (L, s, p) => {
      const period = s.size * 1.6 + 8;
      const on = period * 0.6;
      walk(s, p, 1, (q) => {
        s.ph = (s.ph + 1) % period;
        if (s.ph < on) line(L.b, s.np, q, Math.max(2.5, s.size * 0.45), s.color);
        s.np = q;
      });
    },
  },
  rainbow: {
    start: (L, s, p) => fillDot(L.b, p, s.size / 2, rainbow(s)),
    seg: (L, s, p) => quad(L.b, s, p, s.size, rainbow(s)),
  },
  drip: {
    seg: (L, s, p) => {
      quad(L.b, s, p, s.size, s.color);
      walk(s, p, 6, (q) => {
        if (Math.random() < 0.08) drip(L.b, q, s);
      });
    },
  },
  confetti: {
    start: (L, s, p) => confetti(L.b, p, s),
    seg: (L, s, p) => walk(s, p, s.size * 1.5 + 8, (q) => confetti(L.b, q, s)),
  },
};

export const BRUSH_IDS = Object.keys(BRUSHES) as BrushId[];
export const isBrush = (id: unknown): id is BrushId => typeof id === 'string' && id in BRUSHES;

export const newStroke = (brush: BrushId, p: Pt, color: string, size: number): Stroke => ({
  brush,
  color,
  size,
  last: p,
  mid: p,
  wp: p,
  np: p,
  acc: 0,
  ph: 0,
  dist: 0,
});

export function startStroke(L: Layers, s: Stroke, p: Pt): void {
  const b = BRUSHES[s.brush];
  if (b.start) b.start(L, s, p);
  else fillDot(L.b, p, s.size / 2, s.color);
}

export function stepStroke(L: Layers, s: Stroke, p: Pt): void {
  BRUSHES[s.brush].seg(L, s, p);
  s.dist += Math.hypot(p.x - s.last.x, p.y - s.last.y);
  s.mid = midP(s.last, p);
  s.last = p;
}

export const endStroke = (L: Layers, s: Stroke): void => BRUSHES[s.brush].seg(L, s, s.last);

/** Composites the stroke layers onto g with the brush's opacity and glow. blurScale converts units to pixels. */
export function compositeStroke(g: G, s: Stroke, L: Layers, w: number, h: number, blurScale: number): void {
  const b = BRUSHES[s.brush];
  g.save();
  g.globalAlpha = b.alpha ?? 1;
  if (b.glow) {
    g.shadowColor = s.color;
    g.shadowBlur = s.size * b.glow * blurScale;
  }
  g.drawImage(L.b.canvas, 0, 0, w, h);
  g.restore();
  g.drawImage(L.t.canvas, 0, 0, w, h);
}

/** The live stroke layers, at paint resolution. */
export const strokeLayers: Layers = {
  b: ctx2d(mkC(S * PS, S * PS)),
  t: ctx2d(mkC(S * PS, S * PS)),
};

export function clearStrokeLayers(): void {
  for (const g of [strokeLayers.b, strokeLayers.t]) {
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalAlpha = 1;
    g.clearRect(0, 0, S * PS, S * PS);
    g.setTransform(PS, 0, 0, PS, 0, 0);
  }
}
clearStrokeLayers();

/** Small preview of a brush on a wavy line, as a data URL. */
export function brushThumb(id: BrushId): string {
  const W = 150;
  const H = 54;
  const c = mkC(W, H);
  const g = ctx2d(c);
  const T: Layers = { b: ctx2d(mkC(W, H)), t: ctx2d(mkC(W, H)) };
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, W, H);
  const pts: Pt[] = [];
  for (let x = 16; x <= 134; x += 3) pts.push({ x, y: 25 + Math.sin(x / 15) * 10 });
  const s = newStroke(id, pts[0], '#ff2e74', 8);
  startStroke(T, s, pts[0]);
  pts.slice(1).forEach((p) => stepStroke(T, s, p));
  endStroke(T, s);
  compositeStroke(g, s, T, W, H, 1);
  return c.toDataURL();
}
