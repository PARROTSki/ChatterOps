// The self-test's rules (selfTestReport.ts): how it's asked for, app-update.yml, and which findings fail on each system.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { BRIDGE_KEYS, judge, readUpdateConfig, selfTestWanted, type Measurements } from '../../src/main/selfTestReport';

describe('asking for the self-test', () => {
  it('--self-test anywhere among the arguments, or CHATTEROPS_SELF_TEST=1', () => {
    assert.deepEqual(selfTestWanted(['C:\\Program Files\\ChatterOps\\ChatterOps.exe', '--self-test'], {}), { on: true, out: null });
    assert.deepEqual(selfTestWanted(['electron', '.', '--self-test', '--no-sandbox'], {}).on, true);
    assert.deepEqual(selfTestWanted(['/Applications/ChatterOps.app/Contents/MacOS/ChatterOps'], { CHATTEROPS_SELF_TEST: '1' }).on, true);
    assert.equal(selfTestWanted(['ChatterOps.exe', '--hidden'], {}).on, false);
    assert.equal(selfTestWanted(['ChatterOps.exe', '--self-testing'], {}).on, false);
    assert.equal(selfTestWanted(['ChatterOps.exe'], { CHATTEROPS_SELF_TEST: 'true' }).on, false);
  });
  it('--self-test-out=<path>, a path with spaces or quotes kept whole; the last one wins', () => {
    assert.equal(selfTestWanted(['x', '--self-test', '--self-test-out=C:\\Users\\Mia Santos\\answer.json'], {}).out, 'C:\\Users\\Mia Santos\\answer.json');
    assert.equal(selfTestWanted(['x', '--self-test-out="/tmp/a b.json"', '--self-test'], {}).out, '/tmp/a b.json');
    assert.equal(selfTestWanted(['x', '--self-test-out=/tmp/1.json', '--self-test-out=/tmp/2.json'], {}).out, '/tmp/2.json');
    assert.equal(selfTestWanted(['x', '--self-test', '--self-test-out='], {}).out, null);
  });
});

describe('app-update.yml', () => {
  it('reads what electron-builder writes', () => {
    const text = 'owner: PARROTSki\nrepo: ChatterOps\nprovider: github\nreleaseType: release\nupdaterCacheDirName: chatterops-updater\n';
    assert.deepEqual(readUpdateConfig(text), { found: true, provider: 'github', owner: 'PARROTSki', repo: 'ChatterOps' });
    assert.deepEqual(readUpdateConfig("provider: 'github'\r\nowner: \"PARROTSki\"\r\n"), { found: true, provider: 'github', owner: 'PARROTSki', repo: null });
    assert.deepEqual(readUpdateConfig(null), { found: false, provider: null, owner: null, repo: null });
  });
});

/** Everything working, on Windows. */
function measured(extra: Partial<Measurements> = {}): Measurements {
  return {
    version: '1.0.1',
    electron: '45.7.0',
    platform: 'win32',
    arch: 'x64',
    osRelease: '10.0.26100',
    packaged: true,
    ms: 4_000,
    userData: { path: 'C:\\Temp\\chatterops-self-test-x', writable: true, error: null },
    helpers: { dir: 'C:\\Temp\\chatterops-self-test-x\\helpers', expected: ['foreground.ps1'], written: ['foreground.ps1'], error: null },
    page: { loaded: true, bridge: true, keys: [...BRIDGE_KEYS], version: '1.0.1', rendered: true, error: null },
    foreground: {
      status: 'ok',
      answered: true,
      answer: { app: 'Windows PowerShell', exe: 'powershell', title: 'Administrator: Windows PowerShell', bounds: { x: 0, y: 0, width: 1024, height: 768 } },
      ms: 3_100,
      error: null,
    },
    displays: { count: 1, primary: { width: 1024, height: 768, scaleFactor: 1 } },
    capture: { ok: true, skipped: null, screens: 1, width: 1024, height: 768, bytes: 80_000, black: false, error: null },
    screenAccess: 'granted',
    updates: { support: 'auto', updaterLoads: true, error: null, config: { found: true, provider: 'github', owner: 'PARROTSki', repo: 'ChatterOps' } },
    ...extra,
  };
}

