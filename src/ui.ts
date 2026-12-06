// Panel, header and dialogs: builds the controls, keeps them in sync with the state, handles input.
import { addObject, moveLayer, placeImage, removeSelected, setColor, setTool } from './actions.js';
import { BRUSH_IDS, brushThumb, isBrush } from './brushes.js';
import type { GarmentId, Lang, MySticker, ProductId, Tool } from './core/types.js';
import { $, $$, ctx2d, isHex, mkC } from './core/util.js';
import { ensureViewer, getViewer, is3d } from './editor3d.js';
import { itemName, openExport } from './exporter.js';
import { PRODUCTS, partName } from './garments/catalog.js';
import { setLang, t } from './i18n.js';
import { ImageError, dieCut, readImage, removeBackground, scaled, trim } from './imaging.js';
import { buildPhoto, loadPhoto, photoReady } from './photo.js';
import { FONTS, center, getImage } from './render.js';
import { STICKER_KEY, commit, def, isGarment, redo, req, rt, saveSoon, setPaint, st, undo, view } from './state.js';
import { STICKERS, drawSticker, stickerColor } from './stickers.js';

const TOOLS: [Tool, string][] = [
  ['select', '<path d="M5 3l14 8-6 2-2 6z"/>'],
  ['brush', '<path d="M18.5 3.5 21 6 11 16l-2.5-2.5z"/><path d="M8.5 13.5C6 13.5 5 15 5 17s-1 3-2 3c4 1 8 0 8-3.5"/>'],
  ['eraser', '<path d="m16 3 5 5-11 11H5l-3-3z"/><path d="m9 10 5 5M10 19h11"/>'],
  ['fill', '<path d="m5 11 7-7 7 7-7 7z"/><path d="M19 15s2 2.4 2 3.8a2 2 0 0 1-4 0c0-1.4 2-3.8 2-3.8z"/>'],
  ['text', '<path d="M5 5h14M12 5v14M9 19h6"/>'],
  ['sticker', '<path d="M12 3l2.6 5.6 6 .7-4.5 4.1 1.2 6L12 16.5l-5.3 2.9 1.2-6-4.5-4.1 6-.7z"/>'],
  ['image', '<path d="M3 5h18v14H3z"/><path d="m3 16 5-5 4 4 3-3 6 6"/><circle cx="16" cy="9" r="1.5"/>'],
];
const TOOL_KEYS: Record<string, Tool> = {
  v: 'select',
  b: 'brush',
  e: 'eraser',
  g: 'fill',
  t: 'text',
  s: 'sticker',
  i: 'image',
};
const SWATCHES = [
  '#141414',
  '#ffffff',
  '#ff2e74',
  '#ff6a00',
  '#ffd400',
  '#c8f560',
  '#36d17a',
  '#0f5c4a',
  '#16b8f3',
  '#2340d8',
  '#7b5cff',
  '#f6c1d1',
  '#b06b3c',
  '#9aa0a6',
];
const PRESET_YAW = [0, -Math.PI / 2, Math.PI];

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const buttonFrom = (e: Event) => (e.target as HTMLElement).closest<HTMLButtonElement>('button');

/* ---------- toast ---------- */

let toastTimer = 0;
export function toast(key: string, vars: Record<string, string | number> = {}): void {
  const el = $('#toast');
  el.textContent = t(key, vars);
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => (el.hidden = true), 3600);
}

const IMAGE_ERRORS = { 'not-image': 'toast.notImage', 'too-big': 'toast.tooBig', decode: 'toast.decode' } as const;
const imageError = (err: unknown) => toast(err instanceof ImageError ? IMAGE_ERRORS[err.reason] : 'toast.decode');

/**
 * Colours and fonts are applied through the DOM instead of style="" attributes, so the
 * Content-Security-Policy can forbid inline styles.
 */
