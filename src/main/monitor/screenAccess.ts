/*
  macOS's Screen Recording permission: screenshots, the screen-change number and the window titles in front all need
  it. Windows and Linux don't ask (always "granted").
*/
import { desktopCapturer, shell, systemPreferences } from 'electron';
import type { ScreenAccess } from '../../shared/bridge';

export const SCREEN_SETTINGS_URL = 'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture';

export function screenAccess(): ScreenAccess {
  if (process.platform !== 'darwin') return 'granted';
  try {
    return systemPreferences.getMediaAccessStatus('screen') as ScreenAccess;
  } catch {
    return 'unknown';
  }
}

/**
 * macOS: a capture makes the system ask (the first time), then System Settings opens on Screen Recording so the
 * chatter can switch ChatterOps on there. After allowing it, macOS needs ChatterOps restarted.
 */
export async function requestScreenAccess(): Promise<ScreenAccess> {
  if (process.platform !== 'darwin') return 'granted';
  try {
    await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 16, height: 16 }, fetchWindowIcons: false });
  } catch {
    // Refused: System Settings below.
  }
  const now = screenAccess();
  if (now !== 'granted') {
    try {
      await shell.openExternal(SCREEN_SETTINGS_URL);
    } catch {
      // Nothing more to do: the setup card says where to go.
    }
  }
  return now;
}
