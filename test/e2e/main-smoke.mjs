// The main process end to end, without the real website: a small stand-in for its API (in memory, only the routes the
// main process uses) and the built program started by Playwright, driven through window.chatterops (never the page's
// buttons, so it doesn't depend on how the window looks). Covers signing in, clocking in, samples and screenshots,
// the screen-change number, "take a screenshot now", screenshots switched off and on again, a restart mid-shift, a shift taken over on another computer, a
// break that ends by itself, clocking out, an admin's alerts, screenshots through co-img://, the window's limits, and
// program updates the Mac way against a stand-in for GitHub's API (CHATTEROPS_UPDATE_FEED; Windows' own way,
// electron-updater, only runs in a packaged program: the CI's self-test loads it there).
//
//   npm run test:e2e        (= npm run build && node test/e2e/main-smoke.mjs; on Linux it starts itself under Xvfb when
//                            there's no display). Playwright (a devDependency) drives Electron itself: no browsers to download.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(import.meta.url);
const root = path.resolve(path.dirname(here), '../..');

// A display for Electron: Xvfb when there's none (a 1600 × 1000 screen, so the admin window fits).
if (process.platform === 'linux' && !process.env.DISPLAY && !process.env.CHATTEROPS_E2E_XVFB) {
  const r = spawnSync('xvfb-run', ['-a', '-s', '-screen 0 1600x1000x24', process.execPath, here, ...process.argv.slice(2)], {
    stdio: 'inherit',
    env: { ...process.env, CHATTEROPS_E2E_XVFB: '1' },
  });
  process.exit(r.status ?? 1);
}

const require = createRequire(import.meta.url);
let electron;
try {
  ({ _electron: electron } = require('playwright'));
} catch {
  console.error('Playwright isn’t installed: run npm install (it’s one of the devDependencies).');
  process.exit(1);
}
const electronPath = require(path.join(root, 'node_modules/electron'));
const verbose = !!process.env.E2E_VERBOSE;

if (!fs.existsSync(path.join(root, 'dist/main/index.js'))) {
  console.error('Build the program first: npm run build');
  process.exit(1);
}

// ---- The stand-in website --------------------------------------------------------------------------------------------

const API = '/api/chatterops';
const SETTINGS = {
  inactiveMinutes: 30,
  shotEveryMinutes: 5,
  longBreakMinutes: 20,
  longBreaksPerShift: 1,
  shortBreakMinutes: 5,
  shortBreaksPerShift: 2,
  idleSeconds: 180,
  unlistedCounts: 'chatting',
  requireScreenChange: true,
  warnChatters: true,
  coverMinutes: 15,
  sampleEverySeconds: 15,
  sendEverySeconds: 30,
};

class Website {
  constructor() {
    this.users = [
      { id: 1, username: 'boss', name: 'Boss', role: 'head', password: 'head-pass', teamId: null, teamName: null },
      { id: 2, username: 'mia', name: 'Mia Santos', role: 'chatter', password: 'chatter-pass', teamId: 1, teamName: 'Day team' },
    ];
    this.tokens = new Map();
    this.shifts = [];
    this.samples = [];
    this.shots = [];
    this.alerts = [];
    this.seen = 0;
    this.requests = [];
    this.logins = [];
    this.captureAsked = false;
    this.captureToldAt = null;
    this.breakMs = 4_000;
    /** No internet: every connection is cut. */
    this.down = false;
    this.ids = { shift: 100, break: 1, shot: 1, alert: 1 };
    /** The stand-in for GitHub's latest release (GET /github/repos/…/releases/latest); null = no release yet (404). */
    this.release = null;
    this.githubAsks = [];
  }

  shiftOf(userId) {
    return this.shifts.find((s) => s.userId === userId && !s.clockOut) ?? null;
  }

  /** Breaks whose time is up end by themselves (as the website does when it's asked). */
  endBreaksDue(shift, now) {
    for (const b of shift?.breaks ?? []) if (!b.end && b.plannedEnd <= now) Object.assign(b, { end: b.plannedEnd, endedBy: 'auto' });
  }

  inBreak(shift, t) {
    return shift.breaks.some((b) => t >= b.start && t < (b.end ?? Infinity));
  }

  state(user, device, now = Date.now()) {
    const shift = this.shiftOf(user.id);
    this.endBreaksDue(shift, now);
    let current = null;
    if (shift) {
      const open = shift.breaks.find((b) => !b.end) ?? null;
      const thisDevice = shift.device === device;
      let captureNow = false;
      if (thisDevice && this.captureAsked && SETTINGS.screenshots !== false) {
        this.captureAsked = false;
        this.captureToldAt = now;
        captureNow = true;
      }
      const shots = this.shots.filter((s) => s.shiftId === shift.id);
      current = {
        id: shift.id,
        clockIn: new Date(shift.clockIn).toISOString(),
        minutes: Math.floor((now - shift.clockIn) / 60_000),
        breaks: shift.breaks.map((b) => ({
          id: b.id,
          kind: b.kind,
          start: new Date(b.start).toISOString(),
          end: b.end ? new Date(b.end).toISOString() : null,
          plannedEnd: new Date(b.plannedEnd).toISOString(),
          endedBy: b.endedBy ?? null,
          minutes: Math.floor(((b.end ?? now) - b.start) / 60_000),
        })),
        onBreak: open ? { id: open.id, since: new Date(open.start).toISOString(), until: new Date(open.plannedEnd).toISOString() } : null,
        breakChoices: ['long', 'short'].map((kind) => {
          const perShift = SETTINGS[`${kind}BreaksPerShift`];
          return { kind, minutes: SETTINGS[`${kind}BreakMinutes`], perShift, left: perShift - shift.breaks.filter((b) => b.kind === kind).length };
        }),
        status: open ? 'break' : 'chatting',
        statusAt: null,
        app: null,
        title: null,
        notChattingMinutes: 0,
        chattingMinutes: 0,
        violations: 0,
        lastShotAt: shots.length ? new Date(Math.max(...shots.map((s) => s.takenAt))).toISOString() : null,
        captureNow,
        deviceName: shift.deviceName,
        thisDevice,
      };
    }
    const last = this.shifts.filter((s) => s.userId === user.id && s.clockOut).at(-1);
    const lastShift =
      !shift && last && last.closedBy !== 'chatter'
        ? { id: last.id, clockIn: new Date(last.clockIn).toISOString(), clockOut: new Date(last.clockOut).toISOString(), closedBy: last.closedBy, note: null }
        : null;
    return { now: new Date(now).toISOString(), shift: current, lastShift, today: { minutes: 0, breaks: 0, violations: 0 }, settings: SETTINGS };
  }

