/*
  `ChatterOps --self-test` (or CHATTEROPS_SELF_TEST=1): checks that the program works on this computer, prints ONE line
  of JSON to stdout (also to --self-test-out=<path> when given: a Windows program has no console of its own), and
  quits within a minute: 0 when everything that must work worked, 1 otherwise. What it looks at: the window's page and
  window.chatterops (a hidden window, the real preload script), the app in front as the monitoring reads it, the
  displays and a screenshot of each, macOS's Screen Recording permission, the user data folder, the helper scripts,
  and the updater. Which findings are failures on each system: selfTestReport.ts.

  It runs on a temporary profile and never touches the network, the login items or the single-copy lock, so it can
  run next to a copy of ChatterOps that's in use. GitHub Actions runs it on the packaged program on Windows, macOS and
  Linux (.github/workflows/checks.yml, scripts/self-test.mjs).
*/
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { app, BrowserWindow, ipcMain, screen } from 'electron';
import { IPC, type SessionInfo } from '../shared/bridge';
import { DEFAULT_PREFS } from './config';
import { log, setLogEcho, setLogFolder } from './log';
import { Capture, CAPTURE_WORDS } from './monitor/capture';
import { createForegroundReader, HELPER_SCRIPTS, MacReader, WindowsReader } from './monitor/foreground';
import { screenAccess } from './monitor/screenAccess';
import { judge, readUpdateConfig, type Measurements, type SelfTestReport } from './selfTestReport';
import { currentTheme } from './system';
import { updateSupport } from './updates/policy';
import { appFiles } from './window';

/** Everything is over within a minute (the runner waits 90 s). */
const DEADLINE_MS = 55_000;
/** The page has this long to show the sign-in screen. */
const PAGE_MS = 20_000;
/** Windows PowerShell compiles the helper's C# when it starts: slow on a cold machine. */
const FOREGROUND_MS = 35_000;
const CAPTURE_MS = 20_000;

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** Waits for `work`, or gives `fallback` after `ms`. */
function within<T>(work: Promise<T>, ms: number, fallback: () => T): Promise<T> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(fallback()), ms);
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        resolve(fallback());
      },
    );
  });
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const PROFILE_PREFIX = 'chatterops-self-test-';

/**
 * Chromium writes a few files into the profile while the program ends, after it was removed: an earlier run's folder
 * may be left. Each run removes those (an hour old, so never one still running).
 */
function removeOldProfiles(now = Date.now()): void {
  const tmp = os.tmpdir();
  let names: string[] = [];
  try {
    names = fs.readdirSync(tmp);
  } catch {
    return;
  }
  for (const name of names) {
    if (!/^chatterops-self-test-[A-Za-z0-9]{6}$/.test(name)) continue;
    const dir = path.join(tmp, name);
    try {
      const stat = fs.lstatSync(dir);
      if (stat.isDirectory() && now - stat.mtimeMs > 60 * 60_000) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 2 });
    } catch {
      // Someone else's, or in use: left as it is.
    }
  }
}

