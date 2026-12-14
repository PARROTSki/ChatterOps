// What lasts between runs (config.json), above all the sign-in token: encrypted with the system's keychain when
// there is one, kept plain (and marked so) when there isn't. And the environment variables tests use.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { cleanPrefs, ConfigStore, DEFAULT_PREFS, type SecretBox } from '../../src/main/config';
import { isDevelopmentCopy, msFrom, NO_ENV, readEnv } from '../../src/main/env';
import { deviceName } from '../../src/main/session';

const SERVER = 'https://chatterops.example.com';

/** A stand-in keychain: "encrypts" by reversing and marking the bytes; can be switched off or made to fail. */
function keychain(o: { available?: boolean; stale?: boolean; failDecrypt?: boolean; failEncrypt?: boolean } = {}) {
  const box: SecretBox & { calls: string[] } = {
    calls: [],
    async available() {
      box.calls.push('available');
      return o.available ?? true;
    },
    async encrypt(text) {
      box.calls.push('encrypt');
      if (o.failEncrypt) throw new Error('keychain locked');
      return Buffer.from(`enc:${[...text].reverse().join('')}`);
    },
    async decrypt(data) {
      box.calls.push('decrypt');
      if (o.failDecrypt) throw new Error('not ours');
      const text = data.toString();
      assert.ok(text.startsWith('enc:'));
      return { text: [...text.slice(4)].reverse().join(''), stale: o.stale ?? false };
    },
  };
  return box;
}

describe('ConfigStore', () => {
  let dir: string;
  let file: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'co-config-'));
    file = path.join(dir, 'config.json');
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  const stored = () => JSON.parse(fs.readFileSync(file, 'utf8')) as { token?: { kind: string; value: string; server: string } };

  it('without a keychain, keeps the token plain and marked so', async () => {
    const config = new ConfigStore(file, keychain({ available: false }));
    await config.writeToken('tok-123', SERVER);
    assert.deepEqual(stored().token, { kind: 'plain', value: 'tok-123', server: SERVER });
    assert.equal(config.tokenKind, 'plain');
    const again = new ConfigStore(file, keychain({ available: false }));
    again.load();
    assert.equal(await again.readToken(SERVER), 'tok-123');
  });

  it('with a keychain, keeps it encrypted (never the token itself in the file)', async () => {
    const config = new ConfigStore(file, keychain());
    await config.writeToken('tok-123', SERVER);
    assert.equal(stored().token?.kind, 'safe');
    assert.ok(!fs.readFileSync(file, 'utf8').includes('tok-123'));
    const again = new ConfigStore(file, keychain());
    again.load();
    assert.equal(await again.readToken(SERVER), 'tok-123');
  });

  it('encrypts a plain token once a keychain is there', async () => {
    await new ConfigStore(file, keychain({ available: false })).writeToken('tok-123', SERVER);
    const config = new ConfigStore(file, keychain());
    config.load();
    assert.equal(await config.readToken(SERVER), 'tok-123');
    assert.equal(stored().token?.kind, 'safe');
  });

  it('falls back to plain when encrypting fails (better than being signed out)', async () => {
    const config = new ConfigStore(file, keychain({ failEncrypt: true }));
    await config.writeToken('tok-123', SERVER);
    assert.equal(stored().token?.kind, 'plain');
  });

  it('a token of another website, or one this keychain can’t read, is no token', async () => {
    const config = new ConfigStore(file, keychain());
    await config.writeToken('tok-123', SERVER);
    assert.equal(await config.readToken('https://elsewhere.example'), null);
    const copied = new ConfigStore(file, keychain({ failDecrypt: true }));
    copied.load();
    assert.equal(await copied.readToken(SERVER), null);
  });

  it('encrypts again when the keychain says its key changed', async () => {
    await new ConfigStore(file, keychain()).writeToken('tok-123', SERVER);
    const box = keychain({ stale: true });
    const config = new ConfigStore(file, box);
    config.load();
    assert.equal(await config.readToken(SERVER), 'tok-123');
    assert.ok(box.calls.includes('encrypt'));
  });

  it('forgetting the token clears it from the file', async () => {
    const config = new ConfigStore(file, keychain());
    await config.writeToken('tok-123', SERVER);
    await config.writeToken(null);
    assert.equal(stored().token, null);
    assert.equal(await config.readToken(SERVER), null);
  });

  it('keeps a device id once, preferences cleaned, and per-account memories', () => {
    const config = new ConfigStore(file, keychain());
    const id = config.deviceId;
    assert.match(id, /^[0-9a-f-]{36}$/);
    assert.equal(config.deviceId, id);
    assert.deepEqual(config.prefs, DEFAULT_PREFS);
    assert.deepEqual(config.setPrefs({ theme: 'dark' }), { ...DEFAULT_PREFS, theme: 'dark' });
    config.setUser(`${SERVER}#2`, { startAtLoginDecided: true });
    const again = new ConfigStore(file, keychain());
    again.load();
    assert.equal(again.deviceId, id);
    assert.equal(again.prefs.theme, 'dark');
    assert.deepEqual(again.user(`${SERVER}#2`), { startAtLoginDecided: true });
    assert.deepEqual(again.user(`${SERVER}#3`), {});
  });

  it('remembers the shift being monitored, and the windows’ places', () => {
    const config = new ConfigStore(file, keychain());
    const shift = { server: SERVER, userId: 2, shiftId: 9, clockIn: '2026-12-11T01:00:00.000Z', breakId: null, breakUntil: null };
    config.setActiveShift(shift);
    config.setWindowSpot('admin', { x: 10, y: 20, width: 1280, height: 820, maximized: true });
    const again = new ConfigStore(file, keychain());
    again.load();
    assert.deepEqual(again.activeShift, shift);
    assert.deepEqual(again.windowSpot('admin'), { x: 10, y: 20, width: 1280, height: 820, maximized: true });
    assert.equal(again.windowSpot('chatter'), undefined);
    again.setActiveShift(null);
    assert.equal(again.activeShift, null);
  });

  it('sets a damaged file aside and starts afresh', () => {
    fs.writeFileSync(file, '{"version": 1, "token": ');
    const config = new ConfigStore(file, keychain());
    config.load();
    assert.equal(config.me, null);
    assert.ok(fs.readdirSync(dir).some((f) => f.startsWith('config.broken-')));
    config.setPrefs({ notifications: false });
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).prefs.notifications, false);
  });

  it('cleanPrefs keeps only what makes sense', () => {
    assert.deepEqual(cleanPrefs({ theme: 'purple', openAtLogin: 'yes', notifications: false, extra: 1 }), { ...DEFAULT_PREFS, notifications: false });
    assert.deepEqual(cleanPrefs(null), DEFAULT_PREFS);
  });
});

