/*
  Screenshots in the window: <img src="co-img://shot/<id>"> (and …/thumb), served by the main process, which fetches
  /shots/<id>[/thumb] with the sign-in token (the window never has it). A screenshot never changes, so each is kept in
  memory (64 MB at most, the least recently used go first) and asked once.
*/
import { protocol } from 'electron';
import { SHOT_SCHEME } from '../shared/bridge';
import type { BinaryResult } from './api';

const MAX_CACHE_BYTES = 64 * 1024 * 1024;

/** Must run before the app is ready: the scheme behaves like https (standard, secure, readable by the page). */
export function registerShotScheme(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: SHOT_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
  ]);
}

/** co-img://shot/12 → {id: 12, thumb: false}; co-img://shot/12/thumb → thumb. Null for anything else. */
export function parseShotUrl(url: string): { id: number; thumb: boolean } | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.protocol !== `${SHOT_SCHEME}:` || u.hostname !== 'shot') return null;
  const m = /^\/(\d{1,15})(\/thumb)?\/?$/.exec(u.pathname);
  if (!m) return null;
  const id = Number(m[1]);
  return id > 0 ? { id, thumb: !!m[2] } : null;
}

interface Cached {
  data: Buffer;
  type: string;
}

/** The least-recently-used cache of screenshots (a Map keeps insertion order: the first is the oldest use). */
export class ShotCache {
  private readonly items = new Map<string, Cached>();
  private bytes = 0;

  constructor(private readonly max: number = MAX_CACHE_BYTES) {}

  get(key: string): Cached | undefined {
    const hit = this.items.get(key);
    if (hit) {
      this.items.delete(key);
      this.items.set(key, hit);
    }
    return hit;
  }

  set(key: string, value: Cached): void {
    if (value.data.length > this.max) return;
    const old = this.items.get(key);
    if (old) {
      this.bytes -= old.data.length;
      this.items.delete(key);
    }
    this.items.set(key, value);
    this.bytes += value.data.length;
    for (const [k, v] of this.items) {
      if (this.bytes <= this.max) break;
      this.items.delete(k);
      this.bytes -= v.data.length;
    }
  }

  clear(): void {
    this.items.clear();
    this.bytes = 0;
  }

  get size(): number {
    return this.bytes;
  }
}

export class ShotImages {
  readonly cache = new ShotCache();
  private readonly loading = new Map<string, Promise<BinaryResult>>();

  constructor(
    private readonly o: {
      fetch(path: string): Promise<BinaryResult>;
      /** Which website and account the images belong to: the cache never mixes them. */
      scope(): string | null;
    },
  ) {}

  /** Serves the scheme (after the app is ready). */
  register(): void {
    protocol.handle(SHOT_SCHEME, (request) => this.respond(request.url));
  }

  async respond(url: string): Promise<Response> {
    const shot = parseShotUrl(url);
    if (!shot) return new Response(null, { status: 404 });
    const scope = this.o.scope();
    if (!scope) return new Response(null, { status: 401 });
    const key = `${scope}|${shot.id}|${shot.thumb ? 't' : 'f'}`;
    const hit = this.cache.get(key);
    if (hit) return this.answer(hit);
    let pending = this.loading.get(key);
    if (!pending) {
      pending = this.o.fetch(`/shots/${shot.id}${shot.thumb ? '/thumb' : ''}`);
      this.loading.set(key, pending);
      void pending.finally(() => this.loading.delete(key));
    }
    const r = await pending;
    if (!r.ok) return new Response(null, { status: r.status === 0 ? 502 : r.status });
    const value = { data: r.data, type: r.type };
    // Only kept when the same account is still signed in.
    if (this.o.scope() === scope) this.cache.set(key, value);
    return this.answer(value);
  }

  private answer(value: Cached): Response {
    return new Response(new Uint8Array(value.data), {
      status: 200,
      headers: {
        'Content-Type': value.type,
        'Content-Length': String(value.data.length),
        'Cache-Control': 'private, max-age=31536000, immutable',
        'Access-Control-Allow-Origin': '*',
      },
    });
  }

  clear(): void {
    this.cache.clear();
  }
}
