/*
  A stand-in for window.chatterops when the page runs in a plain browser (the Vite dev server, or a built page opened
  with ?mock): the same bridge (src/shared/bridge.ts) over a made-up agency kept in memory (mockDb.ts, answered by
  mockApi.ts). Nothing leaves the browser. Time passes for real: open shifts take screenshots, breaks end, violations
  and coverage alerts happen, and the events the main process would send arrive (session, monitor, alerts, theme).

  The address picks what to show:
    ?as=signin | password | chatter | admin | head
        Who's signed in. Default: nobody (the sign-in screen). Every account's password is "password": the chatter
        "mia", the admins "lena" and "marco", the Head Admin "headadmin"; "lara" must still choose her own password.
    ?state=out | working | warning | break | mac-permission | other-device | offline
        The chatter's situation (as=chatter). Default: out.
    ?closedBy=offline | admin | limit | disabled | none
        How the chatter's last shift ended (state=out shows it as a notice). Default: offline.
    ?page=live | violations | violation | shifts | shift | chatters | teams | apps | admins | settings | account  (&id=)
        The admin page to open (as the main process asks after a notification click). Without an id, violation and
        shift open the newest open one.
    ?theme=light | dark       The theme (default: the system's).
    ?notice=<words>           The sign-in screen's "why you were signed out" line.
    ?empty=1                  An agency with no chatters yet (admins' empty states).
    ?down=1                   The server can't be reached (every call fails, in words). A chatter's window then
                              knows nothing of their shift, as after a start without internet ("Can't reach the
                              server right now").
    ?latency=<ms>             How long answers take (default: 120–420 ms; 3000 shows the loading skeletons).
*/
import type { AlertView, ChatterState } from '../../shared/api';
import type {
  ApiResult,
  BridgeEvents,
  ChatterOpsBridge,
  HttpMethod,
  MonitorState,
  NavigateEvent,
  Prefs,
  ScreenAccess,
  SessionInfo,
} from '../../shared/bridge';
import { MockApi } from './mockApi';
import { MockDb, SIGNED_IN_CHATTER, type ChatterScenario, type MockDbOptions, type MockUser } from './mockDb';
import { drawScreen, svgDataUrl } from './mockScreens';
import { createMockUpdates } from './mockUpdates';

/** The main process's words when the server can't be reached (src/main/api.ts). */
const OFFLINE_WORDS = 'ChatterOps couldn’t reach its server. Check the internet connection and try again.';

const SCENARIOS: ChatterScenario[] = ['out', 'working', 'warning', 'break', 'mac-permission', 'other-device', 'offline'];
const PAGES: NavigateEvent['page'][] = ['live', 'violations', 'violation', 'shifts', 'shift', 'chatters', 'teams', 'apps', 'admins', 'settings', 'account'];
const CLOSED_BY = ['offline', 'admin', 'limit', 'disabled'] as const;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** A copy, so the window never holds the mock's own objects (as with the real bridge, which sends JSON). */
function copy<T>(value: T): T {
  return value === undefined ? value : (JSON.parse(JSON.stringify(value)) as T);
}

