// Admin panel. It only displays data and sends requests: every action is a database function that
// checks the admin role on the server and writes the audit log, so this page protects nothing by
// itself. Everything from the server is put into the page with textContent, never as HTML.
import {
  CloudError,
  currentUser,
  initCloud,
  isConfigured,
  publicUrl,
  rest,
  rpc,
  sendSignInLink,
  signOut,
} from '../cloud/client.js';
import { $, $$ } from '../core/util.js';

interface UserRow {
  id: string;
  email: string;
  display_name: string | null;
  role: string;
  plan: string;
  plan_until: string | null;
  banned: boolean;
  created_at: string;
  designs: number;
  orders: number;
}

interface DesignRow {
  id: string;
  title: string;
  product: string;
  share_slug: string;
  preview_path: string | null;
  updated_at: string;
  owner: string;
}

interface OrderRow {
  id: string;
  owner: string;
  design_id: string | null;
  product: string;
  model: string;
  size: string;
  quantity: number;
  note: string | null;
  shipping: unknown;
  status: string;
  provider_ref: string | null;
  created_at: string;
}

const ORDER_STATUSES = ['new', 'in_review', 'sent_to_print', 'shipped', 'done', 'cancelled'];
const emails = new Map<string, string>();

/* ---------- small DOM helpers ---------- */

type Child = Node | string;
function h(tag: string, props: Record<string, string> = {}, ...children: Child[]): HTMLElement {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') e.className = v;
    else e.setAttribute(k, v);
  }
  e.append(...children);
  return e;
}

function button(label: string, onClick: () => Promise<unknown> | void): HTMLButtonElement {
  const b = h('button', { type: 'button' }, label) as HTMLButtonElement;
  b.addEventListener('click', () => {
    b.disabled = true;
    Promise.resolve(onClick())
      .catch(report)
      .finally(() => (b.disabled = false));
  });
  return b;
}

function table(id: string, head: string[], rows: Child[][]): void {
  const t = $(`#${id}`);
  t.replaceChildren(
    h('thead', {}, h('tr', {}, ...head.map((x) => h('th', {}, x)))),
    h('tbody', {}, ...rows.map((r) => h('tr', {}, ...r.map((c) => h('td', {}, c))))),
  );
  if (!rows.length) t.append(h('tbody', {}, h('tr', {}, h('td', { colspan: String(head.length) }, 'Nothing here'))));
}

const when = (iso: string | null): string => (iso ? new Date(iso).toLocaleString('en-GB') : '');
const day = (iso: string | null): string => (iso ? new Date(iso).toLocaleDateString('en-GB') : '');

let toastTimer = 0;
function toast(text: string): void {
  const el = $('#toast');
  el.textContent = text;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => (el.hidden = true), 4000);
}

function report(e: unknown): void {
  toast(e instanceof CloudError ? `Error: ${e.message}` : e instanceof Error ? e.message : String(e));
}

/* ---------- tabs ---------- */

const loaders: Record<string, () => Promise<void>> = {
  overview: loadStats,
  users: loadUsers,
  moderation: loadModeration,
  orders: loadOrders,
  catalog: loadCatalog,
  audit: loadAudit,
};

