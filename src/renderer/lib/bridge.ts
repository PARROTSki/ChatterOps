/*
  The window's only way out: window.chatterops (src/shared/bridge.ts), exposed by the preload script.
  In a plain browser (the Vite dev server) it's missing, and a mock with made-up data stands in (src/renderer/dev/mock.ts),
  loaded only then. main.tsx waits for loadBridge() before drawing anything, so bridge() is always ready in components.
*/
import type { ChatterOpsBridge } from '../../shared/bridge';

let current: ChatterOpsBridge | null = null;

/** True when the made-up data is showing (a browser, not the app). */
export let usingMock = false;

export async function loadBridge(): Promise<ChatterOpsBridge> {
  if (current) return current;
  if (typeof window !== 'undefined' && window.chatterops) {
    current = window.chatterops;
    return current;
  }
  // A built page opened outside the app shows the mock only when asked (?mock), so made-up data is never mistaken for
  // real data if the preload script ever failed to load.
  const allowed = import.meta.env.DEV || new URLSearchParams(location.search).has('mock');
  if (!allowed) throw new Error('ChatterOps couldn’t start properly. Quit it and open it again.');
  const { createMockBridge } = await import('../dev/mock');
  current = createMockBridge();
  usingMock = true;
  return current;
}

export function bridge(): ChatterOpsBridge {
  if (!current) throw new Error('The bridge is used before loadBridge() finished.');
  return current;
}
