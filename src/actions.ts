// Editor actions shared by the pointer handlers and the panel.
import type { Obj, Tool } from './core/types.js';
import { center } from './render.js';
import { commit, hooks, req, rt, st, view } from './state.js';

export function setTool(tool: Tool): void {
  st.tool = tool;
  if (tool !== 'select') rt.sel = null;
  hooks.sync();
  req();
}

export function addObject(o: Obj): void {
  view().objs.push(o);
  rt.sel = o;
  st.tool = 'select';
  commit();
  req();
}

export function placeImage(src: string, w: number, h: number): void {
  const c = center();
  addObject({ t: 'im', src, w, h, x: c.x, y: c.y, s: Math.min(1, 240 / Math.max(w, h)), r: 0, f: false });
}

export function removeSelected(): void {
  const sel = rt.sel;
  if (!sel) return;
  const v = view();
  v.objs = v.objs.filter((o) => o !== sel);
  rt.sel = null;
  commit();
  req();
}

/** Sets the active colour; a selected sticker or text takes it too. */
export function setColor(color: string, final: boolean): void {
  st.color = color;
  const sel = rt.sel;
  if (sel && sel.t !== 'im') {
    sel.c = color;
    rt.dirty3 = true;
    if (final) commit();
  }
  hooks.sync();
  req();
}

export function moveLayer(dir: 1 | -1): void {
  const sel = rt.sel;
  if (!sel) return;
  const objs = view().objs;
  const i = objs.indexOf(sel);
  const j = i + dir;
  if (j < 0 || j >= objs.length) return;
  [objs[i], objs[j]] = [objs[j], objs[i]];
  commit();
  req();
}
