// Editor state, per-side views with undo history, persistence and the sample design.
import { isBrush, type BrushId, type Stroke } from './brushes.js';
import type {
  Def,
  Drag,
  GarmentId,
  Lang,
  MySticker,
  Obj,
  ProductId,
  Snapshot,
  StickerObj,
  TextObj,
  Tool,
  View,
} from './core/types.js';
import { DARK, PS, S, circ, ctx2d, mkC, type Pt } from './core/util.js';
import { GARMENTS, PHOTO_DEF, PRODUCTS, garmentDef } from './garments/catalog.js';
import type { PhotoSettings } from './photo.js';
import { FONTS } from './fonts.js';
import { cleanColors, cleanObjs, isColor, isImageURL } from './sanitize.js';

export const STORAGE_KEY = 'dripdraft-v1';
export const STICKER_KEY = 'dripdraft-stickers';
const LEGACY_KEYS = { state: 'kastomka-v1', stickers: 'kastomka-stickers' };

export interface State {
  mode: '2d' | '3d';
  lang: Lang;
  prod: ProductId;
  side: string;
  tool: Tool;
  brush: BrushId;
  color: string;
  size: number;
  showPrint: boolean;
  colors: Record<ProductId, Record<string, string>>;
  types: Record<GarmentId, string>;
  sizes: Record<GarmentId, string>;
  photo: PhotoSettings;
}

const PRODUCT_IDS = Object.keys(PRODUCTS) as ProductId[];
const defaultColors = () =>
  Object.fromEntries(PRODUCT_IDS.map((p) => [p, { ...PRODUCTS[p].colors }])) as Record<
    ProductId,
    Record<string, string>
  >;

export const st: State = {
  mode: '2d',
  lang: 'en',
  prod: 'tee',
  side: 'front',
  tool: 'select',
  brush: 'round',
  color: '#ff2e74',
  size: 12,
  showPrint: true,
  colors: defaultColors(),
  types: { tee: 'classic', hoodie: 'hoodie', sneaker: 'low' },
  sizes: { tee: 'M', hoodie: 'M', sneaker: '42' },
  photo: { src: null, tol: 40, cut: true, shade: true },
};

/** Transient runtime state shared by the modules. */
export const rt = {
  sel: null as Obj | null,
  drag: null as Drag | null,
  stroke: null as Stroke | null,
  /** CSS size of the square editor canvas, used to size selection handles */
  css: 300,
  /** 3D textures of both sides need redrawing */
  dirty3: true,
  myStickers: [] as MySticker[],
};

/** Callbacks wired by main.ts so that low-level modules never import the UI. */
export const hooks = {
  sync: (): void => undefined,
  frame: (): void => undefined,
  toast: (_key: string): void => undefined,
};

let raf = 0;
export function req(): void {
  if (!raf)
    raf = requestAnimationFrame(() => {
      raf = 0;
      hooks.frame();
    });
}

export const isGarment = (p: ProductId): p is GarmentId => p !== 'photo';

export const views: Record<string, View> = {};
const VALID_VIEWS = new Set(PRODUCT_IDS.flatMap((p) => PRODUCTS[p].sides.map((s) => `${p}-${s}`)));

export const viewKey = (side = st.side): string => `${st.prod}-${side}`;

export function def(side = st.side): Def {
  return isGarment(st.prod) ? garmentDef(st.prod, st.types[st.prod], side) : PHOTO_DEF;
}

function snapshot(v: View, key: string): Snapshot {
  const prod = key.split('-')[0] as ProductId;
  return { c: { ...st.colors[prod] }, o: JSON.stringify(v.objs), p: v.paintURL };
}

export function view(key = viewKey()): View {
  let v = views[key];
  if (!v) {
    v = { objs: [], paint: mkC(S * PS, S * PS), paintURL: null, hist: [], fut: [], tok: 0 };
    views[key] = v;
    v.hist.push(snapshot(v, key));
  }
  return v;
}

export function setPaint(v: View, url: string | null): void {
  const g = ctx2d(v.paint);
  g.clearRect(0, 0, S * PS, S * PS);
  v.paintURL = url;
  const token = ++v.tok;
  if (!url) return;
  const im = new Image();
  im.onload = () => {
    if (token !== v.tok) return;
    g.clearRect(0, 0, S * PS, S * PS);
    g.drawImage(im, 0, 0);
    rt.dirty3 = true;
    req();
  };
  im.src = url;
}