  me(user) {
    const { password: _password, ...rest } = user;
    return { ...rest, mustChangePassword: false, createdAt: '2026-12-01T00:00:00.000Z' };
  }

  close(shift, by, now = Date.now()) {
    for (const b of shift.breaks) if (!b.end) Object.assign(b, { end: now, endedBy: 'clock-out' });
    shift.clockOut = now;
    shift.closedBy = by;
  }

  addAlert(alert) {
    const a = {
      id: this.ids.alert++,
      kind: 'violation',
      body: null,
      createdAt: new Date().toISOString(),
      resolvedAt: null,
      resolvedNote: null,
      userId: 2,
      teamId: null,
      violationId: null,
      ...alert,
    };
    this.alerts.push(a);
    return a;
  }

  /** One request: [status, body] (body: an object as JSON, or {raw, type}). */
  async handle(req, body, now) {
    const url = new URL(req.url, 'http://stub');
    const route = url.pathname.slice(API.length);
    const method = req.method;
    const json = () => {
      try {
        return body.length ? JSON.parse(body.toString('utf8')) : {};
      } catch {
        return null;
      }
    };
    const fail = (status, error, code) => [status, code ? { error, code } : { error }];
    // GitHub's API, as the Mac way of updating asks it (CHATTEROPS_UPDATE_FEED points the program here).
    if (url.pathname === '/github/repos/PARROTSki/ChatterOps/releases/latest') {
      this.githubAsks.push({ method, at: now, headers: req.headers });
      if (method !== 'GET') return [405, { message: 'Method not allowed' }];
      return this.release ? [200, this.release] : [404, { message: 'Not Found' }];
    }
    if (!url.pathname.startsWith(API)) return fail(404, 'Not found.', 'not_found');

    if (method === 'GET' && route === '/ping') return [200, { ok: true, now: new Date(now).toISOString(), name: 'ChatterOps' }];
    if (method === 'POST' && route === '/login') {
      const b = json() ?? {};
      this.logins.push({ ...b, password: undefined, headers: req.headers });
      const user = this.users.find((u) => u.username === b.username && u.password === b.password);
      if (!user) return fail(401, 'Wrong username or password.');
      const token = randomBytes(32).toString('base64url');
      this.tokens.set(token, user);
      return [200, { token, expiresAt: new Date(now + 30 * 86_400_000).toISOString(), me: this.me(user), settings: SETTINGS, now: new Date(now).toISOString() }];
    }

    const token = (req.headers.authorization ?? '').replace(/^Bearer\s+/i, '');
    const user = this.tokens.get(token);
    if (!user) return fail(401, 'Sign in to continue.', 'signed_out');
    const device = req.headers['x-chatterops-device'];
    if (method === 'POST' && route === '/logout') {
      this.tokens.delete(token);
      return [200, { ok: true }];
    }
    if (method === 'GET' && route === '/me') return [200, { me: this.me(user), settings: SETTINGS, now: new Date(now).toISOString() }];

    if (route.startsWith('/my/')) {
      if (user.role !== 'chatter') return fail(403, 'That’s for chatters.', 'forbidden');
      const shift = this.shiftOf(user.id);
      this.endBreaksDue(shift, now);
      const open = shift?.breaks.find((b) => !b.end);
      if (method === 'GET' && route === '/my/state') return [200, this.state(user, device, now)];
      if (method === 'POST' && route === '/my/clock-in') {
        if (shift) return fail(409, 'You’re already clocked in.', 'clocked_in');
        const deviceName = this.logins.findLast((l) => l.username === user.username)?.deviceName ?? null;
        this.shifts.push({ id: this.ids.shift++, userId: user.id, clockIn: now, clockOut: null, closedBy: null, device, deviceName, breaks: [] });
        return [200, this.state(user, device, now)];
      }
      if (!shift && route !== '/my/activity' && route !== '/my/shots') return fail(409, 'You’re not clocked in.', 'not_clocked_in');
      if (method === 'POST' && route === '/my/clock-out') {
        this.close(shift, 'chatter', now);
        return [200, this.state(user, device, now)];
      }
      if (method === 'POST' && route === '/my/break') {
        if (open) return fail(409, 'You’re on a break already.', 'on_break');
        shift.breaks.push({ id: this.ids.break++, kind: json()?.kind, start: now, end: null, plannedEnd: now + this.breakMs });
        return [200, this.state(user, device, now)];
      }
      if (method === 'POST' && route === '/my/break/end') {
        if (!open) return fail(409, 'You’re not on a break.', 'not_on_break');
        Object.assign(open, { end: now, endedBy: 'chatter' });
        return [200, this.state(user, device, now)];
      }
      if (method === 'POST' && route === '/my/take-over') {
        shift.device = device;
        shift.deviceName = this.logins.findLast((l) => l.headers['x-chatterops-device'] === device)?.deviceName ?? null;
        return [200, this.state(user, device, now)];
      }
      if (method === 'POST' && route === '/my/activity') {
        const b = json();
        if (!b || !Array.isArray(b.samples) || b.samples.length < 1 || b.samples.length > 300) return fail(400, 'Send 1 to 300 samples.', 'invalid');
        const target = this.shifts.find((s) => s.id === b.shiftId && s.userId === user.id);
        if (!target) return fail(404, 'That shift isn’t one of yours.', 'not_found');
        if (target.device !== device) return fail(409, 'Your shift is running on another computer.', 'other_device');
        let stored = 0;
        for (const sample of b.samples) {
          const at = now - sample.ago;
          const inside = at >= target.clockIn && at <= (target.clockOut ?? now) && !this.inBreak(target, at);
          this.samples.push({ shiftId: target.id, at, received: now, inside, device, sample });
          if (inside) stored++;
        }
        return [200, { state: this.state(user, device, now), stored }];
      }
      if (method === 'PUT' && route === '/my/shots') {
        if (SETTINGS.screenshots === false) {
          this.refusedShots = (this.refusedShots ?? 0) + 1;
          return fail(409, 'Screenshots are switched off (Settings → Screenshots).', 'shots_off');
        }
        const q = Object.fromEntries(url.searchParams);
        const target = this.shifts.find((s) => s.id === Number(q.shiftId) && s.userId === user.id);
        if (!target) return fail(404, 'That shift isn’t one of yours.', 'not_found');
        if (target.device !== device) return fail(409, 'Your shift is running on another computer.', 'other_device');
        if (req.headers['content-type'] !== 'image/jpeg') return fail(415, 'A screenshot is sent as a JPEG.', 'not_jpeg');
        if (body.length < 3 || body[0] !== 0xff || body[1] !== 0xd8 || body[2] !== 0xff) return fail(415, 'A screenshot is sent as a JPEG.', 'not_jpeg');
        const takenAt = now - Number(q.ago);
        if (takenAt < target.clockIn || takenAt > (target.clockOut ?? now) || this.inBreak(target, takenAt)) {
          return fail(409, 'That screenshot was taken outside the shift.', 'shift_closed');
        }
        const same = this.shots.find((s) => s.shiftId === target.id && s.capture === q.capture && s.screen === Number(q.screen));
        if (same) return [201, { id: same.id }];
        const shot = {
          id: this.ids.shot++,
          shiftId: target.id,
          capture: q.capture,
          screen: Number(q.screen),
          screens: Number(q.screens),
          width: Number(q.width),
          height: Number(q.height),
          ago: Number(q.ago),
          takenAt,
          received: now,
          bytes: body,
        };
        this.shots.push(shot);
        return [201, { id: shot.id }];
      }
      return fail(404, 'Not found.', 'not_found');
    }

    if (user.role === 'chatter') return fail(403, 'That’s for admins.', 'forbidden');
    if (method === 'GET' && route === '/alerts') {
      const after = Number(url.searchParams.get('after') ?? 0);
      const limit = Number(url.searchParams.get('limit') ?? 50);
      const alerts = this.alerts
        .filter((a) => a.id > after)
        .sort((a, b) => b.id - a.id)
        .slice(0, limit)
        .map((a) => ({ ...a, unread: a.id > this.seen }));
      const latestId = this.alerts.reduce((m, a) => Math.max(m, a.id), 0);
      return [200, { alerts, unread: this.alerts.filter((a) => a.id > this.seen).length, latestId }];
    }
    if (method === 'POST' && route === '/alerts/seen') {
      this.seen = Math.max(this.seen, Number(json()?.upTo ?? 0));
      return [200, { unread: this.alerts.filter((a) => a.id > this.seen).length }];
    }
    if (method === 'GET' && route === '/live') {
      return [200, { now: new Date(now).toISOString(), teams: [], chatters: [], unreadAlerts: this.alerts.filter((a) => a.id > this.seen).length, settings: SETTINGS }];
    }
    const m = /^\/shots\/(\d+)(\/thumb)?$/.exec(route);
    if (method === 'GET' && m) {
      const shot = this.shots.find((s) => s.id === Number(m[1]));
      if (!shot) return fail(404, 'That screenshot is no longer kept.', 'not_found');
      return [200, { raw: shot.bytes, type: 'image/jpeg' }];
    }
    return fail(404, 'Not found.', 'not_found');
  }

