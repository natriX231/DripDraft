// Pointer handling in editor units. The 2D canvas and the 3D viewer both feed these functions.
import { addObject, removeSelected } from './actions.js';
import {
  clearStrokeLayers,
  compositeStroke,
  endStroke,
  newStroke,
  startStroke,
  stepStroke,
  strokeLayers,
} from './brushes.js';
import { PS, S, ctx2d, midP, type Pt } from './core/util.js';
import { t } from './i18n.js';
import { inPhoto, photoReady } from './photo.js';
import { handleAt, objAt, partAt } from './render.js';
import { commit, def, hooks, paintDot, paintSegment, req, rt, st, view } from './state.js';

/** Returns true if the press was used (painting, filling, grabbing an object). */
export function pointerDown(p: Pt): boolean {
  const v = view();
  switch (st.tool) {
    case 'brush':
      clearStrokeLayers();
      rt.stroke = newStroke(st.brush, p, st.color, st.size);
      startStroke(strokeLayers, rt.stroke, p);
      rt.drag = { mode: 'brush', moved: false };
      req();
      return true;
    case 'eraser':
      rt.drag = { mode: 'erase', last: p, mid: p, moved: false };
      paintDot(v, p, '#000', st.size / 2, true);
      req();
      return true;
    case 'fill': {
      if (def().photo) {
        if (inPhoto(p)) {
          st.colors.photo.tint = st.color;
          commit();
          req();
        }
        return true;
      }
      const part = partAt(p);
      if (part) {
        st.colors[st.prod][part.key] = st.color;
        commit();
        req();
      }
      return true;
    }
    case 'text': {
      addObject({
        t: 'tx',
        txt: t('text.default'),
        font: 'Unbounded',
        c: st.color,
        ol: false,
        x: p.x,
        y: p.y,
        s: 0.5,
        r: 0,
        f: false,
      });
      // Focus after the browser finishes handling the click on the canvas, which would blur the field.
      setTimeout(() => {
        const input = document.querySelector<HTMLTextAreaElement>('#txt');
        input?.focus({ preventScroll: true });
        input?.select();
      }, 0);
      return true;
    }
    default:
      break;
  }
  const sel = rt.sel;
  if (sel) {
    const h = handleAt(sel, p);
    if (h === 'del') {
      removeSelected();
      return true;
    }
    if (h) {
      rt.drag = {
        mode: h,
        o: sel,
        s0: sel.s,
        r0: sel.r,
        a0: Math.atan2(p.y - sel.y, p.x - sel.x),
        d0: Math.max(1, Math.hypot(p.x - sel.x, p.y - sel.y)),
        moved: false,
      };
      return true;
    }
  }
  const o = objAt(p);
  rt.sel = o;
  if (o) rt.drag = { mode: 'move', o, dx: p.x - o.x, dy: p.y - o.y, moved: false };
  hooks.sync();
  req();
  return !!o;
}

export function pointerMove(p: Pt): void {
  const d = rt.drag;
  if (!d) return;
  if (d.mode === 'brush' && rt.stroke) stepStroke(strokeLayers, rt.stroke, p);
  else if (d.mode === 'erase') {
    const m = midP(d.last, p);
    paintSegment(view(), d.mid, d.last, m, '#000', st.size, true);
    d.mid = m;
    d.last = p;
  } else if (d.mode === 'move') {
    d.o.x = p.x - d.dx;
    d.o.y = p.y - d.dy;
  } else if (d.mode === 'scale') {
    d.o.s = Math.min(10, Math.max(0.05, (d.s0 * Math.hypot(p.x - d.o.x, p.y - d.o.y)) / d.d0));
  } else if (d.mode === 'rot') {
    let r = d.r0 + Math.atan2(p.y - d.o.y, p.x - d.o.x) - d.a0;
    const snap = Math.round(r / (Math.PI / 12)) * (Math.PI / 12);
    if (Math.abs(r - snap) < 0.05) r = snap;
    d.o.r = r;
  }
  d.moved = true;
  req();
}

export function pointerUp(): void {
  const d = rt.drag;
  if (!d) return;
  rt.drag = null;
  const v = view();
  if (d.mode === 'brush' && rt.stroke) {
    endStroke(strokeLayers, rt.stroke);
    const g = ctx2d(v.paint);
    g.save();
    g.setTransform(1, 0, 0, 1, 0, 0);
    compositeStroke(g, rt.stroke, strokeLayers, S * PS, S * PS, PS);
    g.restore();
    rt.stroke = null;
    clearStrokeLayers();
    v.paintURL = v.paint.toDataURL();
    commit();
    req();
  } else if (d.mode === 'erase') {
    paintSegment(v, d.mid, d.last, d.last, '#000', st.size, true);
    v.paintURL = v.paint.toDataURL();
    commit();
    req();
  } else if (d.moved) commit();
}

export function bindCanvas(cv: HTMLCanvasElement): void {
  const toEditor = (e: PointerEvent): Pt => {
    const r = cv.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * S, y: ((e.clientY - r.top) / r.height) * S };
  };
  cv.addEventListener('pointerdown', (e) => {
    if (st.prod === 'photo' && !photoReady()) return;
    cv.setPointerCapture(e.pointerId);
    pointerDown(toEditor(e));
  });
  cv.addEventListener('pointermove', (e) => {
    if (rt.drag) pointerMove(toEditor(e));
  });
  cv.addEventListener('pointerup', pointerUp);
  cv.addEventListener('pointercancel', pointerUp);
}