function applyInlineStyles(root: HTMLElement): void {
  root.querySelectorAll<HTMLElement>('[data-bg]').forEach((el) => (el.style.background = el.dataset.bg ?? ''));
  root.querySelectorAll<HTMLElement>('[data-font]').forEach((el) => (el.style.fontFamily = `"${el.dataset.font}"`));
}

/* ---------- builders ---------- */

function buildLists(): void {
  $('#tools').innerHTML = TOOLS.map(
    ([id, icon]) =>
      `<button data-t="${id}" aria-pressed="false"><svg class="i" viewBox="0 0 24 24" aria-hidden="true">${icon}</svg>${esc(t(`tool.${id}`))}</button>`,
  ).join('');
  $('#sw').innerHTML =
    SWATCHES.map(
      (c) => `<button data-c="${c}" data-bg="${c}" aria-label="${esc(t('sw.color', { c }))}"></button>`,
    ).join('') +
    `<label class="cc" title="${esc(t('sw.custom'))}"><input type="color" id="cc" aria-label="${esc(t('sw.custom'))}"></label>`;
  $('#font').innerHTML = Object.keys(FONTS)
    .map((f) => `<option value="${esc(f)}" data-font="${esc(f)}">${esc(f)}</option>`)
    .join('');
  applyInlineStyles($('#sw'));
  applyInlineStyles($('#font'));
  $$('#presets button').forEach((b, i) => (b.dataset.y = String(PRESET_YAW[i])));
  $('#brs').innerHTML = BRUSH_IDS.map(
    (id) => `<button data-b="${id}"><img alt="" src="${brushThumb(id)}">${esc(t(`brush.${id}`))}</button>`,
  ).join('');
}

/** Sticker thumbnails need the web fonts (the WOW sticker), so they are rebuilt once fonts load. */
export function buildStickerThumbs(): void {
  $('#stk').innerHTML = STICKERS.map((s) => {
    const c = mkC(144, 144);
    const g = ctx2d(c);
    g.translate(72, 72);
    g.scale(0.66, 0.66);
    drawSticker(g, s.k, s.c);
    return `<button data-k="${s.k}" aria-label="${esc(t('stk.aria'))}"><img alt="" src="${c.toDataURL()}"></button>`;
  }).join('');
}

export function renderMyStickers(): void {
  const box = $('#my');
  box.innerHTML = `<label class="add" for="myFile">+<span>${esc(t('panel.upload'))}</span></label>`;
  for (const m of rt.myStickers) {
    const wrap = document.createElement('div');
    wrap.className = 'mys';
    const b = document.createElement('button');
    b.dataset.my = m.id;
    b.setAttribute('aria-label', t('my.aria'));
    const im = document.createElement('img');
    im.alt = '';
    im.src = m.src;
    b.append(im);
    const x = document.createElement('button');
    x.className = 'rm';
    x.dataset.rm = m.id;
    x.setAttribute('aria-label', t('my.delete'));
    x.textContent = '×';
    wrap.append(b, x);
    box.append(wrap);
  }
}

function saveMyStickers(): void {
  try {
    localStorage.setItem(STICKER_KEY, JSON.stringify(rt.myStickers));
  } catch {
    toast('toast.stickerFull');
  }
}

async function makeSticker(file: File | undefined): Promise<void> {
  try {
    const im = await readImage(file);
    let c: HTMLCanvasElement | null = scaled(im, 600);
    if ($<HTMLInputElement>('#myBg').checked) c = removeBackground(c, 38);
    c = trim(c);
    if (!c) {
      toast('toast.cutEmpty');
      return;
    }
    c = scaled(c, 360);
    if ($<HTMLInputElement>('#myOl').checked) c = dieCut(c, 12);
    const sticker: MySticker = { id: Date.now().toString(36), src: c.toDataURL('image/png'), w: c.width, h: c.height };
    rt.myStickers = [sticker, ...rt.myStickers].slice(0, 24);
    saveMyStickers();
    renderMyStickers();
    placeImage(sticker.src, sticker.w, sticker.h);
  } catch (err) {
    imageError(err);
  }
}

