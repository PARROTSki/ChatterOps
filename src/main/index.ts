/*
  ChatterOps' main process (docs/DESIGN.md, "The program"): starts the program, wires its parts together and looks after
  the window, the tray icon, notifications and quitting.
  - config.ts keeps what lasts between runs; session.ts who is signed in (and the token); api.ts talks to the server.
  - monitor/ watches a chatter while they're clocked in; alerts.ts tells admins about new alerts.
  - window.ts, tray.ts and system.ts are the window, the tray icon and this computer's side (theme, start at login,
    notifications); ipc.ts is what the window may ask; images.ts serves screenshots to it.
  - updates/ brings new versions (Windows installs them itself; a Mac is offered a download).
  - `--self-test` runs selfTest.ts instead of the program: it checks this computer and quits.
*/
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  app,
  BrowserWindow,
  dialog,
  Menu,
  nativeImage,
  nativeTheme,
  powerMonitor,
  session as electronSession,
  shell,
  type MenuItemConstructorOptions,
  type MessageBoxOptions,
  type NativeImage,
} from 'electron';
import type { ChatterState, Me } from '../shared/api';
import { IPC, type ApiResult, type BridgeEvents, type MonitorState, type NavigateEvent, type Prefs, type SessionInfo, type UpdateState } from '../shared/bridge';
import { shotsOn } from '../shared/settings';
import { AlertsWatcher } from './alerts';
import { ConfigStore, type WindowKind } from './config';
import { isDevelopmentCopy, readEnv } from './env';
import { registerShotScheme, ShotImages } from './images';
import { registerIpc } from './ipc';
import { log, setLogFolder } from './log';
import { Monitor } from './monitor/monitor';
import { requestScreenAccess } from './monitor/screenAccess';
import { systemSecretBox } from './secrets';
import { builtInServer } from './server';
import { runSelfTest } from './selfTest';
import { selfTestWanted } from './selfTestReport';
import { Session } from './session';
import { applyOpenAtLogin, applyTheme, currentTheme, HIDDEN_FLAG, iconFile, notify, startedAtLogin, type NotifyOptions } from './system';
import { AppTray, trayView, type TrayView } from './tray';
import { updateSupport } from './updates/policy';
import { GITHUB_API } from './updates/release';
import { Updates, type UpdaterLike } from './updates/updater';
import { checkExternalUrl, isAppPage } from './validate';
import { appFiles, MainWindow } from './window';

const APP_ID = 'com.chatterops.app';

/**
 * Electron running this project's files (npm start, npm run dev, the end-to-end test), not an installed program: only
 * a development copy reads the test and development variables (env.ts) and opens the developer tools.
 */
const developmentCopy = isDevelopmentCopy({ packaged: app.isPackaged, dir: __dirname });
const env = readEnv(process.env, developmentCopy);

/** What the end-to-end test reads in the main process (CHATTEROPS_TEST only). */
interface TestHooks {
  notifications: { title: string; body: string; at: number }[];
  /** Addresses that would have opened in the browser. */
  opened: string[];
  tray: TrayView | null;
  userData: string;
  monitor(): MonitorState | null;
  updates(): UpdateState | null;
}

let config: ConfigStore;
let session: Session;
let monitor: Monitor;
let alerts: AlertsWatcher;
let images: ShotImages;
let updates: Updates;
let mainWindow: MainWindow | null = null;
let tray: AppTray | null = null;
let files: ReturnType<typeof appFiles>;
let pageUrl = '';
let started = false;
/** The quit was cleared (cleanup done or not needed): let it through. */
let quitting = false;
/** A quit is being asked about or cleaned up after. */
let quitAsked = false;
/** The computer is shutting down or logging off: quit without asking. */
let systemEnding = false;
/** Restarting to install a new version: the quit asks nothing (whoever pressed it was asked already). */
let updatingNow = false;
/** The account the window and caches belong to now ("<website>#<user id>"). */
let currentAccount: string | null = null;
/** Started hidden at login with a shift saved: shown once the website says there's no shift here after all. */
let showUnlessClockedIn = false;
let overlay: NativeImage | null = null;
let lastTheme: 'light' | 'dark' | null = null;
const startedAt = Date.now();

