/*
  What the app makes of the server's settings (PublicSettings). Plain functions, no Electron: the main process and the
  window both use them, and they're unit-tested.
*/
import type { PublicSettings } from './api';

/**
 * Whether screenshots are taken: the Head Admin's switch (Settings → Screenshots), off until switched on. Settings not
 * heard yet: none (nothing is captured before the server says so). A server from before the switch sends no
 * `screenshots`: on, as it was then.
 */
export function shotsOn(settings: Partial<Pick<PublicSettings, 'screenshots'>> | null | undefined): boolean {
  if (!settings) return false;
  return settings.screenshots !== false;
}