  listen() {
    const server = http.createServer((req, res) => {
      if (this.down) {
        req.socket.destroy();
        return;
      }
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', async () => {
        const now = Date.now();
        const body = Buffer.concat(chunks);
        this.requests.push({ method: req.method, url: req.url, headers: req.headers, at: now, bytes: body.length });
        let status;
        let answer;
        try {
          [status, answer] = await this.handle(req, body, now);
        } catch (err) {
          [status, answer] = [500, { error: String(err) }];
        }
        if (verbose) console.log(`  [website] ${req.method} ${req.url} → ${status}`);
        if (answer && answer.raw) {
          res.writeHead(status, { 'Content-Type': answer.type, 'Content-Length': answer.raw.length });
          res.end(answer.raw);
        } else {
          const text = JSON.stringify(answer);
          res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(text) });
          res.end(text);
        }
      });
    });
    return new Promise((resolve) => {
      server.listen(0, '127.0.0.1', () => {
        this.server = server;
        this.url = `http://127.0.0.1:${server.address().port}`;
        resolve(this);
      });
    });
  }
}

// ---- Helpers ----------------------------------------------------------------------------------------------------------

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(what, check, timeoutMs = 15_000, everyMs = 100) {
  const end = Date.now() + timeoutMs;
  let last;
  for (;;) {
    try {
      last = await check();
      if (last) return last;
    } catch (err) {
      last = err;
    }
    if (Date.now() > end) throw new Error(`Timed out waiting for: ${what}${last instanceof Error ? ` (${last.message})` : ''}`);
    await sleep(everyMs);
  }
}

/** A JPEG's size from its frame header (SOFn). */
function jpegSize(buf) {
  let i = 2;
  while (i + 9 < buf.length) {
    if (buf[i] !== 0xff) return null;
    const marker = buf[i + 1];
    const length = buf.readUInt16BE(i + 2);
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
    }
    i += 2 + length;
  }
  return null;
}

let stepNumber = 0;
async function step(name, fn) {
  stepNumber++;
  const started = Date.now();
  process.stdout.write(`${String(stepNumber).padStart(2)}. ${name} … `);
  await fn();
  console.log(`ok (${((Date.now() - started) / 1000).toFixed(1)} s)`);
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'chatterops-e2e-'));
const running = new Set();

