/*
  The preload script: gives the window `window.chatterops` (src/shared/bridge.ts) and nothing else. It runs sandboxed
  (only Electron's renderer modules can be used; scripts/build.mjs bundles it into one file). Every call goes to the
  main process through ipcRenderer.invoke on the channel names in bridge.ts; events come back on one channel.
*/
import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import {
  IPC,
  SHOT_SCHEME,
  type ApiResult,
  type BridgeEvents,
  type ChatterOpsBridge,
  type HttpMethod,
  type MonitorState,
  type Prefs,
  type ScreenAccess,
  type SessionInfo,
  type UpdateState,
} from '../shared/bridge';
import type { ChatterState } from '../shared/api';

type Listener = (payload: unknown) => void;

const EVENTS: ReadonlySet<string> = new Set<keyof BridgeEvents>(['session', 'monitor', 'alerts', 'navigate', 'theme', 'prefs', 'update']);
const listeners = new Map<string, Set<Listener>>();

ipcRenderer.on(IPC.event, (_event: IpcRendererEvent, message: unknown) => {
  if (!message || typeof message !== 'object') return;
  const { event, payload } = message as { event?: unknown; payload?: unknown };
  if (typeof event !== 'string') return;
  // A copy: a listener may stop listening while it's being told.
  for (const listener of [...(listeners.get(event) ?? [])]) {
    try {
      listener(payload);
    } catch (err) {
      console.error(`A "${event}" listener failed:`, err);
    }
  }
});

function invoke<T>(channel: string, ...args: unknown[]): Promise<T> {
  return ipcRenderer.invoke(channel, ...args) as Promise<T>;
}

const bridge: ChatterOpsBridge = {
  // The version is written in at build time (scripts/build.mjs), from package.json.
  app: { version: process.env.CHATTEROPS_BUILD_VERSION ?? '0.0.0', platform: process.platform },

  getSession: () => invoke<SessionInfo>(IPC.getSession),
  signIn: (input) => invoke<ApiResult<SessionInfo>>(IPC.signIn, input),
  signOut: () => invoke<SessionInfo>(IPC.signOut),
  refreshSession: () => invoke<SessionInfo>(IPC.refreshSession),

  api<T = unknown>(method: HttpMethod, path: string, body?: unknown): Promise<ApiResult<T>> {
    return invoke<ApiResult<T>>(IPC.api, method, path, body);
  },

  monitor: {
    state: () => invoke<MonitorState>(IPC.monitorState),
    clockIn: () => invoke<ApiResult<ChatterState>>(IPC.clockIn),
    clockOut: () => invoke<ApiResult<ChatterState>>(IPC.clockOut),
    startBreak: (kind) => invoke<ApiResult<ChatterState>>(IPC.startBreak, kind),
    endBreak: () => invoke<ApiResult<ChatterState>>(IPC.endBreak),
    takeOver: () => invoke<ApiResult<ChatterState>>(IPC.takeOver),
    requestScreenAccess: () => invoke<ScreenAccess>(IPC.requestScreenAccess),
    relaunch: () => invoke<void>(IPC.relaunch),
  },

  alerts: {
    unread: () => invoke<number>(IPC.alertsUnread),
    markSeen: (upTo) => invoke<number>(IPC.alertsSeen, upTo),
  },

  shotUrl(id, size) {
    const n = Math.trunc(Number(id));
    const safe = Number.isFinite(n) && n > 0 ? n : 0;
    return `${SHOT_SCHEME}://shot/${safe}${size === 'thumb' ? '/thumb' : ''}`;
  },

  prefs: {
    get: () => invoke<Prefs>(IPC.prefsGet),
    set: (patch) => invoke<Prefs>(IPC.prefsSet, patch),
  },
  theme: () => invoke<'light' | 'dark'>(IPC.theme),
  openExternal: (url) => invoke<void>(IPC.openExternal, url),
  copy: (text) => invoke<void>(IPC.copy, text),

  updates: {
    state: () => invoke<UpdateState>(IPC.updatesState),
    check: () => invoke<UpdateState>(IPC.updatesCheck),
    install: () => invoke<boolean>(IPC.updatesInstall),
    download: () => invoke<boolean>(IPC.updatesDownload),
  },

  on(event, listener) {
    if (!EVENTS.has(event) || typeof listener !== 'function') return () => {};
    let set = listeners.get(event);
    if (!set) listeners.set(event, (set = new Set()));
    const own = listener as Listener;
    set.add(own);
    return () => {
      set.delete(own);
    };
  },
};

contextBridge.exposeInMainWorld('chatterops', bridge);
