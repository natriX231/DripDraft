// Drawing of garments, designs and selection UI, plus hit-testing in editor units.
import { compositeStroke, strokeLayers } from './brushes.js';
import type { Obj, Part, TextObj } from './core/types.js';
import { DARK, S, TAU, ctx2d, darken, mkC, type Pt } from './core/util.js';
import { t } from './i18n.js';
import { photo, tintLayer } from './photo.js';
import { def, req, rt, st, view, viewKey } from './state.js';
import { drawSticker } from './stickers.js';

export const FONTS: Record<string, number> = {
  Unbounded: 900,
  'Russo One': 400,
  Caveat: 700,
  Pacifico: 400,
  'Press Start 2P': 400,
  'Rubik Mono One': 400,
};

const images = new Map<string, HTMLImageElement>();
export function getImage(src: string): HTMLImageElement {
  let im = images.get(src);
  if (!im) {
    im = new Image();
    im.onload = () => {
      rt.dirty3 = true;
      req();
    };
    im.src = src;
    images.set(src, im);
  }
  return im;
}

export const fontString = (o: TextObj): string => `${FONTS[o.font] ?? 400} 80px "${o.font}", Rubik, sans-serif`;

const measureCtx = ctx2d(mkC(1, 1));
const LINE = 92;

/** Unscaled object size in editor units. */
export function objSize(o: Obj): [number, number] {
  if (o.t === 'st') return [200, 200];
  if (o.t === 'im') return [o.w, o.h];
  measureCtx.font = fontString(o);
  const lines = String(o.txt).split('\n');
  return [Math.max(60, ...lines.map((l) => measureCtx.measureText(l).width)) + 24, lines.length * LINE + 12];
}

export function drawObj(g: CanvasRenderingContext2D, o: Obj): void {
  g.save();
  g.translate(o.x, o.y);
  g.rotate(o.r);
  g.scale(o.f ? -o.s : o.s, o.s);
  if (o.t === 'st') drawSticker(g, o.k, o.c);
  else if (o.t === 'im') {
    const im = getImage(o.src);
    if (im.complete && im.naturalWidth) g.drawImage(im, -o.w / 2, -o.h / 2, o.w, o.h);
  } else {
    g.font = fontString(o);
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    const lines = String(o.txt).split('\n');
    const y0 = (-(lines.length - 1) * LINE) / 2;
    lines.forEach((l, i) => {
      if (o.ol) {
        g.lineJoin = 'round';
        g.lineWidth = 14;
        g.strokeStyle = o.c.toLowerCase() === '#ffffff' ? DARK : '#ffffff';
        g.strokeText(l, 0, y0 + i * LINE);
      }
      g.fillStyle = o.c;
      g.fillText(l, 0, y0 + i * LINE);
    });
  }
  g.restore();
}

const toLocal = (o: Obj, p: Pt): [number, number] => {
  const dx = p.x - o.x;
  const dy = p.y - o.y;
  const c = Math.cos(-o.r);
  const s = Math.sin(-o.r);
  return [dx * c - dy * s, dx * s + dy * c];
};

export function objAt(p: Pt, side?: string): Obj | null {
  const objs = view(side ? viewKey(side) : undefined).objs;
  for (let i = objs.length - 1; i >= 0; i--) {
    const o = objs[i];
    const [w, h] = objSize(o);
    const [lx, ly] = toLocal(o, p);
    if (Math.abs(lx) <= (w * o.s) / 2 + 6 && Math.abs(ly) <= (h * o.s) / 2 + 6) return o;
  }
  return null;
}

function selFrame(o: Obj) {
  const u = S / rt.css;
  const [w, h] = objSize(o);
  return { u, W: (w * o.s) / 2 + 8 * u, H: (h * o.s) / 2 + 8 * u };
}

export type Handle = 'del' | 'scale' | 'rot';

export function handleAt(o: Obj, p: Pt): Handle | null {
  const { u, W, H } = selFrame(o);
  const [lx, ly] = toLocal(o, p);
  const near = (x: number, y: number) => Math.hypot(lx - x, ly - y) < 22 * u;
  if (near(-W, -H)) return 'del';
  if (near(W, H)) return 'scale';
  if (near(0, -H - 28 * u)) return 'rot';
  return null;
}

