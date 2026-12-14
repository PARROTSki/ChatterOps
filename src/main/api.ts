/*
  Talks to the server (docs/API.md): every request goes to <server>/api/chatterops<path> with the sign-in token and
  this computer's headers, times out after 20 s, and comes back as an ApiResult (never thrown). Plain Node's fetch,
  so it runs in tests too.
*/
import type { ApiErrorBody } from '../shared/api';
import type { ApiResult, HttpMethod } from '../shared/bridge';
import { API_BASE } from '../shared/constants';

export interface ApiClientOptions {
  /** The server's address, e.g. "https://chatterops.example.com" (no trailing slash); null: this copy has none. */
  server(): string | null;
  token(): string | null;
  deviceId: string;
  version: string;
  platform: string;
  /** A 401 for a request made with `token`: the account was signed out on the server (switched off, expired…). */
  onSignedOut?(error: string, token: string): void;
  /** After each request: whether the server answered (false: no internet, or the server is down). */
  onReach?(reached: boolean): void;
  fetch?: typeof fetch;
}

export interface RequestOptions {
  /** false: no Authorization header (POST /login, GET /ping). */
  auth?: boolean;
  timeoutMs?: number;
}

export type BinaryResult =
  | { ok: true; status: number; data: Buffer; type: string }
  | { ok: false; status: number; error: string; code?: string };

export const TIMEOUT_MS = 20_000;

export const WORDS = {
  offline: 'ChatterOps couldn’t reach its server. Check the internet connection and try again.',
  timeout: 'The ChatterOps server took too long to answer. Check the internet connection and try again.',
  strange: 'The ChatterOps server gave an answer this app doesn’t understand. Try again in a moment.',
  moved: 'The ChatterOps server didn’t answer as expected. Try again later, or ask your admin for the latest version of the app.',
  noServer: 'This copy of ChatterOps can’t connect to a server. Ask your admin for the ChatterOps installer.',
} as const;

/** The words for an error the server didn’t explain. */
export function statusWords(status: number): string {
  if (status === 401) return 'You were signed out. Please sign in again.';
  if (status === 403) return 'Your account can’t do that.';
  if (status === 404) return 'The ChatterOps server doesn’t know that (error 404). Make sure the app is up to date.';
  if (status === 413) return 'That’s too big for the ChatterOps server.';
  if (status === 429) return 'Too many tries. Wait a little and try again.';
  if (status >= 500) return `The ChatterOps server had a problem (error ${status}). Try again in a moment.`;
  return `The ChatterOps server answered with error ${status}.`;
}

function isTimeout(err: unknown): boolean {
  const name = (err as { name?: string } | null)?.name;
  return name === 'TimeoutError' || name === 'AbortError';
}

export class ApiClient {
  constructor(private readonly o: ApiClientOptions) {}

  private headers(token: string | null, contentType?: string): Record<string, string> {
    const h: Record<string, string> = {
      Accept: 'application/json',
      'User-Agent': `ChatterOps/${this.o.version} (${this.o.platform})`,
      'X-ChatterOps-Device': this.o.deviceId,
      'X-ChatterOps-Version': this.o.version,
      'X-ChatterOps-Platform': this.o.platform,
    };
    if (token) h.Authorization = `Bearer ${token}`;
    if (contentType) h['Content-Type'] = contentType;
    return h;
  }

  private url(path: string): string | null {
    const server = this.o.server();
    return server ? `${server.replace(/\/+$/, '')}${API_BASE}${path}` : null;
  }

  /** A JSON request. `body` is sent as JSON (none for GET). */
  request<T>(method: HttpMethod, path: string, body?: unknown, opts: RequestOptions = {}): Promise<ApiResult<T>> {
    const hasBody = body !== undefined && method !== 'GET';
    return this.send<T>(method, path, hasBody ? JSON.stringify(body) : undefined, hasBody ? 'application/json' : undefined, opts);
  }