const testHooks: TestHooks | null = env.test
  ? {
      notifications: [],
      opened: [],
      tray: null,
      userData: '',
      monitor: () => (started ? monitor.state() : null),
      updates: () => (started ? updates.state() : null),
    }
  : null;

// ---- Before the app is ready ------------------------------------------------------------------------------------------

function boot(): void {
  // An installed program never runs with Chromium's remote debugging: it would hand the window, and everything the
  // window may ask the program to do, to whatever connects. (Node's own --inspect is switched off in the program itself:
  // scripts/after-pack.cjs.)
  if (!developmentCopy && (app.commandLine.hasSwitch('remote-debugging-port') || app.commandLine.hasSwitch('remote-debugging-pipe'))) {
    dialog.showErrorBox('ChatterOps can’t start this way', 'ChatterOps was started with a developer option it doesn’t allow. Open it the usual way.');
    app.exit(1);
    return;
  }
  // `ChatterOps --self-test`: a check of this computer instead of the program (its own temporary profile, no lock).
  const selfTest = selfTestWanted(process.argv, process.env);
  if (selfTest.on) {
    runSelfTest({ out: selfTest.out });
    return;
  }
  process.setSourceMapsEnabled?.(true);
  // Another app data folder (two copies side by side, tests): before anything reads it, the single-copy lock included.
  if (env.profile) app.setPath('userData', path.resolve(env.profile));
  setLogFolder(path.join(app.getPath('userData'), 'logs'));
  process.on('uncaughtException', (err) => log.error('Unexpected error:', err));
  process.on('unhandledRejection', (err) => log.error('Unexpected error (promise):', err));

  if (!env.test && !app.requestSingleInstanceLock()) {
    // One copy at a time: the first one shows its window (second-instance below).
    app.quit();
    return;
  }
  if (testHooks) {
    testHooks.userData = app.getPath('userData');
    (globalThis as Record<string, unknown>).__chatteropsTest = testHooks;
  }
  if (process.platform === 'win32') app.setAppUserModelId(APP_ID);
  registerShotScheme();

  app.on('second-instance', (_event, argv) => {
    // Started again at login while already running: nothing to show.
    if (!argv.includes(HIDDEN_FLAG)) showWindow();
  });
  app.on('activate', () => {
    // macOS activates a login item as it opens it: that isn't someone asking for the window.
    if (showUnlessClockedIn && Date.now() - startedAt < 10_000) return;
    showWindow();
  });
  app.on('before-quit', (event) => {
    if (quitting) return;
    event.preventDefault();
    if (quitAsked) return;
    quitAsked = true;
    void quitFlow().finally(() => {
      quitAsked = false;
    });
  });
  app.on('window-all-closed', () => {
    // Signed-in windows hide to the tray instead of closing: this is someone signed out closing the window (or a test).
    app.quit();
  });
  app.on('will-quit', () => {
    tray?.destroy();
    tray = null;
  });

  app
    .whenReady()
    .then(start)
    .catch((err) => {
      log.error('ChatterOps couldn’t start:', err);
      dialog.showErrorBox('ChatterOps couldn’t start', `Something went wrong while starting. Quit and open ChatterOps again.\n\n${String(err)}`);
      app.exit(1);
    });
}

// ---- Starting ---------------------------------------------------------------------------------------------------------

