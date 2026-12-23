/*
  What the window can ask the main process (window.chatterops, src/shared/bridge.ts). Every handler checks that the
  message comes from our own page and checks what it was sent (validate.ts). API answers never throw across the
  bridge: they come back as ApiResult.
*/
import { clipboard, ipcMain, type IpcMainInvokeEvent } from 'electron';
import type { AlertList, ChatterState, LiveBoard } from '../shared/api';
import { IPC, type ApiResult, type MonitorState, type Prefs, type ScreenAccess, type SessionInfo, type UpdateState } from '../shared/bridge';
import type { AlertsWatcher } from './alerts';
import type { ChatterAction, Monitor } from './monitor/monitor';
import type { Session } from './session';
import { checkAlertId, checkApiCall, checkBreakKind, checkCopyText, checkExternalUrl, checkNothing, checkPrefsPatch, checkSignIn } from './validate';

export interface IpcDeps {
  session: Session;
  monitor: Monitor;
  alerts: AlertsWatcher;
  /** The sender's address is our own page. */
  isTrusted(url: string | undefined): boolean;
  signOut(): Promise<SessionInfo>;
  getPrefs(): Prefs;
  setPrefs(patch: Partial<Prefs>): Prefs;
  theme(): 'light' | 'dark';
  requestScreenAccess(): Promise<ScreenAccess>;
  relaunch(): void | Promise<void>;
  /** Opens an http(s) address (already checked) in the browser. */
  openExternal(url: string): Promise<void>;
  /** Program updates (src/main/updates/). */
  updates: { state(): UpdateState; check(): Promise<UpdateState>; download(): Promise<boolean> };
  /** Restarts to install a downloaded version (asks a chatter who is clocked in first). */
  installUpdate(): Promise<boolean>;
  log: { warn(...p: unknown[]): void };
}

/**
 * Routes whose answer is the chatter's state: the monitoring follows them even when the window calls them itself (and
 * what the chatter did there isn't announced back to them).
 */
const STATE_ROUTES = new Map<string, ChatterAction | undefined>([
  ['GET /my/state', undefined],
  ['POST /my/clock-in', 'clock-in'],
  ['POST /my/clock-out', 'clock-out'],
  ['POST /my/break', 'break'],
  ['POST /my/break/end', 'end-break'],
  ['POST /my/take-over', 'take-over'],
]);

function failure<T>(error: string, status = 0, code = 'invalid'): ApiResult<T> {
  return { ok: false, status, error, code };
}