function drawSelection(g: CanvasRenderingContext2D, o: Obj): void {
  const { u, W, H } = selFrame(o);
  g.save();
  g.translate(o.x, o.y);
  g.rotate(o.r);
  g.lineWidth = 3 * u;
  g.strokeStyle = 'rgba(0,0,0,.45)';
  g.strokeRect(-W, -H, 2 * W, 2 * H);
  g.lineWidth = 1.6 * u;
  g.setLineDash([6 * u, 5 * u]);
  g.strokeStyle = '#fff';
  g.strokeRect(-W, -H, 2 * W, 2 * H);
  g.setLineDash([]);
  g.beginPath();
  g.moveTo(0, -H);
  g.lineTo(0, -H - 28 * u);
  g.stroke();
  const dot = (x: number, y: number, fill: string, stroke: string) => {
    g.beginPath();
    g.arc(x, y, 12 * u, 0, TAU);
    g.fillStyle = fill;
    g.fill();
    g.lineWidth = 2.5 * u;
    g.strokeStyle = stroke;
    g.stroke();
  };
  dot(W, H, '#fff', '#ff2e74');
  g.lineWidth = 2 * u;
  g.strokeStyle = '#ff2e74';
  g.beginPath();
  g.moveTo(W - 5 * u, H - 5 * u);
  g.lineTo(W + 5 * u, H + 5 * u);
  g.stroke();
  dot(0, -H - 28 * u, '#fff', DARK);
  g.lineWidth = 2 * u;
  g.strokeStyle = DARK;
  g.beginPath();
  g.arc(0, -H - 28 * u, 5.5 * u, -0.2 * Math.PI, 1.3 * Math.PI);
  g.stroke();
  dot(-W, -H, '#ff2e74', '#fff');
  g.lineWidth = 2.4 * u;
  g.strokeStyle = '#fff';
  g.beginPath();
  g.moveTo(-W - 4.5 * u, -H - 4.5 * u);
  g.lineTo(-W + 4.5 * u, -H + 4.5 * u);
  g.moveTo(-W + 4.5 * u, -H - 4.5 * u);
  g.lineTo(-W - 4.5 * u, -H + 4.5 * u);
  g.stroke();
  g.restore();
}

export function partAt(p: Pt): Part | null {
  const d = def();
  const x = d.mirror ? S - p.x : p.x;
  for (let i = d.parts.length - 1; i >= 0; i--) {
    const q = d.parts[i];
    if (measureCtx.isPointInPath(q.path, x, p.y)) return q.nofill ? (d.parts.find((r) => r.id === q.key) ?? q) : q;
  }
  return null;
}

/** Where new stickers and images are placed on the current side. */
export function center(): Pt {
  const d = def();
  if (d.photo && photo.fit) return { x: photo.fit.x + photo.fit.w / 2, y: photo.fit.y + photo.fit.h * 0.42 };
  return d.pa ? { x: d.pa.x + d.pa.w / 2, y: d.pa.y + d.pa.h / 2 } : d.ctr;
}

/** Paint layer, the stroke in progress and the objects of the current side. */
export function drawDesign(g: CanvasRenderingContext2D, k: number): void {
  const v = view();
  g.drawImage(v.paint, 0, 0, S, S);
  if (rt.stroke) compositeStroke(g, rt.stroke, strokeLayers, S, S, k);
  v.objs.forEach((o) => drawObj(g, o));
}

function drawLabel(g: CanvasRenderingContext2D, x: number, y: number, text: string): void {
  g.save();
  g.fillStyle = '#ffffff';
  g.strokeStyle = 'rgba(0,0,0,.25)';
  g.lineWidth = 1.5;
  g.beginPath();
  g.roundRect(x - 24, y - 13, 48, 26, 5);
  g.fill();
  g.stroke();
  g.fillStyle = DARK;
  g.font = '700 15px Rubik, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, x, y + 1);
  g.restore();
}

export interface RenderOptions {
  /** editor overlays: print area and selection */
  ui?: boolean;
  /** 3D texture: no drop shadow and no 2D shading, the 3D lighting does that */
  flat?: boolean;
  /** draw the selection even when ui is off */
  sel?: boolean;
}

const layerCache: Record<string, HTMLCanvasElement> = {};
const layer = (name: string, w: number, h: number) => {
  let c = layerCache[name];
  if (!c || c.width !== w || c.height !== h) {
    c = mkC(w, h);
    layerCache[name] = c;
  }
  return c;
};