async function start(): Promise<void> {
  const version = app.getVersion();
  const userData = app.getPath('userData');
  log.info(
    `ChatterOps ${version} starting: ${process.platform} ${os.release()} (${process.arch}), Electron ${process.versions.electron}` +
      `${developmentCopy ? ', development copy' : ''}${env.test ? ', test mode' : ''}.`,
  );
  files = appFiles(__dirname);
  pageUrl = pathToFileURL(files.page).href;

  config = new ConfigStore(path.join(userData, 'config.json'), systemSecretBox());
  config.load();
  applyTheme(config.prefs.theme);
  lockDown();
  setAppMenu();

  session = new Session(config, {
    version,
    platform: process.platform,
    server: env.server ?? builtInServer(),
    log,
    onReach: (reached) => {
      if (started) monitor.noteReach(reached);
    },
  });
  await session.load();

  monitor = new Monitor({
    api: session.api,
    config,
    queueDir: path.join(userData, 'queue'),
    helpersDir: path.join(userData, 'helpers'),
    env,
    platform: process.platform,
    log,
    notify: ({ title, body }) => showNotification({ title, body, onClick: () => showWindow() }),
    notificationsOn: () => config.prefs.notifications,
    settings: () => session.currentSettings,
    onSettings: (settings) => session.setSettings(settings),
    onChange: (state) => onMonitor(state),
  });
  session.adoptQueuedShots(monitor.shots);

  alerts = new AlertsWatcher({
    api: session.api,
    intervalMs: env.alertsMs ?? undefined,
    notify: (notices) => {
      if (!config.prefs.notifications) return;
      for (const n of notices) showNotification({ title: n.title, body: n.body, onClick: () => navigateTo(n.target) });
    },
    onChange: (unread, fresh) => {
      send('alerts', { unread, fresh });
      updateBadge(unread, fresh.length > 0);
      updateTray();
    },
    log: (message) => log.warn(message),
  });

  updates = new Updates({
    support: updateSupport({ platform: process.platform, packaged: app.isPackaged, test: env.test, testFeed: env.updateFeed }),
    version,
    // A Mac's disk image for its chip: an Intel copy running on Apple Silicon (Rosetta) is offered the Apple Silicon one.
    arch: process.platform === 'darwin' && app.runningUnderARM64Translation ? 'arm64' : process.arch,
    log,
    // Windows only, and only once it's needed: electron-updater, bundled with the rest (scripts/build.mjs).
    loadUpdater: async (): Promise<UpdaterLike> => {
      const { NsisUpdater } = await import('electron-updater');
      return new NsisUpdater();
    },
    apiBase: env.updateFeed ?? GITHUB_API,
    notify: (title, body) => {
      if (config.prefs.notifications) showNotification({ title, body, onClick: () => showWindow() });
    },
    onChange: (state) => {
      send('update', state);
      updateTray();
    },
    openExternal,
    restart: () => restartToUpdate('auto'),
    firstCheckMs: env.updateFeed ? 1_000 : undefined,
    manualGapMs: env.test ? 0 : undefined,
  });

  images = new ShotImages({
    fetch: (route) => session.api.binary(route),
    // Only for the account signed in now: the cache never mixes websites or accounts.
    scope: () => (session.account ? session.userKey : null),
  });
  images.register();

  registerIpc({
    session,
    monitor,
    alerts,
    isTrusted: (url) => isAppPage(url, pageUrl, env.devServer),
    signOut,
    getPrefs: () => config.prefs,
    setPrefs,
    theme: () => currentTheme(),
    requestScreenAccess: async () => {
      const access = await requestScreenAccess();
      monitor.emit();
      return access;
    },
    relaunch,
    openExternal,
    updates,
    installUpdate: () => restartToUpdate('button'),
    log,
  });

  tray = new AppTray(files.assets, {
    open: () => showWindow(),
    installUpdate: () => void restartToUpdate('button'),
    downloadUpdate: () => void updates.download(),
    clockIn: () => void fromTray(() => monitor.clockIn()),
    clockOut: () => void clockOutFromTray(),
    startBreak: (kind) => void fromTray(() => monitor.startBreak(kind)),
    endBreak: () => void fromTray(() => monitor.endBreak()),
    quit: () => app.quit(),
  });

  const info = session.info();
  const hidden = startsHidden();
  showUnlessClockedIn = hidden;
  mainWindow = new MainWindow({
    config,
    preload: files.preload,
    page: env.devServer ? { url: env.devServer } : { file: files.page },
    icon: process.platform === 'darwin' ? undefined : iconFile(files.assets),
    devTools: devToolsAllowed(),
    theme: () => currentTheme(),
    hideOnClose: () => !env.test && !quitting && !systemEnding && session.account !== null,
    onHidden: () => tellStillRunning(),
  });
  watchWindow(mainWindow.create(kindOf(info), !hidden));
  if (hidden) log.info('Started at login with a shift open: the window stays hidden while monitoring carries on.');

  session.onChange((next) => onSession(next));
  nativeTheme.on('updated', () => sendTheme());
  powerMonitor.on('shutdown', (...args: unknown[]) => {
    // macOS and Linux: the computer is shutting down. Delayed a moment to clean up quickly, never asking.
    // (Electron passes an event here, which its type definitions leave out.)
    systemEnding = true;
    updates.dontInstallOnQuit();
    (args[0] as { preventDefault?: () => void } | undefined)?.preventDefault?.();
    app.quit();
  });
  // Woken up: a check if one fell due while the computer slept.
  powerMonitor.on('resume', () => updates.maybeCheck());
  started = true;

  onSession(info);
  updates.start();
  // The account may have changed while the program was closed (renamed, switched off…): asked once now.
  if (info.signedIn) void session.refresh();
  // The tray's "Clocked in · 2h 14m" moves on by itself.
  setInterval(() => updateTray(), 30_000).unref();
  // Kept registered with the program's current place (an update may have moved it).
  if (config.prefs.openAtLogin) applyOpenAtLogin(true, loginItemsAllowed());
}