describe('what fails', () => {
  it('nothing when everything works', () => {
    assert.deepEqual(judge(measured()), { failures: [], notes: [] });
  });

  it('Windows: the foreground helper must answer; nothing in front is an answer', () => {
    const silent = judge(measured({ foreground: { status: 'unavailable', answered: false, answer: null, ms: 35_000, error: 'took too long to start' } }));
    assert.deepEqual(silent.failures, ['The foreground helper (PowerShell) didn’t answer: took too long to start.']);
    const nothing = judge(measured({ foreground: { status: 'ok', answered: true, answer: null, ms: 2_000, error: null } }));
    assert.deepEqual(nothing.failures, []);
    assert.deepEqual(nothing.notes, ['The foreground helper answered that nothing is in front.']);
  });

  it('a Mac without Screen Recording: no title and no screenshot aren’t failures; osascript must still run', () => {
    const mac = measured({
      platform: 'darwin',
      screenAccess: 'denied',
      helpers: { dir: '/tmp/h', expected: ['foreground.js'], written: ['foreground.js'], error: null },
      foreground: { status: 'ok', answered: true, answer: { app: 'Finder', exe: 'com.apple.finder', title: null, bounds: null }, ms: 300, error: null },
      capture: { ok: false, skipped: 'Screen Recording isn’t allowed for ChatterOps here (denied).', screens: 0, width: null, height: null, bytes: 0, black: false, error: null },
      updates: { support: 'download', updaterLoads: true, error: null, config: { found: false, provider: null, owner: null, repo: null } },
      packaged: false,
    });
    const verdict = judge(mac);
    assert.deepEqual(verdict.failures, []);
    assert.equal(verdict.notes.length, 2);
    assert.match(verdict.notes[0], /No window title/);
    assert.match(verdict.notes[1], /No screenshot was tried/);
    const broken = judge({ ...mac, foreground: { status: 'ok', answered: false, answer: null, ms: 15_000, error: 'execution error: -2700' } });
    assert.deepEqual(broken.failures, ['The foreground helper (osascript) didn’t run: execution error: -2700.']);
  });

  it('a Mac with Screen Recording: a screenshot must come', () => {
    const verdict = judge(
      measured({
        platform: 'darwin',
        helpers: { dir: '/tmp/h', expected: ['foreground.js'], written: ['foreground.js'], error: null },
        capture: { ok: false, skipped: null, screens: 0, width: null, height: null, bytes: 0, black: false, error: 'no answer within 20 seconds' },
      }),
    );
    assert.deepEqual(verdict.failures, ['No screenshot could be taken: no answer within 20 seconds.']);
  });

  it('Linux: the app in front only noted', () => {
    const verdict = judge(
      measured({
        platform: 'linux',
        helpers: { dir: '/tmp/h', expected: [], written: [], error: null },
        foreground: { status: 'unavailable', answered: false, answer: null, ms: 10, error: 'xdotool isn’t installed' },
        updates: { support: 'none', updaterLoads: true, error: null, config: { found: true, provider: 'github', owner: 'PARROTSki', repo: 'ChatterOps' } },
      }),
    );
    assert.deepEqual(verdict.failures, []);
    assert.match(verdict.notes[0], /can’t be read here \(xdotool isn’t installed\)/);
  });

  it('the page, its bridge, its version and the sign-in screen', () => {
    assert.deepEqual(judge(measured({ page: { loaded: false, bridge: false, keys: [], version: null, rendered: false, error: '-6 ERR_FILE_NOT_FOUND' } })).failures, [
      'The window’s page didn’t load (-6 ERR_FILE_NOT_FOUND).',
    ]);
    assert.deepEqual(judge(measured({ page: { loaded: true, bridge: false, keys: [], version: null, rendered: false, error: null } })).failures, [
      'window.chatterops is missing: the preload script didn’t run.',
    ]);
    const old = judge(measured({ page: { loaded: true, bridge: true, keys: BRIDGE_KEYS.filter((k) => k !== 'updates'), version: '1.0.0', rendered: true, error: null } }));
    assert.deepEqual(old.failures, ['window.chatterops is missing updates.', 'The page says version 1.0.0, the program 1.0.1.']);
    assert.deepEqual(judge(measured({ page: { loaded: true, bridge: true, keys: [...BRIDGE_KEYS], version: '1.0.1', rendered: false, error: 'nothing showed within 20 seconds' } })).failures, [
      'The sign-in screen didn’t show (nothing showed within 20 seconds).',
    ]);
  });

  it('the user data folder, the helper script, the displays, a screenshot, the updater', () => {
    const verdict = judge(
      measured({
        userData: { path: 'x', writable: false, error: 'EACCES' },
        helpers: { dir: 'x', expected: ['foreground.ps1'], written: [], error: 'EPERM' },
        displays: { count: 0, primary: null },
        capture: { ok: false, skipped: null, screens: 0, width: null, height: null, bytes: 0, black: false, error: 'Screenshots couldn’t be taken on this computer.' },
        updates: { support: 'auto', updaterLoads: false, error: 'Cannot find module', config: { found: false, provider: null, owner: null, repo: null } },
      }),
    );
    assert.deepEqual(verdict.failures, [
      'The user data folder can’t be written to (EACCES).',
      'The helper script wasn’t written: foreground.ps1 (EPERM).',
      'No display was found.',
      'No screenshot could be taken: Screenshots couldn’t be taken on this computer.',
      'The updater (electron-updater) couldn’t be loaded: Cannot find module.',
    ]);
    assert.match(verdict.notes.join(' '), /No app-update.yml/);
  });

  it('black screenshots are only a note; failures from outside are kept', () => {
    const verdict = judge(measured({ capture: { ok: true, skipped: null, screens: 2, width: 1600, height: 900, bytes: 9_000, black: true, error: null } }), {
      failures: ['The self-test took longer than a minute and was stopped.'],
    });
    assert.deepEqual(verdict.failures, ['The self-test took longer than a minute and was stopped.']);
    assert.match(verdict.notes[0], /black/);
  });
});