function showTab(name: string): void {
  $$('#tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === name));
  $$('.tab').forEach((s) => (s.hidden = s.id !== `tab-${name}`));
  void loaders[name]?.().catch(report);
}

/* ---------- overview ---------- */

async function loadStats(): Promise<void> {
  const s = await rpc<Record<string, unknown>>('admin_stats');
  const orders = (s.orders_by_status ?? {}) as Record<string, number>;
  const card = (label: string, value: unknown, sub = '') =>
    h(
      'div',
      {},
      h('span', { class: 'note' }, label),
      h('b', {}, String(value ?? 0)),
      h('span', { class: 'note' }, sub),
    );
  $('#stats').replaceChildren(
    card('Users', s.users, `+${String(s.users_7d)} this week, +${String(s.users_30d)} this month`),
    card('Pro users', s.pro_users, `${String(s.active_subscriptions)} paid subscriptions`),
    card('Designs', s.designs, `+${String(s.designs_7d)} this week, ${String(s.shared)} shared`),
    card(
      'Waiting for review',
      Number(s.designs_pending) + Number(s.stickers_pending),
      `${String(s.designs_pending)} designs, ${String(s.stickers_pending)} stickers`,
    ),
    card('Open orders', (orders.new ?? 0) + (orders.in_review ?? 0), `${orders.new ?? 0} new`),
    card(
      'Orders printing or shipped',
      (orders.sent_to_print ?? 0) + (orders.shipped ?? 0),
      `${orders.done ?? 0} delivered`,
    ),
    card('Banned', s.banned),
  );
}

/* ---------- users ---------- */

async function fetchUsers(search = ''): Promise<UserRow[]> {
  const rows = await rpc<UserRow[]>('admin_list_users', { search, lim: 200, off: 0 });
  rows.forEach((u) => emails.set(u.id, u.email));
  return rows;
}

const setUser = (target: string, args: Record<string, unknown>) =>
  rpc('admin_set_user', { target, ...args }).then(() => loadUsers());

async function loadUsers(): Promise<void> {
  const rows = await fetchUsers($<HTMLInputElement>('#userQ').value.trim());
  const me = currentUser()?.id;
  const inDays = (n: number) => new Date(Date.now() + n * 864e5).toISOString();
  table(
    'users',
    ['Email', 'Name', 'Plan', 'Role', 'Designs', 'Orders', 'Joined', 'Actions'],
    rows.map((u) => {
      const pro = u.plan === 'pro' && (!u.plan_until || new Date(u.plan_until) > new Date());
      const actions = h('div', {});
      actions.append(
        button('Pro 30 days', () => setUser(u.id, { new_plan: 'pro', new_plan_until: inDays(30) })),
        button('Pro forever', () => setUser(u.id, { new_plan: 'pro', clear_plan_until: true })),
      );
      if (pro) actions.append(button('Remove Pro', () => setUser(u.id, { new_plan: 'free', clear_plan_until: true })));
      if (u.id !== me) {
        actions.append(
          u.banned
            ? button('Unban', () => setUser(u.id, { new_banned: false }))
            : button('Ban', () => (confirm(`Ban ${u.email}?`) ? setUser(u.id, { new_banned: true }) : undefined)),
          u.role === 'admin'
            ? button('Remove admin', () => setUser(u.id, { new_role: 'user' }))
            : button('Make admin', () =>
                confirm(`Give ${u.email} full admin rights?`) ? setUser(u.id, { new_role: 'admin' }) : undefined,
              ),
        );
      }
      return [
        u.email + (u.banned ? ' (banned)' : ''),
        u.display_name ?? '',
        pro ? `Pro${u.plan_until ? ` until ${day(u.plan_until)}` : ''}` : 'Free',
        u.role,
        String(u.designs),
        String(u.orders),
        day(u.created_at),
        actions,
      ];
    }),
  );
}

/* ---------- moderation ---------- */

function designCard(d: DesignRow, approved: boolean): HTMLElement {
  const img = h('img', { alt: '', loading: 'lazy' }) as HTMLImageElement;
  if (d.preview_path) img.src = `${publicUrl('previews', d.preview_path)}?v=${encodeURIComponent(d.updated_at)}`;
  const link = h('a', { href: `./?d=${encodeURIComponent(d.share_slug)}`, target: '_blank', rel: 'noopener' }, 'Open');
  const moderate = (decision: string) =>
    rpc('admin_moderate_design', { design: d.id, decision }).then(() => loadModeration());
  const acts = h('div', {});
  if (!approved) acts.append(button('Approve', () => moderate('approved')));
  acts.append(button(approved ? 'Remove from gallery' : 'Reject', () => moderate('rejected')));
  return h(
    'div',
    {},
    img,
    h('b', {}, d.title),
    h('span', { class: 'note' }, `${d.product} · ${emails.get(d.owner) ?? d.owner.slice(0, 8)} · ${day(d.updated_at)}`),
    link,
    acts,
  );
}

async function loadModeration(): Promise<void> {
  if (!emails.size) await fetchUsers().catch(() => []);
  const cols = 'id,title,product,share_slug,preview_path,updated_at,owner';
  const [pending, approved, stickers] = await Promise.all([
    rest<DesignRow[]>(`designs?moderation=eq.pending&select=${cols}&order=updated_at.asc&limit=100`),
    rest<DesignRow[]>(
      `designs?moderation=eq.approved&visibility=eq.public&select=${cols}&order=updated_at.desc&limit=100`,
    ),
    rest<{ id: string; title: string; image_path: string; owner: string; created_at: string }[]>(
      'stickers?status=eq.pending&select=id,title,image_path,owner,created_at&order=created_at.asc&limit=100',
    ),
  ]);
  const empty = () => h('p', { class: 'note' }, 'Nothing here');
  $('#modDesigns').replaceChildren(...(pending.length ? pending.map((d) => designCard(d, false)) : [empty()]));
  $('#modApproved').replaceChildren(...(approved.length ? approved.map((d) => designCard(d, true)) : [empty()]));
  $('#modStickers').replaceChildren(
    ...(stickers.length
      ? stickers.map((s) => {
          const img = h('img', { alt: '', loading: 'lazy', src: publicUrl('stickers', s.image_path) });
          const moderate = (decision: string) =>
            rpc('admin_moderate_sticker', { sticker: s.id, decision }).then(() => loadModeration());
          return h(
            'div',
            {},
            img,
            h('b', {}, s.title || 'Sticker'),
            h('span', { class: 'note' }, `${emails.get(s.owner) ?? ''} · ${day(s.created_at)}`),
            h(
              'div',
              {},
              button('Approve', () => moderate('approved')),
              button('Reject', () => moderate('rejected')),
            ),
          );
        })
      : [empty()]),
  );
}

/* ---------- orders ---------- */

async function loadOrders(): Promise<void> {
  if (!emails.size) await fetchUsers().catch(() => []);
  const status = $<HTMLSelectElement>('#orderFilter').value;
  const filter = status ? `&status=eq.${status}` : '';
  const orders = await rest<OrderRow[]>(`orders?select=*&order=created_at.desc&limit=200${filter}`);
  const ids = [...new Set(orders.map((o) => o.design_id).filter((x): x is string => !!x))];
  const designs = ids.length
    ? await rest<{ id: string; title: string }[]>(`designs?id=in.(${ids.join(',')})&select=id,title`)
    : [];
  const titles = new Map(designs.map((d) => [d.id, d.title]));
  table(
    'orders',
    ['Date', 'Customer', 'Item', 'Design', 'Note and delivery', 'Status'],
    orders.map((o) => {
      const sel = h('select', { 'aria-label': 'Status' }) as HTMLSelectElement;
      for (const s of ORDER_STATUSES) {
        const opt = h('option', { value: s }, s.replace(/_/g, ' ')) as HTMLOptionElement;
        opt.selected = s === o.status;
        sel.append(opt);
      }
      sel.addEventListener('change', () => {
        rpc('admin_set_order_status', { order_id: o.id, new_status: sel.value })
          .then(() => toast('Status updated'))
          .catch(report);
      });
      const design = o.design_id
        ? h(
            'a',
            { href: `./?open=${encodeURIComponent(o.design_id)}`, target: '_blank', rel: 'noopener' },
            titles.get(o.design_id) ?? 'design',
          )
        : '';
      const details = h(
        'pre',
        {},
        [o.note ?? '', o.shipping ? JSON.stringify(o.shipping, null, 2) : ''].filter(Boolean).join('\n'),
      );
      return [
        when(o.created_at),
        emails.get(o.owner) ?? o.owner.slice(0, 8),
        `${o.product} ${o.model} ${o.size} × ${o.quantity}`,
        design,
        details,
        sel,
      ];
    }),
  );
}

/* ---------- catalog ---------- */

interface CatalogRow {
  id: string;
  kind: string;
  title: string;
  premium: boolean;
  active: boolean;
  sort: number;
  asset_path: string | null;
}

async function loadCatalog(): Promise<void> {
  const rows = await rest<CatalogRow[]>(
    'catalog_items?select=id,kind,title,premium,active,sort,asset_path&order=sort.asc,id.asc',
  );
  const patch = (id: string, body: Record<string, unknown>) =>
    rest(`catalog_items?id=eq.${encodeURIComponent(id)}`, { method: 'PATCH', body }).then(() => loadCatalog());
  table(
    'catalog',
    ['Id', 'Kind', 'Title', 'Premium', 'Active', 'File', 'Actions'],
    rows.map((c) => [
      c.id,
      c.kind,
      c.title,
      c.premium ? 'yes' : 'no',
      c.active ? 'yes' : 'no',
      c.asset_path ?? '',
      h(
        'div',
        {},
        button(c.premium ? 'Make free' : 'Make premium', () => patch(c.id, { premium: !c.premium })),
        button(c.active ? 'Hide' : 'Show', () => patch(c.id, { active: !c.active })),
        button('Delete', () =>
          confirm(`Delete ${c.id}?`)
            ? rest(`catalog_items?id=eq.${encodeURIComponent(c.id)}`, { method: 'DELETE' }).then(() => loadCatalog())
            : undefined,
        ),
      ),
    ]),
  );
}

/* ---------- audit log ---------- */

async function loadAudit(): Promise<void> {
  if (!emails.size) await fetchUsers().catch(() => []);
  const rows = await rest<
    { at: string; admin_id: string | null; action: string; target: string | null; details: unknown }[]
  >('admin_audit?select=at,admin_id,action,target,details&order=at.desc&limit=200');
  table(
    'audit',
    ['When', 'Admin', 'Action', 'Target', 'Details'],
    rows.map((r) => [
      when(r.at),
      r.admin_id ? (emails.get(r.admin_id) ?? r.admin_id.slice(0, 8)) : 'system',
      r.action,
      r.target ? (emails.get(r.target) ?? r.target) : '',
      h('pre', {}, JSON.stringify(r.details)),
    ]),
  );
}

/* ---------- start ---------- */

function bind(): void {
  $('#tabs').addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
    if (b?.dataset.tab) showTab(b.dataset.tab);
  });
  $('#userSearch').addEventListener('submit', (e) => {
    e.preventDefault();
    void loadUsers().catch(report);
  });
  $('#orderFilter').addEventListener('change', () => void loadOrders().catch(report));
  $('#catForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const id = $<HTMLInputElement>('#catId').value.trim().toLowerCase();
    rest('catalog_items', {
      method: 'POST',
      body: {
        id,
        kind: $<HTMLSelectElement>('#catKind').value,
        title: $<HTMLInputElement>('#catTitle').value.trim(),
        premium: $<HTMLInputElement>('#catPremium').checked,
      },
    })
      .then(() => {
        $<HTMLFormElement>('#catForm').reset();
        return loadCatalog();
      })
      .catch(report);
  });
  $('#gateForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const email = $<HTMLInputElement>('#gateEmail').value.trim();
    sendSignInLink(email)
      .then(() => {
        $('#gateMsg').textContent = `Check your inbox: we sent a sign-in link to ${email}.`;
        $('#gateMsg').hidden = false;
      })
      .catch(report);
  });
  $('#out').addEventListener('click', () => void signOut().then(() => location.reload()));
}

async function start(): Promise<void> {
  bind();
  const linkError = await initCloud();
  if (linkError) toast(`Sign-in failed: ${linkError}`);
  if (!isConfigured()) {
    $('#gateNote').textContent = 'This site has no Supabase project configured (site.config.json).';
    $('#gateForm').hidden = true;
    $('#gate').hidden = false;
    return;
  }
  const user = currentUser();
  if (!user) {
    $('#gate').hidden = false;
    return;
  }
  $('#who').textContent = user.email;
  $('#out').hidden = false;
  // the role is checked here only to choose what to show; the database checks it on every request
  const me = await rest<{ role: string }[]>(`profiles?id=eq.${user.id}&select=role`).catch(() => []);
  if (me[0]?.role !== 'admin') {
    $('#gateNote').textContent = `${user.email} is not an admin account.`;
    $('#gateForm').hidden = true;
    $('#gate').hidden = false;
    return;
  }
  $('#panel').hidden = false;
  showTab('overview');
}

void start();
