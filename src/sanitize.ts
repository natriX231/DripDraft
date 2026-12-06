// Validation of data that comes from outside the running page: saved state in localStorage today,
// shared or server-stored designs later. Everything is treated as untrusted and either cleaned up
// or dropped, so a tampered save can never inject markup or crash the editor.
import type { MySticker, Obj } from './core/types.js';

const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
/** Raster images only: SVG can carry scripts and external references. */
const IMAGE_URL = /^data:image\/(?:png|jpeg|webp|gif);base64,[a-z0-9+/]+=*$/i;
const ID = /^[a-z0-9_-]{1,64}$/i;

export const MAX_TEXT = 500;
export const MAX_OBJECTS = 200;

export const isColor = (s: unknown): s is string => typeof s === 'string' && HEX.test(s);
export const isImageURL = (s: unknown): s is string =>
  typeof s === 'string' && s.length < 12_000_000 && IMAGE_URL.test(s);

const num = (v: unknown, min: number, max: number): number | null =>
  typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? v : null;

/** Returns a clean copy of a design object, or null if it is not valid. */
export function cleanObj(o: unknown, fonts: readonly string[]): Obj | null {
  if (!o || typeof o !== 'object') return null;
  const r = o as Record<string, unknown>;
  const x = num(r.x, -2000, 3000);
  const y = num(r.y, -2000, 3000);
  const s = num(r.s, 0.01, 50);
  const rot = num(r.r, -1000, 1000);
  if (x === null || y === null || s === null || rot === null) return null;
  const base = { x, y, s, r: rot, f: r.f === true };
  switch (r.t) {
    case 'st':
      if (typeof r.k !== 'string' || !ID.test(r.k) || !isColor(r.c)) return null;
      return { ...base, t: 'st', k: r.k, c: r.c };
    case 'tx':
      if (typeof r.txt !== 'string' || !isColor(r.c)) return null;
      return {
        ...base,
        t: 'tx',
        txt: r.txt.slice(0, MAX_TEXT),
        font: typeof r.font === 'string' && fonts.includes(r.font) ? r.font : fonts[0],
        c: r.c,
        ol: r.ol === true,
      };
    case 'im': {
      const w = num(r.w, 1, 8192);
      const h = num(r.h, 1, 8192);
      if (!isImageURL(r.src) || w === null || h === null) return null;
      return { ...base, t: 'im', src: r.src, w, h };
    }
    default:
      return null;
  }
}

export function cleanObjs(list: unknown, fonts: readonly string[]): Obj[] {
  if (!Array.isArray(list)) return [];
  return list
    .slice(0, MAX_OBJECTS)
    .map((o) => cleanObj(o, fonts))
    .filter((o): o is Obj => o !== null);
}

/** Keeps only known part names with valid colours; everything else falls back to the defaults. */
export function cleanColors(saved: unknown, defaults: Record<string, string>): Record<string, string> {
  const out = { ...defaults };
  if (saved && typeof saved === 'object')
    for (const [k, v] of Object.entries(saved)) if (k in defaults && isColor(v)) out[k] = v;
  return out;
}

export function cleanStickers(list: unknown, max = 24): MySticker[] {
  if (!Array.isArray(list)) return [];
  const out: MySticker[] = [];
  for (const m of list.slice(0, max)) {
    if (!m || typeof m !== 'object') continue;
    const r = m as Record<string, unknown>;
    const w = num(r.w, 1, 4096);
    const h = num(r.h, 1, 4096);
    if (typeof r.id === 'string' && ID.test(r.id) && isImageURL(r.src) && w !== null && h !== null)
      out.push({ id: r.id, src: r.src, w, h });
  }
  return out;
}
