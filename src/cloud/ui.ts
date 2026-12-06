// Account UI: sign-in by email link, the account card with saved designs, sharing and print
// requests, and opening shared design links (?d=…). Hidden when the site has no Supabase project.
// Everything from the server is put into the page with textContent, never as HTML.
import { $ } from '../core/util.js';
import { itemName } from '../exporter.js';
import { getLang, t } from '../i18n.js';
import { isGarment, st } from '../state.js';
import {
  CloudError,
  currentUser,
  initCloud,
  isConfigured,
  onAuthChange,
  publicUrl,
  sendSignInLink,
  signOut,
} from './client.js';
import * as D from './designs.js';

type Toast = (key: string, vars?: Record<string, string | number>) => void;
let toast: Toast = () => undefined;
let profile: D.Profile | null = null;
let designCount = 0;

const el = <T extends HTMLElement = HTMLElement>(tag: string, cls = '', text = ''): T => {
  const e = document.createElement(tag) as T;
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
};

const date = (iso: string): string =>
  new Date(iso).toLocaleDateString(getLang() === 'ru' ? 'ru-RU' : 'en-GB', { day: 'numeric', month: 'short' });

/** Turns a server error into a message for the user. */
function fail(e: unknown): void {
  if (e instanceof CloudError) {
    if (e.message.includes('design limit')) toast('cloud.limit', { n: D.FREE_DESIGNS });
    else if (e.message.includes('too many open orders')) toast('order.tooMany');
    else if (e.status === 429 || e.code === 'over_email_send_rate_limit') toast('auth.rateLimit');
    else if (/not authorized|not allowed/i.test(e.message)) toast('auth.notAllowed');
    else if (e.status === 401) toast('auth.expired');
    else toast('cloud.error', { msg: e.message });
  } else if (e instanceof TypeError) toast('cloud.offline');
  else toast('cloud.error', { msg: e instanceof Error ? e.message : String(e) });
}

/* ---------- confirmation dialog ---------- */

// One question at a time. A dialog closed some other way (Escape, a click outside) counts as "no"
// when the next question is asked, so an old answer can never confirm a different action.
let pending: ((answer: boolean) => void) | null = null;

function answer(yes: boolean): void {
  const resolve = pending;
  pending = null;
  $('#mAsk').hidden = true;
  resolve?.(yes);
}

function ask(text: string, ok = t('ask.ok')): Promise<boolean> {
  answer(false);
  return new Promise((resolve) => {
    pending = resolve;
    $('#askT').textContent = text;
    $('#askYes').textContent = ok;
    $('#mAsk').hidden = false;
    $<HTMLButtonElement>('#askYes').focus();
  });
}

/* ---------- account state ---------- */

async function refreshAccount(): Promise<void> {
  const user = currentUser();
  profile = user ? await D.fetchProfile().catch(() => null) : null;
  $('#acct').classList.toggle('on', !!user);
  $('#adminLink').hidden = profile?.role !== 'admin';
}

function planText(): string {
  if (profile?.banned) return t('acct.banned');
  if (D.hasPro(profile))
    return profile?.plan_until ? t('acct.proUntil', { date: date(profile.plan_until) }) : t('acct.pro');
  return t('acct.free', { n: designCount, max: D.FREE_DESIGNS });
}

function openAccount(): void {
  if (!currentUser()) {
    $('#authMsg').hidden = true;
    $('#mAuth').hidden = false;
    $<HTMLInputElement>('#authEmail').focus();
    return;
  }
  $('#acctEmail').textContent = currentUser()?.email ?? '';
  $('#acctPlan').textContent = planText();
  $<HTMLInputElement>('#acctName').value = profile?.display_name ?? '';
  const link = D.linkedDesign();
  $<HTMLInputElement>('#saveName').value = link?.title ?? itemName();
  $('#saveNew').hidden = !link;
  $('#mAcct').hidden = false;
  void renderDesigns();
  void renderOrders();
}

/* ---------- designs ---------- */

async function renderDesigns(): Promise<void> {
  const list = $('#designList');
  list.replaceChildren(el('li', 'note', t('cloud.loading')));
  let rows: D.DesignRow[];
  try {
    rows = await D.listDesigns();
  } catch (e) {
    list.replaceChildren();
    fail(e);
    return;
  }
  designCount = rows.length;
  $('#acctPlan').textContent = planText();
  $('#designEmpty').hidden = rows.length > 0;
  list.replaceChildren(...rows.map(designItem));
}

