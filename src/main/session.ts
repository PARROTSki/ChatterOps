/*
  Who is signed in: signing in and out, the token (kept encrypted by config.ts), the account and the server's rules,
  and what the window sees of it (SessionInfo). The only place that holds the token; the window never gets it. The
  server's address stays in here: never shown, logged or kept on the computer (src/main/server.ts).
*/
import os from 'node:os';
import type { LoginAnswer, Me, MeAnswer, PublicSettings } from '../shared/api';
import type { ApiResult, SessionInfo } from '../shared/bridge';
import { ApiClient, WORDS } from './api';
import type { ConfigStore } from './config';
import { serverKey } from './server';
import { normalizeServerUrl } from './validate';

export interface SessionOptions {
  version: string;
  platform: NodeJS.Platform;
  /** The server: the one built in (src/main/server.ts), or a development copy's CHATTEROPS_SERVER. */
  server: string | null;
  log: { info(...p: unknown[]): void; warn(...p: unknown[]): void };
  /** Whether the server answered each request (online or not). */
  onReach?(reached: boolean): void;
}

const PLATFORM_NAME: Record<string, string> = { win32: 'Windows', darwin: 'macOS', linux: 'Linux' };

/** "DESKTOP-4KQ2 (Windows)", what the server shows as the computer a shift runs on. */
export function deviceName(platform: NodeJS.Platform = process.platform, host: string = os.hostname()): string {
  const name = host.replace(/\.local$/i, '').trim() || 'This computer';
  const label = ` (${PLATFORM_NAME[platform] ?? platform})`;
  return name.slice(0, 80 - label.length) + label;
}

function isMe(v: unknown): v is Me {
  const o = v as Partial<Me> | null;
  return !!o && typeof o === 'object' && typeof o.id === 'number' && typeof o.username === 'string' && typeof o.role === 'string';
}

export class Session {
  readonly api: ApiClient;
  /** null: this copy has no server (built without one); every request then says so. */
  private readonly serverUrl: string | null;
  /** What stands for the server in what's kept on this computer (the token, the shift being monitored). */
  readonly serverKey: string;
  private token: string | null = null;
  private me: Me | null = null;
  private settings: PublicSettings | null = null;
  private notice: string | null = null;
  /** Signing out here: the server's own answer to it isn't news. */
  private leaving = false;
  private readonly listeners = new Set<(info: SessionInfo) => void>();

  constructor(
    private readonly config: ConfigStore,
    private readonly o: SessionOptions,
  ) {
    const chosen = o.server ? normalizeServerUrl(o.server) : null;
    this.serverUrl = chosen?.ok ? chosen.value : null;
    this.serverKey = serverKey(this.serverUrl);
    config.adoptServerKey(this.serverUrl, this.serverKey);
    this.api = new ApiClient({
      server: () => this.serverUrl,
      token: () => this.token,
      deviceId: config.deviceId,
      version: o.version,
      platform: o.platform,
      onSignedOut: (error, token) => this.signedOutByWebsite(error, token),
      onReach: o.onReach,
    });
  }

  /** Reads the saved token (and the account it was for) at start. */
  async load(): Promise<void> {
    this.token = await this.config.readToken(this.serverKey);
    if (this.token) {
      this.me = this.config.me;
      this.settings = this.config.settings;
    }
    if (!this.serverUrl) this.o.log.warn('This copy has no server built in: it can’t sign in.');
    this.o.log.info(this.token ? `Signed in as ${this.me?.username ?? '?'} (${this.me?.role ?? '?'}); token kept ${this.config.tokenKind}.` : 'Not signed in.');
  }

  info(): SessionInfo {
    const signedIn = this.token !== null;
    return {
      signedIn,
      me: signedIn ? this.me : null,
      settings: signedIn ? this.settings : null,
      notice: this.notice,
    };
  }

  /** The account to work for: signed in, known, and its own password chosen. */
  get account(): Me | null {
    return this.token && this.me && !this.me.mustChangePassword ? this.me : null;
  }

  get currentSettings(): PublicSettings | null {
    return this.token ? this.settings : null;
  }

  /** "<server key>#<user id>": things remembered per account. */
  get userKey(): string | null {
    return this.me ? `${this.serverKey}#${this.me.id}` : null;
  }

  /** Screenshots an earlier version queued under the server's full address go by its key now (config.adoptServerKey). */
  adoptQueuedShots(queue: { retag(from: string, to: string): number }): void {
    if (this.serverUrl) queue.retag(this.serverUrl, this.serverKey);
  }

  onChange(listener: (info: SessionInfo) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private changed(): void {
    const info = this.info();
    for (const listener of this.listeners) {
      try {
        listener(info);
      } catch (err) {
        this.o.log.warn('A session listener failed:', err);
      }
    }
  }

  async signIn(username: string, password: string): Promise<ApiResult<SessionInfo>> {
    const r = await this.api.request<LoginAnswer>('POST', '/login', { username, password, deviceName: deviceName(this.o.platform) }, { auth: false });
    if (!r.ok) return r;
    const answer = r.data;
    if (!answer || typeof answer.token !== 'string' || !answer.token || !isMe(answer.me)) {
      return { ok: false, status: r.status, error: WORDS.strange, code: 'strange' };
    }
    this.token = answer.token;
    this.me = answer.me;
    this.settings = answer.settings ?? null;
    this.notice = null;
    await this.config.writeToken(answer.token, this.serverKey);
    this.config.setAccount(this.me, this.settings);
    this.o.log.info(`Signed in as ${this.me.username} (${this.me.role}).`);
    this.changed();
    return { ok: true, status: r.status, data: this.info() };
  }

  /** Signs out here (and on the server, when it can be reached in a few seconds). */
  async signOut(): Promise<SessionInfo> {
    if (this.token) {
      // Best effort: the token is forgotten here whatever the server answers.
      this.leaving = true;
      try {
        await this.api.request('POST', '/logout', {}, { timeoutMs: 5_000 });
      } finally {
        this.leaving = false;
      }
    }
    this.o.log.info('Signed out.');
    this.forget(null);
    return this.info();
  }

  /** The server said the token no longer works (switched off, signed out elsewhere, expired). */
  private signedOutByWebsite(error: string, token: string): void {
    if (token !== this.token || this.leaving) return;
    this.o.log.info(`Signed out by the server: ${error}`);
    this.forget(error || 'You were signed out. Please sign in again.');
  }

  private forget(notice: string | null): void {
    this.token = null;
    this.me = null;
    this.settings = null;
    this.notice = notice;
    // Memory first (so nothing uses the token any more), then the file.
    void this.config.writeToken(null);
    this.config.setAccount(null, null);
    this.changed();
  }

  /** GET /me again (after choosing a password, changing the name…), telling every window. */
  async refresh(): Promise<SessionInfo> {
    if (!this.token) return this.info();
    const r = await this.api.request<MeAnswer>('GET', '/me');
    if (r.ok && r.data && isMe(r.data.me)) {
      this.me = r.data.me;
      this.settings = r.data.settings ?? this.settings;
      this.config.setAccount(this.me, this.settings);
      this.changed();
    }
    return this.info();
  }

  /** The server's rules came with a state: kept, and told to the window when they changed. */
  setSettings(settings: PublicSettings): void {
    if (!this.token || JSON.stringify(settings) === JSON.stringify(this.settings)) return;
    this.settings = settings;
    this.config.setAccount(this.me, settings);
    this.changed();
  }
}
