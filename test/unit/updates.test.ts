// Program updates: comparing versions, GitHub's latest release and a Mac's disk image (release.ts), when to check and
// when a chatter's Windows computer installs by itself (policy.ts), and the Updates class with stand-ins for
// electron-updater and GitHub (updater.ts).
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import type { UpdateState } from '../../src/shared/bridge';
import {
  AUTO_INSTALL_AFTER_MS,
  AUTO_INSTALL_NOTICE_MS,
  autoInstallPlan,
  CHECK_EVERY_MS,
  checkDue,
  FIRST_CHECK_MS,
  isNoRelease,
  RETRY_AFTER_ERROR_MS,
  RETRY_AFTER_FAILED_INSTALL_MS,
  updateErrorWords,
  updateSupport,
  type InstallInputs,
} from '../../src/main/updates/policy';
import { BUSY_WORDS, checkGitHub, compareVersions, dmgFor, isNewer, OFFLINE_WORDS, parseVersion, readRelease, RELEASES_PAGE, type Release } from '../../src/main/updates/release';
import { Updates, type UpdaterLike, type UpdatesDeps } from '../../src/main/updates/updater';

describe('versions', () => {
  it('reads them with or without a v, with a pre-release part', () => {
    assert.deepEqual(parseVersion('v1.2.3'), { major: 1, minor: 2, patch: 3, pre: [] });
    assert.deepEqual(parseVersion(' 1.10.0-beta.2+build.5 '), { major: 1, minor: 10, patch: 0, pre: ['beta', '2'] });
    for (const bad of ['1.2', '1.2.3.4', 'v', 'latest', '', null, 3, '01.2.3x']) assert.equal(parseVersion(bad), null, String(bad));
  });

  it('orders them as semantic versioning does', () => {
    const sorted = ['0.9.9', '1.0.0-1', '1.0.0-alpha', '1.0.0-alpha.1', '1.0.0-beta.2', '1.0.0-beta.10', '1.0.0', '1.0.9', '1.0.10', '1.1.0', '2.0.0'];
    for (let i = 0; i < sorted.length; i++) {
      for (let k = 0; k < sorted.length; k++) assert.equal(compareVersions(sorted[i], sorted[k]), Math.sign(i - k), `${sorted[i]} vs ${sorted[k]}`);
    }
    assert.equal(compareVersions('v1.2.0', '1.2.0'), 0);
    assert.equal(compareVersions('garbage', '0.0.1'), -1);
    assert.equal(compareVersions('0.0.1', 'garbage'), 1);
  });

  it('offers only a newer release, never a pre-release', () => {
    assert.equal(isNewer('1.0.1', '1.0.0'), true);
    assert.equal(isNewer('v1.0.10', '1.0.9'), true);
    assert.equal(isNewer('1.0.0', '1.0.0'), false);
    assert.equal(isNewer('0.9.0', '1.0.0'), false);
    assert.equal(isNewer('1.1.0-beta.1', '1.0.0'), false);
    assert.equal(isNewer('not a version', '1.0.0'), false);
  });
});

const githubRelease = (tag: string, extra: Record<string, unknown> = {}) => ({
  tag_name: tag,
  html_url: `https://github.com/PARROTSki/ChatterOps/releases/tag/${tag}`,
  draft: false,
  prerelease: false,
  assets: [
    { name: `ChatterOps-Setup-${tag.slice(1)}.exe`, browser_download_url: `https://github.com/PARROTSki/ChatterOps/releases/download/${tag}/ChatterOps-Setup-${tag.slice(1)}.exe`, size: 98_000_000 },
    { name: 'latest.yml', browser_download_url: `https://github.com/PARROTSki/ChatterOps/releases/download/${tag}/latest.yml`, size: 350 },
    { name: `ChatterOps-${tag.slice(1)}-mac-arm64.dmg`, browser_download_url: `https://github.com/PARROTSki/ChatterOps/releases/download/${tag}/ChatterOps-${tag.slice(1)}-mac-arm64.dmg`, size: 110_000_000 },
    { name: `ChatterOps-${tag.slice(1)}-mac-x64.dmg`, browser_download_url: `https://github.com/PARROTSki/ChatterOps/releases/download/${tag}/ChatterOps-${tag.slice(1)}-mac-x64.dmg`, size: 115_000_000 },
  ],
  ...extra,
});