function designItem(row: D.DesignRow): HTMLLIElement {
  const li = el<HTMLLIElement>('li');
  if (row.preview_path) {
    const img = el<HTMLImageElement>('img');
    img.alt = '';
    img.loading = 'lazy';
    img.src = `${publicUrl('previews', row.preview_path)}?v=${encodeURIComponent(row.updated_at)}`;
    li.append(img);
  } else li.append(el('div', 'ph'));

  const meta = el('div', 'meta');
  const title = el('div', 't', row.title);
  const sub = el('div', 'note', `${t(`prod.${row.product}`)} · ${date(row.updated_at)}`);
  if (row.visibility === 'public') sub.append(' ', el('span', 'badge', t(`cloud.${row.moderation}`)));

  const acts = el('div', 'acts2');
  const open = el<HTMLButtonElement>('button', '', t('cloud.open'));
  open.addEventListener('click', () => void openRow(row));

  const vis = el<HTMLSelectElement>('select');
  vis.setAttribute('aria-label', t('cloud.public'));
  for (const v of ['private', 'link', 'public'] as const) {
    const o = el<HTMLOptionElement>('option', '', t(`cloud.${v}`));
    o.value = v;
    o.selected = row.visibility === v;
    vis.append(o);
  }
  vis.addEventListener('change', () => {
    const v = vis.value as D.Visibility;
    D.setVisibility(row, v)
      .then(() => {
        if (v === 'public') toast('cloud.publicNote');
        else if (v === 'link') void copyLink(row.share_slug);
        void renderDesigns();
      })
      .catch(fail);
  });

  acts.append(open, vis);
  if (row.visibility !== 'private') {
    const copy = el<HTMLButtonElement>('button', '', t('cloud.copy'));
    copy.addEventListener('click', () => void copyLink(row.share_slug));
    acts.append(copy);
  }
  const del = el<HTMLButtonElement>('button', '', t('cloud.delete'));
  del.addEventListener('click', () => {
    void ask(t('cloud.deleteAsk', { title: row.title }), t('cloud.delete')).then((yes) => {
      if (yes)
        D.deleteDesign(row)
          .then(() => renderDesigns())
          .catch(fail);
    });
  });
  acts.append(del);

  meta.append(title, sub, acts);
  li.append(meta);
  return li;
}

async function copyLink(slug: string): Promise<void> {
  const url = D.shareUrl(slug);
  try {
    await navigator.clipboard.writeText(url);
    toast('cloud.linkCopied');
  } catch {
    window.prompt(t('cloud.copy'), url);
  }
}

async function openRow(row: D.DesignRow): Promise<void> {
  const busy = D.linkedDesign()?.id !== row.id && hasWorkOn(row.product);
  const name = t(`prod.${row.product}`);
  if (busy && !(await ask(t('cloud.replace', { item: name }), t('cloud.open')))) return;
  try {
    if (await D.openDesign(row.id)) {
      $('#mAcct').hidden = true;
      toast('cloud.opened', { title: row.title });
    } else toast('share.notFound');
  } catch (e) {
    fail(e);
  }
}

function hasWorkOn(prod: string): boolean {
  const before = st.prod;
  st.prod = prod as typeof st.prod;
  try {
    return D.hasWork();
  } finally {
    st.prod = before;
  }
}

async function save(asNew: boolean): Promise<void> {
  const title = $<HTMLInputElement>('#saveName').value.trim() || itemName();
  const btn = $<HTMLButtonElement>(asNew ? '#saveNew' : '#saveBtn');
  btn.disabled = true;
  try {
    const row = await D.saveDesign(title.slice(0, 80), asNew);
    $<HTMLInputElement>('#saveName').value = row.title;
    $('#saveNew').hidden = false;
    toast('cloud.saved');
    void renderDesigns();
  } catch (e) {
    fail(e);
  } finally {
    btn.disabled = false;
  }
}

/* ---------- print requests ---------- */

async function renderOrders(): Promise<void> {
  const list = $('#orderList');
  let rows: D.OrderRow[] = [];
  try {
    rows = await D.listOrders();
  } catch {
    /* the section stays hidden */
  }
  $('#ordersSec').hidden = rows.length === 0;
  list.replaceChildren(
    ...rows.map((o) => {
      const li = el<HTMLLIElement>('li');
      const what = `${t(`prod.${o.product}`)} ${o.size} × ${o.quantity} · ${date(o.created_at)}`;
      li.append(el('span', '', what), el('span', 'badge', t(`order.status.${o.status}`)));
      if (o.status === 'new') {
        const b = el<HTMLButtonElement>('button', '', t('order.cancel'));
        b.addEventListener('click', () =>
          D.cancelOrder(o.id)
            .then(() => {
              toast('order.cancelled');
              void renderOrders();
            })
            .catch(fail),
        );
        li.append(b);
      }
      return li;
    }),
  );
}

function syncOrderBox(): void {
  const can = isConfigured() && isGarment(st.prod);
  $('#orderBox').hidden = !can || !currentUser();
  $('#oSignIn').hidden = !can || !!currentUser();
}