/** The built program with its own app data folder, fast rounds and a made-up app in front (read from a file). */
async function launch(name, website, profile = path.join(tmp, name), extraEnv = {}) {
  const foreground = path.join(tmp, `${name}-foreground.txt`);
  if (!fs.existsSync(foreground)) fs.writeFileSync(foreground, 'Google Chrome|Messages | Fanvue - Google Chrome');
  const app = await electron.launch({
    executablePath: electronPath,
    // Root (as in a container) can't use Chromium's sandbox.
    args: [...(process.getuid?.() === 0 ? ['--no-sandbox'] : []), root],
    env: {
      ...process.env,
      CHATTEROPS_TEST: '1',
      CHATTEROPS_PROFILE: profile,
      CHATTEROPS_SERVER: website.url,
      CHATTEROPS_SAMPLE_MS: '500',
      CHATTEROPS_SEND_MS: '1000',
      CHATTEROPS_SHOT_MS: '6000',
      CHATTEROPS_ALERTS_MS: '1000',
      CHATTEROPS_FAKE_FOREGROUND: `@${foreground}`,
      ...extraEnv,
    },
    timeout: 60_000,
  });
  running.add(app);
  app.process().stderr.on('data', (d) => verbose && process.stderr.write(`  [${name}] ${d}`));
  app.process().stdout.on('data', (d) => verbose && process.stdout.write(`  [${name}] ${d}`));
  const page = await app.firstWindow();
  if (verbose) page.on('console', (m) => console.log(`  [${name} page] ${m.text()}`));
  await page.waitForFunction(() => !!window.chatterops, null, { timeout: 30_000 });
  const b = {
    app,
    page,
    profile,
    foreground,
    /** Runs a function in the page (Playwright's evaluate: the page's Content-Security-Policy forbids building code). */
    call: (fn, arg) => page.evaluate(fn, arg),
    hooks: () => app.evaluate(() => globalThis.__chatteropsTest),
    bounds: () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.getBounds() ?? null),
    /** The made-up app in front, on the program's own window (so the screen-change number measures it). */
    async frontOnWindow() {
      const r = await b.bounds();
      fs.writeFileSync(foreground, `Google Chrome|Messages | Fanvue - Google Chrome|${r.x},${r.y},${r.width},${r.height}`);
    },
    async close() {
      running.delete(app);
      await app.close();
    },
  };
  return b;
}

/** GitHub's answer for a release, as GET /repos/{owner}/{repo}/releases/latest gives it (only what's read). */
function githubRelease(version) {
  const download = `https://github.com/PARROTSki/ChatterOps/releases/download/v${version}`;
  const asset = (name, size) => ({ name, size, browser_download_url: `${download}/${name}` });
  return {
    tag_name: `v${version}`,
    name: `ChatterOps ${version}`,
    draft: false,
    prerelease: false,
    html_url: `https://github.com/PARROTSki/ChatterOps/releases/tag/v${version}`,
    assets: [
      asset(`ChatterOps-Setup-${version}.exe`, 98_000_000),
      asset(`ChatterOps-Setup-${version}.exe.blockmap`, 104_000),
      asset('latest.yml', 360),
      asset(`ChatterOps-${version}-mac-arm64.dmg`, 112_000_000),
      asset(`ChatterOps-${version}-mac-x64.dmg`, 118_000_000),
    ],
  };
}

const sampleCount = (w, filter = () => true) => w.samples.filter(filter).length;
const capturesOf = (w, shiftId) => [...new Set(w.shots.filter((s) => s.shiftId === shiftId).map((s) => s.capture))];

// ---- The run ----------------------------------------------------------------------------------------------------------

const website = await new Website().listen();
let a;
let other;
let shiftId;
let chatterToken;