describe('GitHub’s latest release', () => {
  it('reads the version, the page and the assets', () => {
    const r = readRelease(githubRelease('v1.2.3'));
    assert.ok(r);
    assert.equal(r.version, '1.2.3');
    assert.equal(r.tag, 'v1.2.3');
    assert.equal(r.page, 'https://github.com/PARROTSki/ChatterOps/releases/tag/v1.2.3');
    assert.equal(r.assets.length, 4);
    assert.equal(r.assets[0].size, 98_000_000);
  });

  it('skips drafts, pre-releases, tags that aren’t versions and addresses that aren’t GitHub’s', () => {
    assert.equal(readRelease(githubRelease('v1.2.3', { draft: true })), null);
    assert.equal(readRelease(githubRelease('v1.2.3', { prerelease: true })), null);
    assert.equal(readRelease(githubRelease('v1.3.0-beta.1')), null);
    assert.equal(readRelease(githubRelease('nightly')), null);
    assert.equal(readRelease(null), null);
    assert.equal(readRelease([]), null);
    const r = readRelease(
      githubRelease('v1.2.3', {
        html_url: 'https://evil.example/release',
        assets: [
          { name: 'ChatterOps-1.2.3-mac-arm64.dmg', browser_download_url: 'https://evil.example/x.dmg' },
          { name: 'ChatterOps-1.2.3-mac-x64.dmg', browser_download_url: 'http://github.com/PARROTSki/ChatterOps/releases/download/v1.2.3/x.dmg' },
          'nonsense',
        ],
      }),
    );
    assert.ok(r);
    assert.equal(r.page, RELEASES_PAGE);
    assert.deepEqual(r.assets, []);
  });

  it('picks the disk image for the Mac’s chip', () => {
    const r = readRelease(githubRelease('v2.0.0')) as Release;
    assert.match(dmgFor(r, 'arm64')?.name ?? '', /mac-arm64\.dmg$/);
    assert.match(dmgFor(r, 'x64')?.name ?? '', /mac-x64\.dmg$/);
    const only = (name: string): Release => ({ ...r, assets: [{ name, url: `https://github.com/PARROTSki/ChatterOps/releases/download/v2.0.0/${name}`, size: null }] });
    // Apple Silicon runs the Intel one (Rosetta); an Intel Mac can't run an Apple Silicon one.
    assert.equal(dmgFor(only('ChatterOps-2.0.0-mac-x64.dmg'), 'arm64')?.name, 'ChatterOps-2.0.0-mac-x64.dmg');
    assert.equal(dmgFor(only('ChatterOps-2.0.0-mac-arm64.dmg'), 'x64'), null);
    assert.equal(dmgFor(only('ChatterOps-2.0.0-mac-universal.dmg'), 'x64')?.name, 'ChatterOps-2.0.0-mac-universal.dmg');
    assert.equal(dmgFor(only('ChatterOps-2.0.0.dmg'), 'arm64')?.name, 'ChatterOps-2.0.0.dmg');
    assert.equal(dmgFor(only('ChatterOps-Setup-2.0.0.exe'), 'arm64'), null);
  });
});

