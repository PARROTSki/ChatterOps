/*
  What the preload script exposes to the window as `window.chatterops` (src/preload/index.ts), and the events the main
  process sends it. The window never talks to the network itself: every request goes through the main process, which
  adds the sign-in token (src/main/api.ts).
*/
import type { AlertView, BreakKind, ChatterState, Me, PublicSettings, Role } from './api';

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

/** An API call's outcome: never thrown across the bridge. */
export type ApiResult<T> =
  | { ok: true; status: number; data: T }
  | { ok: false; status: number; error: string; code?: string };

export interface SessionInfo {
  signedIn: boolean;
  me: Me | null;
  settings: PublicSettings | null;
  /** Why the app went back to sign-in (switched off, signed out elsewhere…), shown once. */
  notice: string | null;
}

export type ScreenAccess = 'granted' | 'denied' | 'not-determined' | 'restricted' | 'unknown';

/** What the monitoring on this computer is doing (chatters). */
export interface MonitorState {
  /** The website's latest answer (null before the first one, and for admins). */
  chatter: ChatterState | null;
  /** Sampling and screenshots are running (clocked in, not on a break, this computer's shift). */
  active: boolean;
  /** macOS needs Screen Recording permission; Windows always says granted. */
  screenAccess: ScreenAccess;
  /** Reading the app in front works (`unavailable` on systems where it can't, e.g. Linux without xdotool). */
  foreground: 'ok' | 'unavailable' | 'needs-permission';
  /** The website answered the last request. */
  online: boolean;
  lastShotAt: string | null;
  nextShotAt: string | null;
  /** Waiting to be sent (no internet, or the website down). */
  queued: { shots: number; samples: number };
  /** The shift belongs to another computer: "Continue here?" (POST /my/take-over). */
  otherDevice: string | null;
  /** A problem to show the chatter, in words (e.g. "Screenshots couldn't be taken: …"). */
  problem: string | null;
}

export interface Prefs {
  theme: 'system' | 'light' | 'dark';
  /** Start ChatterOps when the computer starts. */
  openAtLogin: boolean;
  /** Show the computer's notifications (admins: new alerts; chatters: break over, inactivity warning). */
  notifications: boolean;
}

export interface AlertsEvent {
  unread: number;
  /** Alerts that just arrived (newest first). */
  fresh: AlertView[];
}

/**
 * New versions of the program (src/main/updates/). How this computer gets them (`support`):
 * - `auto`: Windows downloads them in the background and installs them itself (when the program quits; for a chatter,
 *   a minute after they clock out; or now with "Restart to update");
 * - `download`: a Mac is told a new version is out, and downloads it in the browser (an app without an Apple Developer
 *   ID can't replace itself);
 * - `none`: nothing (Linux, a development copy, tests).
 */
export interface UpdateState {
  support: 'auto' | 'download' | 'none';
  /**
   * idle: nothing going on (up to date when `checkedAt` is set); checking; downloading (Windows, `percent`); ready
   * (Windows: downloaded, waiting for a restart); available (Mac: `version` can be downloaded); error (`error` says why,
   * in words); unsupported (support `none`).
   */
  state: 'idle' | 'checking' | 'downloading' | 'ready' | 'available' | 'error' | 'unsupported';
  /** The new version (downloading, ready, available). */
  version: string | null;
  /** How much of it is downloaded, 0–100 (downloading). */
  percent: number | null;
  /** What went wrong, in words (error). */
  error: string | null;
  /** When the last check finished (ISO). */
  checkedAt: string | null;
}

/** Where a click (a notification, the tray) wants the window to go. */
export interface NavigateEvent {
  page: 'live' | 'violations' | 'violation' | 'shifts' | 'shift' | 'chatters' | 'teams' | 'apps' | 'admins' | 'settings' | 'account';
  id?: number;
}

export interface BridgeEvents {
  session: SessionInfo;
  monitor: MonitorState;
  alerts: AlertsEvent;
  navigate: NavigateEvent;
  /** The system's light/dark changed, or the theme preference did: what to show now. */
  theme: 'light' | 'dark';
  /** This computer's preferences changed (also by the program itself: "start with the computer" at a first sign-in). */
  prefs: Prefs;
  /** Program updates: a check started or ended, a download moved on, a new version is ready or out. */
  update: UpdateState;
}

export interface ChatterOpsBridge {
  app: { version: string; platform: 'win32' | 'darwin' | 'linux' | string };