try {
  await step('the program starts signed out, with window.chatterops and nothing of Node in the page', async () => {
    a = await launch('first', website);
    const page = await a.page.evaluate(() => ({ require: typeof require, process: typeof process, keys: Object.keys(window.chatterops).sort() }));
    assert.equal(page.require, 'undefined');
    assert.equal(page.process, 'undefined');
    assert.deepEqual(page.keys, ['alerts', 'api', 'app', 'copy', 'getSession', 'monitor', 'on', 'openExternal', 'prefs', 'refreshSession', 'shotUrl', 'signIn', 'signOut', 'theme', 'updates']);
    // Under the test flag (and with no stand-in for GitHub) updates are off: nothing is asked of GitHub.
    const updates = await a.call(() => window.chatterops.updates.state());
    assert.equal(updates.support, 'none');
    assert.equal(updates.state, 'unsupported');
    assert.equal(await a.call(() => window.chatterops.updates.install()), false);
    assert.equal(await a.call(() => window.chatterops.updates.download()), false);
    const session = await a.call(() => window.chatterops.getSession());
    assert.equal(session.signedIn, false);
    assert.equal('serverUrl' in session, false, 'the page never learns the server’s address');
    const info = await a.call(() => window.chatterops.app);
    assert.equal(info.platform, process.platform);
    assert.match(info.version, /^\d+\.\d+\.\d+/);
    assert.deepEqual(await a.bounds().then((r) => [r.width, r.height]), [440, 600]);
  });

  await step('a wrong password is refused in words; the right one signs a chatter in', async () => {
    await a.call(() => {
      window.__prefs = [];
      window.chatterops.on('prefs', (p) => window.__prefs.push(p));
    });
    const wrong = await a.call(() => window.chatterops.signIn({ username: 'mia', password: 'nope' }));
    assert.equal(wrong.ok, false);
    assert.equal(wrong.status, 401);
    assert.equal(wrong.error, 'Wrong username or password.');
    const r = await a.call(() => window.chatterops.signIn({ username: 'mia', password: 'chatter-pass' }));
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.data.me.role, 'chatter');
    const login = website.logins.at(-1);
    assert.match(login.deviceName, /\((Linux|Windows|macOS)\)$/);
    assert.match(login.headers['x-chatterops-device'], /^[0-9a-f-]{36}$/);
    assert.equal(login.headers['x-chatterops-platform'], process.platform);
    assert.match(login.headers['x-chatterops-version'], /^\d+\.\d+\.\d+/);
    chatterToken = [...website.tokens].find(([, u]) => u.username === 'mia')[0];
    // The chatter's window size, and "start with the computer" switched on at a chatter's first sign-in.
    await waitFor('the chatter window', async () => (await a.bounds()).width === 440 && (await a.bounds()).height === 640);
    assert.equal((await a.call(() => window.chatterops.prefs.get())).openAtLogin, true);
    // The window hears it (its Account page shows the switch on).
    assert.deepEqual(await a.page.evaluate(() => window.__prefs.map((p) => p.openAtLogin)), [true]);
    const state = await waitFor('the chatter’s state', () => a.call(() => window.chatterops.monitor.state()).then((m) => (m.chatter ? m : null)));
    assert.equal(state.active, false);
    assert.equal(state.chatter.shift, null);
    assert.equal(state.online, true);
  });

  await step('clocking in starts samples (app, title, idle, ago) and a screenshot right away', async () => {
    await a.call(() => {
      window.__monitorEvents = [];
      window.chatterops.on('monitor', (m) => window.__monitorEvents.push(m));
    });
    const r = await a.call(() => window.chatterops.monitor.clockIn());
    assert.equal(r.ok, true, JSON.stringify(r));
    shiftId = r.data.shift.id;
    const shift = website.shifts.find((s) => s.id === shiftId);
    assert.equal((await a.call(() => window.chatterops.monitor.state())).active, true);
    await waitFor('three activity requests', () => website.requests.filter((q) => q.url.endsWith('/my/activity')).length >= 3);
    const samples = website.samples.filter((s) => s.shiftId === shiftId);
    assert.ok(samples.length >= 3, `samples: ${samples.length}`);
    for (const { sample, at, received, inside } of samples) {
      assert.equal(sample.app, 'Google Chrome');
      assert.equal(sample.title, 'Messages | Fanvue - Google Chrome');
      assert.ok(Number.isInteger(sample.idle) && sample.idle >= 0, `idle ${sample.idle}`);
      assert.ok(sample.ago >= 0 && sample.ago < 10_000, `ago ${sample.ago}`);
      assert.ok(at >= shift.clockIn - 50 && at <= received, 'placed inside the shift');
      assert.ok(inside);
      assert.ok(sample.change === null || (sample.change >= 0 && sample.change <= 1), `change ${sample.change}`);
      assert.notEqual(sample.locked, true);
    }
    const activity = website.requests.find((q) => q.url.endsWith('/my/activity'));
    assert.equal(activity.headers.authorization, `Bearer ${chatterToken}`);
    assert.equal(activity.headers['content-type'], 'application/json');
    const shot = await waitFor('the first screenshot', () => website.shots.find((s) => s.shiftId === shiftId));
    assert.ok(shot.takenAt >= shift.clockIn - 50 && shot.takenAt - shift.clockIn < 8_000, 'right after the clock-in');
    assert.match(shot.capture, /^[A-Za-z0-9-]{1,40}$/);
    assert.equal(shot.screen, 0);
    assert.equal(shot.screens, 1);
    assert.deepEqual(jpegSize(shot.bytes), { width: shot.width, height: shot.height });
    assert.ok(shot.width <= 1600 && shot.width > 100, `width ${shot.width}`);
    const events = await a.page.evaluate(() => window.__monitorEvents);
    assert.ok(events.some((m) => m.active && m.chatter?.shift?.id), 'monitor events reach the window');
    const now = await a.call(() => window.chatterops.monitor.state());
    assert.ok(now.lastShotAt && now.nextShotAt, 'last and next screenshot times');
    assert.equal(now.queued.shots, 0);
  });

  await step('the screen-change number: 0 for a still window, high when it changes', async () => {
    await a.frontOnWindow();
    // The program's own window covered in one color: nothing in it moves.
    await a.page.evaluate(() => {
      const cover = document.createElement('div');
      cover.id = '__cover';
      cover.style.cssText = 'position:fixed;inset:0;z-index:2147483647;background:#000';
      document.body.append(cover);
    });
    const still = Date.now() + 1_500;
    await waitFor('a sample with no change', () => website.samples.find((s) => s.received > still && s.sample.change === 0));
    await a.page.evaluate(() => {
      let dark = true;
      window.__flicker = setInterval(() => {
        dark = !dark;
        document.getElementById('__cover').style.background = dark ? '#000' : '#fff';
      }, 150);
    });
    const moving = Date.now();
    await waitFor('a sample with a big change', () => website.samples.find((s) => s.received > moving && s.sample.change >= 0.5));
    await a.page.evaluate(() => {
      clearInterval(window.__flicker);
      document.getElementById('__cover').remove();
    });
  });

  await step('the next screenshot comes on time, and “take a screenshot now” comes at once', async () => {
    await waitFor('a second capture', () => capturesOf(website, shiftId).length >= 2, 12_000);
    const before = capturesOf(website, shiftId).length;
    const lastAt = Math.max(...website.shots.filter((s) => s.shiftId === shiftId).map((s) => s.received));
    website.captureAsked = true;
    await waitFor('the ask told to the program', () => website.captureToldAt !== null);
    const asked = await waitFor('the screenshot asked for', () =>
      website.shots.find((s) => s.shiftId === shiftId && s.received >= website.captureToldAt && !capturesOf({ shots: website.shots.filter((x) => x.received < website.captureToldAt) }, shiftId).includes(s.capture)),
    );
    assert.ok(asked.received - website.captureToldAt < 3_000, 'within a few seconds of the ask');
    assert.ok(asked.received - lastAt < 5_500, 'before the regular one was due');
    assert.ok(capturesOf(website, shiftId).length > before);
  });

  await step('screenshots switched off: none taken or asked for, and the words say so; on again: they start again', async () => {
    // Like a server from before the switch so far (no `screenshots`: on). Now the Head Admin switches them off.
    SETTINGS.screenshots = false;
    const off = await waitFor('the program hears they’re off', () =>
      a.call(() => window.chatterops.monitor.state()).then((m) => (m.chatter?.settings?.screenshots === false ? m : null)),
    );
    assert.equal(off.active, true, 'activity is still checked');
    assert.equal(off.nextShotAt, null, 'no screenshot due');
    const heardAt = Date.now();
    website.captureAsked = true;
    await waitFor('the window drops “Last screenshot”', () => a.page.textContent('body').then((t) => !t.includes('Last screenshot')));
    await sleep(8_000); // past the 6-second interval
    const samplesSince = sampleCount(website, (s) => s.shiftId === shiftId && s.received > heardAt);
    assert.ok(samplesSince >= 4, `samples still sent: ${samplesSince}`);
    assert.equal(website.shots.filter((s) => s.shiftId === shiftId && s.received > heardAt + 1_000).length, 0, 'none taken');
    assert.equal(website.refusedShots ?? 0, 0, 'none even tried');
    assert.equal(website.captureAsked, true, '“take a screenshot now” isn’t passed on while they’re off');
    assert.equal((await a.call(() => window.chatterops.monitor.state())).queued.shots, 0);
    // Switched on again: the next one is due at once (the last one was over 6 seconds ago).
    website.captureAsked = false;
    SETTINGS.screenshots = true;
    const onAt = Date.now();
    await waitFor('a screenshot again', () => website.shots.find((s) => s.shiftId === shiftId && s.received > onAt), 12_000);
    await waitFor('“Last screenshot” back', () => a.page.textContent('body').then((t) => t.includes('Last screenshot')));
  });

  await step('a restart mid-shift: still signed in, monitoring resumes by itself', async () => {
    await a.close();
    const sentBefore = sampleCount(website, (s) => s.shiftId === shiftId);
    const restartedAt = Date.now();
    a = await launch('first', website);
    const session = await a.call(() => window.chatterops.getSession());
    assert.equal(session.signedIn, true);
    assert.equal(session.me.username, 'mia');
    await waitFor('monitoring again', () => a.call(() => window.chatterops.monitor.state()).then((m) => m.active && m.chatter?.shift?.id === shiftId));
    await waitFor('samples again', () => sampleCount(website, (s) => s.shiftId === shiftId && s.received > restartedAt) >= 2);
    assert.ok(sampleCount(website, (s) => s.shiftId === shiftId) > sentBefore);
    // Same computer: the same device id as before.
    const devices = new Set(website.samples.filter((s) => s.shiftId === shiftId).map((s) => s.device));
    assert.equal(devices.size, 1);
  });

  await step('another computer sees the shift elsewhere, takes it over; the first one stops and is told', async () => {
    other = await launch('second', website);
    const r = await other.call(() => window.chatterops.signIn({ username: 'mia', password: 'chatter-pass' }));
    assert.equal(r.ok, true);
    const seen = await waitFor('the other computer named', () => other.call(() => window.chatterops.monitor.state()).then((m) => (m.otherDevice ? m : null)));
    assert.equal(seen.active, false);
    assert.match(seen.otherDevice, /\(Linux\)$/);
    const before = Date.now();
    const taken = await other.call(() => window.chatterops.monitor.takeOver());
    assert.equal(taken.ok, true);
    assert.equal((await other.call(() => window.chatterops.monitor.state())).active, true);
    await waitFor('samples from the second computer', () => website.samples.some((s) => s.shiftId === shiftId && s.received > before && s.device !== website.samples[0].device));
    await waitFor('the first computer stops', () => a.call(() => window.chatterops.monitor.state()).then((m) => !m.active && !!m.otherDevice));
    const told = await waitFor('the first computer told', () => a.hooks().then((h) => h.notifications.find((n) => n.title === 'Your shift moved to another computer')));
    assert.match(told.body, /another computer|\(Linux\)/);
    // And back to the first computer for the rest.
    await other.close();
    other = null;
    const back = await a.call(() => window.chatterops.monitor.takeOver());
    assert.equal(back.ok, true);
    await waitFor('monitoring on the first computer again', () => a.call(() => window.chatterops.monitor.state()).then((m) => m.active));
  });

  await step('no internet for a while: samples and a screenshot wait, then go out, placed when they were taken', async () => {
    const state = () => a.call(() => window.chatterops.monitor.state());
    website.down = true;
    const downAt = Date.now();
    await waitFor('the program notices', () => state().then((m) => !m.online));
    await waitFor('samples and a screenshot waiting', () => state().then((m) => m.queued.samples >= 4 && m.queued.shots >= 1), 12_000);
    const upAt = Date.now();
    website.down = false;
    await waitFor('everything sent', () => state().then((m) => m.online && m.queued.samples === 0 && m.queued.shots === 0), 15_000);
    const late = website.samples.filter((s) => s.shiftId === shiftId && s.at > downAt + 500 && s.at < upAt - 500);
    assert.ok(late.length >= 4, `samples from the outage: ${late.length}`);
    assert.ok(late.every((s) => s.received >= upAt && s.inside), 'sent afterwards, placed back in their time');
    const shot = website.shots.find((s) => s.shiftId === shiftId && s.takenAt > downAt && s.takenAt < upAt);
    assert.ok(shot && shot.received >= upAt, 'the screenshot taken offline arrived afterwards');
  });

  await step('a break stops samples and screenshots; monitoring comes back by itself when it ends', async () => {
    const refused = await a.call(() => window.chatterops.monitor.startBreak('lunch'));
    assert.deepEqual([refused.ok, refused.error], [false, 'Pick which break to take.']);
    const r = await a.call(() => window.chatterops.monitor.startBreak('short'));
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.ok(r.data.shift.onBreak);
    const { breaks } = website.shifts.find((s) => s.id === shiftId);
    assert.deepEqual(breaks.map((b) => b.kind), ['short'], 'the kind asked for, and only that one');
    const pause = breaks[0];
    const m = await a.call(() => window.chatterops.monitor.state());
    assert.equal(m.active, false);
    assert.equal(m.nextShotAt, null);
    await waitFor('the break to end on the website', () => website.samples.some((s) => s.shiftId === shiftId && s.at > pause.plannedEnd + 300), 12_000);
    // Nothing taken while it lasted (a little slack at each end for a sample already under way).
    const during = (t) => t > pause.start + 600 && t < pause.plannedEnd - 100;
    assert.equal(website.samples.filter((s) => s.shiftId === shiftId && during(s.at)).length, 0, 'no samples during the break');
    assert.equal(website.shots.filter((s) => s.shiftId === shiftId && during(s.takenAt)).length, 0, 'no screenshots during the break');
    await waitFor('a screenshot right after the break', () => website.shots.some((s) => s.shiftId === shiftId && s.takenAt >= pause.plannedEnd));
    assert.equal((await a.call(() => window.chatterops.monitor.state())).active, true);
    await waitFor('“Your break is over”', () => a.hooks().then((h) => h.notifications.some((n) => n.title === 'Your break is over')));
  });

  await step('clocking out stops everything, without telling the chatter what they did themselves', async () => {
    const r = await a.call(() => window.chatterops.monitor.clockOut());
    assert.equal(r.ok, true);
    assert.equal(r.data.shift, null);
    const clockOut = website.shifts.find((s) => s.id === shiftId).clockOut;
    const m = await a.call(() => window.chatterops.monitor.state());
    assert.equal(m.active, false);
    assert.equal(m.nextShotAt, null);
    await sleep(2_500);
    assert.equal(website.samples.filter((s) => s.shiftId === shiftId && s.at > clockOut + 600).length, 0, 'no samples after the clock-out');
    assert.equal(website.shots.filter((s) => s.shiftId === shiftId && s.takenAt > clockOut + 600).length, 0, 'no screenshots after');
    const h = await a.hooks();
    assert.ok(!h.notifications.some((n) => n.title === 'You were clocked out'));
    assert.equal(h.tray.status, 'Not clocked in');
  });

  await step('clocked out by an admin: monitoring stops and the chatter is told', async () => {
    const r = await a.call(() => window.chatterops.monitor.clockIn());
    assert.equal(r.ok, true);
    const shift = website.shifts.find((s) => s.id === r.data.shift.id);
    await waitFor('samples for the new shift', () => website.samples.some((s) => s.shiftId === shift.id));
    website.close(shift, 'admin');
    await waitFor('monitoring stops', () => a.call(() => window.chatterops.monitor.state()).then((m) => !m.active && m.chatter && !m.chatter.shift));
    const told = await waitFor('told', () => a.hooks().then((h) => h.notifications.find((n) => n.title === 'You were clocked out')));
    assert.match(told.body, /admin/i);
  });

  await step('signing out goes back to the sign-in window', async () => {
    const session = await a.call(() => window.chatterops.signOut());
    assert.equal(session.signedIn, false);
    assert.ok(website.requests.some((q) => q.url.endsWith('/logout')));
    assert.equal(website.tokens.has(chatterToken), false);
    await waitFor('the sign-in window', async () => (await a.bounds()).width === 440 && (await a.bounds()).height === 600);
  });

  await step('an admin: the big window, alerts as events and notifications (old ones not announced)', async () => {
    website.addAlert({ title: 'An old alert', violationId: 1 });
    const r = await a.call(() => window.chatterops.signIn({ username: 'boss', password: 'head-pass' }));
    assert.equal(r.ok, true);
    await waitFor('the admin window', async () => (await a.bounds()).width === 1280 && (await a.bounds()).height === 820);
    assert.equal((await a.call(() => window.chatterops.prefs.get())).openAtLogin, false, 'off at an admin’s first sign-in');
    const firstPoll = await waitFor('the first alerts check', () => website.requests.find((q) => q.url.includes('/alerts?')));
    assert.match(firstPoll.url, /\/alerts\?limit=1$/);
    await waitFor('the unread count', () => a.call(() => window.chatterops.alerts.unread()).then((n) => n === 1));
    await a.call(() => {
      window.__alerts = [];
      window.chatterops.on('alerts', (e) => window.__alerts.push(e));
    });
    const fresh = website.addAlert({ title: 'Mia wasn’t chatting for 30 minutes', body: 'Mia Santos · Day team', violationId: 7 });
    const event = await waitFor('the alerts event', () => a.page.evaluate(() => window.__alerts.find((e) => e.fresh.length)));
    assert.deepEqual(event.fresh.map((x) => x.id), [fresh.id]);
    assert.equal(event.unread, 2);
    const h = await waitFor('the notification', () => a.hooks().then((x) => (x.notifications.some((n) => n.title === fresh.title) ? x : null)));
    assert.ok(!h.notifications.some((n) => n.title === 'An old alert'), 'old alerts aren’t announced');
    assert.equal(h.tray.status, '2 unread alerts');
    for (let i = 0; i < 5; i++) website.addAlert({ title: `Burst ${i}`, kind: i % 2 ? 'coverage' : 'violation', teamId: 1 });
    await waitFor('one summary for five', () => a.hooks().then((x) => x.notifications.some((n) => n.title === '5 new alerts')));
    assert.equal((await a.hooks()).notifications.filter((n) => n.title.startsWith('Burst')).length, 0);
    const latest = website.alerts.at(-1).id;
    assert.equal(await a.call((upTo) => window.chatterops.alerts.markSeen(upTo), latest), 0);
  });

  await step('screenshots reach the window through co-img:// (with the admin’s token, kept in memory)', async () => {
    const shot = website.shots[0];
    const load = (url) =>
      a.page.evaluate(
        (src) =>
          new Promise((resolve) => {
            const img = new Image();
            img.onload = () => resolve({ ok: true, width: img.naturalWidth, height: img.naturalHeight });
            img.onerror = () => resolve({ ok: false });
            img.src = src;
          }),
        url,
      );
    const url = await a.call((id) => window.chatterops.shotUrl(id), shot.id);
    assert.equal(url, `co-img://shot/${shot.id}`);
    assert.deepEqual(await load(url), { ok: true, width: shot.width, height: shot.height });
    const asked = website.requests.filter((q) => q.url === `${API}/shots/${shot.id}`);
    assert.equal(asked.length, 1);
    assert.match(asked[0].headers.authorization, /^Bearer /);
    assert.notEqual(asked[0].headers.authorization, `Bearer ${chatterToken}`);
    // Again (a fresh address, so the page's own cache isn't what answers): from memory, not the website.
    assert.equal((await load(`${url}?again`)).ok, true);
    assert.equal(website.requests.filter((q) => q.url === `${API}/shots/${shot.id}`).length, 1);
    assert.equal((await load(await a.call((id) => window.chatterops.shotUrl(id, 'thumb'), shot.id))).ok, true);
    assert.equal((await load('co-img://shot/999999')).ok, false);
  });

  await step('the window can’t leave its page or call what it mustn’t', async () => {
    assert.equal(await a.page.evaluate(() => window.open('https://example.com/help')), null);
    await waitFor('the link handed to the browser', () => a.hooks().then((h) => h.opened.includes('https://example.com/help')));
    for (const [method, route] of [
      ['GET', '/../../etc/passwd'],
      ['GET', 'https://evil.example/x'],
      ['GET', '//evil.example/x'],
      ['POST', '/login'],
      ['TRACE', '/live'],
    ]) {
      const r = await a.call((x) => window.chatterops.api(x[0], x[1]), [method, route]);
      assert.equal(r.ok, false, `${method} ${route}`);
    }
    const live = await a.call(() => window.chatterops.api('GET', '/live'));
    assert.equal(live.ok, true);
    await assert.rejects(a.call(() => window.chatterops.prefs.set({ theme: 'purple' })));
    assert.equal((await a.call(() => window.chatterops.prefs.set({ theme: 'dark' }))).theme, 'dark');
    assert.equal(await a.call(() => window.chatterops.theme()), 'dark');
  });

  await step('signed out by the website: back to sign-in, saying why', async () => {
    const adminToken = [...website.tokens].find(([, u]) => u.username === 'boss')[0];
    website.tokens.delete(adminToken);
    const session = await waitFor('signed out', () => a.call(() => window.chatterops.getSession()).then((s) => (s.signedIn ? null : s)));
    assert.equal(session.notice, 'Sign in to continue.');
    await waitFor('the sign-in window', async () => (await a.bounds()).width === 440);
  });

  await a.close();
  a = null;
  const log = fs.readFileSync(path.join(tmp, 'first', 'logs', 'main.log'), 'utf8');
  assert.doesNotMatch(log, /Unexpected error/, 'no unexpected errors in the log');

  await step('updates the Mac way, against a stand-in for GitHub: up to date, then a newer version offered as a download', async () => {
    const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
    website.release = githubRelease(version);
    const u = await launch('updates', website, undefined, { CHATTEROPS_UPDATE_FEED: `${website.url}/github` });
    // The first check by itself, a second after the start (30 s in the real program).
    const ask = await waitFor('the first ask of GitHub', () => website.githubAsks[0], 10_000);
    assert.equal(ask.method, 'GET');
    assert.equal(ask.headers['user-agent'], `ChatterOps/${version}`, 'GitHub refuses requests without a User-Agent');
    assert.equal(ask.headers.accept, 'application/vnd.github+json');
    const first = await waitFor('up to date', () => u.call(() => window.chatterops.updates.state()).then((s) => (s.checkedAt ? s : null)));
    assert.deepEqual([first.support, first.state, first.version, first.error], ['download', 'idle', null, null]);
    assert.equal((await u.hooks()).tray.update, null, 'nothing about updates in the tray');
    assert.equal(await u.call(() => window.chatterops.updates.download()), false, 'nothing to download');

    // A newer version comes out: "Check again" finds it, and the page hears it as an event too.
    await u.page.evaluate(() => {
      window.__updates = [];
      window.chatterops.on('update', (s) => window.__updates.push(s));
    });
    website.release = githubRelease('9.9.9');
    const found = await u.call(() => window.chatterops.updates.check());
    assert.deepEqual([found.state, found.version, found.error], ['available', '9.9.9', null]);
    await waitFor('the update event in the page', () => u.page.evaluate(() => window.__updates.some((s) => s.state === 'available' && s.version === '9.9.9')));
    assert.deepEqual((await u.hooks()).tray.update, { label: 'Download version 9.9.9', action: 'download' });
    // Download opens this computer's disk image in the browser (as if a Mac with this chip).
    assert.equal(await u.call(() => window.chatterops.updates.download()), true);
    const dmg = `https://github.com/PARROTSki/ChatterOps/releases/download/v9.9.9/ChatterOps-9.9.9-mac-${process.arch === 'arm64' ? 'arm64' : 'x64'}.dmg`;
    await waitFor('the disk image handed to the browser', () => u.hooks().then((h) => h.opened.includes(dmg)));
    // Only Windows installs by itself.
    assert.equal(await u.call(() => window.chatterops.updates.install()), false);

    // GitHub out of reach: the version on offer stays on offer.
    website.down = true;
    const offline = await u.call(() => window.chatterops.updates.check());
    website.down = false;
    assert.deepEqual([offline.state, offline.version, offline.error], ['available', '9.9.9', null]);

    // A draft or a test version is never offered: back to up to date.
    website.release = { ...githubRelease('10.0.0'), prerelease: true };
    const pre = await u.call(() => window.chatterops.updates.check());
    assert.deepEqual([pre.state, pre.version, pre.error], ['idle', null, null]);
    assert.equal((await u.hooks()).tray.update, null);
    await u.close();
    const updatesLog = fs.readFileSync(path.join(tmp, 'updates', 'logs', 'main.log'), 'utf8');
    assert.match(updatesLog, /Updates: version 9\.9\.9 is out/);
    assert.doesNotMatch(updatesLog, /Unexpected error/, 'no unexpected errors in the log');
  });
  console.log('\nAll good.');
} catch (err) {
  console.error('\nFAILED:', err);
  for (const name of ['first', 'second']) {
    const file = path.join(tmp, name, 'logs', 'main.log');
    if (fs.existsSync(file)) console.error(`\n--- ${name}'s log (end) ---\n${fs.readFileSync(file, 'utf8').split('\n').slice(-40).join('\n')}`);
  }
  process.exitCode = 1;
} finally {
  for (const app of running) await app.close().catch(() => {});
  website.server?.close();
  if (!process.exitCode) fs.rmSync(tmp, { recursive: true, force: true });
}
