import type { Pt } from './util.js';

export type ProductId = 'tee' | 'hoodie' | 'sneaker' | 'photo';
export type GarmentId = Exclude<ProductId, 'photo'>;
export type Tool = 'select' | 'brush' | 'eraser' | 'fill' | 'text' | 'sticker' | 'image';
export type Lang = 'en' | 'ru';
export type Painter = (g: CanvasRenderingContext2D) => void;

export interface PrintArea {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A garment part as declared in a spec: an SVG path, or a ready Path2D. */
export interface PartSpec {
  id: string;
  /** Colour key shared with other parts (left and right sleeve share "sleeves"). */
  ref?: string;
  d?: string;
  path?: Path2D;
  /** Drawn as a darker shade of its colour key (inside of a collar, hood opening). */
  dark?: number;
  /** Not paintable on its own: fills go to the part named by its key. */
  nofill?: boolean;
}

export interface Part {
  id: string;
  key: string;
  path: Path2D;
  dark?: number;
  nofill?: boolean;
}

export interface SideSpec {
  parts: PartSpec[];
  clipD: string[];
  pa?: PrintArea;
  shade: Painter;
  detail: Painter;
  label?: Pt | null;
  mirror?: boolean;
  ctr?: Pt;
}

export interface GarmentDef {
  photo: false;
  parts: Part[];
  clip: Path2D;
  pa?: PrintArea;
  shade: Painter;
  detail: Painter;
  label: Pt | null;
  mirror: boolean;
  ctr: Pt;
}

export interface PhotoDef {
  photo: true;
  parts: Part[];
  ctr: Pt;
  mirror: false;
  pa?: undefined;
}

export type Def = GarmentDef | PhotoDef;

interface ObjBase {
  x: number;
  y: number;
  /** scale */
  s: number;
  /** rotation, radians */
  r: number;
  /** mirrored horizontally */
  f: boolean;
}

export interface StickerObj extends ObjBase {
  t: 'st';
  k: string;
  c: string;
}

export interface TextObj extends ObjBase {
  t: 'tx';
  txt: string;
  font: string;
  c: string;
  ol: boolean;
}

export interface ImageObj extends ObjBase {
  t: 'im';
  src: string;
  w: number;
  h: number;
}

export type Obj = StickerObj | TextObj | ImageObj;

export interface Snapshot {
  c: Record<string, string>;
  o: string;
  p: string | null;
}

export interface View {
  objs: Obj[];
  paint: HTMLCanvasElement;
  paintURL: string | null;
  hist: Snapshot[];
  fut: Snapshot[];
  tok: number;
}

export interface MySticker {
  id: string;
  src: string;
  w: number;
  h: number;
}

export type Drag =
  | { mode: 'brush'; moved: boolean }
  | { mode: 'erase'; last: Pt; mid: Pt; moved: boolean }
  | { mode: 'move'; o: Obj; dx: number; dy: number; moved: boolean }
  | { mode: 'scale' | 'rot'; o: Obj; s0: number; r0: number; a0: number; d0: number; moved: boolean };
