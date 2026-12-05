// Export dialog: a social image (2D or 3D view) and a print-ready file of the print area.
import { $, $$, ctx2d, mkC } from './core/util.js';
import { is3d, snapshot3d } from './editor3d.js';
import { t } from './i18n.js';
import { drawDesign, renderTo } from './render.js';
import { def, isGarment, rt, st } from './state.js';

export interface DownloadApi {
  save(req: { filename: string; data: Blob }): Promise<unknown>;
}

/** Set by main.ts: Claude's downloads capability, or a plain link download on a normal website. */
export const downloads: { api: DownloadApi | null } = { api: null };

type Mode = 'pic' | 'print';
let mode: Mode = 'pic';
let blob: Blob | null = null;
let toast: (key: string) => void = () => undefined;

export function itemName(): string {
  if (!isGarment(st.prod)) return t('prod.photo');
  const size = st.sizes[st.prod] + (st.prod === 'sneaker' ? ' EU' : '');
  return t('item.full', { prod: t(`prod.${st.prod}`), type: t(`type.${st.prod}.${st.types[st.prod]}`), size });
}

function build(): void {
  const d = def();
  const note = $('#expNote');
  let c: HTMLCanvasElement;
  blob = null;
  if (mode === 'print' && d.pa) {
    const a = d.pa;
    const k = 2400 / Math.max(a.w, a.h);
    c = mkC(a.w * k, a.h * k);
    const g = ctx2d(c);
    g.setTransform(k, 0, 0, k, -a.x * k, -a.y * k);
    g.beginPath();
    g.rect(a.x, a.y, a.w, a.h);
    g.clip();
    drawDesign(g, k);
    note.textContent = t('exp.notePrint', { w: c.width, h: c.height, item: itemName() });
  } else {
    c = mkC(1600, 1600);
    const g = ctx2d(c);
    if ($<HTMLInputElement>('#expBg').checked) {
      g.fillStyle = '#1f4f6e';
      g.fillRect(0, 0, 1600, 1600);
      g.strokeStyle = 'rgba(255,255,255,.12)';
      g.lineWidth = 2;
      for (let i = 160; i < 1600; i += 160) {
        g.beginPath();
        g.moveTo(i, 0);
        g.lineTo(i, 1600);
        g.moveTo(0, i);
        g.lineTo(1600, i);
        g.stroke();
      }
    }
    if (is3d()) g.drawImage(snapshot3d(), 0, 0, 1600, 1600);
    else renderTo(g, 1.6);
    note.textContent = d.pa ? t('exp.notePic') : st.prod === 'photo' ? t('exp.notePhoto') : t('exp.noteSneaker');
  }
  if (!downloads.api) note.textContent += t('exp.saveHint');
  $<HTMLImageElement>('#expImg').src = c.toDataURL('image/png');
  c.toBlob((b) => (blob = b), 'image/png');
  $$('#expMode button').forEach((b) => b.classList.toggle('on', b.dataset.m === mode));
  $('#expMode').hidden = !d.pa;
  $('#bgBox').hidden = mode === 'print';
  $('#dl').hidden = !downloads.api;
}

export function openExport(): void {
  rt.sel = null;
  mode = 'pic';
  build();
  $('#mExp').hidden = false;
}

export function bindExport(showToast: (key: string) => void): void {
  toast = showToast;
  $('#expMode').addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
    if (!b) return;
    mode = b.dataset.m === 'print' ? 'print' : 'pic';
    build();
  });
  $('#expBg').addEventListener('change', build);
  $('#dl').addEventListener('click', async () => {
    if (!downloads.api || !blob) {
      toast('toast.preparing');
      return;
    }
    const base = isGarment(st.prod)
      ? `dripdraft-${st.prod}-${st.types[st.prod]}-${st.sizes[st.prod]}-${st.side}`
      : 'dripdraft-photo';
    try {
      await downloads.api.save({ filename: `${base}${mode === 'print' ? '-print' : ''}.png`, data: blob });
      toast('toast.saved');
    } catch (err) {
      if ((err as { code?: string } | null)?.code !== 'declined') toast('toast.saveFail');
    }
  });
}