describe('environment variables', () => {
  const everything = {
    CHATTEROPS_TEST: '1',
    CHATTEROPS_SERVER: ' http://127.0.0.1:5190 ',
    CHATTEROPS_PROFILE: '/tmp/second',
    CHATTEROPS_SAMPLE_MS: '500',
    CHATTEROPS_SEND_MS: 'soon',
    CHATTEROPS_SHOT_MS: '50',
    CHATTEROPS_ALERTS_MS: '1000',
    CHATTEROPS_FAKE_FOREGROUND: 'Fanvue|Messages | Fanvue ',
    CHATTEROPS_UPDATE_FEED: 'http://127.0.0.1:9/github',
    VITE_DEV_SERVER_URL: 'http://localhost:5173',
  };

  it('a development copy reads what tests set, ignoring odd values', () => {
    const env = readEnv(everything, true);
    assert.equal(env.test, true);
    assert.equal(env.server, 'http://127.0.0.1:5190');
    assert.equal(env.profile, '/tmp/second');
    assert.equal(env.sampleMs, 500);
    assert.equal(env.sendMs, null);
    assert.equal(env.shotMs, null, 'under 100 ms is ignored');
    assert.equal(env.alertsMs, 1000);
    assert.equal(env.fakeForeground, 'Fanvue|Messages | Fanvue ');
    assert.equal(env.updateFeed, 'http://127.0.0.1:9/github');
    assert.equal(env.devServer, 'http://localhost:5173');
    assert.equal(readEnv({}, true).test, false);
    assert.equal(readEnv({ CHATTEROPS_TEST: 'true' }, true).test, false);
    assert.equal(readEnv({ CHATTEROPS_UPDATE_FEED: 'http://127.0.0.1:9/github' }, true).updateFeed, null, 'the update feed only with CHATTEROPS_TEST=1');
  });

  it('an installed program reads none of them (a chatter could fake the app in front, or slow screenshots down)', () => {
    assert.deepEqual(readEnv(everything, false), NO_ENV);
    assert.deepEqual(Object.values(NO_ENV).filter((v) => v !== null && v !== false), []);
  });

  it('a development copy is Electron running the project’s files; an installed program runs from app.asar', () => {
    assert.equal(isDevelopmentCopy({ packaged: false, dir: '/home/dev/ChatterOps/dist/main' }), true);
    assert.equal(isDevelopmentCopy({ packaged: false, dir: 'C:\\Users\\dev\\ChatterOps\\dist\\main' }), true);
    assert.equal(isDevelopmentCopy({ packaged: true, dir: '/opt/ChatterOps/resources/app.asar/dist/main' }), false);
    // An installed ChatterOps.exe renamed to electron.exe: Electron says it isn't packaged, but it runs from app.asar.
    assert.equal(isDevelopmentCopy({ packaged: false, dir: 'C:\\Users\\Mia\\AppData\\Local\\Programs\\ChatterOps\\resources\\app.asar\\dist\\main' }), false);
    assert.equal(isDevelopmentCopy({ packaged: false, dir: '/Applications/ChatterOps.app/Contents/Resources/app.asar/dist/main' }), false);
    assert.equal(isDevelopmentCopy({ packaged: false, dir: '/tmp/x/APP.ASAR' }), false);
    assert.equal(isDevelopmentCopy({ packaged: true, dir: '/home/dev/ChatterOps/dist/main' }), false);
  });
  it('msFrom', () => {
    assert.equal(msFrom('15000'), 15_000);
    assert.equal(msFrom('-5'), null);
    assert.equal(msFrom('1e5'), null);
    assert.equal(msFrom(undefined), null);
  });
});

describe('deviceName', () => {
  it('is the computer’s name and its system, at most 80 characters', () => {
    assert.equal(deviceName('win32', 'DESKTOP-4KQ2'), 'DESKTOP-4KQ2 (Windows)');
    assert.equal(deviceName('darwin', 'Mias-MacBook-Air.local'), 'Mias-MacBook-Air (macOS)');
    assert.equal(deviceName('linux', ''), 'This computer (Linux)');
    const long = deviceName('win32', 'X'.repeat(200));
    assert.equal(long.length, 80);
    assert.ok(long.endsWith(' (Windows)'));
  });
});