/** Starts the self-test (instead of the program). Call it before the app is ready: it sets the temporary profile. */
export function runSelfTest(o: { out: string | null }): void {
  const startedAt = Date.now();
  removeOldProfiles(startedAt);
  // A fresh profile for this run only, before anything reads the real one.
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), PROFILE_PREFIX));
  app.setPath('userData', profile);
  // stdout is kept for the answer.
  setLogEcho('stderr');
  setLogFolder(path.join(profile, 'logs'));
  // Our own window comes and goes: that never quits the program here.
  app.on('window-all-closed', () => undefined);

  const early: string[] = [];
  if (o.out) {
    try {
      fs.mkdirSync(path.dirname(path.resolve(o.out)), { recursive: true });
      fs.writeFileSync(o.out, '');
    } catch (err) {
      early.push(`The answer can’t be written to ${o.out} (${errorText(err)}).`);
    }
  }

  let finished = false;
  let cleanup: (() => void)[] = [];
  const finish = (m: Measurements, extra: { failures?: string[]; notes?: string[] }) => {
    if (finished) return;
    finished = true;
    const verdict = judge(m, { failures: [...early, ...(extra.failures ?? [])], notes: extra.notes });
    const report: SelfTestReport = { selfTest: 'ChatterOps', ok: verdict.failures.length === 0, ...verdict, ...m, ms: Date.now() - startedAt };
    if (!report.ok) report.log = logTail(path.join(profile, 'logs', 'main.log'));
    const line = JSON.stringify(report);
    if (o.out && !early.length) {
      try {
        fs.writeFileSync(o.out, `${line}\n`);
      } catch (err) {
        process.stderr.write(`The answer couldn’t be written to ${o.out}: ${errorText(err)}\n`);
      }
    }
    for (const step of cleanup) {
      try {
        step();
      } catch {
        // Cleaning up never changes the answer.
      }
    }
    cleanup = [];
    const exit = () => {
      try {
        fs.rmSync(profile, { recursive: true, force: true, maxRetries: 2 });
      } catch {
        // Windows may still hold a file in it: the system's temporary folder is tidied by itself.
      }
      app.exit(report.ok ? 0 : 1);
    };
    try {
      // Nobody reading stdout any more (a closed pipe): quit all the same, never an error box.
      process.stdout.on('error', () => exit());
      // The program's only output on stdout: one line.
      process.stdout.write(`${line}\n`, () => exit());
    } catch {
      exit();
    }
    // stdout may never drain (nobody reading it): quit anyway.
    setTimeout(exit, 3_000).unref();
  };

  const measured: Measurements = {
    version: app.getVersion(),
    electron: process.versions.electron ?? '',
    platform: process.platform,
    arch: process.arch,
    osRelease: os.release(),
    packaged: app.isPackaged,
    ms: 0,
    userData: { path: profile, writable: false, error: null },
    helpers: { dir: path.join(profile, 'helpers'), expected: HELPER_SCRIPTS[process.platform] ? [HELPER_SCRIPTS[process.platform]!.name] : [], written: [], error: null },
    page: { loaded: false, bridge: false, keys: [], version: null, rendered: false, error: null },
    foreground: { status: 'unavailable', answered: false, answer: null, ms: 0, error: null },
    displays: { count: 0, primary: null },
    capture: { ok: false, skipped: null, screens: 0, width: null, height: null, bytes: 0, black: false, error: null },
    screenAccess: 'unknown',
    updates: {
      support: updateSupport({ platform: process.platform, packaged: app.isPackaged, test: false, testFeed: null }),
      updaterLoads: false,
      error: null,
      config: readUpdateConfig(null),
    },
  };

  const deadline = setTimeout(() => finish(measured, { failures: ['The self-test took longer than a minute and was stopped.'] }), DEADLINE_MS);
  deadline.unref();
  // Something unexpected: a failure in the answer, never Electron's error box (which would wait for someone to close it).
  const crashed = (err: unknown) => {
    log.error('Self-test: unexpected error:', err);
    finish(measured, { failures: [`Something unexpected went wrong: ${errorText(err)}`] });
  };
  process.on('uncaughtException', crashed);
  process.on('unhandledRejection', crashed);

  app
    .whenReady()
    .then(async () => {
      log.info(`Self-test: ChatterOps ${measured.version} on ${process.platform} ${os.release()} (${process.arch}), Electron ${measured.electron}.`);
      // A Mac shows no Dock icon for it.
      app.dock?.hide();
      measured.userData = checkWritable(profile);
      measured.screenAccess = screenAccess();
      const displays = screen.getAllDisplays();
      const primary = screen.getPrimaryDisplay();
      measured.displays = {
        count: displays.length,
        primary: primary ? { width: primary.size.width, height: primary.size.height, scaleFactor: primary.scaleFactor } : null,
      };
      const [page, fg, capture, updates] = await Promise.all([
        checkPage((done) => cleanup.push(done)),
        checkForeground(measured.helpers.dir),
        checkCapture(),
        checkUpdater(),
      ]);
      measured.page = page;
      measured.foreground = fg.foreground;
      measured.helpers = { ...measured.helpers, written: fg.written, error: fg.writeError };
      measured.capture = capture;
      measured.updates = { ...measured.updates, ...updates };
      clearTimeout(deadline);
      finish(measured, {});
    })
    .catch((err: unknown) => {
      log.error('Self-test: something went wrong:', err);
      finish(measured, { failures: [`The self-test itself failed: ${errorText(err)}`] });
    });
}