  // ---- Session ----
  getSession(): Promise<SessionInfo>;
  signIn(input: { username: string; password: string }): Promise<ApiResult<SessionInfo>>;
  signOut(): Promise<SessionInfo>;
  /** After POST /me/password (or PATCH /me) worked: read /me again and tell every window. */
  refreshSession(): Promise<SessionInfo>;

  /** Any API route (docs/API.md), with the sign-in token added. `path` starts with "/", e.g. "/live". */
  api<T = unknown>(method: HttpMethod, path: string, body?: unknown): Promise<ApiResult<T>>;

  // ---- Chatters: the monitoring on this computer ----
  monitor: {
    state(): Promise<MonitorState>;
    clockIn(): Promise<ApiResult<ChatterState>>;
    clockOut(): Promise<ApiResult<ChatterState>>;
    /** The long break or a short one. */
    startBreak(kind: BreakKind): Promise<ApiResult<ChatterState>>;
    endBreak(): Promise<ApiResult<ChatterState>>;
    takeOver(): Promise<ApiResult<ChatterState>>;
    /** macOS: asks for Screen Recording (the system prompt) and opens System Settings → Privacy → Screen Recording. */
    requestScreenAccess(): Promise<ScreenAccess>;
    /** macOS needs the app restarted after Screen Recording is allowed. */
    relaunch(): Promise<void>;
  };

  // ---- Admins ----
  alerts: {
    /** Unread count now (the main process polls GET /alerts every 15 s and sends `alerts` events). */
    unread(): Promise<number>;
    markSeen(upTo: number): Promise<number>;
  };
  /** The address of a screenshot for <img src>: served by the main process with the token (co-img://). */
  shotUrl(id: number, size?: 'full' | 'thumb'): string;

  // ---- This computer ----
  prefs: {
    get(): Promise<Prefs>;
    set(patch: Partial<Prefs>): Promise<Prefs>;
  };
  /** The theme to show now (from the preference and the system's). */
  theme(): Promise<'light' | 'dark'>;
  /** Opens an http(s) address in the browser. */
  openExternal(url: string): Promise<void>;
  /** Copies text to the clipboard. */
  copy(text: string): Promise<void>;

  // ---- Program updates ----
  updates: {
    state(): Promise<UpdateState>;
    /** Looks for a new version now; resolves with the state once the check is done. */
    check(): Promise<UpdateState>;
    /**
     * Windows: restarts ChatterOps to install the downloaded version (a chatter who is clocked in is asked first: they
     * stay clocked in). False when there's nothing to install or it was cancelled.
     */
    install(): Promise<boolean>;
    /** Mac: opens the new version's disk image (for this Mac's chip) in the browser. False when there's none. */
    download(): Promise<boolean>;
  };

  /** Listens to an event from the main process; returns the function that stops listening. */
  on<K extends keyof BridgeEvents>(event: K, listener: (payload: BridgeEvents[K]) => void): () => void;
}

/** The IPC channel names (main ↔ preload). */
export const IPC = {
  getSession: 'session:get',
  signIn: 'session:sign-in',
  signOut: 'session:sign-out',
  refreshSession: 'session:refresh',
  api: 'api:call',
  monitorState: 'monitor:state',
  clockIn: 'monitor:clock-in',
  clockOut: 'monitor:clock-out',
  startBreak: 'monitor:break-start',
  endBreak: 'monitor:break-end',
  takeOver: 'monitor:take-over',
  requestScreenAccess: 'monitor:screen-access',
  relaunch: 'monitor:relaunch',
  alertsUnread: 'alerts:unread',
  alertsSeen: 'alerts:seen',
  prefsGet: 'prefs:get',
  prefsSet: 'prefs:set',
  theme: 'theme:get',
  openExternal: 'app:open-external',
  copy: 'app:copy',
  updatesState: 'updates:state',
  updatesCheck: 'updates:check',
  updatesInstall: 'updates:install',
  updatesDownload: 'updates:download',
  /** Events main → window. */
  event: 'chatterops:event',
} as const;

/** The custom scheme screenshots are served under: co-img://shot/<id> and co-img://shot/<id>/thumb. */
export const SHOT_SCHEME = 'co-img';

export const ROLE_LABEL: Record<Role, string> = { head: 'Head Admin', admin: 'Admin', chatter: 'Chatter' };

declare global {
  interface Window {
    chatterops: ChatterOpsBridge;
  }
}