/** A fetch that answers from a function and remembers what was asked. */
function fakeFetch(answer: (url: string) => { status: number; body?: unknown } | Error) {
  const asked: { url: string; headers: Record<string, string> }[] = [];
  const f = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    asked.push({ url, headers: Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>)) });
    const a = answer(url);
    if (a instanceof Error) throw a;
    return new Response(a.body === undefined ? null : JSON.stringify(a.body), { status: a.status, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
  return { fetch: f, asked };
}

describe('checkGitHub (the Mac way)', () => {
  it('asks GitHub’s API for the latest release, with a User-Agent', async () => {
    const f = fakeFetch(() => ({ status: 200, body: githubRelease('v1.1.0') }));
    const r = await checkGitHub({ version: '1.0.0', arch: 'arm64', fetch: f.fetch });
    assert.equal(f.asked[0].url, 'https://api.github.com/repos/PARROTSki/ChatterOps/releases/latest');
    assert.equal(f.asked[0].headers['User-Agent'], 'ChatterOps/1.0.0');
    assert.equal(f.asked[0].headers.Accept, 'application/vnd.github+json');
    assert.equal(r.kind, 'newer');
    assert.ok(r.kind === 'newer');
    assert.equal(r.release.version, '1.1.0');
    assert.equal(r.download, 'https://github.com/PARROTSki/ChatterOps/releases/download/v1.1.0/ChatterOps-1.1.0-mac-arm64.dmg');
  });

  it('nothing newer: the same version, an older one, or no release yet', async () => {
    assert.deepEqual(await checkGitHub({ version: '1.1.0', arch: 'x64', fetch: fakeFetch(() => ({ status: 200, body: githubRelease('v1.1.0') })).fetch }), {
      kind: 'current',
      latest: '1.1.0',
    });
    assert.equal((await checkGitHub({ version: '2.0.0', arch: 'x64', fetch: fakeFetch(() => ({ status: 200, body: githubRelease('v1.1.0') })).fetch })).kind, 'current');
    assert.deepEqual(await checkGitHub({ version: '1.0.0', arch: 'x64', fetch: fakeFetch(() => ({ status: 404, body: { message: 'Not Found' } })).fetch }), {
      kind: 'current',
      latest: null,
    });
  });

  it('a draft or a test version is never offered (and isn’t a problem either)', async () => {
    for (const body of [githubRelease('v2.0.0', { draft: true }), githubRelease('v2.0.0', { prerelease: true }), githubRelease('v2.0.0-beta.1')]) {
      assert.deepEqual(await checkGitHub({ version: '1.0.0', arch: 'x64', fetch: fakeFetch(() => ({ status: 200, body })).fetch }), {
        kind: 'current',
        latest: null,
      });
    }
  });

  it('a release without a disk image for this Mac: its page', async () => {
    const body = githubRelease('v1.1.0', { assets: [] });
    const r = await checkGitHub({ version: '1.0.0', arch: 'x64', fetch: fakeFetch(() => ({ status: 200, body })).fetch });
    assert.ok(r.kind === 'newer');
    assert.equal(r.download, 'https://github.com/PARROTSki/ChatterOps/releases/tag/v1.1.0');
  });

  it('problems in words: no internet, GitHub busy, an answer that isn’t a release', async () => {
    const offline = await checkGitHub({ version: '1.0.0', arch: 'x64', fetch: fakeFetch(() => new TypeError('fetch failed')).fetch });
    assert.deepEqual([offline.kind, offline.kind === 'error' && offline.words], ['error', OFFLINE_WORDS]);
    const busy = await checkGitHub({ version: '1.0.0', arch: 'x64', fetch: fakeFetch(() => ({ status: 403, body: { message: 'API rate limit exceeded' } })).fetch });
    assert.ok(busy.kind === 'error');
    assert.equal(busy.words, BUSY_WORDS);
    assert.match(busy.detail, /403/);
    const odd = await checkGitHub({ version: '1.0.0', arch: 'x64', fetch: fakeFetch(() => ({ status: 200, body: { hello: 1 } })).fetch });
    assert.equal(odd.kind, 'error');
  });

  it('a stand-in address for tests', async () => {
    const f = fakeFetch(() => ({ status: 404 }));
    await checkGitHub({ version: '1.0.0', arch: 'x64', fetch: f.fetch, apiBase: 'http://127.0.0.1:9/github/' });
    assert.equal(f.asked[0].url, 'http://127.0.0.1:9/github/repos/PARROTSki/ChatterOps/releases/latest');
  });
});

describe('which computers update, and how', () => {
  it('Windows installs, a Mac downloads, Linux, development copies and tests don’t', () => {
    assert.equal(updateSupport({ platform: 'win32', packaged: true, test: false, testFeed: null }), 'auto');
    assert.equal(updateSupport({ platform: 'darwin', packaged: true, test: false, testFeed: null }), 'download');
    assert.equal(updateSupport({ platform: 'linux', packaged: true, test: false, testFeed: null }), 'none');
    assert.equal(updateSupport({ platform: 'win32', packaged: false, test: false, testFeed: null }), 'none');
    assert.equal(updateSupport({ platform: 'win32', packaged: true, test: true, testFeed: null }), 'none');
    // Tests can point the Mac way at a stand-in for GitHub, on any system.
    assert.equal(updateSupport({ platform: 'linux', packaged: false, test: true, testFeed: 'http://127.0.0.1:1' }), 'download');
  });
});

describe('when to check', () => {
  const base = { startedAt: 0, support: 'auto' as const, state: 'idle' as UpdateState['state'], lastOkAt: null, lastTryAt: null };
  it('30 seconds after the start, then every 6 hours', () => {
    assert.equal(checkDue({ ...base, now: FIRST_CHECK_MS - 1 }), false);
    assert.equal(checkDue({ ...base, now: FIRST_CHECK_MS }), true);
    const after = { ...base, lastTryAt: 30_000, lastOkAt: 31_000 };
    assert.equal(checkDue({ ...after, now: 31_000 + CHECK_EVERY_MS - 1 }), false);
    assert.equal(checkDue({ ...after, now: 31_000 + CHECK_EVERY_MS }), true);
  });
  it('an hour after a check that failed', () => {
    const failed = { ...base, state: 'error' as const, lastTryAt: 30_000, lastOkAt: null };
    assert.equal(checkDue({ ...failed, now: 30_000 + RETRY_AFTER_ERROR_MS - 1 }), false);
    assert.equal(checkDue({ ...failed, now: 30_000 + RETRY_AFTER_ERROR_MS }), true);
    // Worked before, failed since (a download that broke off): the hour too.
    assert.equal(checkDue({ ...base, state: 'error', lastOkAt: 1_000, lastTryAt: 30_000, now: 30_000 + RETRY_AFTER_ERROR_MS }), true);
  });
  it('the first one sooner when asked (the tests’ stand-in for GitHub)', () => {
    assert.equal(checkDue({ ...base, now: 999, firstAfterMs: 1_000 }), false);
    assert.equal(checkDue({ ...base, now: 1_000, firstAfterMs: 1_000 }), true);
  });
  it('never while busy, while a version waits, or where nothing updates', () => {
    for (const state of ['checking', 'downloading', 'ready'] as const) assert.equal(checkDue({ ...base, state, now: 1e12 }), false, state);
    assert.equal(checkDue({ ...base, support: 'none', now: 1e12 }), false);
    // A Mac with a version on offer still looks for a newer one.
    assert.equal(checkDue({ ...base, support: 'download', state: 'available', lastTryAt: 0, lastOkAt: 0, now: CHECK_EVERY_MS }), true);
  });
});

describe('installing by itself (a chatter’s Windows computer)', () => {
  const ready: InstallInputs = { now: 0, support: 'auto', state: 'ready', role: 'chatter', working: false, freeSince: 0, failedAt: null };
  it('a minute after the chatter stopped working', () => {
    assert.deepEqual(autoInstallPlan({ ...ready, now: AUTO_INSTALL_AFTER_MS - 1 }), { kind: 'wait', until: AUTO_INSTALL_AFTER_MS });
    assert.deepEqual(autoInstallPlan({ ...ready, now: AUTO_INSTALL_AFTER_MS }), { kind: 'now' });
    assert.deepEqual(autoInstallPlan({ ...ready, freeSince: 5_000, now: 5_000 + AUTO_INSTALL_AFTER_MS }), { kind: 'now' });
  });
  it('never while clocked in or on a break, nor for admins or nobody (on quit or the button only)', () => {
    assert.deepEqual(autoInstallPlan({ ...ready, working: true, freeSince: null, now: 1e9 }), { kind: 'never' });
    assert.deepEqual(autoInstallPlan({ ...ready, role: 'admin', now: 1e9 }), { kind: 'never' });
    assert.deepEqual(autoInstallPlan({ ...ready, role: 'head', now: 1e9 }), { kind: 'never' });
    assert.deepEqual(autoInstallPlan({ ...ready, role: null, now: 1e9 }), { kind: 'never' });
  });
  it('only a downloaded version, only on Windows', () => {
    for (const state of ['idle', 'checking', 'downloading', 'available', 'error'] as const) assert.deepEqual(autoInstallPlan({ ...ready, state, now: 1e9 }), { kind: 'never' });
    assert.deepEqual(autoInstallPlan({ ...ready, support: 'download', now: 1e9 }), { kind: 'never' });
  });
  it('a restart that didn’t happen isn’t tried by itself again for hours', () => {
    const failedAt = AUTO_INSTALL_AFTER_MS;
    assert.deepEqual(autoInstallPlan({ ...ready, failedAt, now: failedAt + 1 }), { kind: 'wait', until: failedAt + RETRY_AFTER_FAILED_INSTALL_MS });
    assert.deepEqual(autoInstallPlan({ ...ready, failedAt, now: failedAt + RETRY_AFTER_FAILED_INSTALL_MS }), { kind: 'now' });
  });
});

describe('problems in words', () => {
  it('no internet, no space, a broken download, a release without update files', () => {
    assert.equal(updateErrorWords(Object.assign(new Error('getaddrinfo ENOTFOUND github.com'), { code: 'ENOTFOUND' })), OFFLINE_WORDS);
    assert.equal(updateErrorWords(new Error('net::ERR_INTERNET_DISCONNECTED')), OFFLINE_WORDS);
    assert.match(updateErrorWords(new Error('ENOSPC: no space left on device')), /free space/);
    assert.match(updateErrorWords(new Error('sha512 checksum mismatch, expected abc')), /didn’t download properly/);
    assert.match(
      updateErrorWords(Object.assign(new Error('Cannot find latest.yml in the latest release artifacts'), { code: 'ERR_UPDATER_CHANNEL_FILE_NOT_FOUND' })),
      /can’t be installed automatically yet/,
    );
    assert.equal(updateErrorWords(new Error('something odd')), BUSY_WORDS);
    assert.equal(updateErrorWords(undefined), BUSY_WORDS);
  });
  it('no release on GitHub yet isn’t a problem (unless the network is)', () => {
    assert.equal(isNoRelease(Object.assign(new Error('No published versions on GitHub'), { code: 'ERR_UPDATER_NO_PUBLISHED_VERSIONS' })), true);
    assert.equal(isNoRelease(Object.assign(new Error('Unable to find latest version on GitHub: HttpError: 404 Not Found'), { code: 'ERR_UPDATER_LATEST_VERSION_NOT_FOUND' })), true);
    assert.equal(isNoRelease(Object.assign(new Error('Unable to find latest version on GitHub: getaddrinfo ENOTFOUND github.com'), { code: 'ERR_UPDATER_LATEST_VERSION_NOT_FOUND' })), false);
    assert.equal(isNoRelease(new Error('boom')), false);
  });
});

// ---- The Updates class, with stand-ins ------------------------------------------------------------------------------

/** A stand-in for electron-updater's NsisUpdater: checkForUpdates() runs `script` (which emits events). */
class FakeUpdater extends EventEmitter {
  autoDownload = false;
  autoInstallOnAppQuit = false;
  disableWebInstaller = false;
  logger: UpdaterLike['logger'] = null;
  checks = 0;
  installs: [boolean | undefined, boolean | undefined][] = [];
  script: (u: FakeUpdater) => Promise<void> = async () => {
    this.emit('update-not-available', { version: '1.0.0' });
  };

  async checkForUpdates() {
    this.checks++;
    this.emit('checking-for-update');
    await this.script(this);
    return { downloadPromise: Promise.resolve([]) };
  }

  quitAndInstall(isSilent?: boolean, isForceRunAfter?: boolean) {
    this.installs.push([isSilent, isForceRunAfter]);
  }
}

/** Lets pending promises (and their then-chains) run. */
async function settle(): Promise<void> {
  for (let i = 0; i < 20; i++) await Promise.resolve();
}

function setup(extra: Partial<UpdatesDeps> = {}) {
  const fake = new FakeUpdater();
  const seen: UpdateState[] = [];
  const notices: { title: string; body: string }[] = [];
  const opened: string[] = [];
  let loads = 0;
  const restarts: number[] = [];
  let restartAnswer = true;
  const updates = new Updates({
    support: 'auto',
    version: '1.0.0',
    arch: 'x64',
    log: { info: () => undefined, warn: () => undefined },
    loadUpdater: async () => {
      loads++;
      return fake as unknown as UpdaterLike;
    },
    notify: (title, body) => notices.push({ title, body }),
    onChange: (s) => seen.push(s),
    openExternal: async (url) => void opened.push(url),
    restart: async () => {
      restarts.push(Date.now());
      return restartAnswer;
    },
    ...extra,
  });
  return {
    fake,
    updates,
    seen,
    notices,
    opened,
    restarts,
    loads: () => loads,
    refuseRestart: () => {
      restartAnswer = false;
    },
  };
}

describe('Updates on Windows (electron-updater)', () => {
  beforeEach(() => mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_000_000 }));
  afterEach(() => mock.timers.reset());

  /** A check that finds version 1.0.1 and downloads it. */
  const findsNewer = async (u: FakeUpdater) => {
    u.emit('update-available', { version: '1.0.1' });
    u.emit('download-progress', { percent: 40.7 });
    u.emit('download-progress', { percent: 100 });
    u.emit('update-downloaded', { version: '1.0.1' });
  };

  it('checks 30 s after the start, downloads in the background, then waits for a restart', async () => {
    const t = setup();
    t.fake.script = findsNewer;
    t.updates.start();
    assert.deepEqual(t.updates.state(), { support: 'auto', state: 'idle', version: null, percent: null, error: null, checkedAt: null });
    mock.timers.tick(FIRST_CHECK_MS - 1);
    await settle();
    assert.equal(t.loads(), 0, 'nothing loaded before the first check');
    mock.timers.tick(1);
    await settle();
    assert.equal(t.fake.checks, 1);
    assert.deepEqual([t.fake.autoDownload, t.fake.autoInstallOnAppQuit, t.fake.disableWebInstaller], [true, true, true]);
    assert.ok(t.fake.logger, 'its log goes to ChatterOps’ log');
    assert.deepEqual(
      t.seen.map((s) => [s.state, s.version, s.percent]),
      [
        ['checking', null, null],
        ['downloading', '1.0.1', 0],
        ['downloading', '1.0.1', 40],
        ['downloading', '1.0.1', 99],
        ['ready', '1.0.1', 100],
      ],
    );
    assert.equal(t.updates.canInstall(), true);
    // A version waits: no more checks.
    mock.timers.tick(CHECK_EVERY_MS * 2);
    await settle();
    assert.equal(t.fake.checks, 1);
    t.updates.stop();
  });

  it('the first check comes on time when the computer’s clock is set back meanwhile', async () => {
    let behind = 0;
    const t = setup({ now: () => Date.now() - behind });
    t.updates.start();
    behind = 2_000;
    mock.timers.tick(FIRST_CHECK_MS);
    await settle();
    assert.equal(t.fake.checks, 1);
    t.updates.stop();

    // Checked by hand before then: once is enough.
    const byHand = setup();
    byHand.updates.start();
    mock.timers.tick(1_000);
    await byHand.updates.check();
    assert.equal(byHand.fake.checks, 1);
    mock.timers.tick(FIRST_CHECK_MS);
    await settle();
    assert.equal(byHand.fake.checks, 1);
    byHand.updates.stop();
  });

  it('up to date: checked again 6 hours later', async () => {
    const t = setup();
    t.updates.start();
    mock.timers.tick(FIRST_CHECK_MS);
    await settle();
    assert.equal(t.updates.state().state, 'idle');
    assert.ok(t.updates.state().checkedAt);
    mock.timers.tick(CHECK_EVERY_MS - 1);
    await settle();
    assert.equal(t.fake.checks, 1);
    // The timer looks every 10 minutes.
    mock.timers.tick(10 * 60_000);
    await settle();
    assert.equal(t.fake.checks, 2);
    t.updates.stop();
  });

  it('a chatter’s computer installs by itself a minute after the clock-out, after a notification', async () => {
    const t = setup();
    t.fake.script = findsNewer;
    t.updates.setActivity('chatter', true);
    t.updates.start();
    mock.timers.tick(FIRST_CHECK_MS);
    await settle();
    assert.equal(t.updates.state().state, 'ready');
    // Clocked in: nothing happens, however long.
    mock.timers.tick(3_600_000);
    await settle();
    assert.equal(t.notices.length, 0);
    // Clocked out: a minute later the notification, then the restart.
    t.updates.setActivity('chatter', false);
    mock.timers.tick(AUTO_INSTALL_AFTER_MS - 1);
    await settle();
    assert.equal(t.notices.length, 0);
    mock.timers.tick(1);
    await settle();
    assert.deepEqual(t.notices, [{ title: 'Updating ChatterOps', body: 'ChatterOps is updating to version 1.0.1. It’ll be back in a few seconds.' }]);
    assert.equal(t.restarts.length, 0, 'the notification comes first');
    mock.timers.tick(AUTO_INSTALL_NOTICE_MS);
    await settle();
    assert.equal(t.restarts.length, 1);
    t.updates.stop();
  });

  it('clocking in while the notification shows: not now; the minute starts again at the next clock-out', async () => {
    const t = setup();
    t.fake.script = findsNewer;
    t.updates.setActivity('chatter', false);
    t.updates.start();
    mock.timers.tick(FIRST_CHECK_MS);
    await settle();
    // Ready 30 s after they stopped working: the notification comes when the minute is up.
    assert.equal(t.notices.length, 0);
    mock.timers.tick(AUTO_INSTALL_AFTER_MS - FIRST_CHECK_MS);
    await settle();
    assert.equal(t.notices.length, 1);
    t.updates.setActivity('chatter', true);
    mock.timers.tick(AUTO_INSTALL_NOTICE_MS * 3);
    await settle();
    assert.equal(t.restarts.length, 0);
    t.updates.setActivity('chatter', false);
    mock.timers.tick(AUTO_INSTALL_AFTER_MS);
    await settle();
    assert.equal(t.notices.length, 2);
    // (Mock timers run a tick's callbacks at its end: the notification's wait starts from there.)
    mock.timers.tick(AUTO_INSTALL_NOTICE_MS);
    await settle();
    assert.equal(t.restarts.length, 1);
    t.updates.stop();
  });

  it('admins and signed-out computers: only on quit or the button', async () => {
    const t = setup();
    t.fake.script = findsNewer;
    t.updates.setActivity('admin', false);
    t.updates.start();
    mock.timers.tick(FIRST_CHECK_MS + 24 * 3_600_000);
    await settle();
    assert.equal(t.updates.state().state, 'ready');
    assert.deepEqual([t.notices.length, t.restarts.length], [0, 0]);
    // The button: silently, and ChatterOps starts again afterwards.
    assert.equal(t.updates.quitAndInstall(), true);
    assert.deepEqual(t.fake.installs, [[true, true]]);
    t.updates.stop();
  });

  it('a restart that didn’t happen isn’t tried by itself again for hours', async () => {
    const t = setup();
    t.fake.script = findsNewer;
    t.refuseRestart();
    t.updates.setActivity('chatter', false);
    t.updates.start();
    mock.timers.tick(FIRST_CHECK_MS);
    await settle();
    mock.timers.tick(AUTO_INSTALL_AFTER_MS - FIRST_CHECK_MS);
    await settle();
    mock.timers.tick(AUTO_INSTALL_NOTICE_MS);
    await settle();
    assert.equal(t.restarts.length, 1);
    mock.timers.tick(RETRY_AFTER_FAILED_INSTALL_MS - 1_000);
    await settle();
    assert.equal(t.notices.length, 1);
    mock.timers.tick(1_000);
    await settle();
    assert.equal(t.notices.length, 2);
    mock.timers.tick(AUTO_INSTALL_NOTICE_MS);
    await settle();
    assert.equal(t.restarts.length, 2);
    t.updates.stop();
  });

  it('no internet: said in words, tried again an hour later; no release yet: up to date', async () => {
    const t = setup();
    t.fake.script = async () => {
      throw Object.assign(new Error('getaddrinfo ENOTFOUND github.com'), { code: 'ENOTFOUND' });
    };
    t.updates.start();
    mock.timers.tick(FIRST_CHECK_MS);
    await settle();
    assert.equal(t.updates.state().state, 'error');
    assert.equal(t.updates.state().error, OFFLINE_WORDS);
    t.fake.script = async () => {
      throw Object.assign(new Error('No published versions on GitHub'), { code: 'ERR_UPDATER_NO_PUBLISHED_VERSIONS' });
    };
    mock.timers.tick(RETRY_AFTER_ERROR_MS - 10 * 60_000);
    await settle();
    assert.equal(t.fake.checks, 1);
    mock.timers.tick(10 * 60_000);
    await settle();
    assert.equal(t.fake.checks, 2);
    assert.equal(t.updates.state().state, 'idle');
    assert.equal(t.updates.state().error, null);
    t.updates.stop();
  });

  it('a download that breaks off: an error, unless a version is ready already', async () => {
    const t = setup();
    t.fake.script = async (u) => {
      u.emit('update-available', { version: '1.0.1' });
      u.emit('error', new Error('sha512 checksum mismatch'));
    };
    t.updates.start();
    mock.timers.tick(FIRST_CHECK_MS);
    await settle();
    assert.equal(t.updates.state().state, 'error');
    assert.match(t.updates.state().error ?? '', /didn’t download properly/);
    assert.equal(t.updates.canInstall(), false);
    assert.equal(t.updates.quitAndInstall(), false);
    t.updates.stop();
  });

  it('“Check again”: at once, but not again while up to date a minute ago', async () => {
    const t = setup();
    const first = await t.updates.check();
    assert.equal(first.state, 'idle');
    assert.equal(t.fake.checks, 1);
    await t.updates.check();
    assert.equal(t.fake.checks, 1, 'just checked');
    mock.timers.tick(60_000);
    await t.updates.check();
    assert.equal(t.fake.checks, 2);
  });

  it('a shutdown: the downloaded version waits for next time', async () => {
    const t = setup();
    await t.updates.check();
    assert.equal(t.fake.autoInstallOnAppQuit, true);
    t.updates.dontInstallOnQuit();
    assert.equal(t.fake.autoInstallOnAppQuit, false);
  });
});

