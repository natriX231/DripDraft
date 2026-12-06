// A small Supabase client with no dependencies: email sign-in links, sessions with token refresh,
// the REST API (PostgREST), database functions and storage uploads.
//
// Only the publishable key ever reaches the browser. It has no rights of its own: requests run as
// the anonymous role or as the signed-in user, and the database's Row Level Security decides.

export interface CloudUser {
  id: string;
  email: string;
}

interface Session {
  access_token: string;
  refresh_token: string;
  /** seconds since the epoch */
  expires_at: number;
  user: CloudUser;
}

export class CloudError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code = '',
    readonly hint = '',
  ) {
    super(message);
  }
}

const SESSION_KEY = 'dripdraft-auth';
const config = { url: '', key: '' };
let session: Session | null = null;
let refreshing: Promise<boolean> | null = null;
const listeners = new Set<() => void>();

export const isConfigured = (): boolean => !!config.url && !!config.key;
export const currentUser = (): CloudUser | null => session?.user ?? null;
export const apiOrigin = (): string => config.url;

export function onAuthChange(fn: () => void): void {
  listeners.add(fn);
}

function setSession(s: Session | null): void {
  session = s;
  try {
    if (s) localStorage.setItem(SESSION_KEY, JSON.stringify(s));
    else localStorage.removeItem(SESSION_KEY);
  } catch {
    /* storage unavailable: the session lasts until the page closes */
  }
  listeners.forEach((fn) => fn());
}

function readSession(): Session | null {
  try {
    const s = JSON.parse(localStorage.getItem(SESSION_KEY) ?? 'null') as Partial<Session> | null;
    if (
      s &&
      typeof s.access_token === 'string' &&
      typeof s.refresh_token === 'string' &&
      typeof s.expires_at === 'number' &&
      typeof s.user?.id === 'string'
    )
      return s as Session;
  } catch {
    /* corrupt or unavailable */
  }
  return null;
}

const now = (): number => Math.floor(Date.now() / 1000);

async function call(path: string, init: RequestInit = {}, auth = true): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set('apikey', config.key);
  if (auth) {
    const s = await validSession();
    if (s) headers.set('Authorization', `Bearer ${s.access_token}`);
  }
  return fetch(config.url + path, { ...init, headers });
}

async function parse(res: Response): Promise<unknown> {
  const text = await res.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  if (!res.ok) {
    const e = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
    const message = String(e.message ?? e.msg ?? e.error_description ?? e.error ?? res.statusText ?? 'error');
    throw new CloudError(message, res.status, String(e.code ?? e.error_code ?? ''), String(e.hint ?? ''));
  }
  return body;
}

async function fetchUser(token: string): Promise<CloudUser> {
  const res = await fetch(`${config.url}/auth/v1/user`, {
    headers: { apikey: config.key, Authorization: `Bearer ${token}` },
  });
  const u = (await parse(res)) as { id?: unknown; email?: unknown };
  if (typeof u.id !== 'string') throw new CloudError('invalid user', 500);
  return { id: u.id, email: typeof u.email === 'string' ? u.email : '' };
}

async function refresh(): Promise<boolean> {
  const s = session;
  if (!s) return false;
  try {
    const res = await fetch(`${config.url}/auth/v1/token?grant_type=refresh_token`, {
      method: 'POST',
      headers: { apikey: config.key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh_token: s.refresh_token }),
    });
    if (res.status === 400 || res.status === 401 || res.status === 403) {
      setSession(null); // the refresh token was revoked or expired: signed out
      return false;
    }
    const t = (await parse(res)) as { access_token: string; refresh_token: string; expires_in: number };
    setSession({
      ...s,
      access_token: t.access_token,
      refresh_token: t.refresh_token,
      expires_at: now() + t.expires_in,
    });
    return true;
  } catch {
    return false; // offline: keep the session and try again later
  }
}

async function validSession(): Promise<Session | null> {
  if (session && session.expires_at - 60 < now()) {
    refreshing ??= refresh().finally(() => (refreshing = null));
    await refreshing;
  }
  return session;
}

/**
 * Loads the configuration and the saved session, and finishes a sign-in when the page was opened
 * from an email link. Returns an error message from the link, if any.
 */
