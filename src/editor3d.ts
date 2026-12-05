// Connects the editor to the 3D viewer: builds models from garment outlines,
// renders both sides as textures and forwards hits on the model to the 2D tools.
import type { GarmentId } from './core/types.js';
import { $, ctx2d, darken, join, mkC } from './core/util.js';
import { PRODUCTS } from './garments/catalog.js';
import { pointerDown, pointerMove, pointerUp } from './input.js';
import { objAt, renderTo } from './render.js';
import { def, hooks, isGarment, req, rt, st } from './state.js';
import { parseGLB } from './view3d/gltf.js';
import { inflate, type InflateProfile, type SideMesh } from './view3d/mesh.js';
import { Viewer } from './view3d/viewer.js';

const PROFILES: Record<GarmentId, InflateProfile> = {
  tee: { roundThin: 0.95, roundWide: 0.44, rThin: 70, rWide: 240, maxHalf: 118 },
  hoodie: { roundThin: 0.95, roundWide: 0.46, rThin: 75, rWide: 250, maxHalf: 132 },
  sneaker: {
    roundThin: 0.9,
    roundWide: 0.82,
    rThin: 60,
    rWide: 200,
    maxHalf: 135,
    sole: { y0: 592, y1: 716, half: 138, edge: 24 },
  },
};

const TEX = 1024;
const glCanvas = $<HTMLCanvasElement>('#gl');
const textures = [mkC(TEX, TEX), mkC(TEX, TEX)];
const scratch = mkC(TEX, TEX);
let viewer: Viewer | null | undefined;

export const is3d = (): boolean => st.mode === '3d' && !!viewer && isGarment(st.prod);
export const getViewer = (): Viewer | null => viewer ?? null;

export function ensureViewer(): Viewer | null {
  if (viewer !== undefined) return viewer;
  viewer = Viewer.create(glCanvas, {
    down(hit) {
      if (!hit || !isGarment(st.prod)) return false;
      const side = PRODUCTS[st.prod].sides[hit.side];
      const p = { x: hit.x, y: hit.y };
      if (side !== st.side) {
        if (st.tool === 'select' && !objAt(p, side)) return false;
        st.side = side;
        rt.sel = null;
        rt.dirty3 = true;
        hooks.sync();
      }
      return pointerDown(p);
    },
    move(hit) {
      if (hit && isGarment(st.prod) && PRODUCTS[st.prod].sides[hit.side] === st.side)
        pointerMove({ x: hit.x, y: hit.y });
    },
    up: pointerUp,
    changed: req,
  });
  return viewer;
}

/** Draws one side into its texture. Areas covered only by the other side get that side's colours. */
function drawSideTexture(i: number): void {
  if (!viewer || !isGarment(st.prod)) return;
  const sides = PRODUCTS[st.prod].sides;
  const keep = st.side;
  const c = textures[i];
  const g = ctx2d(c);
  st.side = sides[i];
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.clearRect(0, 0, TEX, TEX);
  if (st.prod !== 'sneaker') {
    const other = def(sides[1 - i]);
    const cols = st.colors[st.prod];
    g.setTransform(TEX / 1000, 0, 0, TEX / 1000, 0, 0);
    other.parts.forEach((q) => {
      g.fillStyle = q.dark ? darken(cols[q.key], q.dark) : cols[q.key];
      g.fill(q.path);
    });
    g.setTransform(1, 0, 0, 1, 0, 0);
  }
  renderTo(g, TEX / 1000, { flat: true, sel: sides[i] === keep && st.tool === 'select' });
  st.side = keep;
  // Bleed the edge colours outwards so texture filtering never samples transparent pixels.
  g.setTransform(1, 0, 0, 1, 0, 0);
  const sg = ctx2d(scratch);
  sg.clearRect(0, 0, TEX, TEX);
  sg.drawImage(c, 0, 0);
  g.globalCompositeOperation = 'destination-over';
  for (const r of [4, 12])
    for (let a = 0; a < 8; a++) g.drawImage(scratch, Math.cos((a * Math.PI) / 4) * r, Math.sin((a * Math.PI) / 4) * r);
  g.globalCompositeOperation = 'source-over';
  viewer.setTexture(i, c);
}

/** Designed models (public/models/*.glb); the generated mesh is the fallback if a file is missing. */
const models = new Map<string, [SideMesh, SideMesh] | 'loading' | 'failed'>();

function loadModel(key: string): void {
  if (models.has(key)) return;
  models.set(key, 'loading');
  fetch(`models/${key}.glb`)
    .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(`HTTP ${r.status}`))))
    .then((buf) => {
      models.set(key, parseGLB(buf));
      rt.dirty3 = true;
      req();
    })
    .catch(() => {
      models.set(key, 'failed');
      req();
    });
}

export function render3d(): void {
  if (!viewer || !isGarment(st.prod)) return;
  const prod = st.prod;
  const sides = PRODUCTS[prod].sides;
  const key = `${prod}-${st.types[prod]}`;
  PRODUCTS[prod].types.forEach((t) => loadModel(`${prod}-${t}`));
  const model = models.get(key);
  if (Array.isArray(model)) viewer.setModel(`glb:${key}`, () => model, prod === 'sneaker');
  else if (model === 'failed')
    viewer.setModel(
      `gen:${key}`,
      () => inflate(join([clipOf(sides[0]), clipOf(sides[1])]), PROFILES[prod]),
      prod === 'sneaker',
    );
  else viewer.clear();
  if (rt.dirty3) {
    drawSideTexture(0);
    drawSideTexture(1);
    rt.dirty3 = false;
  } else drawSideTexture(sides.indexOf(st.side));
  viewer.render();
}

function clipOf(side: string): Path2D {
  const d = def(side);
  return d.photo ? new Path2D() : d.clip;
}

export function resize3d(css: number, px: number): void {
  if (!viewer) return;
  glCanvas.style.width = glCanvas.style.height = `${css}px`;
  viewer.resize(px, px);
}

/** A fresh frame of the 3D view, for export. */
export function snapshot3d(): HTMLCanvasElement {
  rt.dirty3 = true;
  render3d();
  return glCanvas;
}