describe('Updates on a Mac (GitHub’s latest release)', () => {
  it('a newer version is offered as a download for its chip', async () => {
    let body: unknown = githubRelease('v1.0.0');
    const f = fakeFetch(() => ({ status: 200, body }));
    const t = setup({ support: 'download', arch: 'arm64', fetch: f.fetch, loadUpdater: undefined, manualGapMs: 0 });
    assert.equal((await t.updates.check()).state, 'idle');
    assert.equal(await t.updates.download(), false, 'nothing on offer');
    body = githubRelease('v1.2.0');
    const s = await t.updates.check();
    assert.deepEqual([s.state, s.version], ['available', '1.2.0']);
    assert.equal(await t.updates.download(), true);
    assert.deepEqual(t.opened, ['https://github.com/PARROTSki/ChatterOps/releases/download/v1.2.0/ChatterOps-1.2.0-mac-arm64.dmg']);
    assert.equal(t.updates.canInstall(), false, 'a Mac never installs by itself');
    assert.equal(t.updates.quitAndInstall(), false);
    // A check that fails later keeps the version on offer.
    body = undefined;
    assert.equal((await t.updates.check()).state, 'available');
    // Never notifies or restarts, whoever is signed in.
    t.updates.setActivity('chatter', false);
    assert.deepEqual([t.notices.length, t.restarts.length], [0, 0]);
  });

  it('looks by itself when the first check is due (here a second after the start)', async () => {
    mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 5_000_000 });
    try {
      const f = fakeFetch(() => ({ status: 200, body: githubRelease('v1.3.0') }));
      const t = setup({ support: 'download', fetch: f.fetch, loadUpdater: undefined, firstCheckMs: 1_000 });
      t.updates.start();
      mock.timers.tick(999);
      await settle();
      assert.equal(f.asked.length, 0);
      mock.timers.tick(1);
      await settle();
      assert.equal(f.asked.length, 1);
      assert.deepEqual([t.updates.state().state, t.updates.state().version], ['available', '1.3.0']);
      t.updates.stop();
    } finally {
      mock.timers.reset();
    }
  });

  it('no internet: said in words', async () => {
    const t = setup({ support: 'download', fetch: fakeFetch(() => new TypeError('fetch failed')).fetch, loadUpdater: undefined });
    const s = await t.updates.check();
    assert.deepEqual([s.state, s.error], ['error', OFFLINE_WORDS]);
  });
});

describe('Updates where nothing updates', () => {
  it('says so, and never checks', async () => {
    const t = setup({ support: 'none' });
    t.updates.start();
    assert.equal(t.updates.state().state, 'unsupported');
    assert.equal((await t.updates.check()).state, 'unsupported');
    assert.equal(t.loads(), 0);
    assert.equal(await t.updates.download(), false);
  });
});