/** Which window someone gets: sign-in (also while choosing their own password), a chatter's or an admin's. */
function kindOf(info: SessionInfo): WindowKind {
  const me = info.signedIn ? info.me : null;
  if (!me || me.mustChangePassword) return 'signin';
  return me.role === 'chatter' ? 'chatter' : 'admin';
}

/** Started at login by a chatter whose shift was open on this computer: the window stays out of the way. */
function startsHidden(): boolean {
  if (env.test || !startedAtLogin()) return false;
  const me = session.account;
  const saved = config.activeShift;
  return !!me && me.role === 'chatter' && !!saved && saved.userId === me.id && saved.server === session.serverKey;
}

/** Only a development copy: an installed program's window never opens the developer tools (F12 does nothing). */
function devToolsAllowed(): boolean {
  return developmentCopy;
}

function loginItemsAllowed(): boolean {
  return !env.test;
}

// ---- Who is signed in -------------------------------------------------------------------------------------------------

function onSession(info: SessionInfo): void {
  send('session', info);
  mainWindow?.setKind(kindOf(info));
  const me = session.account;
  const key = me ? session.userKey : null;
  if (key !== currentAccount) {
    currentAccount = key;
    images.clear();
  }
  if (me?.role === 'chatter') {
    alerts.stop();
    monitor.start({ userId: me.id, server: session.serverKey });
    decideStartAtLogin(me);
  } else if (me) {
    void monitor.stop();
    alerts.start();
    decideStartAtLogin(me);
  } else {
    void monitor.stop();
    alerts.stop();
  }
  updateTray();
  noteActivity();
  // Signed out by the website (switched off, a new password, signed out everywhere): the window says why.
  if (!info.signedIn && info.notice) showWindow();
}

/** "Start ChatterOps when the computer starts": on for chatters, off for admins, decided at each account's first sign-in here. */
function decideStartAtLogin(me: Me): void {
  const key = session.userKey;
  if (!key || config.user(key).startAtLoginDecided) return;
  config.setUser(key, { startAtLoginDecided: true });
  const on = me.role === 'chatter';
  setPrefs({ openAtLogin: on });
  log.info(`First sign-in of ${me.username} here: start with the computer ${on ? 'on' : 'off'}.`);
}

async function signOut(): Promise<SessionInfo> {
  alerts.stop();
  // What was sampled is sent while the token still works (screenshots wait on disk for the same account).
  await within(monitor.stop(3_000), 4_000);
  return session.signOut();
}

// ---- The monitoring ---------------------------------------------------------------------------------------------------

function onMonitor(state: MonitorState): void {
  send('monitor', state);
  updateTray();
  noteActivity();
  if (showUnlessClockedIn && state.chatter) {
    showUnlessClockedIn = false;
    if (!monitor.clockedInHere()) showWindow();
  }
}

/**
 * Tells the updates who is here and whether a chatter is working: a chatter's computer installs a downloaded version
 * by itself only while they aren't (not knowing yet counts as working).
 */
