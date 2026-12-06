// Cloud designs: what is saved (one item with all its sides), opening, sharing, previews, orders,
// the user's profile and account deletion.
import type { ProductId } from '../core/types.js';
import { ctx2d, mkC } from '../core/util.js';
import { FONTS } from '../fonts.js';
import { PRODUCTS } from '../garments/catalog.js';
import { loadPhoto } from '../photo.js';
import { renderTo } from '../render.js';
import { cleanColors, cleanObjs, isImageURL } from '../sanitize.js';
import { hooks, isGarment, replaceView, req, rt, saveSoon, st, view } from '../state.js';
import { currentUser, dropSession, removeFile, rest, rpc, upload } from './client.js';

export type Visibility = 'private' | 'link' | 'public';

export interface DesignRow {
  id: string;
  title: string;
  product: ProductId;
  model: string;
  visibility: Visibility;
  moderation: 'none' | 'pending' | 'approved' | 'rejected';
  share_slug: string;
  preview_path: string | null;
  updated_at: string;
}

export interface Profile {
  display_name: string | null;
  role: 'user' | 'admin';
  plan: 'free' | 'pro';
  plan_until: string | null;
  banned: boolean;
}

export interface OrderRow {
  id: string;
  product: string;
  model: string;
  size: string;
  quantity: number;
  status: string;
  created_at: string;
}

const COLS = 'id,title,product,model,visibility,moderation,share_slug,preview_path,updated_at';
export const FREE_DESIGNS = 10;

/* ---------- which cloud design each item was opened from or saved as ---------- */

const LINKS_KEY = 'dripdraft-cloud-links';
type Links = Partial<Record<ProductId, { id: string; title: string }>>;

function readLinks(): Links {
  try {
    const l = JSON.parse(localStorage.getItem(LINKS_KEY) ?? '{}') as Links;
    return l && typeof l === 'object' ? l : {};
  } catch {
    return {};
  }
}
let links: Links = readLinks();

function setLink(prod: ProductId, link: { id: string; title: string } | null): void {
  if (link) links[prod] = link;
  else delete links[prod];
  try {
    localStorage.setItem(LINKS_KEY, JSON.stringify(links));
  } catch {
    /* not critical */
  }
}

/** Detaches an item from its cloud design (e.g. after opening someone else's shared design). */
export const unlink = (prod: ProductId): void => setLink(prod, null);

/** The cloud design the current item belongs to, if any. */
export const linkedDesign = (): { id: string; title: string } | null => links[st.prod] ?? null;

export function forgetLinks(): void {
  links = {};
  try {
    localStorage.removeItem(LINKS_KEY);
  } catch {
    /* not critical */
  }
}

/* ---------- design data ---------- */

/** The current item with all its sides, colours, model and size. */
export function currentDesign(): Record<string, unknown> {
  const prod = st.prod;
  const views = Object.fromEntries(
    PRODUCTS[prod].sides.map((side) => {
      const v = view(`${prod}-${side}`);
      return [side, { o: v.objs, p: v.paintURL }];
    }),
  );
  return {
    v: 1,
    prod,
    ...(isGarment(prod) ? { type: st.types[prod], size: st.sizes[prod] } : { photo: { ...st.photo } }),
    colors: { ...st.colors[prod] },
    views,
  };
}

/** Whether the current item has anything on it that opening another design would replace. */
export function hasWork(): boolean {
  return PRODUCTS[st.prod].sides.some((side) => {
    const v = view(`${st.prod}-${side}`);
    return v.objs.length > 0 || !!v.paintURL;
  });
}

/** Loads a design into the editor. The data is untrusted (it may be someone else's) and is validated. */
export async function applyDesign(raw: unknown): Promise<ProductId | null> {
  if (!raw || typeof raw !== 'object') return null;
  const d = raw as Record<string, unknown>;
  const prod = d.prod as ProductId;
  if (typeof prod !== 'string' || !(prod in PRODUCTS)) return null;
  const info = PRODUCTS[prod];
  if (isGarment(prod)) {
    if (typeof d.type === 'string' && info.types.includes(d.type)) st.types[prod] = d.type;
    if (typeof d.size === 'string' && info.sizes.includes(d.size)) st.sizes[prod] = d.size;
  }
  st.colors[prod] = cleanColors(d.colors, info.colors);
  const sides = d.views && typeof d.views === 'object' ? (d.views as Record<string, unknown>) : {};
  for (const side of info.sides) {
    const x = (sides[side] ?? {}) as { o?: unknown; p?: unknown };
    replaceView(`${prod}-${side}`, cleanObjs(x.o, Object.keys(FONTS)), isImageURL(x.p) ? x.p : null);
  }
  if (prod === 'photo') {
    const p = (d.photo ?? {}) as Record<string, unknown>;
    st.photo.src = isImageURL(p.src) ? p.src : null;
    if (typeof p.tol === 'number' && p.tol >= 0 && p.tol <= 100) st.photo.tol = p.tol;
    if (typeof p.cut === 'boolean') st.photo.cut = p.cut;
    if (typeof p.shade === 'boolean') st.photo.shade = p.shade;
    if (st.photo.src) await loadPhoto(st.photo);
  }
  st.prod = prod;
  st.side = info.sides[0];
  rt.sel = null;
  rt.dirty3 = true;
  saveSoon();
  hooks.sync();
  req();
  return prod;
}

function renderPreview(): Promise<Blob | null> {
  const c = mkC(480, 480);
  const side = st.side;
  st.side = PRODUCTS[st.prod].sides[0];
  try {
    renderTo(ctx2d(c), 0.48);
  } finally {
    st.side = side;
  }
  return new Promise((resolve) => c.toBlob(resolve, 'image/png'));
}