export async function initCloud(): Promise<string | null> {
  try {
    const res = await fetch('config.json', { cache: 'no-store' });
    const c = (await res.json()) as { supabaseUrl?: unknown; supabaseKey?: unknown };
    config.url = typeof c.supabaseUrl === 'string' ? c.supabaseUrl : '';
    config.key = typeof c.supabaseKey === 'string' ? c.supabaseKey : '';
  } catch {
    return null; // no configuration: the site works without accounts
  }
  if (!isConfigured()) return null;
  session = readSession();
  // the link can also arrive in a page that is already open (same tab)
  window.addEventListener('hashchange', () => void consumeLink());
  const fromLink = await consumeLink();
  if (fromLink !== undefined) return fromLink;
  if (session) {
    await validSession();
    listeners.forEach((fn) => fn());
  }
  return null;
}

/**
 * Finishes a sign-in from the email link's #access_token=… fragment. Returns undefined when the
 * address has no such fragment, null on success, or the error message.
 */
async function consumeLink(): Promise<string | null | undefined> {
  const hash = new URLSearchParams(location.hash.slice(1));
  if (!hash.has('access_token') && !hash.has('error_description')) return undefined;
  // the tokens or error from the email link must not stay in the address bar or history
  history.replaceState(null, '', location.pathname + location.search);
  const error = hash.get('error_description');
  if (error) return error.replace(/\+/g, ' ');
  const access = hash.get('access_token') ?? '';
  const refreshToken = hash.get('refresh_token') ?? '';
  const expiresIn = Number(hash.get('expires_in')) || 3600;
  try {
    const user = await fetchUser(access); // the server confirms the token before it is trusted
    setSession({ access_token: access, refresh_token: refreshToken, expires_at: now() + expiresIn, user });
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : 'sign-in failed';
  }
}

/** Emails a sign-in link that brings the user back to this page. */
export async function sendSignInLink(email: string): Promise<void> {
  const back = location.origin + location.pathname;
  await parse(
    await call(
      `/auth/v1/otp?redirect_to=${encodeURIComponent(back)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, create_user: true }),
      },
      false,
    ),
  );
}

export async function signOut(): Promise<void> {
  try {
    if (session) await call('/auth/v1/logout', { method: 'POST' });
  } catch {
    /* signed out locally anyway */
  } finally {
    setSession(null);
  }
}

/** Forgets the local session without calling the server (after the account was deleted). */
export const dropSession = (): void => setSession(null);

export interface RestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  body?: unknown;
  /** return the changed rows */
  returning?: boolean;
  /** expect exactly one row and return it as an object */
  single?: boolean;
}

/** A request to the REST API, e.g. rest('designs?select=id,title&order=updated_at.desc'). */
export async function rest<T = unknown>(path: string, o: RestOptions = {}): Promise<T> {
  const headers: Record<string, string> = {};
  if (o.body !== undefined) headers['Content-Type'] = 'application/json';
  if (o.returning) headers.Prefer = 'return=representation';
  if (o.single) headers.Accept = 'application/vnd.pgrst.object+json';
  const res = await call(`/rest/v1/${path}`, {
    method: o.method ?? 'GET',
    headers,
    body: o.body === undefined ? undefined : JSON.stringify(o.body),
  });
  return (await parse(res)) as T;
}

/** Calls a database function, e.g. rpc('gallery', { lim: 24 }). */
export async function rpc<T = unknown>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const res = await call(`/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
  });
  return (await parse(res)) as T;
}

const objectPath = (bucket: string, path: string): string =>
  `${encodeURIComponent(bucket)}/${path.split('/').map(encodeURIComponent).join('/')}`;

export async function upload(bucket: string, path: string, data: Blob): Promise<void> {
  const res = await call(`/storage/v1/object/${objectPath(bucket, path)}`, {
    method: 'POST',
    headers: { 'Content-Type': data.type || 'application/octet-stream', 'x-upsert': 'true' },
    body: data,
  });
  await parse(res);
}

export async function removeFile(bucket: string, path: string): Promise<void> {
  await parse(await call(`/storage/v1/object/${objectPath(bucket, path)}`, { method: 'DELETE' }));
}

export const publicUrl = (bucket: string, path: string): string =>
  `${config.url}/storage/v1/object/public/${objectPath(bucket, path)}`;