function checkWritable(dir: string): Measurements['userData'] {
  const file = path.join(dir, `write-check-${randomBytes(4).toString('hex')}.txt`);
  try {
    fs.writeFileSync(file, 'ChatterOps');
    const ok = fs.readFileSync(file, 'utf8') === 'ChatterOps';
    fs.rmSync(file, { force: true });
    return { path: dir, writable: ok, error: ok ? null : 'what was written didn’t read back' };
  } catch (err) {
    return { path: dir, writable: false, error: errorText(err) };
  }
}

function logTail(file: string): string[] {
  try {
    return fs.readFileSync(file, 'utf8').trimEnd().split('\n').slice(-25);
  } catch {
    return [];
  }
}

/**
 * The page in a hidden window, with the real preload script and the same safety settings as the program's window. It
 * gets just what a signed-out start asks for (the session, the theme, the preferences), so it shows the sign-in screen.
 */
async function checkPage(onCleanup: (done: () => void) => void): Promise<Measurements['page']> {
  const files = appFiles(__dirname);
  const signedOut: SessionInfo = { signedIn: false, me: null, settings: null, notice: null };
  ipcMain.handle(IPC.getSession, () => signedOut);
  ipcMain.handle(IPC.theme, () => currentTheme());
  ipcMain.handle(IPC.prefsGet, () => ({ ...DEFAULT_PREFS }));
  const win = new BrowserWindow({
    show: false,
    width: 440,
    height: 600,
    webPreferences: {
      preload: files.preload,
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      // The page never leaves: nothing to load from anywhere else.
      spellcheck: false,
    },
  });
  onCleanup(() => {
    if (!win.isDestroyed()) win.destroy();
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  const result: Measurements['page'] = { loaded: false, bridge: false, keys: [], version: null, rendered: false, error: null };

  const loaded = await new Promise<{ ok: boolean; error: string | null }>((resolve) => {
    win.webContents.once('did-finish-load', () => resolve({ ok: true, error: null }));
    win.webContents.once('did-fail-load', (_event, code, description) => resolve({ ok: false, error: `${code} ${description}` }));
    win.loadFile(files.page).catch((err: unknown) => resolve({ ok: false, error: errorText(err) }));
  });
  result.loaded = loaded.ok;
  result.error = loaded.error;
  if (!loaded.ok) return result;

  const until = Date.now() + PAGE_MS;
  for (;;) {
    try {
      const seen = (await win.webContents.executeJavaScript(
        `(() => {
          const b = window.chatterops;
          const ok = !!b && typeof b === 'object';
          return {
            bridge: ok,
            keys: ok ? Object.keys(b).sort() : [],
            version: ok && b.app ? String(b.app.version) : null,
            text: document.body ? document.body.innerText.slice(0, 4000) : '',
          };
        })()`,
        true,
      )) as { bridge: boolean; keys: string[]; version: string | null; text: string };
      result.bridge = seen.bridge;
      result.keys = seen.keys;
      result.version = seen.version;
      result.rendered = seen.text.includes('Sign in to ChatterOps');
      const broken = /couldn.t start/i.exec(seen.text);
      if (broken) result.error = seen.text.trim().slice(0, 300);
      if (result.rendered || broken) break;
    } catch (err) {
      result.error = errorText(err);
    }
    if (Date.now() > until) {
      result.error ??= 'nothing showed within 20 seconds';
      break;
    }
    await sleep(250);
  }
  return result;
}

/** The app in front, read the way the monitoring reads it (the real helper scripts, written into the profile). */
async function checkForeground(helpersDir: string): Promise<{ foreground: Measurements['foreground']; written: string[]; writeError: string | null }> {
  const started = Date.now();
  let writeError: string | null = null;
  const problems: string[] = [];
  const reader = createForegroundReader({
    platform: process.platform,
    helpersDir,
    fake: null,
    log: (m) => problems.push(m),
    timeoutMs: FOREGROUND_MS,
    readyTimeoutMs: FOREGROUND_MS,
  });
  const helper = HELPER_SCRIPTS[process.platform];
  const written: string[] = [];
  if (helper) {
    try {
      const text = fs.readFileSync(path.join(helpersDir, helper.name), 'ascii');
      const expected = helper.crlf ? helper.text.replace(/\r?\n/g, '\r\n') : helper.text;
      if (text === expected) written.push(helper.name);
      else writeError = `${helper.name} doesn’t hold the script`;
    } catch (err) {
      writeError = errorText(err);
    }
  }
  try {
    const fg = await within(reader.read(), FOREGROUND_MS + 2_000, () => null);
    let answered: boolean;
    let error: string | null = null;
    if (reader instanceof WindowsReader) {
      const stats = reader.stats();
      answered = stats.answers > 0;
      if (!answered) error = [stats.problem, stats.stderr].filter(Boolean).join(': ') || problems.at(-1) || 'no answer';
    } else if (reader instanceof MacReader) {
      const stats = reader.stats();
      answered = stats.answers > 0;
      if (!answered) error = stats.problem ?? problems.at(-1) ?? 'no answer';
    } else {
      answered = reader.status() === 'ok' && fg !== null;
      if (!answered) error = problems.at(-1) ?? (process.platform === 'linux' ? 'xdotool isn’t installed or nothing is in front' : 'no helper on this system');
    }
    return {
      foreground: {
        status: reader.status(),
        answered,
        answer: fg ? { app: fg.app, exe: fg.exe, title: fg.title, bounds: fg.bounds } : null,
        ms: Date.now() - started,
        error,
      },
      written,
      writeError,
    };
  } finally {
    reader.stop();
  }
}

/** A screenshot of every display, as the monitoring takes them (not on a Mac without Screen Recording: that would ask). */
async function checkCapture(): Promise<Measurements['capture']> {
  const none: Measurements['capture'] = { ok: false, skipped: null, screens: 0, width: null, height: null, bytes: 0, black: false, error: null };
  const capture = new Capture({ platform: process.platform, log: (m) => log.warn(m) });
  if (!capture.allowed()) return { ...none, skipped: `Screen Recording isn’t allowed for ChatterOps here (${screenAccess()}).` };
  const result = await within(capture.screenshots(), CAPTURE_MS, () => ({ shots: [], problem: 'no answer within 20 seconds' }));
  const first = result.shots[0];
  return {
    ok: result.shots.length > 0,
    skipped: null,
    screens: result.shots.length,
    width: first?.width ?? null,
    height: first?.height ?? null,
    bytes: result.shots.reduce((sum, s) => sum + s.jpeg.length, 0),
    black: result.problem === CAPTURE_WORDS.black,
    error: result.shots.length ? null : result.problem,
  };
}

/** The updater is in the bundle and loads (without asking anything), and where it would look for updates. */
async function checkUpdater(): Promise<Pick<Measurements['updates'], 'updaterLoads' | 'error' | 'config'>> {
  let updaterLoads = false;
  let error: string | null = null;
  try {
    const updater = await import('electron-updater');
    updaterLoads = typeof updater.NsisUpdater === 'function';
    if (!updaterLoads) error = 'its NsisUpdater is missing';
  } catch (err) {
    error = errorText(err);
  }
  let text: string | null = null;
  try {
    text = fs.readFileSync(path.join(process.resourcesPath, 'app-update.yml'), 'utf8');
  } catch {
    text = null;
  }
  return { updaterLoads, error, config: readUpdateConfig(text) };
}