function noteActivity(): void {
  if (!started) return;
  const me = session.account;
  const role = me && !me.mustChangePassword ? me.role : null;
  const working = role === 'chatter' && (monitor.clockedInHere() || !monitor.state().chatter);
  updates.setActivity(role, working);
}

/** A chatter's button in the tray menu; a refusal is shown in words. */
async function fromTray(work: () => Promise<ApiResult<ChatterState>>): Promise<void> {
  const r = await work();
  if (r.ok) return;
  showWindow();
  await message({ type: 'warning', message: 'That didn’t work', detail: r.error, buttons: ['OK'] });
}

async function clockOutFromTray(): Promise<void> {
  const { response } = await message({
    type: 'question',
    message: 'Clock out now?',
    detail: shotsOn(session.currentSettings)
      ? 'ChatterOps stops checking your activity and taking screenshots until you clock in again.'
      : 'ChatterOps stops checking your activity until you clock in again.',
    buttons: ['Clock out', 'Cancel'],
    defaultId: 0,
    cancelId: 1,
  });
  if (response === 0) await fromTray(() => monitor.clockOut());
}

// ---- Window, tray, badge, notifications ------------------------------------------------------------------------------

/** Sends an event to the window's page (window.chatterops.on). */
function send<K extends keyof BridgeEvents>(event: K, payload: BridgeEvents[K]): void {
  const contents = mainWindow?.window?.webContents;
  if (!contents || contents.isDestroyed()) return;
  contents.send(IPC.event, { event, payload });
}

function showWindow(): void {
  if (!mainWindow || !started) return;
  if (mainWindow.window) mainWindow.show();
  else watchWindow(mainWindow.create(kindOf(session.info()), true));
}

/** Shows the window on a page (a clicked notification). */
function navigateTo(target: NavigateEvent): void {
  showWindow();
  const contents = mainWindow?.window?.webContents;
  if (!contents) return;
  // A page still loading hasn't started listening yet.
  if (contents.isLoading()) contents.once('did-finish-load', () => setTimeout(() => send('navigate', target), 1_000));
  else send('navigate', target);
}

function watchWindow(win: BrowserWindow): void {
  win.on('focus', () => {
    if (process.platform === 'win32') win.flashFrame(false);
  });
  // Windows: logging off or shutting down. The window closes for good and nothing asks; a downloaded version waits
  // for next time (an installer cut off by the shutdown could leave the program broken).
  win.on('session-end', () => {
    systemEnding = true;
    updates.dontInstallOnQuit();
  });
  win.webContents.on('render-process-gone', (_event, details) => {
    log.warn(`The window’s page stopped (${details.reason}).`);
    // Monitoring runs in the main process: only the page needs loading again.
    if (details.reason !== 'clean-exit') setTimeout(() => !win.isDestroyed() && win.reload(), 1_000);
  });
  win.webContents.on('did-fail-load', (_event, code, description, url) => log.warn(`The window’s page didn’t load (${code} ${description}): ${url}`));
  if (devToolsAllowed()) {
    win.webContents.on('before-input-event', (event, input) => {
      const toggle = input.type === 'keyDown' && (input.key === 'F12' || ((input.control || input.meta) && input.shift && input.key.toLowerCase() === 'i'));
      if (!toggle) return;
      event.preventDefault();
      win.webContents.toggleDevTools();
    });
  }
}

function updateTray(): void {
  if (!started) return;
  const view = trayView(session.info(), monitor.state(), alerts.unread, Date.now(), updates.state());
  if (testHooks) testHooks.tray = view;
  if (!tray) return;
  try {
    tray.show(view);
  } catch (err) {
    // No tray on this system (some Linux desktops): the window still works.
    log.warn('The tray icon couldn’t be shown:', err);
    tray = null;
  }
}

/** The unread count on the dock (macOS) or the taskbar (Windows: a red dot, and a flash when new ones arrive). */
function updateBadge(unread: number, fresh: boolean): void {
  if (process.platform === 'win32') {
    const win = mainWindow?.window;
    if (!win) return;
    overlay ??= nativeImage.createFromPath(path.join(files.assets, 'overlay.png'));
    win.setOverlayIcon(unread && !overlay.isEmpty() ? overlay : null, unread ? `${unread} unread ${unread === 1 ? 'alert' : 'alerts'}` : '');
    if (fresh && !win.isFocused()) win.flashFrame(true);
    return;
  }
  try {
    app.setBadgeCount(unread);
  } catch {
    // Not every Linux desktop has a badge.
  }
}

