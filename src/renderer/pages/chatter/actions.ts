/*
  A chatter's buttons (clock in / out, breaks, take over): each goes through the main process, which also restarts or
  stops the monitoring. The answer updates the window at once; the monitoring state is read again right after.
*/
import type { BreakKind, ChatterState } from '../../../shared/api';
import type { ApiResult } from '../../../shared/bridge';
import { bridge } from '../../lib/bridge';
import { failText } from '../../lib/api';
import { appStore } from '../../lib/store';

/** Runs an action; gives null when it worked, else the words saying why it didn't. */
export async function chatterAction(action: () => Promise<ApiResult<ChatterState>>): Promise<string | null> {
  const result = await action();
  const store = appStore.getState();
  if (result.ok && store.monitor) store.setMonitor({ ...store.monitor, chatter: result.data });
  // Either way the website may know better now (e.g. already clocked in from the tray): read it again.
  try {
    store.setMonitor(await bridge().monitor.state());
  } catch {
    // The next monitor event brings it.
  }
  return result.ok ? null : failText(result);
}

export const clockIn = () => chatterAction(() => bridge().monitor.clockIn());
export const clockOut = () => chatterAction(() => bridge().monitor.clockOut());
export const startBreak = (kind: BreakKind) => chatterAction(() => bridge().monitor.startBreak(kind));
export const endBreak = () => chatterAction(() => bridge().monitor.endBreak());
export const takeOver = () => chatterAction(() => bridge().monitor.takeOver());