/** Renders the current side into g; k converts editor units to pixels. */
export function renderTo(g: CanvasRenderingContext2D, k: number, o: RenderOptions = {}): void {
  const d = def();
  if (d.photo) {
    renderPhoto(g, k, o);
    return;
  }
  const cols = st.colors[st.prod];
  const base = () => g.setTransform(k, 0, 0, k, 0, 0);
  const garment = () => (d.mirror ? g.setTransform(-k, 0, 0, k, S * k, 0) : base());

  if (!o.flat) {
    garment();
    g.save();
    g.translate(d.mirror ? -10 : 10, 16);
    g.fillStyle = 'rgba(0,0,0,.3)';
    g.fill(d.clip);
    g.restore();
  }
  garment();
  for (const p of d.parts) {
    g.fillStyle = p.dark ? darken(cols[p.key], p.dark) : cols[p.key];
    g.fill(p.path);
  }
  if (d.label && st.prod !== 'photo') {
    base();
    drawLabel(g, d.mirror ? S - d.label.x : d.label.x, d.label.y, st.sizes[st.prod]);
  }
  garment();
  g.save();
  g.clip(d.clip);
  base();
  drawDesign(g, k);
  if (!o.flat) {
    garment();
    d.shade(g);
  }
  g.restore();

  garment();
  g.save();
  g.lineJoin = 'round';
  g.lineWidth = 2.4;
  g.strokeStyle = o.flat ? 'rgba(0,0,0,.12)' : 'rgba(0,0,0,.34)';
  d.parts.forEach((p) => g.stroke(p.path));
  d.detail(g);
  g.restore();

  base();
  if (o.ui && d.pa && st.showPrint) {
    const u = S / rt.css;
    const a = d.pa;
    g.save();
    g.lineWidth = 1.6 * u;
    g.setLineDash([8 * u, 6 * u]);
    g.strokeStyle = 'rgba(255,46,116,.95)';
    g.strokeRect(a.x, a.y, a.w, a.h);
    g.setLineDash([]);
    g.font = `500 ${13 * u}px Rubik, sans-serif`;
    g.fillStyle = '#ff2e74';
    g.fillText(t('print.area'), a.x, a.y - 7 * u);
    g.restore();
  }
  if ((o.ui || o.sel) && rt.sel) drawSelection(g, rt.sel);
}

function renderPhoto(g: CanvasRenderingContext2D, k: number, o: RenderOptions): void {
  g.setTransform(k, 0, 0, k, 0, 0);
  if (!photo.cut || !photo.mask) return;
  if (st.photo.cut && photo.shadow) g.drawImage(photo.shadow, 0, 0, S, S);
  g.drawImage(photo.cut, 0, 0, S, S);
  const tint = st.colors.photo.tint;
  const tl = tint && tint.toLowerCase() !== '#ffffff' ? tintLayer(tint) : null;
  if (tl) {
    g.save();
    g.globalCompositeOperation = 'multiply';
    g.drawImage(tl, 0, 0, S, S);
    g.restore();
  }
  // The design is masked to the garment and, optionally, multiplied by the photo's luminance.
  const W = g.canvas.width;
  const H = g.canvas.height;
  const suffix = o.ui ? '' : 'x';
  const D = layer(`design${suffix}`, W, H);
  const dg = ctx2d(D);
  dg.setTransform(1, 0, 0, 1, 0, 0);
  dg.globalCompositeOperation = 'source-over';
  dg.clearRect(0, 0, W, H);
  dg.setTransform(k, 0, 0, k, 0, 0);
  drawDesign(dg, k);
  dg.globalCompositeOperation = 'destination-in';
  dg.drawImage(photo.mask, 0, 0, S, S);
  if (st.photo.shade && photo.shade) {
    const E = layer(`alpha${suffix}`, W, H);
    const eg = ctx2d(E);
    eg.setTransform(1, 0, 0, 1, 0, 0);
    eg.clearRect(0, 0, W, H);
    eg.drawImage(D, 0, 0);
    dg.globalCompositeOperation = 'multiply';
    dg.drawImage(photo.shade, 0, 0, S, S);
    dg.globalCompositeOperation = 'destination-in';
    dg.setTransform(1, 0, 0, 1, 0, 0);
    dg.drawImage(E, 0, 0);
  }
  dg.globalCompositeOperation = 'source-over';
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.drawImage(D, 0, 0);
  g.setTransform(k, 0, 0, k, 0, 0);
  if (o.ui && rt.sel) drawSelection(g, rt.sel);
}
