/*
  The self-test's rules, in plain Node (no Electron, unit-tested): how it's asked for, what its one line of JSON holds,
  and which findings are failures on each system. src/main/selfTest.ts takes the measurements.
*/
import type { ScreenAccess } from '../shared/bridge';

export const SELF_TEST_FLAG = '--self-test';
export const SELF_TEST_OUT_FLAG = '--self-test-out=';

/** The keys window.chatterops must have (src/shared/bridge.ts). */
export const BRIDGE_KEYS = ['alerts', 'api', 'app', 'copy', 'getSession', 'monitor', 'on', 'openExternal', 'prefs', 'refreshSession', 'shotUrl', 'signIn', 'signOut', 'theme', 'updates'];

/** `ChatterOps --self-test` (anywhere among the arguments) or CHATTEROPS_SELF_TEST=1; `--self-test-out=<path>` also writes the answer there. */
export function selfTestWanted(argv: readonly string[], env: Record<string, string | undefined>): { on: boolean; out: string | null } {
  const on = argv.includes(SELF_TEST_FLAG) || env.CHATTEROPS_SELF_TEST === '1';
  const given = [...argv].reverse().find((a) => a.startsWith(SELF_TEST_OUT_FLAG));
  const out = given ? given.slice(SELF_TEST_OUT_FLAG.length).trim().replace(/^"(.*)"$/, '$1') : '';
  return { on, out: out || null };
}

/** What electron-updater reads to know where updates come from (app-update.yml, written by electron-builder). */
export interface UpdateConfig {
  found: boolean;
  provider: string | null;
  owner: string | null;
  repo: string | null;
}

/** app-update.yml's top-level `key: value` lines (all it holds); null text = no file. */
export function readUpdateConfig(text: string | null): UpdateConfig {
  if (text === null) return { found: false, provider: null, owner: null, repo: null };
  const values: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const m = /^([A-Za-z][\w-]*):\s*(.*?)\s*$/.exec(line);
    if (m) values[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
  return { found: true, provider: values.provider || null, owner: values.owner || null, repo: values.repo || null };
}

export interface SelfTestReport {
  selfTest: 'ChatterOps';
  /** Everything that must work here worked. */
  ok: boolean;
  /** What must work and didn't, in words. */
  failures: string[];
  /** Worth knowing, but not failures. */
  notes: string[];
  version: string;
  electron: string;
  platform: string;
  arch: string;
  osRelease: string;
  packaged: boolean;
  /** How long it took. */
  ms: number;
  /** The (temporary) user data folder. */
  userData: { path: string; writable: boolean; error: string | null };
  /** The helper scripts written into it (Windows: foreground.ps1, macOS: foreground.js, Linux: none). */
  helpers: { dir: string; expected: string[]; written: string[]; error: string | null };
  /** The window's page, loaded in a hidden window with the real preload script. */
  page: { loaded: boolean; bridge: boolean; keys: string[]; version: string | null; rendered: boolean; error: string | null };
  /** The app in front, as the monitoring's helper reads it. `answered`: the helper ran and answered (maybe "nothing"). */
  foreground: {
    status: 'ok' | 'unavailable';
    answered: boolean;
    answer: { app: string | null; exe: string | null; title: string | null; bounds: { x: number; y: number; width: number; height: number } | null } | null;
    ms: number;
    error: string | null;
  };
  displays: { count: number; primary: { width: number; height: number; scaleFactor: number } | null };
  /** A screenshot of every display (desktopCapturer). `skipped`: why none was tried (a Mac without Screen Recording). */
  capture: { ok: boolean; skipped: string | null; screens: number; width: number | null; height: number | null; bytes: number; black: boolean; error: string | null };
  /** macOS's Screen Recording permission (always granted elsewhere). */
  screenAccess: ScreenAccess;
  updates: { support: string; updaterLoads: boolean; error: string | null; config: UpdateConfig };
  /** The end of the log when something failed. */
  log?: string[];
}

export type Measurements = Omit<SelfTestReport, 'selfTest' | 'ok' | 'failures' | 'notes'>;

/** A sentence with one full stop at its end (the words inside may bring their own). */
function sentence(text: string): string {
  return /[.!?]$/.test(text) ? text : `${text}.`;
}

/** Which findings are failures on this system, and which only notes. */
export function judge(m: Measurements, extra: { failures?: string[]; notes?: string[] } = {}): { failures: string[]; notes: string[] } {
  const failures = [...(extra.failures ?? [])];
  const notes = [...(extra.notes ?? [])];

  if (!m.userData.writable) failures.push(`The user data folder can’t be written to (${m.userData.error ?? 'unknown'}).`);

  const missingHelpers = m.helpers.expected.filter((name) => !m.helpers.written.includes(name));
  if (missingHelpers.length) failures.push(`The helper script wasn’t written: ${missingHelpers.join(', ')}${m.helpers.error ? ` (${m.helpers.error})` : ''}.`);

  if (!m.page.loaded) failures.push(`The window’s page didn’t load${m.page.error ? ` (${m.page.error})` : ''}.`);
  else if (!m.page.bridge) failures.push('window.chatterops is missing: the preload script didn’t run.');
  else {
    const missingKeys = BRIDGE_KEYS.filter((k) => !m.page.keys.includes(k));
    if (missingKeys.length) failures.push(`window.chatterops is missing ${missingKeys.join(', ')}.`);
    if (m.page.version !== m.version) failures.push(`The page says version ${m.page.version ?? 'none'}, the program ${m.version}.`);
    if (!m.page.rendered) failures.push(`The sign-in screen didn’t show${m.page.error ? ` (${m.page.error})` : ''}.`);
  }

  const fg = m.foreground;
  if (m.platform === 'win32') {
    // The PowerShell helper must start and answer; "nothing in front" is an answer.
    if (!fg.answered) failures.push(sentence(`The foreground helper (PowerShell) didn’t answer${fg.error ? `: ${fg.error}` : ''}`));
    else if (!fg.answer) notes.push('The foreground helper answered that nothing is in front.');
  } else if (m.platform === 'darwin') {
    if (!fg.answered) failures.push(sentence(`The foreground helper (osascript) didn’t run${fg.error ? `: ${fg.error}` : ''}`));
    else if (!fg.answer) notes.push('osascript answered, but no app is in front.');
    else if (!fg.answer.title && m.screenAccess !== 'granted') notes.push('No window title: Screen Recording isn’t allowed for ChatterOps here (the app is still read).');
  } else if (!fg.answered) {
    notes.push(`The app in front can’t be read here${fg.error ? ` (${fg.error})` : ''}: on Linux only xdotool can, and only for tests.`);
  }

  if (m.displays.count < 1) failures.push('No display was found.');

  const cap = m.capture;
  if (cap.skipped) notes.push(sentence(`No screenshot was tried: ${cap.skipped}`));
  else if (!cap.ok) failures.push(sentence(`No screenshot could be taken${cap.error ? `: ${cap.error}` : ''}`));
  else if (cap.black) notes.push('The screenshots came out black (a locked or sleeping screen?).');

  if (!m.updates.updaterLoads) failures.push(sentence(`The updater (electron-updater) couldn’t be loaded${m.updates.error ? `: ${m.updates.error}` : ''}`));
  if (m.packaged && (m.platform === 'win32' || m.platform === 'darwin') && !m.updates.config.found) {
    notes.push('No app-update.yml next to the program: fine for a copy built with electron-builder --dir; an installer’s copy has one.');
  }
  return { failures, notes };
}