export function registerIpc(d: IpcDeps): void {
  const handle = <A extends unknown[], R>(channel: string, fn: (...args: A) => R | Promise<R>) => {
    ipcMain.handle(channel, (event: IpcMainInvokeEvent, ...args: unknown[]) => {
      if (!d.isTrusted(event.senderFrame?.url)) throw new Error('This page can’t talk to ChatterOps.');
      return fn(...(args as A));
    });
  };

  /** For calls answering ApiResult: an unexpected error comes back as one too. */
  const safe = async <T>(work: () => Promise<ApiResult<T>>): Promise<ApiResult<T>> => {
    try {
      return await work();
    } catch (err) {
      d.log.warn('A request from the window failed:', err);
      return failure('Something went wrong in ChatterOps. Try again.', 0, 'error');
    }
  };

  handle(IPC.getSession, () => d.session.info());
  handle(IPC.signIn, (input: unknown) =>
    safe(async () => {
      const checked = checkSignIn(input);
      if (!checked.ok) return failure<SessionInfo>(checked.error);
      return d.session.signIn(checked.value.username, checked.value.password);
    }),
  );
  handle(IPC.signOut, () => d.signOut());
  handle(IPC.refreshSession, () => d.session.refresh());

  handle(IPC.api, (method: unknown, path: unknown, body: unknown) =>
    safe(async () => {
      const checked = checkApiCall(method, path, body);
      if (!checked.ok) return failure(checked.error);
      if (!d.session.info().signedIn) return failure('Sign in first.', 401, 'signed_out');
      const call = checked.value;
      const result = await d.session.api.request<unknown>(call.method, call.path, call.body);
      if (result.ok) afterApi(d, call.method, call.path, result.data);
      return result;
    }),
  );

  handle(IPC.monitorState, (): MonitorState => d.monitor.state());
  handle(IPC.clockIn, () => safe(() => d.monitor.clockIn()));
  handle(IPC.clockOut, () => safe(() => d.monitor.clockOut()));
  handle(IPC.startBreak, (kind: unknown) =>
    safe(async () => {
      const checked = checkBreakKind(kind);
      return checked.ok ? d.monitor.startBreak(checked.value) : failure<ChatterState>(checked.error);
    }),
  );
  handle(IPC.endBreak, () => safe(() => d.monitor.endBreak()));
  handle(IPC.takeOver, () => safe(() => d.monitor.takeOver()));
  handle(IPC.requestScreenAccess, () => d.requestScreenAccess());
  handle(IPC.relaunch, async () => {
    await d.relaunch();
  });

  handle(IPC.alertsUnread, () => d.alerts.unread);
  handle(IPC.alertsSeen, async (upTo: unknown) => {
    const checked = checkAlertId(upTo);
    return checked.ok ? d.alerts.markSeen(checked.value) : d.alerts.unread;
  });

  handle(IPC.prefsGet, () => d.getPrefs());
  handle(IPC.prefsSet, (patch: unknown) => {
    const checked = checkPrefsPatch(patch);
    if (!checked.ok) throw new Error(checked.error);
    return d.setPrefs(checked.value);
  });
  handle(IPC.theme, () => d.theme());
  handle(IPC.openExternal, async (url: unknown) => {
    const checked = checkExternalUrl(url);
    if (!checked.ok) throw new Error(checked.error);
    await d.openExternal(checked.value);
  });
  handle(IPC.copy, (text: unknown) => {
    const checked = checkCopyText(text);
    if (!checked.ok) throw new Error(checked.error);
    clipboard.writeText(checked.value);
  });

  // Program updates. None of them takes anything (whatever is sent is refused), and each does only what the state
  // allows (install: a downloaded version waits; download: one is on offer).
  const takesNothing = (args: unknown[]) => {
    const checked = checkNothing(args);
    if (!checked.ok) throw new Error(checked.error);
  };
  handle(IPC.updatesState, (...args: unknown[]): UpdateState => {
    takesNothing(args);
    return d.updates.state();
  });
  handle(IPC.updatesCheck, async (...args: unknown[]): Promise<UpdateState> => {
    takesNothing(args);
    try {
      return await d.updates.check();
    } catch (err) {
      d.log.warn('Checking for updates failed:', err);
      return d.updates.state();
    }
  });
  handle(IPC.updatesInstall, async (...args: unknown[]): Promise<boolean> => {
    takesNothing(args);
    try {
      return await d.installUpdate();
    } catch (err) {
      d.log.warn('Restarting to update failed:', err);
      return false;
    }
  });
  handle(IPC.updatesDownload, async (...args: unknown[]): Promise<boolean> => {
    takesNothing(args);
    try {
      return await d.updates.download();
    } catch (err) {
      d.log.warn('Opening the download failed:', err);
      return false;
    }
  });
}

/** The window called a route that changes what the main process tracks: keep it in step. */
function afterApi(d: IpcDeps, method: string, path: string, data: unknown): void {
  const route = path.split('?')[0].replace(/\/+$/, '');
  const key = `${method} ${route}`;
  if (STATE_ROUTES.has(key) && data && typeof data === 'object') d.monitor.applyState(data as ChatterState, STATE_ROUTES.get(key));
  else if ((key === 'GET /alerts' || key === 'POST /alerts/seen') && typeof (data as Partial<AlertList>)?.unread === 'number') {
    d.alerts.noteUnread((data as AlertList).unread);
  } else if (key === 'GET /live' && typeof (data as Partial<LiveBoard>)?.unreadAlerts === 'number') {
    d.alerts.noteUnread((data as LiveBoard).unreadAlerts);
  } else if (key === 'POST /me/password' || key === 'PATCH /me') {
    void d.session.refresh();
  }
}