async function sendOrder(): Promise<void> {
  const qty = Math.min(20, Math.max(1, Math.round(Number($<HTMLInputElement>('#oQty').value) || 1)));
  const note = $<HTMLTextAreaElement>('#oNote').value.trim().slice(0, 500);
  const btn = $<HTMLButtonElement>('#oSend');
  btn.disabled = true;
  try {
    await D.placeOrder(D.linkedDesign()?.title ?? itemName(), qty, note);
    $<HTMLTextAreaElement>('#oNote').value = '';
    $('#mReal').hidden = true;
    toast('order.sent');
  } catch (e) {
    fail(e);
  } finally {
    btn.disabled = false;
  }
}

/* ---------- links: ?d=<share slug> and ?open=<design id> ---------- */

function takeParam(name: string): string | null {
  const params = new URLSearchParams(location.search);
  const value = params.get(name);
  if (value === null) return null;
  params.delete(name);
  const rest = params.toString();
  history.replaceState(null, '', location.pathname + (rest ? `?${rest}` : '') + location.hash);
  return value;
}

/** ?open=<id>: a saved design by id, used by the admin panel to open a customer's design from an order. */
async function openByIdFromUrl(): Promise<void> {
  const id = takeParam('open');
  if (!id || !currentUser()) return;
  try {
    const opened = await D.openDesign(id);
    if (opened) toast('cloud.opened', { title: opened.title });
    else toast('share.notFound');
  } catch (e) {
    fail(e);
  }
}

async function openSharedFromUrl(): Promise<void> {
  const slug = takeParam('d');
  if (!slug) return;
  try {
    const shared = await D.fetchShared(slug);
    const prod = (shared?.data as { prod?: unknown } | null)?.prod;
    if (!shared || typeof prod !== 'string') {
      toast('share.notFound');
      return;
    }
    if (hasWorkOn(prod) && !(await ask(t('cloud.replace', { item: t(`prod.${prod}`) }), t('cloud.open')))) return;
    const opened = await D.applyDesign(shared.data);
    if (opened) {
      D.unlink(opened); // someone else's design: "Save" must create a copy, not overwrite
      toast('share.opened', { title: shared.title, author: shared.author ?? t('share.anon') });
    }
  } catch (e) {
    fail(e);
  }
}

/* ---------- wiring ---------- */

function bind(): void {
  $('#acct').addEventListener('click', openAccount);
  $('#askYes').addEventListener('click', () => answer(true));
  $('#askNo').addEventListener('click', () => answer(false));
  $('#oSignIn').addEventListener('click', () => {
    $('#mReal').hidden = true;
    openAccount();
  });
  $('#real').addEventListener('click', syncOrderBox);
  $('#oSend').addEventListener('click', () => void sendOrder());
  $('#saveBtn').addEventListener('click', () => void save(false));
  $('#saveNew').addEventListener('click', () => void save(true));

  $('#authForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const input = $<HTMLInputElement>('#authEmail');
    const email = input.value.trim();
    if (!input.checkValidity() || !email) return;
    const btn = $<HTMLButtonElement>('#authSend');
    btn.disabled = true;
    sendSignInLink(email)
      .then(() => {
        const msg = $('#authMsg');
        msg.textContent = t('auth.sent', { email });
        msg.hidden = false;
      })
      .catch(fail)
      .finally(() => (btn.disabled = false));
  });

  $('#acctNameSave').addEventListener('click', () => {
    const name = $<HTMLInputElement>('#acctName').value.trim().slice(0, 40);
    D.setDisplayName(name)
      .then(async () => {
        await refreshAccount();
        toast('acct.nameSaved');
      })
      .catch(fail);
  });
  $('#signOut').addEventListener('click', () => {
    void signOut().then(() => {
      D.forgetLinks();
      $('#mAcct').hidden = true;
      toast('acct.signedOut');
    });
  });
  $('#acctDelete').addEventListener('click', () => {
    void ask(t('acct.deleteAsk'), t('acct.delete')).then((yes) => {
      if (yes)
        D.deleteAccount()
          .then(() => {
            $('#mAcct').hidden = true;
            toast('acct.deleted');
          })
          .catch(fail);
    });
  });
}

/** Starts accounts if the site has a Supabase project; otherwise the account button stays hidden. */
export async function startCloud(showToast: Toast): Promise<void> {
  toast = showToast;
  const fromLink = location.hash.includes('access_token');
  const linkError = await initCloud();
  if (!isConfigured()) return;
  bind();
  onAuthChange(() => void refreshAccount());
  await refreshAccount();
  $('#acct').hidden = false;
  if (linkError) toast('auth.linkError', { msg: linkError });
  else if (fromLink && currentUser()) toast('auth.welcome');
  await openSharedFromUrl();
  await openByIdFromUrl();
}
