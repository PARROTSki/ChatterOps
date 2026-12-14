/*
  The program's one window, sized for who is using it (docs/DESIGN.md, "Windows and the tray"): a small sign-in window,
  a compact chatter window, a large admin window. The same window changes size when someone signs in or out; the
  chatter's and admin's sizes and places are remembered.
*/
import path from 'node:path';
import { BrowserWindow, screen, type Rectangle } from 'electron';
import type { ConfigStore, WindowKind, WindowSpot } from './config';

interface Size {
  width: number;
  height: number;
}

export const WINDOW_SIZES: Record<WindowKind, { size: Size; min: Size; resizable: boolean }> = {
  signin: { size: { width: 440, height: 600 }, min: { width: 440, height: 600 }, resizable: false },
  chatter: { size: { width: 440, height: 640 }, min: { width: 400, height: 560 }, resizable: true },
  admin: { size: { width: 1280, height: 820 }, min: { width: 1024, height: 680 }, resizable: true },
};

export const BACKGROUND = { light: '#F5F6FA', dark: '#0B0D12' } as const;

export interface WindowOptions {
  config: ConfigStore;
  preload: string;
  /** The page: the built file, or Vite's dev server. */
  page: { file: string } | { url: string };
  icon?: string;
  devTools: boolean;
  theme(): 'light' | 'dark';
  /** Closing the window: true = it hides instead (to the tray), false = it closes. */
  hideOnClose(): boolean;
  /** The window was hidden instead of closed (the first time, a notification says where it went). */
  onHidden(): void;
}

function fits(spot: WindowSpot): boolean {
  return screen.getAllDisplays().some((d) => {
    const a = d.workArea;
    // At least a good part of it (its title bar) is on a display.
    return spot.x + 120 > a.x && spot.x < a.x + a.width - 120 && spot.y >= a.y - 10 && spot.y < a.y + a.height - 60;
  });
}

export class MainWindow {
  private win: BrowserWindow | null = null;
  private kind: WindowKind = 'signin';
  private saveTimer: NodeJS.Timeout | null = null;

  constructor(private readonly o: WindowOptions) {}

  get window(): BrowserWindow | null {
    return this.win && !this.win.isDestroyed() ? this.win : null;
  }

  /** Makes the window (hidden until its page is ready, then shown unless `show` is false). */
  create(kind: WindowKind, show: boolean): BrowserWindow {
    if (this.window) return this.window;
    this.kind = kind;
    const look = WINDOW_SIZES[kind];
    const spot = this.spotFor(kind);
    const win = new BrowserWindow({
      ...spot,
      minWidth: look.min.width,
      minHeight: look.min.height,
      resizable: look.resizable,
      maximizable: look.resizable,
      fullscreenable: kind === 'admin',
      show: false,
      title: 'ChatterOps',
      backgroundColor: BACKGROUND[this.o.theme()],
      icon: this.o.icon,
      autoHideMenuBar: true,
      webPreferences: {
        preload: this.o.preload,
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        nodeIntegrationInWorker: false,
        webSecurity: true,
        allowRunningInsecureContent: false,
        webviewTag: false,
        spellcheck: true,
        devTools: this.o.devTools,
      },
    });
    this.win = win;
    if (spot.maximized) win.maximize();
    win.once('ready-to-show', () => {
      if (show && !win.isDestroyed()) win.show();
    });
    win.on('close', (e) => {
      if (this.o.hideOnClose()) {
        e.preventDefault();
        win.hide();
        this.o.onHidden();
      }
    });
    win.on('closed', () => {
      if (this.win === win) this.win = null;
    });
    win.on('resize', () => this.saveSpotSoon());
    win.on('move', () => this.saveSpotSoon());
    win.on('maximize', () => this.saveSpotSoon());
    win.on('unmaximize', () => this.saveSpotSoon());
    if ('file' in this.o.page) void win.loadFile(this.o.page.file);
    else void win.loadURL(this.o.page.url);
    return win;
  }

  /** Where a window of this kind goes: where it was last (if that's still on a screen), else centered. */
  private spotFor(kind: WindowKind): Size & { x?: number; y?: number; maximized?: boolean } {
    const look = WINDOW_SIZES[kind];
    const saved = kind === 'signin' ? undefined : this.o.config.windowSpot(kind);
    const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
    if (saved && fits(saved)) {
      return {
        x: saved.x,
        y: saved.y,
        width: Math.max(look.min.width, Math.min(saved.width, area.width)),
        height: Math.max(look.min.height, Math.min(saved.height, area.height)),
        maximized: saved.maximized,
      };
    }
    // Never bigger than the screen it opens on (a 1366 × 768 laptop gets a smaller admin window).
    const width = Math.min(look.size.width, area.width);
    const height = Math.min(look.size.height, area.height);
    return { width, height, x: Math.round(area.x + (area.width - width) / 2), y: Math.round(area.y + (area.height - height) / 2) };
  }

  /** Someone signed in or out: the window takes that kind's size. */
  setKind(kind: WindowKind): void {
    const win = this.window;
    if (!win || kind === this.kind) {
      this.kind = kind;
      return;
    }
    this.kind = kind;
    const look = WINDOW_SIZES[kind];
    const spot = this.spotFor(kind);
    if (win.isMaximized()) win.unmaximize();
    if (win.isFullScreen()) win.setFullScreen(false);
    win.setResizable(true);
    win.setMinimumSize(Math.min(look.min.width, spot.width), Math.min(look.min.height, spot.height));
    const bounds: Rectangle = { width: spot.width, height: spot.height, x: spot.x ?? win.getBounds().x, y: spot.y ?? win.getBounds().y };
    win.setBounds(bounds);
    win.setResizable(look.resizable);
    win.setMaximizable(look.resizable);
    win.setFullScreenable(kind === 'admin');
    if (spot.maximized) win.maximize();
  }

  private saveSpotSoon(): void {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      const win = this.window;
      if (!win || this.kind === 'signin' || win.isMinimized() || win.isFullScreen()) return;
      const b = win.isMaximized() ? win.getNormalBounds() : win.getBounds();
      this.o.config.setWindowSpot(this.kind, { ...b, maximized: win.isMaximized() });
    }, 800);
  }

  show(): void {
    const win = this.window;
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  }

  isVisible(): boolean {
    return !!this.window?.isVisible();
  }

  setBackground(theme: 'light' | 'dark'): void {
    this.window?.setBackgroundColor(BACKGROUND[theme]);
  }
}

/** The built page and the preload script, next to this file once bundled (dist/main → dist/renderer, dist/preload). */
export function appFiles(dirname: string): { page: string; preload: string; assets: string } {
  return {
    page: path.join(dirname, '..', 'renderer', 'index.html'),
    preload: path.join(dirname, '..', 'preload', 'index.js'),
    assets: path.join(dirname, '..', 'assets'),
  };
}