async function addImageFile(file: File | undefined): Promise<void> {
  try {
    const c = scaled(await readImage(file), 700);
    placeImage(c.toDataURL('image/png'), c.width, c.height);
  } catch (err) {
    imageError(err);
  }
}

async function setPhotoFile(file: File | undefined): Promise<void> {
  try {
    const im = await readImage(file);
    const png = file?.type === 'image/png';
    const c = scaled(im, png ? 900 : 1100);
    st.photo.src = png ? c.toDataURL('image/png') : c.toDataURL('image/jpeg', 0.88);
    await loadPhoto(st.photo);
    saveSoon();
    syncUI();
    req();
  } catch (err) {
    imageError(err);
  }
}

/* ---------- sync ---------- */

export function syncUI(): void {
  const prod = st.prod;
  const info = PRODUCTS[prod];
  const v = view();
  const d = def();
  const tool = st.tool;
  const sel = rt.sel;
  const show = (sel2: string, on: boolean) => ($(sel2).hidden = !on);
  const isPhoto = prod === 'photo';
  const three = is3d();

  $$('#lang button').forEach((b) => b.classList.toggle('on', b.dataset.l === st.lang));
  $$('#prods button').forEach((b) => b.classList.toggle('on', b.dataset.p === prod));
  $('#sides').hidden = info.sides.length < 2;
  $$('#sides button').forEach((b, i) => {
    const s = info.sides[i];
    if (!s) return;
    b.textContent = t(`side.${s}`);
    b.classList.toggle('on', s === st.side);
  });
  $$('#tools button').forEach((b) => {
    const on = b.dataset.t === tool;
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', String(on));
  });

  show('#secItem', !isPhoto);
  show('#secPhoto', isPhoto && !!st.photo.src);
  show('#phEmpty', isPhoto && !st.photo.src);
  if (isGarment(prod)) {
    $('#types').innerHTML = info.types
      .map(
        (k) =>
          `<button data-type="${k}" class="${k === st.types[prod] ? 'on' : ''}">${esc(t(`type.${prod}.${k}`))}</button>`,
      )
      .join('');
    $('#sizes').innerHTML = info.sizes
      .map((s) => `<button data-size="${s}" class="${s === st.sizes[prod] ? 'on' : ''}">${s}</button>`)
      .join('');
    $('#sizeTxt').textContent = prod === 'sneaker' ? t('panel.eu') : '';
  } else {
    $<HTMLInputElement>('#phCut').checked = st.photo.cut;
    $<HTMLInputElement>('#phShade').checked = st.photo.shade;
    $<HTMLInputElement>('#tol').value = String(st.photo.tol);
    $('#tolOut').textContent = String(st.photo.tol);
    show('#tolBox', st.photo.cut);
  }

  show('#secBrush', tool === 'brush');
  show(
    '#secColor',
    ['brush', 'fill', 'text', 'sticker'].includes(tool) || (tool === 'select' && !!sel && sel.t !== 'im'),
  );
  show('#secSize', tool === 'brush' || tool === 'eraser');
  show('#secParts', tool === 'fill');
  show('#secStk', tool === 'sticker');
  show('#secImg', tool === 'image');
  show('#secText', tool === 'text');
  show('#secSel', !!sel);
  show('#secSelNote', tool === 'select' && !sel);
  show('#txtBox', sel?.t === 'tx');
  if (sel?.t === 'tx') {
    const input = $<HTMLTextAreaElement>('#txt');
    if (document.activeElement !== input) input.value = sel.txt;
    $<HTMLSelectElement>('#font').value = sel.font;
    $<HTMLInputElement>('#ol').checked = sel.ol;
  }

  $$('#brs button').forEach((b) => b.classList.toggle('on', b.dataset.b === st.brush));
  $$('#sw button').forEach((b) => b.classList.toggle('on', b.dataset.c === st.color));
  $<HTMLInputElement>('#cc').value = isHex(st.color) ? st.color : '#ff2e74';
  $<HTMLInputElement>('#size').value = String(st.size);
  $('#sizeOut').textContent = `${st.size} px`;

  if (tool === 'fill') {
    const cols = st.colors[prod];
    if (isPhoto)
      $('#parts').innerHTML =
        `<button data-part="tint"><i data-bg="${esc(cols.tint)}"></i>${esc(t('part.tint'))}</button>` +
        `<button data-part="reset">${esc(t('part.asPhoto'))}</button>`;
    else {
      const keys = [...new Set(d.parts.filter((p) => !p.nofill).map((p) => p.key))];
      const type = isGarment(prod) ? st.types[prod] : '';
      $('#parts').innerHTML = keys
        .map(
          (k) =>
            `<button data-part="${esc(k)}"><i data-bg="${esc(cols[k])}"></i>${esc(partName(prod, type, k))}</button>`,
        )
        .join('');
    }
    applyInlineStyles($('#parts'));
  }

  $<HTMLButtonElement>('#undo').disabled = v.hist.length < 2;
  $<HTMLButtonElement>('#redo').disabled = !v.fut.length;
  show('#paBox', !!d.pa && !three);
  $<HTMLInputElement>('#pa').checked = st.showPrint;

  $('#cv').hidden = three;
  $('#gl').hidden = !three;
  $('#presets').hidden = !three;
  $$('#mode button').forEach((b) => b.classList.toggle('on', b.dataset.m === (three ? '3d' : '2d')));
  const presetKeys = prod === 'sneaker' ? ['out', 'toe', 'in'] : ['front', 'side', 'back'];
  $$('#presets button').forEach((b, i) => (b.textContent = t(`preset.${presetKeys[i]}`)));

  const hint = tool === 'brush' ? t('hint.brush', { name: t(`brush.${st.brush}`) }) : t(`hint.${tool}`);
  $('#hint').textContent = hint + (three ? t('hint.orbit') : '');
  const cursor: Partial<Record<Tool, string>> = { brush: 'crosshair', eraser: 'crosshair', text: 'text', fill: 'cell' };
  $('#cv').style.cursor = cursor[tool] ?? 'default';
}

