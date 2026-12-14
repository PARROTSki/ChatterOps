/*
  This computer's side of the preferences: the light or dark look, starting with the computer, and the notifications
  (kept alive until clicked: Electron drops a notification's click when nothing holds on to it).
*/
import os from 'node:os';
import path from 'node:path';
import { app, nativeTheme, Notification } from 'electron';
import type { Prefs } from '../shared/bridge';

/** The flag a start at login carries: the window then stays hidden while a shift is open. */
export const HIDDEN_FLAG = '--hidden';

export function applyTheme(theme: Prefs['theme']): void {
  nativeTheme.themeSource = theme;
}

export function currentTheme(): 'light' | 'dark' {
  return nativeTheme.shouldUseDarkColors ? 'dark' : 'light';
}

/**
 * "Start ChatterOps when the computer starts". Only for the installed program (a development copy would register
 * Electron itself), and never in tests.
 */
export function applyOpenAtLogin(on: boolean, allowed: boolean): void {
  if (!allowed || !app.isPackaged || process.platform === 'linux') return;
  try {
    if (process.platform === 'win32') app.setLoginItemSettings({ openAtLogin: on, args: [HIDDEN_FLAG] });
    else app.setLoginItemSettings({ openAtLogin: on });
  } catch {
    // The system refused: the switch shows what was asked; nothing else to do.
  }
}

/**
 * Started by the computer at login. Windows passes --hidden. macOS 12 and before say so themselves; later ones don't,
 * so a start in the first few minutes after the computer started, with ChatterOps set to start then, counts too.
 */
export function startedAtLogin(argv: string[] = process.argv): boolean {
  if (argv.includes(HIDDEN_FLAG)) return true;
  if (process.platform !== 'darwin') return false;
  try {
    const settings = app.getLoginItemSettings();
    if (settings.wasOpenedAtLogin) return true;
    return settings.openAtLogin === true && os.uptime() < 180;
  } catch {
    return false;
  }
}

const live = new Set<Notification>();

export interface NotifyOptions {
  title: string;
  body?: string;
  onClick?(): void;
}

/** A computer notification. Records it for the tests (CHATTEROPS_TEST). */
export function notify(o: NotifyOptions, iconPath: string | null, record?: (o: NotifyOptions) => void): void {
  record?.(o);
  if (!Notification.isSupported()) return;
  const n = new Notification({
    title: o.title,
    body: o.body ?? '',
    // macOS uses the app's own icon; elsewhere it's passed.
    icon: process.platform === 'darwin' || !iconPath ? undefined : iconPath,
  });
  live.add(n);
  const done = () => live.delete(n);
  n.on('click', () => {
    done();
    o.onClick?.();
  });
  n.on('close', done);
  n.on('failed', done);
  // Never keep more than a few dozen around.
  if (live.size > 30) live.delete(live.values().next().value as Notification);
  n.show();
}

export function iconFile(assets: string): string {
  return path.join(assets, 'icon.png');
}
