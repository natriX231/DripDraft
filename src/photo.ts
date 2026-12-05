// "My photo" mode: the user's own garment photo becomes the canvas.
// The background is cut out, and a luminance map lets fabric folds show through the design.
import { PS, S, ctx2d, mkC, type Pt, type Rect } from './core/util.js';
import { floodBackground } from './imaging.js';

export interface PhotoSettings {
  src: string | null;
  tol: number;
  cut: boolean;
  shade: boolean;
}

const N = 500; // analysis resolution

interface PhotoLayers {
  img: HTMLImageElement | null;
  fit: Rect | null;
  bg: Uint8Array | null;
  mask: HTMLCanvasElement | null;
  shade: HTMLCanvasElement | null;
  cut: HTMLCanvasElement | null;
  shadow: HTMLCanvasElement | null;
  tint: HTMLCanvasElement | null;
  tintKey: string | null;
}

export const photo: PhotoLayers = {
  img: null,
  fit: null,
  bg: null,
  mask: null,
  shade: null,
  cut: null,
  shadow: null,
  tint: null,
  tintKey: null,
};

export const photoReady = (): boolean => !!photo.cut;

export function loadPhoto(settings: PhotoSettings): Promise<void> {
  photo.cut = null;
  if (!settings.src) return Promise.resolve();
  return new Promise((resolve) => {
    const im = new Image();
    im.onload = () => {
      photo.img = im;
      buildPhoto(settings);
      resolve();
    };
    im.onerror = () => resolve();
    im.src = settings.src as string;
  });
}

export function buildPhoto(settings: PhotoSettings): void {
  const im = photo.img;
  if (!im) return;
  const k = Math.min(900 / im.width, 900 / im.height);
  const w = im.width * k;
  const h = im.height * k;
  const fit: Rect = { x: (S - w) / 2, y: (S - h) / 2, w, h };
  const f = N / S;
  photo.fit = fit;

  const a = mkC(N, N);
  const ag = ctx2d(a, { willReadFrequently: true });
  ag.drawImage(im, fit.x * f, fit.y * f, w * f, h * f);
  const d = ag.getImageData(0, 0, N, N).data;
  const r = {
    x0: Math.ceil(fit.x * f),
    y0: Math.ceil(fit.y * f),
    x1: Math.floor((fit.x + w) * f) - 1,
    y1: Math.floor((fit.y + h) * f) - 1,
  };

  let bg: Uint8Array;
  if (settings.cut) bg = floodBackground(d, N, N, r, settings.tol);
  else {
    bg = new Uint8Array(N * N);
    for (let y = 0; y < N; y++)
      for (let x = 0; x < N; x++) {
        const i = y * N + x;
        if (x < r.x0 || x > r.x1 || y < r.y0 || y > r.y1 || d[i * 4 + 3] < 16) bg[i] = 1;
      }
  }
  photo.bg = bg;

  // 90th percentile of luminance becomes "white" in the shade map.
  const hist = new Uint32Array(256);
  let count = 0;
  for (let i = 0; i < N * N; i++)
    if (!bg[i]) {
      hist[(d[i * 4] * 0.299 + d[i * 4 + 1] * 0.587 + d[i * 4 + 2] * 0.114) | 0]++;
      count++;
    }
  let acc = 0;
  let ref = 255;
  for (let v = 0; v < 256; v++) {
    acc += hist[v];
    if (acc >= count * 0.9) {
      ref = v;
      break;
    }
  }
  ref = Math.max(48, ref);

  const maskData = ag.createImageData(N, N);
  const shadeData = ag.createImageData(N, N);
  for (let i = 0; i < N * N; i++) {
    if (bg[i]) continue;
    const j = i * 4;
    maskData.data[j] = maskData.data[j + 1] = maskData.data[j + 2] = maskData.data[j + 3] = 255;
    const lum = d[j] * 0.299 + d[j + 1] * 0.587 + d[j + 2] * 0.114;
    const v = Math.round(Math.min(1, lum / ref) ** 0.85 * 255);
    shadeData.data[j] = shadeData.data[j + 1] = shadeData.data[j + 2] = v;
    shadeData.data[j + 3] = 255;
  }
  const upscale = (img: ImageData) => {
    const small = mkC(N, N);
    ctx2d(small).putImageData(img, 0, 0);
    const c = mkC(S * PS, S * PS);
    const g = ctx2d(c);
    g.imageSmoothingQuality = 'high';
    g.drawImage(small, 0, 0, S * PS, S * PS);
    return c;
  };
  photo.mask = upscale(maskData);
  photo.shade = upscale(shadeData);

  const cut = mkC(S * PS, S * PS);
  const cg = ctx2d(cut);
  cg.drawImage(im, fit.x * PS, fit.y * PS, w * PS, h * PS);
  cg.globalCompositeOperation = 'destination-in';
  cg.drawImage(photo.mask, 0, 0);
  photo.cut = cut;

  // Soft drop shadow: draw the mask off-canvas and keep only its shadow.
  const shadow = mkC(S * PS, S * PS);
  const sg = ctx2d(shadow);
  sg.shadowColor = 'rgba(0,0,0,.4)';
  sg.shadowBlur = 22;
  sg.shadowOffsetX = S * PS + 10;
  sg.shadowOffsetY = 16;
  sg.drawImage(photo.mask, -S * PS, 0);
  photo.shadow = shadow;
  photo.tintKey = null;
}

export function inPhoto(p: Pt): boolean {
  if (!photo.bg) return false;
  const x = ((p.x * N) / S) | 0;
  const y = ((p.y * N) / S) | 0;
  return x >= 0 && y >= 0 && x < N && y < N && !photo.bg[y * N + x];
}

/** The garment area filled with a colour, for multiply recolouring. */
export function tintLayer(color: string): HTMLCanvasElement | null {
  if (!photo.mask) return null;
  if (photo.tint && photo.tintKey === color) return photo.tint;
  const c = photo.tint ?? mkC(S * PS, S * PS);
  const g = ctx2d(c);
  g.globalCompositeOperation = 'source-over';
  g.clearRect(0, 0, c.width, c.height);
  g.fillStyle = color;
  g.fillRect(0, 0, c.width, c.height);
  g.globalCompositeOperation = 'destination-in';
  g.drawImage(photo.mask, 0, 0);
  photo.tint = c;
  photo.tintKey = color;
  return c;
}