function showNotification(o: NotifyOptions): void {
  const record = testHooks ? (n: NotifyOptions) => void testHooks.notifications.push({ title: n.title, body: n.body ?? '', at: Date.now() }) : undefined;
  try {
    notify(o, process.platform === 'darwin' ? null : iconFile(files.assets), record);
  } catch (err) {
    log.warn('A notification couldn’t be shown:', err);
  }
}

/** The first time the window hides instead of closing: where ChatterOps went. */
function tellStillRunning(): void {
  if (config.trayHintShown) return;
  config.setTrayHintShown();
  if (!config.prefs.notifications) return;
  const where =
    process.platform === 'darwin'
      ? 'its icon in the menu bar at the top of the screen'
      : process.platform === 'win32'
        ? 'its icon at the bottom right of the screen (under ^ if you don’t see it)'
        : 'its icon in the tray';
  const chatter = session.account?.role === 'chatter';
  showNotification({
    title: 'ChatterOps is still running',
    body: `${chatter ? 'It keeps checking while you’re clocked in.' : 'You’ll still get alerts.'} Open it again from ${where}.`,
    onClick: () => showWindow(),
  });
}

/** A message box, on the window when it's showing. */
async function message(o: MessageBoxOptions): Promise<{ response: number }> {
  const options: MessageBoxOptions = { title: 'ChatterOps', noLink: true, ...o };
  const win = mainWindow?.window;
  return win && win.isVisible() ? dialog.showMessageBox(win, options) : dialog.showMessageBox(options);
}

// ---- Preferences ------------------------------------------------------------------------------------------------------

function setPrefs(patch: Partial<Prefs>): Prefs {
  const before = config.prefs;
  const after = config.setPrefs(patch);
  if (after.theme !== before.theme) {
    applyTheme(after.theme);
    sendTheme();
  }
  if (after.openAtLogin !== before.openAtLogin) applyOpenAtLogin(after.openAtLogin, loginItemsAllowed());
  if (JSON.stringify(after) !== JSON.stringify(before)) send('prefs', after);
  return after;
}

function sendTheme(): void {
  const theme = currentTheme();
  if (theme === lastTheme) return;
  lastTheme = theme;
  mainWindow?.setBackground(theme);
  send('theme', theme);
}

// ---- Safety ------------------------------------------------------------------------------------------------------------

/** The window stays on its own page: no new windows, no navigation away, no webviews, no permissions. */
function lockDown(): void {
  app.on('web-contents-created', (_event, contents) => {
    contents.setWindowOpenHandler(({ url }) => {
      openOutside(url);
      return { action: 'deny' };
    });
    contents.on('will-navigate', (event, url) => {
      if (isAppPage(url, pageUrl, env.devServer)) return;
      event.preventDefault();
      openOutside(url);
    });
    contents.on('will-redirect', (event, url) => {
      if (!isAppPage(url, pageUrl, env.devServer)) event.preventDefault();
    });
    contents.on('will-attach-webview', (event) => event.preventDefault());
  });
  electronSession.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  electronSession.defaultSession.setPermissionCheckHandler(() => false);
}

/** A web link the page tried to open: in the browser, http(s) only. */
function openOutside(url: string): void {
  const checked = checkExternalUrl(url);
  if (checked.ok) void openExternal(checked.value);
}

async function openExternal(url: string): Promise<void> {
  if (testHooks) {
    // Tests never start a browser.
    testHooks.opened.push(url);
    return;
  }
  await shell.openExternal(url);
}