export function createMockBridge(): ChatterOpsBridge {
  const params = new URLSearchParams(location.search);
  const as = params.get('as') ?? 'signin';
  const scenario = SCENARIOS.find((s) => s === params.get('state')) ?? 'out';
  const closedByParam = params.get('closedBy');
  const lastClosedBy: MockDbOptions['lastClosedBy'] =
    closedByParam === 'none' ? null : (CLOSED_BY.find((c) => c === closedByParam) ?? 'offline');
  const latencyParam = Number(params.get('latency'));
  const fixedLatency = Number.isFinite(latencyParam) && latencyParam > 0 ? latencyParam : null;
  const down = params.get('down') === '1';

  const db = new MockDb({ scenario, lastClosedBy, empty: params.get('empty') === '1' });
  const api = new MockApi(db);

  // ---- This computer and who's signed in ----
  const platform = scenario === 'mac-permission' && as === 'chatter' ? 'darwin' : (params.get('platform') ?? 'win32');
  let notice: string | null = params.get('notice');
  let screenAccess: ScreenAccess = platform === 'darwin' && scenario === 'mac-permission' ? 'not-determined' : 'granted';
  const online = !down && !(as === 'chatter' && scenario === 'offline');

  const byUsername = (username: string) => db.users.find((u) => u.username === username) ?? null;
  const firstSignedIn: Record<string, string> = { password: 'lara', chatter: SIGNED_IN_CHATTER, admin: 'lena', head: 'headadmin' };
  let user: MockUser | null = firstSignedIn[as] ? byUsername(firstSignedIn[as]) : null;

  const themeParam = params.get('theme');
  const prefs: Prefs = {
    theme: themeParam === 'light' || themeParam === 'dark' ? themeParam : 'system',
    openAtLogin: user?.role === 'chatter',
    notifications: true,
  };

  // ---- Events ----
  type Listener = (payload: unknown) => void;
  const listeners = new Map<keyof BridgeEvents, Set<Listener>>();
  function emit<K extends keyof BridgeEvents>(event: K, payload: BridgeEvents[K]) {
    for (const listener of listeners.get(event) ?? []) listener(copy(payload));
  }
  /** A page asked for in the address: sent once the window listens (as after a notification click). */
  let pendingNavigate: NavigateEvent | null = null;

  const systemDark = window.matchMedia('(prefers-color-scheme: dark)');
  const themeNow = (): 'light' | 'dark' => (prefs.theme === 'system' ? (systemDark.matches ? 'dark' : 'light') : prefs.theme);
  systemDark.addEventListener('change', () => {
    if (prefs.theme === 'system') emit('theme', themeNow());
  });

  const session = (): SessionInfo => ({
    signedIn: user !== null,
    me: user ? db.me(user) : null,
    settings: user ? db.publicSettings() : null,
    notice,
  });

  const isChatter = () => Boolean(user && user.role === 'chatter' && !user.mustChangePassword);
  const isAdmin = () => Boolean(user && user.role !== 'chatter' && !user.mustChangePassword);

  /** What the monitoring on this computer would be doing (chatters). */
  function monitorState(): MonitorState {
    const empty: MonitorState = {
      chatter: null,
      active: false,
      screenAccess,
      foreground: 'ok',
      online,
      lastShotAt: null,
      nextShotAt: null,
      queued: { shots: 0, samples: 0 },
      otherDevice: null,
      problem: null,
    };
    // The website never answered since the start: the monitoring knows nothing of the chatter yet.
    if (!user || !isChatter() || down) return empty;
    const now = Date.now();
    const shift = db.openShiftOf(user.id);
    const shots = shift ? db.shotsOf(shift.id) : [];
    const lastShot = shots.length ? Math.max(...shots.map((s) => s.takenAt)) : null;
    const onBreak = Boolean(shift?.breaks.some((b) => b.end === null));
    const active = Boolean(shift && shift.thisDevice && !onBreak && screenAccess === 'granted');
    const every = db.settings.shotEveryMinutes * 60_000;
    return {
      ...empty,
      chatter: db.chatterState(user, now),
      active,
      lastShotAt: lastShot ? new Date(lastShot).toISOString() : null,
      nextShotAt: active ? new Date(Math.max(now + 5_000, (lastShot ?? now) + every)).toISOString() : null,
      // Offline: the samples and screenshots of the last minutes wait on this computer.
      queued: online ? { shots: 0, samples: 0 } : { shots: 2, samples: 37 },
      otherDevice: shift && !shift.thisDevice ? shift.deviceName : null,
    };
  }

  // The unread count the main process last told the window (it tells again only when it changes).
  let toldUnread = -1;
  function noteUnread(fresh: AlertView[] = []) {
    if (!user || !isAdmin()) return;
    const unread = db.unreadFor(user);
    if (unread === toldUnread && !fresh.length) return;
    toldUnread = unread;
    emit('alerts', { unread, fresh });
  }

  function signedOutByWebsite(words: string) {
    user = null;
    notice = words || 'You were signed out. Please sign in again.';
    emit('session', session());
  }

  const latency = (method: HttpMethod) => fixedLatency ?? (method === 'GET' ? 120 + Math.random() * 220 : 220 + Math.random() * 200);

  /** One call, as the main process makes it: the website's answer, or why it couldn't be reached. */
  async function call<T>(method: HttpMethod, path: string, body?: unknown): Promise<ApiResult<T>> {
    await sleep(latency(method));
    if (!user) return { ok: false, status: 401, error: 'Sign in first.', code: 'signed_out' };
    if (!online) return { ok: false, status: 0, error: OFFLINE_WORDS, code: 'offline' };
    const result = api.handle(method, path, copy(body), user);
    if (!result.ok && result.status === 401 && result.code === 'signed_out') signedOutByWebsite(result.error);
    if (result.ok) afterApi(method, path);
    return copy(result) as ApiResult<T>;
  }

  /** Routes whose answer is the chatter's state: the monitoring follows them (src/main/ipc.ts). */
  const STATE_ROUTES = new Set(['GET /my/state', 'POST /my/clock-in', 'POST /my/clock-out', 'POST /my/break', 'POST /my/break/end', 'POST /my/take-over']);

  /** The main process keeps up with what the window changed (src/main/ipc.ts afterApi). */
  function afterApi(method: HttpMethod, path: string) {
    const key = `${method} ${path.split('?')[0].replace(/\/+$/, '')}`;
    if (STATE_ROUTES.has(key)) emit('monitor', monitorState());
    else if (key === 'GET /alerts' || key === 'POST /alerts/seen' || key === 'GET /live') noteUnread();
    else if (key === 'POST /me/password' || key === 'PATCH /me') emit('session', session());
  }

  /** A chatter's button (the monitoring follows the answer: afterApi). */
  const chatterCall = (path: string, body?: unknown) => call<ChatterState>('POST', path, body);

  // ---- Time passing (the main process's rounds) ----
  let lastMonitorEvent = 0;
  setInterval(() => {
    const now = Date.now();
    const { newAlerts, brokeOff } = db.tick(now);
    if (user && isChatter() && online && (brokeOff.includes(user.id) || now - lastMonitorEvent >= 15_000)) {
      lastMonitorEvent = now;
      emit('monitor', monitorState());
    }
    if (user && isAdmin() && online) {
      const fresh = [...newAlerts].sort((a, b) => b.id - a.id).map((a) => db.alertView(a, user!));
      noteUnread(fresh);
    }
  }, 3_000);

  const page = PAGES.find((p) => p === params.get('page'));
  if (page) {
    let id = Number(params.get('id')) || undefined;
    if (!id && page === 'shift') id = db.shifts.find((s) => s.clockOut === null)?.id;
    if (!id && page === 'violation') id = [...db.violations].reverse().find((v) => v.status === 'open')?.id ?? db.violations.at(-1)?.id;
    pendingNavigate = { page, id };
  }

  // ---- Screenshots: SVG drawings of what was in front (one drawing serves both sizes: it scales) ----
  const pictures = new Map<number, string>();
  function shotUrl(id: number): string {
    let url = pictures.get(id);
    if (!url) {
      const shot = db.shot(id);
      // A screenshot that's gone: an address that fails to load, like the real one would.
      if (!shot) return `data:image/svg+xml,missing-${id}`;
      url = svgDataUrl(drawScreen(db.drawSpec(shot)));
      pictures.set(id, url);
    }
    return url;
  }

  return {
    app: { version: '1.0.0', platform },

    // ---- Session ----
    async getSession() {
      return session();
    },

    async signIn({ username, password }) {
      await sleep(fixedLatency ?? 550);
      if (!online) return { ok: false, status: 0, error: OFFLINE_WORDS, code: 'offline' };
      const result = api.login(username, password);
      if (!result.ok) return { ok: false, status: result.status, error: result.error, code: result.code };
      user = result.user;
      notice = null;
      toldUnread = -1;
      prefs.openAtLogin = user.role === 'chatter';
      emit('session', session());
      return { ok: true, status: 200, data: session() };
    },

    async signOut() {
      await sleep(200);
      user = null;
      notice = null;
      emit('session', session());
      return session();
    },

    async refreshSession() {
      await sleep(120);
      emit('session', session());
      return session();
    },

    api: call,

    // ---- Chatters ----
    monitor: {
      async state() {
        await sleep(fixedLatency ? Math.min(fixedLatency, 400) : 90);
        return monitorState();
      },
      clockIn: () => chatterCall('/my/clock-in'),
      clockOut: () => chatterCall('/my/clock-out'),
      startBreak: (kind) => chatterCall('/my/break', { kind }),
      endBreak: () => chatterCall('/my/break/end'),
      takeOver: () => chatterCall('/my/take-over'),
      async requestScreenAccess() {
        // On a Mac the system asks; switching it on in System Settings takes effect after ChatterOps restarts.
        await sleep(700);
        if (screenAccess === 'not-determined') screenAccess = 'denied';
        emit('monitor', monitorState());
        return screenAccess;
      },
      async relaunch() {
        // "Quit & reopen": as if Screen Recording had been switched on meanwhile.
        await sleep(900);
        screenAccess = 'granted';
        emit('monitor', monitorState());
      },
    },

    // ---- Admins ----
    alerts: {
      async unread() {
        return user && isAdmin() ? db.unreadFor(user) : 0;
      },
      async markSeen(upTo) {
        if (!user || !isAdmin()) return 0;
        db.seenUpTo.set(user.id, Math.max(db.seenUpTo.get(user.id) ?? 0, upTo));
        noteUnread();
        return db.unreadFor(user);
      },
    },
    shotUrl,

    // ---- This computer ----
    prefs: {
      async get() {
        return { ...prefs };
      },
      async set(patch) {
        const before = themeNow();
        Object.assign(prefs, patch);
        if (themeNow() !== before) emit('theme', themeNow());
        return { ...prefs };
      },
    },
    async theme() {
      return themeNow();
    },
    async openExternal(url) {
      window.open(url, '_blank', 'noopener');
    },
    async copy(text) {
      await navigator.clipboard?.writeText(text).catch(() => undefined);
    },

    // Program updates (mockUpdates.ts: ?update=checking | downloading | ready | available | error | none).
    updates: createMockUpdates({ platform, emit, open: (url) => void window.open(url, '_blank', 'noopener') }),

    on(event, listener) {
      const set = listeners.get(event) ?? new Set<Listener>();
      const wrapped = listener as Listener;
      set.add(wrapped);
      listeners.set(event, set);
      if (event === 'navigate' && pendingNavigate) {
        const asked = pendingNavigate;
        pendingNavigate = null;
        setTimeout(() => wrapped(copy(asked)), 0);
      }
      return () => {
        set.delete(wrapped);
      };
    },
  };
}
