// Entry point: wires the modules together, restores the saved design and starts rendering.
import { $, ctx2d } from './core/util.js';
import { ensureViewer, is3d, render3d, resize3d } from './editor3d.js';
import { bindExport, downloads } from './exporter.js';
import { bindCanvas } from './input.js';
import { loadPhoto } from './photo.js';
import { FONTS, renderTo } from './render.js';
import { cleanStickers } from './sanitize.js';
import { hooks, loadSample, loadState, readSavedState, readSavedStickers, req, rt, serialize, st } from './state.js';
import { applyLanguage, bindUI, buildStickerThumbs, renderMyStickers, syncUI, toast } from './ui.js';
import { startCloud } from './cloud/ui.js';

declare global {
  interface Window {
    /** Present when the page runs as an artifact inside Claude. */
    claude?: {
      use?: (name: string) => Promise<unknown> | undefined;
      hot?: {
        snapshot?: (fn: () => unknown) => void;
        ready?: (fn: (data: unknown) => void) => void;
        data?: unknown;
      };
    };
  }
}

const cv = $<HTMLCanvasElement>('#cv');
const ctx = ctx2d(cv);
const stage = $('#stage');

function frame(): void {
  if (is3d()) {
    render3d();
    return;
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, cv.width, cv.height);
  renderTo(ctx, cv.width / 1000, { ui: true });
}

function fit(): void {
  const r = stage.getBoundingClientRect();
  const size = Math.max(220, Math.floor(Math.min(r.width, r.height) - 28));
  const px = Math.round(size * Math.min(2, window.devicePixelRatio || 1));
  rt.css = size;
  cv.style.width = cv.style.height = `${size}px`;
  cv.width = cv.height = px;
  resize3d(size, px);
  frame();
}

hooks.frame = frame;
hooks.sync = syncUI;
hooks.toast = toast;

function setupDownloads(): void {
  const use = window.claude?.use;
  if (use) {
    void use('downloads')
      ?.then((api) => (downloads.api = (api as typeof downloads.api) ?? null))
      .catch(() => undefined);
  } else if (window.top === window) {
    downloads.api = {
      save: ({ filename, data }) => {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(data);
        a.download = filename;
        document.body.append(a);
        a.click();
        setTimeout(() => {
          URL.revokeObjectURL(a.href);
          a.remove();
        }, 1500);
        return Promise.resolve();
      },
    };
  }
}

function start(data: unknown): void {
  if (!loadState(data) && !loadState(readSavedState())) loadSample();
  const stickers = readSavedStickers();
  rt.myStickers = cleanStickers(stickers);
  if (st.mode === '3d' && !ensureViewer()) st.mode = '2d';
  bindUI(fit);
  bindCanvas(cv);
  bindExport(toast);
  applyLanguage(st.lang);
  renderMyStickers();
  if (st.photo.src)
    void loadPhoto(st.photo).then(() => {
      syncUI();
      req();
    });
  new ResizeObserver(fit).observe(stage);
  fit();
  void startCloud(toast);
  Promise.all(Object.entries(FONTS).map(([name, w]) => document.fonts.load(`${w} 80px "${name}"`, 'WOW Abc Ыж')))
    .then(() => {
      buildStickerThumbs();
      rt.dirty3 = true;
      req();
    })
    .catch(() => undefined);
}

setupDownloads();
const hot = window.claude?.hot;
hot?.snapshot?.(() => serialize());
if (hot?.ready) hot.ready(start);
else start(hot?.data ?? null);