/** Replaces one side's design (objects and paint) and starts its undo history from there. */
export function replaceView(key: string, objs: Obj[], paintURL: string | null): void {
  if (!VALID_VIEWS.has(key)) return;
  const v = view(key);
  v.objs = objs;
  setPaint(v, paintURL);
  v.hist = [snapshot(v, key)];
  v.fut = [];
  rt.dirty3 = true;
}

export function commit(): void {
  rt.dirty3 = true;
  const v = view();
  v.hist.push(snapshot(v, viewKey()));
  if (v.hist.length > 40) v.hist.shift();
  v.fut = [];
  saveSoon();
  hooks.sync();
}

function restore(s: Snapshot): void {
  rt.dirty3 = true;
  const v = view();
  st.colors[st.prod] = { ...s.c };
  v.objs = JSON.parse(s.o) as Obj[];
  rt.sel = null;
  setPaint(v, s.p);
  saveSoon();
  hooks.sync();
  req();
}

export function undo(): void {
  const v = view();
  if (v.hist.length < 2) return;
  v.fut.push(v.hist.pop() as Snapshot);
  restore(v.hist[v.hist.length - 1]);
}

export function redo(): void {
  const v = view();
  const s = v.fut.pop();
  if (!s) return;
  v.hist.push(s);
  restore(s);
}

/* ---------- painting helpers (eraser and the sample design) ---------- */

export function paintSegment(v: View, a: Pt, c: Pt, b: Pt, color: string, size: number, erase = false): void {
  const g = ctx2d(v.paint);
  g.save();
  g.scale(PS, PS);
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.lineWidth = size;
  g.strokeStyle = color;
  g.globalCompositeOperation = erase ? 'destination-out' : 'source-over';
  g.beginPath();
  g.moveTo(a.x, a.y);
  g.quadraticCurveTo(c.x, c.y, b.x, b.y);
  g.stroke();
  g.restore();
}

export function paintDot(v: View, p: Pt, color: string, r: number, erase = false): void {
  const g = ctx2d(v.paint);
  g.save();
  g.scale(PS, PS);
  g.globalCompositeOperation = erase ? 'destination-out' : 'source-over';
  g.fillStyle = color;
  g.fill(circ(p.x, p.y, r));
  g.restore();
}

/* ---------- persistence ---------- */

interface SavedState {
  v: 1;
  mode?: string;
  lang?: string;
  prod?: string;
  side?: string;
  color?: string;
  size?: number;
  brush?: string;
  pa?: boolean;
  colors?: Partial<Record<string, Record<string, string>>>;
  types?: Partial<Record<string, string>>;
  sizes?: Partial<Record<string, string>>;
  photo?: Partial<Record<keyof PhotoSettings, unknown>>;
  views?: Record<string, { o?: unknown; p?: unknown } | null>;
}

export function serialize(): SavedState {
  return {
    v: 1,
    mode: st.mode,
    lang: st.lang,
    prod: st.prod,
    side: st.side,
    color: st.color,
    size: st.size,
    brush: st.brush,
    pa: st.showPrint,
    colors: st.colors,
    types: st.types,
    sizes: st.sizes,
    photo: st.photo,
    views: Object.fromEntries(Object.entries(views).map(([k, v]) => [k, { o: v.objs, p: v.paintURL }])),
  };
}

let saveTimer = 0;
export function saveSoon(): void {
  clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(serialize()));
    } catch {
      hooks.toast('toast.autosaveFull');
    }
  }, 400);
}

const readJSON = (...keys: string[]): unknown => {
  for (const k of keys) {
    try {
      const raw = localStorage.getItem(k);
      if (raw) return JSON.parse(raw);
    } catch {
      /* storage unavailable or corrupt */
    }
  }
  return null;
};

export const readSavedState = (): unknown => readJSON(STORAGE_KEY, LEGACY_KEYS.state);
export const readSavedStickers = (): unknown => readJSON(STICKER_KEY, LEGACY_KEYS.stickers);

const isSaved = (d: unknown): d is SavedState => !!d && typeof d === 'object' && (d as { v?: unknown }).v === 1;

