/*
  The mock bridge's program updates (src/renderer/dev/mock.ts): what the main process would say about new versions,
  made up. The address picks the situation:
    ?update=checking | downloading | ready | available | error | none
  Without it the program is up to date. A Mac (?platform=darwin) gets "download" updates, anything else Windows'
  automatic ones; `none` is a copy that doesn't update (Linux, a development copy).
*/
import type { BridgeEvents, ChatterOpsBridge, UpdateState } from '../../shared/bridge';

const NEW_VERSION = '1.0.1';
const OFFLINE = 'Couldn’t check for updates: there’s no internet connection right now. ChatterOps tries again later.';

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export interface MockUpdatesOptions {
  platform: string;
  emit<K extends keyof BridgeEvents>(event: K, payload: BridgeEvents[K]): void;
  /** Opens an address "in the browser" (a new tab). */
  open(url: string): void;
}

export function createMockUpdates(o: MockUpdatesOptions): ChatterOpsBridge['updates'] {
  const asked = new URLSearchParams(location.search).get('update');
  const support: UpdateState['support'] = asked === 'none' ? 'none' : o.platform === 'darwin' ? 'download' : 'auto';
  const base: UpdateState = { support, state: 'idle', version: null, percent: null, error: null, checkedAt: null };
  const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();

  /** What a check finds (and what the page starts with). */
  function found(): UpdateState {
    if (support === 'none') return { ...base, state: 'unsupported' };
    if (asked === 'error') return { ...base, state: 'error', error: OFFLINE, checkedAt: minutesAgo(1) };
    if (asked === 'available' || (asked === 'ready' && support === 'download')) {
      return { ...base, state: 'available', version: NEW_VERSION, checkedAt: minutesAgo(2) };
    }
    if (asked === 'ready') return { ...base, state: 'ready', version: NEW_VERSION, percent: 100, checkedAt: minutesAgo(3) };
    return { ...base, state: 'idle', checkedAt: minutesAgo(20) };
  }

  let state: UpdateState = asked === 'checking' ? { ...base, state: support === 'none' ? 'unsupported' : 'checking' } : found();
  const set = (next: UpdateState) => {
    state = next;
    o.emit('update', { ...state });
  };

  // A download that moves along by itself, then is ready.
  if (asked === 'downloading' && support === 'auto') {
    state = { ...base, state: 'downloading', version: NEW_VERSION, percent: 12, checkedAt: minutesAgo(0) };
    const timer = setInterval(() => {
      const percent = Math.min(100, (state.percent ?? 0) + 3);
      if (percent >= 100) {
        clearInterval(timer);
        set({ ...state, state: 'ready', percent: 100 });
      } else {
        set({ ...state, percent });
      }
    }, 600);
  }

  return {
    async state() {
      await sleep(40);
      return { ...state };
    },

    async check() {
      if (support === 'none') return { ...state };
      if (state.state === 'ready' || state.state === 'downloading') return { ...state };
      set({ ...state, state: 'checking', error: null });
      await sleep(1_200);
      set({ ...found(), checkedAt: new Date().toISOString() });
      return { ...state };
    },

    async install() {
      if (state.state !== 'ready') return false;
      // "Restarted": the same page without ?update, so it shows up to date.
      await sleep(700);
      const url = new URL(location.href);
      url.searchParams.delete('update');
      location.replace(url.toString());
      return true;
    },

    async download() {
      if (state.state !== 'available' || !state.version) return false;
      o.open(`https://github.com/PARROTSki/ChatterOps/releases/download/v${state.version}/ChatterOps-${state.version}-mac-arm64.dmg`);
      return true;
    },
  };
}
