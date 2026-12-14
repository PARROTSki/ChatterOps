/*
  What the program keeps between runs, in config.json in the app data folder (never the server's address): this
  computer's id, the sign-in token (encrypted with the system's keychain through a SecretBox), the last known account, the
  preferences and a few remembered things. Plain Node (no Electron) so it can be tested: src/main/secrets.ts gives the
  real SecretBox.
*/
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Me, PublicSettings } from '../shared/api';
import type { Prefs } from '../shared/bridge';

/** Encrypts the token with the system's keychain (Windows DPAPI, macOS Keychain, Linux Secret Service). */
export interface SecretBox {
  /** Real encryption can be used here (false: the token is kept as plain text, marked so). */
  available(): Promise<boolean>;
  encrypt(text: string): Promise<Buffer>;
  /** `stale`: the keychain's key changed; encrypt it again. */
  decrypt(data: Buffer): Promise<{ text: string; stale: boolean }>;
}

/** The token as stored: `safe` = the keychain's encrypted bytes (base64), `plain` = as is (no keychain here). */
export interface StoredToken {
  kind: 'safe' | 'plain';
  value: string;
  /** The server it belongs to (its key, src/main/server.ts): it's never sent anywhere else. */
  server: string;
}

/** Remembered per account (key: "<server key>#<user id>"). */
export interface UserMemory {
  /** "Start ChatterOps when the computer starts" was set at this account's first sign-in. */
  startAtLoginDecided?: boolean;
}

/** A shift being monitored on this computer, so monitoring resumes after a restart even before the server answers. */
export interface ActiveShift {
  /** The server's key. */
  server: string;
  userId: number;
  shiftId: number;
  clockIn: string;
  /** The break it was on, if any (so a restart during a break doesn't start monitoring early). */
  breakId?: number | null;
  breakUntil?: string | null;
}

export interface WindowSpot {
  x: number;
  y: number;
  width: number;
  height: number;
  maximized?: boolean;
}

export type WindowKind = 'signin' | 'chatter' | 'admin';

interface ConfigData {
  version: 1;
  /** Kept by versions before 1.0.1 (the address typed on the sign-in screen): removed at start (adoptServerKey). */
  serverUrl?: string;
  deviceId?: string;
  token?: StoredToken | null;
  me?: Me | null;
  settings?: PublicSettings | null;
  prefs?: Partial<Prefs>;
  users?: Record<string, UserMemory>;
  activeShift?: ActiveShift | null;
  trayHintShown?: boolean;
  windows?: Partial<Record<WindowKind, WindowSpot>>;
}

export const DEFAULT_PREFS: Prefs = { theme: 'system', openAtLogin: false, notifications: true };

const THEMES: Prefs['theme'][] = ['system', 'light', 'dark'];

export function cleanPrefs(raw: unknown): Prefs {
  const p = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<keyof Prefs, unknown>>;
  return {
    theme: THEMES.includes(p.theme as Prefs['theme']) ? (p.theme as Prefs['theme']) : DEFAULT_PREFS.theme,
    openAtLogin: typeof p.openAtLogin === 'boolean' ? p.openAtLogin : DEFAULT_PREFS.openAtLogin,
    notifications: typeof p.notifications === 'boolean' ? p.notifications : DEFAULT_PREFS.notifications,
  };
}

function isObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function cleanSpot(v: unknown): WindowSpot | undefined {
  if (!isObject(v)) return undefined;
  const nums = ['x', 'y', 'width', 'height'].map((k) => v[k]);
  if (!nums.every((n) => typeof n === 'number' && Number.isFinite(n))) return undefined;
  const [x, y, width, height] = nums as number[];
  if (width < 100 || height < 100) return undefined;
  return { x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height), maximized: v.maximized === true };
}

export class ConfigStore {
  private data: ConfigData = { version: 1 };

  constructor(
    readonly file: string,
    private readonly box: SecretBox,
  ) {}

  /** Reads config.json; a damaged one is set aside (config.broken-<time>.json) and the program starts fresh. */
  load(): void {
    let text: string;
    try {
      text = fs.readFileSync(this.file, 'utf8');
    } catch {
      this.data = { version: 1 };
      return;
    }
    try {
      const parsed = JSON.parse(text) as unknown;
      if (!isObject(parsed)) throw new Error('not an object');
      this.data = { ...(parsed as Partial<ConfigData>), version: 1 };
    } catch {
      try {
        fs.renameSync(this.file, path.join(path.dirname(this.file), `config.broken-${Date.now()}.json`));
      } catch {
        // Nothing more to do: it's written anew below.
      }
      this.data = { version: 1 };
    }
  }

  /** Writes config.json through a temporary file, so a crash never leaves half a file. */
  save(): void {
    const text = JSON.stringify(this.data, null, 2);
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const temp = `${this.file}.tmp`;
    try {
      fs.writeFileSync(temp, text, { mode: 0o600 });
      fs.renameSync(temp, this.file);
    } catch {
      // Windows can refuse the rename while something (an antivirus) holds the file for a moment.
      fs.writeFileSync(this.file, text, { mode: 0o600 });
      try {
        fs.rmSync(temp, { force: true });
      } catch {
        // Left behind: harmless.
      }
    }
  }