  /** A raw upload (a screenshot as image/jpeg). */
  upload<T>(path: string, data: Uint8Array, contentType: string, opts: RequestOptions = {}): Promise<ApiResult<T>> {
    return this.send<T>('PUT', path, data, contentType, { timeoutMs: 60_000, ...opts });
  }

  private async send<T>(
    method: HttpMethod,
    path: string,
    body: string | Uint8Array | undefined,
    contentType: string | undefined,
    opts: RequestOptions,
  ): Promise<ApiResult<T>> {
    const token = opts.auth === false ? null : this.o.token();
    const url = this.url(path);
    if (!url) return { ok: false, status: 0, error: WORDS.noServer, code: 'no_server' };
    let res: Response;
    try {
      res = await (this.o.fetch ?? fetch)(url, {
        method,
        headers: this.headers(token, contentType),
        body: body as BodyInit | undefined,
        signal: AbortSignal.timeout(opts.timeoutMs ?? TIMEOUT_MS),
        // Never followed: a redirect would resend the token (and turn a POST into a GET).
        redirect: 'manual',
      });
    } catch (err) {
      this.o.onReach?.(false);
      return isTimeout(err)
        ? { ok: false, status: 0, error: WORDS.timeout, code: 'timeout' }
        : { ok: false, status: 0, error: WORDS.offline, code: 'offline' };
    }
    let text = '';
    try {
      text = await res.text();
    } catch (err) {
      this.o.onReach?.(false);
      return isTimeout(err)
        ? { ok: false, status: 0, error: WORDS.timeout, code: 'timeout' }
        : { ok: false, status: 0, error: WORDS.offline, code: 'offline' };
    }
    // A proxy's error page (502, 503, 504) means the server itself didn't answer.
    this.o.onReach?.(res.status < 500);
    if (res.status >= 300 && res.status < 400) return { ok: false, status: res.status, error: WORDS.moved, code: 'moved' };
    let json: unknown = undefined;
    if (text) {
      try {
        json = JSON.parse(text);
      } catch {
        json = undefined;
      }
    }
    if (res.ok) {
      if (json === undefined && text) return { ok: false, status: res.status, error: WORDS.strange, code: 'strange' };
      return { ok: true, status: res.status, data: (json ?? null) as T };
    }
    const err = (json && typeof json === 'object' ? json : {}) as Partial<ApiErrorBody>;
    const error = typeof err.error === 'string' && err.error.trim() ? err.error.trim() : statusWords(res.status);
    const code = typeof err.code === 'string' ? err.code : undefined;
    if (res.status === 401 && token) this.o.onSignedOut?.(error, token);
    return code ? { ok: false, status: res.status, error, code } : { ok: false, status: res.status, error };
  }

  /** A file (a screenshot) as bytes. */
  async binary(path: string, opts: RequestOptions = {}): Promise<BinaryResult> {
    const token = opts.auth === false ? null : this.o.token();
    const url = this.url(path);
    if (!url) return { ok: false, status: 0, error: WORDS.noServer, code: 'no_server' };
    let res: Response;
    try {
      res = await (this.o.fetch ?? fetch)(url, {
        headers: { ...this.headers(token), Accept: 'image/*' },
        signal: AbortSignal.timeout(opts.timeoutMs ?? 60_000),
        redirect: 'manual',
      });
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        let error = statusWords(res.status);
        let code: string | undefined;
        try {
          const json = JSON.parse(text) as Partial<ApiErrorBody>;
          if (typeof json.error === 'string') error = json.error;
          if (typeof json.code === 'string') code = json.code;
        } catch {
          // Not JSON: the words above.
        }
        if (res.status === 401 && token) this.o.onSignedOut?.(error, token);
        return code ? { ok: false, status: res.status, error, code } : { ok: false, status: res.status, error };
      }
      const data = Buffer.from(await res.arrayBuffer());
      return { ok: true, status: res.status, data, type: res.headers.get('content-type') || 'application/octet-stream' };
    } catch (err) {
      return isTimeout(err)
        ? { ok: false, status: 0, error: WORDS.timeout, code: 'timeout' }
        : { ok: false, status: 0, error: WORDS.offline, code: 'offline' };
    }
  }
}
