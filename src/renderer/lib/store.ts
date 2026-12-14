/*
  The window's shared state: who's signed in, what the monitoring is doing (chatters), the theme, which page is open
  (a tiny router: page + params, with a Back history), and the alerts count and sidebar badges (admins).
  Everything comes from the main process (bridge events); App.tsx feeds it in.

  Read with selectors that pick one value: useStore((s) => s.route). For several at once, use useShallow (zustand) or
  several selectors: a selector that builds a new object each time re-renders forever in zustand 5.
*/
import { create } from 'zustand';
import type { AlertView } from '../../shared/api';
import type { AlertsEvent, MonitorState, NavigateEvent, Prefs, SessionInfo } from '../../shared/bridge';

/** Admin pages (the main process can ask for any of them: NavigateEvent), and the chatter's own home. */
export type AdminPage = NavigateEvent['page'];
export type PageName = AdminPage | 'home';

/** A page's settings, e.g. { id: 12 } for one shift, { status: 'open' } for a tab. Kept small and plain. */
export type RouteParams = { id?: number } & Record<string, string | number | boolean | null | undefined>;

export interface Route {
  page: PageName;
  params: RouteParams;
}

export type Theme = 'light' | 'dark';

export interface Badges {
  /** Open violations (the Violations item in the sidebar); null = not known yet. */
  openViolations: number | null;
  /** Apps and sites nobody sorted yet (Apps & sites). */
  unsortedApps: number | null;
}

interface AppState {
  /** The first session and theme are known (main.tsx). */
  ready: boolean;
  session: SessionInfo | null;
  /** Chatters: what the monitoring on this computer is doing. */
  monitor: MonitorState | null;
  prefs: Prefs | null;
  theme: Theme;
  route: Route;
  history: Route[];
  /** Admins: unread alerts (the bell, the tray). */
  unread: number;
  /** The alerts that arrived last (newest first), and a counter that grows with every arrival so lists can reload. */
  freshAlerts: AlertView[];
  alertsVersion: number;
  badges: Badges;
  /** Grows when a page changed something the sidebar counts (a violation reviewed, an app sorted). */
  badgesVersion: number;
  /** Milliseconds to add to this computer's clock to get the website's time (0 when they agree within 2 s). */
  clockSkew: number;

  setReady(): void;
  setSession(session: SessionInfo): void;
  setMonitor(monitor: MonitorState | null): void;
  setPrefs(prefs: Prefs): void;
  setTheme(theme: Theme): void;
  /** Opens a page (remembering the current one for back()). */
  navigate(page: PageName, params?: RouteParams): void;
  /** Changes the current page's params without a history step (filters, tabs). */
  setParams(params: RouteParams): void;
  back(): void;
  setUnread(unread: number): void;
  alertsArrived(event: AlertsEvent): void;
  setBadges(patch: Partial<Badges>): void;
  /** Asks the sidebar to count again (call after reviewing a violation or sorting an app). */
  refreshBadges(): void;
  /** An answer said what time it is on the website. */
  noteServerTime(iso: string | null | undefined): void;
}

const NO_BADGES: Badges = { openViolations: null, unsortedApps: null };

/** Where a signed-in account starts: chatters on their clock-in screen, admins on Live. */
export function homeRoute(session: SessionInfo | null): Route {
  return { page: session?.me?.role === 'chatter' ? 'home' : 'live', params: {} };
}

/** Whether this account may be on that page (chatters: their home and Account; Admins: the Head Admin only). */
export function routeAllowed(route: Route, session: SessionInfo | null): boolean {
  const role = session?.me?.role;
  if (!session?.signedIn || !role) return false;
  if (role === 'chatter') return route.page === 'home' || route.page === 'account';
  if (route.page === 'home') return false;
  if (route.page === 'admins') return role === 'head';
  return true;
}

/** Shows the theme: <html data-theme="light|dark"> (styles.css). */
export function applyTheme(theme: Theme): void {
  document.documentElement.dataset.theme = theme;
}

function sameRoute(a: Route, b: Route): boolean {
  if (a.page !== b.page) return false;
  const keys = new Set([...Object.keys(a.params), ...Object.keys(b.params)]);
  for (const key of keys) if (a.params[key] !== b.params[key]) return false;
  return true;
}

export const useStore = create<AppState>()((set, get) => ({
  ready: false,
  session: null,
  monitor: null,
  prefs: null,
  theme: 'light',
  route: { page: 'live', params: {} },
  history: [],
  unread: 0,
  freshAlerts: [],
  alertsVersion: 0,
  badges: NO_BADGES,
  badgesVersion: 0,
  clockSkew: 0,

  setReady: () => set({ ready: true }),

  setSession: (session) => {
    const { session: before, route } = get();
    const sameAccount =
      before?.signedIn && session.signedIn && before.me && session.me && before.me.id === session.me.id && before.me.role === session.me.role;
    if (sameAccount) {
      set({ session });
      return;
    }
    // The first session of the window keeps a page the main process already asked for (a notification click),
    // when that account may open it.
    if (!before && routeAllowed(route, session)) {
      set({ session });
      return;
    }
    // Someone else (or nobody) now: start over on their home page.
    set({ session, route: homeRoute(session), history: [], badges: NO_BADGES, unread: 0, freshAlerts: [] });
  },

  setMonitor: (monitor) => {
    set({ monitor });
    get().noteServerTime(monitor?.chatter?.now);
  },

  setPrefs: (prefs) => set({ prefs }),

  setTheme: (theme) => {
    applyTheme(theme);
    set({ theme });
  },

  navigate: (page, params = {}) => {
    const { route, history, session } = get();
    const next: Route = { page, params };
    // A page this account can't open (e.g. an admin link while a chatter is signed in) is ignored.
    if (session && !routeAllowed(next, session)) return;
    if (sameRoute(route, next)) return;
    set({ route: next, history: [...history, route].slice(-40) });
  },

  setParams: (params) => set((s) => ({ route: { page: s.route.page, params } })),

  back: () => {
    const { history, session } = get();
    const previous = history[history.length - 1];
    if (previous) set({ route: previous, history: history.slice(0, -1) });
    else set({ route: homeRoute(session) });
  },

  setUnread: (unread) => set({ unread: Math.max(0, unread) }),

  alertsArrived: (event) =>
    set((s) => ({
      unread: Math.max(0, event.unread),
      freshAlerts: event.fresh.length ? event.fresh : s.freshAlerts,
      alertsVersion: s.alertsVersion + 1,
    })),

  setBadges: (patch) => set((s) => ({ badges: { ...s.badges, ...patch } })),

  refreshBadges: () => set((s) => ({ badgesVersion: s.badgesVersion + 1 })),

  noteServerTime: (iso) => {
    if (!iso) return;
    const then = Date.parse(iso);
    if (!Number.isFinite(then)) return;
    const skew = then - Date.now();
    // Within 2 s is the trip over the internet, not a wrong clock.
    const clockSkew = Math.abs(skew) < 2000 ? 0 : skew;
    if (clockSkew !== get().clockSkew) set({ clockSkew });
  },
}));

/** The store outside React (event handlers, the bridge's listeners). */
export const appStore = useStore;
