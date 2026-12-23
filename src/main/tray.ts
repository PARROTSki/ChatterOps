/*
  The tray icon (the menu bar on a Mac): a status line, Open ChatterOps, "Restart to update" / "Download version X"
  when a new version is ready or out, a chatter's Clock in / Clock out and break buttons, Quit. The menu is rebuilt
  whenever what it shows changes (trayView is plain, and tested).
*/
import path from 'node:path';
import { Menu, nativeImage, Tray } from 'electron';
import type { BreakKind } from '../shared/api';
import type { MonitorState, SessionInfo, UpdateState } from '../shared/bridge';
import { clock, duration } from '../shared/time';

/** The menu's update item: Windows restarts to install a downloaded version; a Mac downloads the new one. */
export interface TrayUpdateItem {
  label: string;
  action: 'install' | 'download';
}

/** The menu's item for a kind of break: "Take a break: 20 min (1 left)", greyed out when none are left. */
export interface TrayBreakItem {
  label: string;
  kind: BreakKind;
  enabled: boolean;
}

/** What a program update adds to the menu (nothing unless a version is ready or out). */
export function trayUpdateItem(update: UpdateState | null | undefined): TrayUpdateItem | null {
  if (update?.state === 'ready' && update.support === 'auto') return { label: 'Restart to update', action: 'install' };
  if (update?.state === 'available' && update.support === 'download') {
    return { label: update.version ? `Download version ${update.version}` : 'Download the new version', action: 'download' };
  }
  return null;
}

export interface TrayView {
  /** What the menu offers. */
  kind: 'signed-out' | 'chatter' | 'admin';
  status: string;
  clockedIn: boolean;
  onBreak: boolean;
  /** The breaks the shift has (none while on one). */
  breaks: TrayBreakItem[];
  /** A chatter can clock in here (false while the shift runs on another computer, or before the state is known). */
  canClockIn: boolean;
  /** "Restart to update" / "Download version X" (anyone signed in or not). */
  update: TrayUpdateItem | null;
}

/** What the tray shows now: plain, from the session, the monitoring, the alerts and program updates. */
export function trayView(
  session: SessionInfo,
  monitor: MonitorState,
  unread: number,
  now: number = Date.now(),
  update: UpdateState | null = null,
): TrayView {
  const none = { clockedIn: false, onBreak: false, breaks: [], canClockIn: false, update: trayUpdateItem(update) };
  const me = session.signedIn ? session.me : null;
  if (!me || me.mustChangePassword) return { kind: 'signed-out', status: me ? 'Choose your password first' : 'Not signed in', ...none };
  if (me.role !== 'chatter') {
    return { kind: 'admin', status: unread ? `${unread} unread ${unread === 1 ? 'alert' : 'alerts'}` : 'No unread alerts', ...none };
  }
  const shift = monitor.chatter?.shift ?? null;
  if (shift && !shift.thisDevice) {
    return { kind: 'chatter', status: `Your shift is running on ${shift.deviceName ?? 'another computer'}`, ...none };
  }
  if (shift?.onBreak) {
    return { kind: 'chatter', status: `On break until ${clock(shift.onBreak.until)}`, ...none, clockedIn: true, onBreak: true };
  }
  if (shift) {
    const minutes = (now - Date.parse(shift.clockIn)) / 60_000;
    return {
      kind: 'chatter',
      status: `Clocked in · ${duration(Number.isFinite(minutes) ? minutes : shift.minutes)}`,
      ...none,
      clockedIn: true,
      breaks: shift.breakChoices.map((c) => ({ kind: c.kind, label: `Take a break: ${c.minutes} min (${c.left || 'none'} left)`, enabled: c.left > 0 })),
    };
  }
  if (monitor.active) return { kind: 'chatter', status: 'Clocked in', ...none, clockedIn: true };
  if (!monitor.chatter) return { kind: 'chatter', status: monitor.online ? 'Checking…' : 'Offline', ...none };
  return { kind: 'chatter', status: 'Not clocked in', ...none, canClockIn: true };
}

export interface TrayActions {
  open(): void;
  installUpdate(): void;
  downloadUpdate(): void;
  clockIn(): void;
  clockOut(): void;
  startBreak(kind: BreakKind): void;
  endBreak(): void;
  quit(): void;
}

export class AppTray {
  private tray: Tray | null = null;
  private last = '';

  constructor(
    private readonly assets: string,
    private readonly actions: TrayActions,
  ) {}

  private icon(): Electron.NativeImage {
    // Electron picks the @2x file next to each by itself on sharper screens.
    if (process.platform === 'darwin') {
      // "…Template" images follow the menu bar's light or dark look.
      const image = nativeImage.createFromPath(path.join(this.assets, 'tray', 'trayTemplate.png'));
      image.setTemplateImage(true);
      return image;
    }
    return nativeImage.createFromPath(path.join(this.assets, 'tray', 'tray.png'));
  }

  show(view: TrayView): void {
    if (!this.tray) {
      this.tray = new Tray(this.icon());
      // Windows and Linux: a click opens the window (the menu is on the right click). macOS: the menu.
      this.tray.on('click', () => {
        if (process.platform !== 'darwin') this.actions.open();
      });
    }
    const key = JSON.stringify(view);
    if (key === this.last) return;
    this.last = key;
    this.tray.setToolTip(`ChatterOps · ${view.status}`);
    this.tray.setContextMenu(this.menu(view));
  }

  private menu(view: TrayView): Electron.Menu {
    const a = this.actions;
    const items: Electron.MenuItemConstructorOptions[] = [
      { label: view.status, enabled: false },
      { type: 'separator' },
      { label: 'Open ChatterOps', click: () => a.open() },
    ];
    if (view.update) {
      const action = view.update.action;
      items.push({ label: view.update.label, click: () => (action === 'install' ? a.installUpdate() : a.downloadUpdate()) });
    }
    if (view.kind === 'chatter') {
      if (view.onBreak) items.push({ label: 'End break', click: () => a.endBreak() });
      for (const b of view.breaks) items.push({ label: b.label, enabled: b.enabled, click: () => a.startBreak(b.kind) });
      if (view.clockedIn) items.push({ label: 'Clock out', click: () => a.clockOut() });
      else if (view.canClockIn) items.push({ label: 'Clock in', click: () => a.clockIn() });
    }
    items.push({ type: 'separator' }, { label: 'Quit ChatterOps', click: () => a.quit() });
    return Menu.buildFromTemplate(items);
  }

  destroy(): void {
    this.tray?.destroy();
    this.tray = null;
    this.last = '';
  }
}