  /**
   * Versions before 1.0.1 kept the server's address here (the token, the shift being monitored and each account's
   * memories went by it). Now they go by its key, and no address is kept: the ones for `url` are moved to `key`,
   * anything kept for another address goes. Once at start.
   */
  adoptServerKey(url: string | null, key: string): void {
    let changed = false;
    const isAddress = (v: unknown) => typeof v === 'string' && v.includes('://');
    if ('serverUrl' in this.data) {
      delete this.data.serverUrl;
      changed = true;
    }
    const token = this.data.token;
    if (isObject(token) && isAddress(token.server)) {
      if (url && token.server === url) token.server = key;
      else this.data.token = null;
      changed = true;
    }
    const shift = this.data.activeShift;
    if (isObject(shift) && isAddress(shift.server)) {
      if (url && shift.server === url) shift.server = key;
      else this.data.activeShift = null;
      changed = true;
    }
    if (isObject(this.data.users)) {
      const users: Record<string, UserMemory> = {};
      for (const [k, v] of Object.entries(this.data.users)) {
        const hash = k.lastIndexOf('#');
        const owner = hash > 0 ? k.slice(0, hash) : '';
        if (!isAddress(owner)) users[k] = v;
        else {
          changed = true;
          if (url && owner === url) users[`${key}${k.slice(hash)}`] = v;
        }
      }
      if (changed) this.data.users = users;
    }
    if (changed) this.save();
  }

  /** This computer's id (a random UUID made once). */
  get deviceId(): string {
    const id = this.data.deviceId;
    if (typeof id === 'string' && /^[0-9a-f-]{36}$/i.test(id)) return id;
    this.data.deviceId = randomUUID();
    this.save();
    return this.data.deviceId;
  }

  /** The token for `server` (its key), decrypted; null when there's none, it's for another server, or it can't be read here. */
  async readToken(server: string): Promise<string | null> {
    const t = this.data.token;
    if (!t || !isObject(t) || typeof t.value !== 'string' || !t.value || t.server !== server) return null;
    if (t.kind === 'plain') {
      // Kept plain because the keychain wasn't there; encrypt it now if it is.
      if (await this.safeAvailable()) await this.writeToken(t.value, server);
      return t.value;
    }
    if (t.kind !== 'safe') return null;
    try {
      const { text, stale } = await this.box.decrypt(Buffer.from(t.value, 'base64'));
      if (!text) return null;
      if (stale) await this.writeToken(text, server);
      return text;
    } catch {
      // Encrypted by another computer or another user (a copied profile): sign in again.
      return null;
    }
  }

  async writeToken(token: string | null, server?: string): Promise<void> {
    if (!token || !server) {
      this.data.token = null;
      this.save();
      return;
    }
    if (await this.safeAvailable()) {
      try {
        const bytes = await this.box.encrypt(token);
        this.data.token = { kind: 'safe', value: bytes.toString('base64'), server };
        this.save();
        return;
      } catch {
        // Falls through to plain: better than not staying signed in.
      }
    }
    this.data.token = { kind: 'plain', value: token, server };
    this.save();
  }

  /** How the token is kept now (null: no token). */
  get tokenKind(): StoredToken['kind'] | null {
    return this.data.token?.kind ?? null;
  }

  private async safeAvailable(): Promise<boolean> {
    try {
      return await this.box.available();
    } catch {
      return false;
    }
  }

  /** The account last signed in (for starting without the internet). */
  get me(): Me | null {
    const me = this.data.me;
    return isObject(me) && typeof me.id === 'number' && typeof me.role === 'string' ? (me as unknown as Me) : null;
  }

  get settings(): PublicSettings | null {
    return isObject(this.data.settings) ? (this.data.settings as unknown as PublicSettings) : null;
  }

  setAccount(me: Me | null, settings: PublicSettings | null): void {
    this.data.me = me;
    this.data.settings = settings;
    this.save();
  }

  get prefs(): Prefs {
    return cleanPrefs(this.data.prefs);
  }

  setPrefs(patch: Partial<Prefs>): Prefs {
    this.data.prefs = cleanPrefs({ ...this.prefs, ...patch });
    this.save();
    return this.prefs;
  }

  user(key: string): UserMemory {
    const u = this.data.users?.[key];
    return isObject(u) ? { ...(u as UserMemory) } : {};
  }

  setUser(key: string, patch: UserMemory): void {
    this.data.users = { ...(isObject(this.data.users) ? this.data.users : {}), [key]: { ...this.user(key), ...patch } };
    this.save();
  }

  get activeShift(): ActiveShift | null {
    const a = this.data.activeShift;
    if (!isObject(a)) return null;
    return typeof a.shiftId === 'number' && typeof a.userId === 'number' && typeof a.server === 'string'
      ? (a as unknown as ActiveShift)
      : null;
  }

  setActiveShift(shift: ActiveShift | null): void {
    const now = this.data.activeShift ?? null;
    if (JSON.stringify(now) === JSON.stringify(shift)) return;
    this.data.activeShift = shift;
    this.save();
  }

  get trayHintShown(): boolean {
    return this.data.trayHintShown === true;
  }

  setTrayHintShown(): void {
    this.data.trayHintShown = true;
    this.save();
  }

  windowSpot(kind: WindowKind): WindowSpot | undefined {
    return cleanSpot(this.data.windows?.[kind]);
  }

  setWindowSpot(kind: WindowKind, spot: WindowSpot): void {
    this.data.windows = { ...(isObject(this.data.windows) ? this.data.windows : {}), [kind]: spot };
    this.save();
  }
}