/** Applies saved data; returns false if there is nothing valid to load. */
export function loadState(d: unknown): boolean {
  if (!isSaved(d)) return false;
  for (const p of PRODUCT_IDS) st.colors[p] = cleanColors(d.colors?.[p], PRODUCTS[p].colors);
  for (const p of GARMENTS) {
    const t = d.types?.[p];
    if (t && PRODUCTS[p].types.includes(t)) st.types[p] = t;
    const s = d.sizes?.[p];
    if (s && PRODUCTS[p].sizes.includes(s)) st.sizes[p] = s;
  }
  st.prod = d.prod && (PRODUCT_IDS as string[]).includes(d.prod) ? (d.prod as ProductId) : 'tee';
  st.side = d.side && PRODUCTS[st.prod].sides.includes(d.side) ? d.side : PRODUCTS[st.prod].sides[0];
  st.color = isColor(d.color) ? d.color : st.color;
  st.size = typeof d.size === 'number' && d.size >= 1 && d.size <= 200 ? d.size : st.size;
  st.brush = isBrush(d.brush) ? d.brush : 'round';
  st.showPrint = d.pa !== false;
  st.mode = d.mode === '3d' ? '3d' : '2d';
  if (d.lang === 'en' || d.lang === 'ru') st.lang = d.lang;
  if (d.photo) {
    const p = d.photo;
    st.photo.src = isImageURL(p.src) ? p.src : null;
    if (typeof p.tol === 'number' && p.tol >= 0 && p.tol <= 100) st.photo.tol = p.tol;
    if (typeof p.cut === 'boolean') st.photo.cut = p.cut;
    if (typeof p.shade === 'boolean') st.photo.shade = p.shade;
  }
  for (const [k, x] of Object.entries(d.views ?? {})) {
    if (!VALID_VIEWS.has(k)) continue;
    const v = view(k);
    v.objs = cleanObjs(x?.o, Object.keys(FONTS));
    setPaint(v, isImageURL(x?.p) ? x.p : null);
    v.hist = [snapshot(v, k)];
  }
  return true;
}

/** The design shown on a first visit. */
export function loadSample(): void {
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const sticker = (k: string, c: string, x: number, y: number, sc: number, r = 0): StickerObj => ({
    t: 'st',
    k,
    c,
    x,
    y,
    s: sc,
    r,
    f: false,
  });
  const text = (txt: string, font: string, c: string, x: number, y: number, sc: number, r = 0): TextObj => ({
    t: 'tx',
    txt,
    font,
    c,
    ol: false,
    x,
    y,
    s: sc,
    r,
    f: false,
  });
  const put = (key: string, objs: Obj[], paint?: (v: View) => void) => {
    const v = view(key);
    v.objs = objs;
    if (paint) {
      paint(v);
      v.paintURL = v.paint.toDataURL();
    }
    v.hist = [snapshot(v, key)];
  };
  put(
    'tee-front',
    [
      text('DRIPDRAFT', 'Unbounded', DARK, 500, 345, 0.4),
      sticker('flame', '#ff6a00', 420, 530, 0.72, -0.25),
      sticker('star', '#ffd400', 592, 500, 0.55, 0.3),
      sticker('wow', '#ffd400', 530, 640, 0.64, -0.12),
    ],
    (v) => {
      let a = { x: 362, y: 398 };
      for (let x = 372; x <= 640; x += 10) {
        const b = { x, y: 398 + Math.sin(x / 14) * 9 };
        paintSegment(v, a, a, b, '#ff2e74', 7);
        a = b;
      }
      for (let i = 0; i < 14; i++)
        paintDot(v, { x: 350 + rnd() * 300, y: 450 + rnd() * 250 }, '#ff2e74', 2 + rnd() * 4);
    },
  );
  put('tee-back', [text('hand\nmade', 'Caveat', '#ff2e74', 500, 330, 0.9, -0.08)]);
  put('hoodie-front', [
    text('chill', 'Pacifico', '#ffffff', 490, 440, 0.95, -0.1),
    sticker('smile', '#ffd400', 612, 372, 0.42, 0.2),
  ]);
  put('sneaker-out', [sticker('bolt', '#ffd400', 238, 500, 0.4, 0.2)], (v) => {
    const colors = ['#ff2e74', '#141414', '#ffd400'];
    for (let i = 0; i < 70; i++)
      paintDot(v, { x: 690 + rnd() * 210, y: 470 + rnd() * 120 }, colors[i % 3], 1.5 + rnd() * 6);
  });
}