/* ---------- my designs ---------- */

export const listDesigns = (): Promise<DesignRow[]> =>
  rest<DesignRow[]>(`designs?select=${COLS}&order=updated_at.desc`);

/** Saves the current item: updates the design it came from, or creates a new one. */
export async function saveDesign(title: string, asNew = false): Promise<DesignRow> {
  const user = currentUser();
  if (!user) throw new Error('not signed in');
  const data = currentDesign();
  const body = { title, product: st.prod, model: isGarment(st.prod) ? st.types[st.prod] : '', data };
  const link = asNew ? null : linkedDesign();
  let row: DesignRow | undefined;
  if (link) {
    const rows = await rest<DesignRow[]>(`designs?id=eq.${link.id}&select=${COLS}`, {
      method: 'PATCH',
      body,
      returning: true,
    });
    row = rows[0]; // undefined if it was deleted elsewhere: save as a new one
  }
  row ??= (await rest<DesignRow[]>(`designs?select=${COLS}`, { method: 'POST', body, returning: true }))[0];
  setLink(st.prod, { id: row.id, title: row.title });

  try {
    const png = await renderPreview();
    const path = `${user.id}/${row.id}.png`;
    if (png) {
      await upload('previews', path, png);
      if (row.preview_path !== path)
        row = (
          await rest<DesignRow[]>(`designs?id=eq.${row.id}&select=${COLS}`, {
            method: 'PATCH',
            body: { preview_path: path },
            returning: true,
          })
        )[0];
    }
  } catch {
    /* the preview is optional */
  }
  return row;
}

/** Opens a saved design: one of the user's own, or (for admins) a customer's design from an order. */
export async function openDesign(id: string): Promise<{ title: string } | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const rows = await rest<{ data: unknown; title: string; owner: string }[]>(
    `designs?id=eq.${id}&select=data,title,owner`,
  );
  const row = rows[0];
  if (!row) return null;
  const prod = await applyDesign(row.data);
  if (!prod) return null;
  // only the owner's own design is linked, so "Save" never overwrites someone else's work
  setLink(prod, row.owner === currentUser()?.id ? { id, title: row.title } : null);
  return { title: row.title };
}

export async function deleteDesign(row: DesignRow): Promise<void> {
  await rest(`designs?id=eq.${row.id}`, { method: 'DELETE' });
  if (row.preview_path) await removeFile('previews', row.preview_path).catch(() => undefined);
  for (const [prod, link] of Object.entries(links)) if (link?.id === row.id) setLink(prod as ProductId, null);
}

export const renameDesign = (row: DesignRow, title: string): Promise<DesignRow[]> =>
  rest<DesignRow[]>(`designs?id=eq.${row.id}&select=${COLS}`, { method: 'PATCH', body: { title }, returning: true });

export const setVisibility = (row: DesignRow, visibility: Visibility): Promise<DesignRow[]> =>
  rest<DesignRow[]>(`designs?id=eq.${row.id}&select=${COLS}`, {
    method: 'PATCH',
    body: { visibility },
    returning: true,
  });

export const shareUrl = (slug: string): string =>
  `${location.origin}${location.pathname}?d=${encodeURIComponent(slug)}`;

/* ---------- shared designs ---------- */

export interface SharedDesign {
  title: string;
  author: string | null;
  data: unknown;
}

export async function fetchShared(slug: string): Promise<SharedDesign | null> {
  if (!/^[A-Za-z0-9_-]{8,32}$/.test(slug)) return null;
  const rows = await rpc<SharedDesign[]>('get_shared_design', { slug });
  return rows[0] ?? null;
}

/* ---------- profile, orders, account ---------- */

export async function fetchProfile(): Promise<Profile | null> {
  const user = currentUser();
  if (!user) return null;
  const rows = await rest<Profile[]>(`profiles?id=eq.${user.id}&select=display_name,role,plan,plan_until,banned`);
  return rows[0] ?? null;
}

export const hasPro = (p: Profile | null): boolean =>
  !!p && p.plan === 'pro' && !p.banned && (!p.plan_until || new Date(p.plan_until) > new Date());

export async function setDisplayName(name: string): Promise<void> {
  const user = currentUser();
  if (!user) return;
  await rest(`profiles?id=eq.${user.id}`, { method: 'PATCH', body: { display_name: name || null } });
}

export const listOrders = (): Promise<OrderRow[]> =>
  rest<OrderRow[]>('orders?select=id,product,model,size,quantity,status,created_at&order=created_at.desc&limit=20');

/** Saves the current item (so the order points at exactly this design) and sends a print request. */
export async function placeOrder(title: string, quantity: number, note: string): Promise<void> {
  if (!isGarment(st.prod)) throw new Error('not a garment');
  const design = await saveDesign(title);
  await rest('orders', {
    method: 'POST',
    body: {
      design_id: design.id,
      product: st.prod,
      model: st.types[st.prod],
      size: st.sizes[st.prod],
      quantity,
      note: note || null,
    },
  });
}

export const cancelOrder = (id: string): Promise<unknown> => rpc('cancel_my_order', { order_id: id });

/** Deletes the user's files, then the account with everything in it. */
export async function deleteAccount(): Promise<void> {
  const designs = await listDesigns();
  await Promise.all(
    designs
      .filter((d) => d.preview_path)
      .map((d) => removeFile('previews', d.preview_path ?? '').catch(() => undefined)),
  );
  await rpc('delete_my_account');
  forgetLinks();
  dropSession();
}