/** macOS: an app menu with the usual Edit commands (copy and paste need them). Windows and Linux: none. */
function setAppMenu(): void {
  if (process.platform !== 'darwin') {
    Menu.setApplicationMenu(null);
    return;
  }
  const view: MenuItemConstructorOptions[] = [{ role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }];
  if (devToolsAllowed()) view.unshift({ role: 'reload' }, { role: 'toggleDevTools' }, { type: 'separator' });
  const template: MenuItemConstructorOptions[] = [
    { role: 'appMenu' },
    { role: 'editMenu' },
    { label: 'View', submenu: view },
    { role: 'windowMenu' },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// ---- Quitting ----------------------------------------------------------------------------------------------------------

async function quitFlow(): Promise<void> {
  if (started && !env.test && !systemEnding && !updatingNow && monitor.clockedInHere()) {
    showWindow();
    const { response } = await message({
      type: 'question',
      message: 'You’re still clocked in. Clock out before quitting?',
      detail: 'If you quit without clocking out, ChatterOps stops checking and counts you as inactive.',
      buttons: ['Clock out and quit', 'Quit anyway', 'Cancel'],
      defaultId: 0,
      cancelId: 2,
    });
    if (response === 2) return;
    if (response === 0) {
      const r = await monitor.clockOut();
      if (!r.ok) {
        const again = await message({
          type: 'warning',
          message: 'You couldn’t be clocked out',
          detail: `${r.error}\n\nQuit anyway? ChatterOps will count you as inactive.`,
          buttons: ['Quit anyway', 'Cancel'],
          defaultId: 1,
          cancelId: 1,
        });
        if (again.response !== 0) return;
      }
    }
  }
  if (started) {
    alerts.stop();
    // What was sampled goes out first (a few seconds at most); screenshots wait on disk for the next start.
    await within(monitor.stop(3_000), 4_000);
    monitor.dispose();
  }
  quitting = true;
  app.quit();
}

/**
 * Restarts ChatterOps to install a downloaded version (Windows): what was sampled goes out first, then the installer
 * runs silently and starts ChatterOps again, a few seconds later. `button`: someone pressed "Restart to update" (a
 * chatter at work is asked first: they stay clocked in, and monitoring carries on after the restart); `auto`: by
 * itself on a chatter's computer while they aren't working (updates/policy.ts).
 */
async function restartToUpdate(why: 'auto' | 'button'): Promise<boolean> {
  if (!started || updatingNow || quitting || quitAsked || !updates.canInstall()) return false;
  const atWork = monitor.clockedInHere();
  if (why === 'auto' && atWork) return false;
  if (why === 'button' && atWork && !env.test) {
    showWindow();
    const onBreak = !!monitor.state().chatter?.shift?.onBreak;
    const { response } = await message({
      type: 'question',
      message: 'Restart ChatterOps to update now?',
      detail: `You stay ${onBreak ? 'on your break' : 'clocked in'}. ChatterOps is back in a few seconds and carries on by itself.`,
      buttons: ['Restart now', 'Later'],
      defaultId: 0,
      cancelId: 1,
    });
    if (response !== 0 || !updates.canInstall() || updatingNow || quitting) return false;
  }
  updatingNow = true;
  log.info(`Restarting to install a new version (${why === 'auto' ? 'by itself: nobody is clocked in here' : 'asked for'}).`);
  alerts.stop();
  // What was sampled goes out first; screenshots wait on disk, and a shift carries on after the restart.
  await within(monitor.stop(3_000), 4_000);
  if (updates.quitAndInstall()) {
    // electron-updater quits the program now (before-quit → quitFlow, which asks nothing while updating). If that
    // never comes, the program carries on as it was.
    setTimeout(() => {
      if (quitting) return;
      log.warn('The restart to update didn’t happen: carrying on.');
      updatingNow = false;
      updates.installFailed();
      onSession(session.info());
    }, 20_000).unref();
    return true;
  }
  updatingNow = false;
  onSession(session.info());
  return false;
}

async function relaunch(): Promise<void> {
  log.info('Restarting ChatterOps (asked from the window).');
  if (started) await within(monitor.stop(2_000), 3_000);
  quitting = true;
  app.relaunch();
  app.exit(0);
}

/** Waits for `work`, but never longer than `ms`. */
function within(work: Promise<unknown>, ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    work.then(
      () => {
        clearTimeout(timer);
        resolve();
      },
      (err) => {
        log.warn('Cleaning up failed:', err);
        clearTimeout(timer);
        resolve();
      },
    );
  });
}

boot();
