/*
  Checks for everything the window sends the main process (src/main/ipc.ts). The window is our own page, but it shows
  data from the website, so nothing it sends is trusted blindly. Plain functions, no Electron: unit-tested.
*/
import type { BreakKind } from '../shared/api';
import type { HttpMethod, Prefs } from '../shared/bridge';

export type Checked<T> = { ok: true; value: T } | { ok: false; error: string };

export const METHODS: readonly HttpMethod[] = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];
export const MAX_PATH = 2048;
export const MAX_BODY_BYTES = 1024 * 1024;

/** A route's path: letters, digits and - . _ ~ / only (no %, so no encoded dots or slashes). */
const PATH = /^\/[A-Za-z0-9._~\-/]*$/;
/** Its query: the usual query characters, no spaces, no #. */
const QUERY = /^[A-Za-z0-9._~\-=&%+,:@!$'()*;/]*$/;

/** Routes the window can't call through api(): they'd hand it the token or leave the main process out of step. */
const RESERVED = new Set(['/login', '/logout']);

function fail<T>(error: string): Checked<T> {
  return { ok: false, error };
}

export function checkApiPath(path: unknown): Checked<string> {
  if (typeof path !== 'string' || !path || path.length > MAX_PATH) return fail('The address of the request isn’t valid.');
  const q = path.indexOf('?');
  const route = q === -1 ? path : path.slice(0, q);
  const query = q === -1 ? '' : path.slice(q + 1);
  if (!PATH.test(route) || route.includes('//')) return fail('The address of the request isn’t valid.');
  if (route.split('/').some((part) => part === '.' || part === '..')) return fail('The address of the request isn’t valid.');
  if (!QUERY.test(query)) return fail('The address of the request isn’t valid.');
  const bare = route.length > 1 ? route.replace(/\/+$/, '') : route;
  if (RESERVED.has(bare.toLowerCase())) return fail('Use signing in and out of ChatterOps for that.');
  return { ok: true, value: path };
}

/** api(method, path, body) from the window. */
export function checkApiCall(method: unknown, path: unknown, body: unknown): Checked<{ method: HttpMethod; path: string; body: unknown }> {
  if (typeof method !== 'string' || !METHODS.includes(method as HttpMethod)) return fail('That kind of request isn’t allowed.');
  const p = checkApiPath(path);
  if (!p.ok) return p;
  if (body === undefined || body === null) return { ok: true, value: { method: method as HttpMethod, path: p.value, body: undefined } };
  if (method === 'GET') return fail('A GET request has no body.');
  let json: string | undefined;
  try {
    json = JSON.stringify(body);
  } catch {
    return fail('What was sent can’t be read.');
  }
  if (json === undefined) return fail('What was sent can’t be read.');
  if (Buffer.byteLength(json) > MAX_BODY_BYTES) return fail('What was sent is too big.');
  return { ok: true, value: { method: method as HttpMethod, path: p.value, body: JSON.parse(json) as unknown } };
}

export function checkSignIn(input: unknown): Checked<{ username: string; password: string }> {
  if (!input || typeof input !== 'object') return fail('Type your username and password.');
  const { username, password } = input as Record<string, unknown>;
  if (typeof username !== 'string' || !username.trim()) return fail('Type your username.');
  if (typeof password !== 'string' || !password) return fail('Type your password.');
  if (username.trim().length > 64) return fail('That username is too long.');
  if (password.length > 200) return fail('That password is too long.');
  return { ok: true, value: { username: username.trim(), password } };
}

/** Private network addresses, where plain http is allowed (a website in the office, tests). */
export function isLocalHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (h === 'localhost' || h.endsWith('.localhost') || h === '::1') return true;
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  return a === 127 || a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
}

/**
 * A server address ("chatterops.example.com", "https://chatterops.example.com/") → "https://chatterops.example.com".
 * https only, except on the computer itself or a private network (an office server, tests).
 */
export function normalizeServerUrl(input: unknown): Checked<string> {
  if (typeof input !== 'string' || !input.trim()) return fail('Type the website’s address.');
  let text = input.trim();
  if (text.length > 200) return fail('That address is too long.');
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) text = `https://${text}`;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return fail('That doesn’t look like a website address.');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return fail('The address must start with https://');
  if (url.username || url.password) return fail('The address can’t include a name or password.');
  if (!url.hostname) return fail('That doesn’t look like a website address.');
  if (url.search || url.hash) return fail('Type only the website’s address (without ? or #).');
  if (url.protocol === 'http:' && !isLocalHost(url.hostname)) return fail('The address must start with https:// (a secure connection).');
  const pathPart = url.pathname.replace(/\/+$/, '');
  return { ok: true, value: `${url.origin}${pathPart}` };
}

export function checkPrefsPatch(patch: unknown): Checked<Partial<Prefs>> {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return fail('Nothing to change.');
  const out: Partial<Prefs> = {};
  for (const [key, value] of Object.entries(patch as Record<string, unknown>)) {
    if (key === 'theme') {
      if (value !== 'system' && value !== 'light' && value !== 'dark') return fail('Pick System, Light or Dark.');
      out.theme = value;
    } else if (key === 'openAtLogin' || key === 'notifications') {
      if (typeof value !== 'boolean') return fail('That switch takes on or off.');
      out[key] = value;
    } else {
      return fail(`There’s no setting called “${key.slice(0, 40)}”.`);
    }
  }
  return { ok: true, value: out };
}

export function checkBreakKind(value: unknown): Checked<BreakKind> {
  return value === 'long' || value === 'short' ? { ok: true, value } : fail('Pick which break to take.');
}

export function checkAlertId(value: unknown): Checked<number> {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 2 ** 52) return fail('That isn’t an alert.');
  return { ok: true, value };
}

/** An address to open in the browser: http(s) only. */
export function checkExternalUrl(value: unknown): Checked<string> {
  if (typeof value !== 'string' || value.length > 4096) return fail('That isn’t a web address.');
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return fail('That isn’t a web address.');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return fail('Only web addresses can be opened.');
  if (url.username || url.password) return fail('That address can’t be opened.');
  return { ok: true, value: url.toString() };
}

/** Calls that take nothing (program updates): anything sent with them is refused (the preload never sends any). */
export function checkNothing(args: unknown[]): Checked<null> {
  return args.every((a) => a === undefined) ? { ok: true, value: null } : fail('That takes nothing.');
}

export function checkCopyText(value: unknown): Checked<string> {
  if (typeof value !== 'string') return fail('Only text can be copied.');
  if (value.length > 100_000) return fail('That’s too much to copy.');
  return { ok: true, value };
}

/**
 * Whether a message came from our own page: the built page in the app's folder (file://…/renderer/index.html, any
 * #route) or, in development, Vite's dev server.
 */
export function isAppPage(url: string | undefined | null, pageUrl: string, devServer: string | null): boolean {
  if (!url) return false;
  if (devServer) {
    try {
      if (new URL(url).origin === new URL(devServer).origin) return true;
    } catch {
      return false;
    }
  }
  // Compared decoded and in any case: Windows' file addresses may differ in a drive letter's case or in encoding.
  const strip = (u: string) => {
    const bare = u.split('#')[0].split('?')[0];
    try {
      return decodeURIComponent(bare).toLowerCase();
    } catch {
      return bare.toLowerCase();
    }
  };
  return url.startsWith('file:') && strip(url) === strip(pageUrl);
}