/* ---------- binding ---------- */

function switchView(): void {
  rt.sel = null;
  rt.dirty3 = true;
  saveSoon();
  syncUI();
  req();
}

export function setMode(m: '2d' | '3d', fit: () => void): void {
  let next = m;
  if (next === '3d') {
    if (!ensureViewer()) {
      toast('toast.noWebgl');
      next = '2d';
    } else if (st.prod === 'photo') toast('toast.photo3d');
  }
  st.mode = next;
  rt.dirty3 = true;
  saveSoon();
  syncUI();
  fit();
}

export function applyLanguage(lang: Lang): void {
  st.lang = lang;
  setLang(lang);
  buildLists();
  buildStickerThumbs();
  renderMyStickers();
  syncUI();
}

export function bindUI(fit: () => void): void {
  buildLists();
  const click = (sel: string, fn: (b: HTMLButtonElement) => void) =>
    $(sel).addEventListener('click', (e) => {
      const b = buttonFrom(e);
      if (b) fn(b);
    });

  click('#lang', (b) => {
    applyLanguage(b.dataset.l === 'ru' ? 'ru' : 'en');
    saveSoon();
  });
  click('#prods', (b) => {
    st.prod = b.dataset.p as ProductId;
    st.side = PRODUCTS[st.prod].sides[0];
    switchView();
  });
  click('#sides', (b) => {
    st.side = PRODUCTS[st.prod].sides[Number(b.dataset.i)];
    switchView();
  });
  click('#types', (b) => {
    if (!isGarment(st.prod) || !b.dataset.type) return;
    st.types[st.prod as GarmentId] = b.dataset.type;
    switchView();
  });
  click('#sizes', (b) => {
    if (!isGarment(st.prod) || !b.dataset.size) return;
    st.sizes[st.prod as GarmentId] = b.dataset.size;
    rt.dirty3 = true;
    saveSoon();
    syncUI();
    req();
  });
  click('#tools', (b) => setTool(b.dataset.t as Tool));
  click('#brs', (b) => {
    if (isBrush(b.dataset.b)) st.brush = b.dataset.b;
    saveSoon();
    syncUI();
  });
  click('#sw', (b) => b.dataset.c && setColor(b.dataset.c, true));
  $('#sw').addEventListener('input', (e) => {
    if ((e.target as HTMLElement).id === 'cc') setColor((e.target as HTMLInputElement).value, false);
  });
  $('#sw').addEventListener('change', (e) => {
    if ((e.target as HTMLElement).id === 'cc') setColor((e.target as HTMLInputElement).value, true);
  });
  $('#size').addEventListener('input', (e) => {
    st.size = Number((e.target as HTMLInputElement).value);
    $('#sizeOut').textContent = `${st.size} px`;
    saveSoon();
  });
  click('#parts', (b) => {
    const k = b.dataset.part;
    if (!k) return;
    if (k === 'reset') st.colors.photo.tint = '#ffffff';
    else st.colors[st.prod][k] = st.color;
    commit();
    req();
  });
  click('#stk', (b) => {
    const k = b.dataset.k;
    if (!k) return;
    const c = center();
    addObject({ t: 'st', k, c: stickerColor(k), x: c.x, y: c.y, s: 0.7, r: 0, f: false });
  });
  click('#my', (b) => {
    if (b.dataset.rm) {
      rt.myStickers = rt.myStickers.filter((m) => m.id !== b.dataset.rm);
      saveMyStickers();
      renderMyStickers();
      return;
    }
    const m = rt.myStickers.find((x) => x.id === b.dataset.my);
    if (!m) return;
    const im = getImage(m.src);
    const go = () => placeImage(m.src, m.w || im.naturalWidth, m.h || im.naturalHeight);
    if (im.complete && im.naturalWidth) go();
    else im.addEventListener('load', go, { once: true });
  });
  $('#myFile').addEventListener('change', (e) => {
    const input = e.target as HTMLInputElement;
    void makeSticker(input.files?.[0]);
    input.value = '';
  });

  let textTimer = 0;
  $('#txt').addEventListener('input', (e) => {
    const sel = rt.sel;
    if (sel?.t !== 'tx') return;
    sel.txt = (e.target as HTMLTextAreaElement).value || ' ';
    rt.dirty3 = true;
    req();
    clearTimeout(textTimer);
    textTimer = window.setTimeout(() => {
      textTimer = 0;
      commit();
    }, 700);
  });
  $('#txt').addEventListener('change', () => {
    if (!textTimer) return;
    clearTimeout(textTimer);
    textTimer = 0;
    commit();
  });
  $('#font').addEventListener('change', (e) => {
    const sel = rt.sel;
    if (sel?.t !== 'tx') return;
    sel.font = (e.target as HTMLSelectElement).value;
    commit();
    req();
  });
  $('#ol').addEventListener('change', (e) => {
    const sel = rt.sel;
    if (sel?.t !== 'tx') return;
    sel.ol = (e.target as HTMLInputElement).checked;
    commit();
    req();
  });
  $('#dup').addEventListener('click', () => {
    if (!rt.sel) return;
    const o = structuredClone(rt.sel);
    o.x += 30;
    o.y += 30;
    addObject(o);
  });
  $('#flip').addEventListener('click', () => {
    if (!rt.sel) return;
    rt.sel.f = !rt.sel.f;
    commit();
    req();
  });
  $('#up').addEventListener('click', () => moveLayer(1));
  $('#down').addEventListener('click', () => moveLayer(-1));
  $('#del').addEventListener('click', removeSelected);
  $('#undo').addEventListener('click', undo);
  $('#redo').addEventListener('click', redo);
  $('#clear').addEventListener('click', () => {
    const v = view();
    v.objs = [];
    rt.sel = null;
    setPaint(v, null);
    commit();
    req();
    toast('toast.cleared');
  });
  $('#pa').addEventListener('change', (e) => {
    st.showPrint = (e.target as HTMLInputElement).checked;
    saveSoon();
    req();
  });
  $('#file').addEventListener('change', (e) => {
    const input = e.target as HTMLInputElement;
    void addImageFile(input.files?.[0]);
    input.value = '';
  });
  $('#phFile').addEventListener('change', (e) => {
    const input = e.target as HTMLInputElement;
    void setPhotoFile(input.files?.[0]);
    input.value = '';
  });

  let tolTimer = 0;
  $('#tol').addEventListener('input', (e) => {
    st.photo.tol = Number((e.target as HTMLInputElement).value);
    $('#tolOut').textContent = String(st.photo.tol);
    clearTimeout(tolTimer);
    tolTimer = window.setTimeout(() => {
      buildPhoto(st.photo);
      req();
      saveSoon();
    }, 60);
  });
  $('#phCut').addEventListener('change', (e) => {
    st.photo.cut = (e.target as HTMLInputElement).checked;
    buildPhoto(st.photo);
    syncUI();
    req();
    saveSoon();
  });
  $('#phShade').addEventListener('change', (e) => {
    st.photo.shade = (e.target as HTMLInputElement).checked;
    req();
    saveSoon();
  });

  click('#mode', (b) => setMode(b.dataset.m === '3d' ? '3d' : '2d', fit));
  click('#presets', (b) => getViewer()?.turnTo(Number(b.dataset.y)));

  const stage = $('#stage');
  const drop = $('#drop');
  stage.addEventListener('dragover', (e) => {
    e.preventDefault();
    drop.hidden = false;
  });
  stage.addEventListener('dragleave', (e) => {
    if (!stage.contains(e.relatedTarget as Node | null)) drop.hidden = true;
  });
  stage.addEventListener('drop', (e) => {
    e.preventDefault();
    drop.hidden = true;
    const file = e.dataTransfer?.files[0];
    if (st.prod === 'photo' && !st.photo.src) void setPhotoFile(file);
    else void addImageFile(file);
  });

  $$('.modal').forEach((m) =>
    m.addEventListener('click', (e) => {
      if (e.target === m || (e.target as HTMLElement).closest('[data-close]')) m.hidden = true;
    }),
  );
  $('#exp').addEventListener('click', () => {
    if (st.prod === 'photo' && !photoReady()) {
      toast('toast.needPhoto');
      return;
    }
    openExport();
    syncUI();
    req();
  });
  $('#real').addEventListener('click', () => {
    $('#realSum').textContent = st.prod === 'photo' ? t('real.sumPhoto') : t('real.sum', { item: itemName() });
    $('#mReal').hidden = false;
  });

  document.addEventListener('keydown', (e) => {
    const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName ?? '');
    if (e.key === 'Escape') {
      $$('.modal').forEach((m) => (m.hidden = true));
      if (!typing) {
        rt.sel = null;
        syncUI();
        req();
      }
      return;
    }
    if (typing) return;
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    if (mod && k === 'z') {
      e.preventDefault();
      if (e.shiftKey) redo();
      else undo();
    } else if (mod && k === 'y') {
      e.preventDefault();
      redo();
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && rt.sel) {
      e.preventDefault();
      removeSelected();
    } else if (!mod && TOOL_KEYS[k]) setTool(TOOL_KEYS[k]);
  });
}
