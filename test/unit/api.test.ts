// Talking to the website (api.ts) and who is signed in (session.ts), against a small local server.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { ApiClient, WORDS } from '../../src/main/api';
import { ConfigStore, type SecretBox } from '../../src/main/config';
import { serverKey } from '../../src/main/server';
import { Session } from '../../src/main/session';
import type { SessionInfo } from '../../src/shared/bridge';

interface Seen {
  method: string;
  url: string;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
}

type Handler = (req: Seen, res: http.ServerResponse) => void;

/** A local server: each test sets `handler`; everything asked is kept in `seen`. */
function server() {
  const s = {
    url: '',
    seen: [] as Seen[],
    handler: ((_req, res) => res.end()) as Handler,
    http: http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        const seen = { method: req.method ?? '', url: req.url ?? '', headers: req.headers, body: Buffer.concat(chunks) };
        s.seen.push(seen);
        s.handler(seen, res);
      });
    }),
  };
  return s;
}

const json = (res: http.ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
};

const web = server();
before(
  () =>
    new Promise<void>((resolve) =>
      web.http.listen(0, '127.0.0.1', () => {
        web.url = `http://127.0.0.1:${(web.http.address() as { port: number }).port}`;
        resolve();
      }),
    ),
);
after(() => {
  web.http.closeAllConnections();
  web.http.close();
});

function client(extra: Partial<ConstructorParameters<typeof ApiClient>[0]> = {}) {
  const reached: boolean[] = [];
  const signedOut: [string, string][] = [];
  const api = new ApiClient({
    server: () => web.url,
    token: () => 'tok-1',
    deviceId: '0b6c6f2e-9d0e-4d1b-9a55-2d1f3c4b5a69',
    version: '1.2.3',
    platform: 'win32',
    onReach: (r) => reached.push(r),
    onSignedOut: (error, token) => signedOut.push([error, token]),
    ...extra,
  });
  return { api, reached, signedOut };
}

describe('ApiClient', () => {
  it('sends the token and this computer’s headers, JSON in and out', async () => {
    web.handler = (_req, res) => json(res, 200, { ok: true, n: 3 });
    const { api, reached } = client();
    const r = await api.request<{ n: number }>('POST', '/my/break', { a: 1 });
    assert.deepEqual(r, { ok: true, status: 200, data: { ok: true, n: 3 } });
    const req = web.seen.at(-1)!;
    assert.equal(req.url, '/api/chatterops/my/break');
    assert.equal(req.headers.authorization, 'Bearer tok-1');
    assert.equal(req.headers['x-chatterops-device'], '0b6c6f2e-9d0e-4d1b-9a55-2d1f3c4b5a69');
    assert.equal(req.headers['x-chatterops-version'], '1.2.3');
    assert.equal(req.headers['x-chatterops-platform'], 'win32');
    assert.equal(req.headers['content-type'], 'application/json');
    assert.equal(req.body.toString(), '{"a":1}');
    assert.deepEqual(reached, [true]);
  });

  it('no token where none belongs, and no body on a GET', async () => {
    web.handler = (_req, res) => json(res, 200, {});
    const { api } = client();
    await api.request('POST', '/login', { username: 'mia' }, { auth: false });
    assert.equal(web.seen.at(-1)!.headers.authorization, undefined);
    await api.request('GET', '/live', { ignored: true });
    assert.equal(web.seen.at(-1)!.body.length, 0);
    assert.equal(web.seen.at(-1)!.headers['content-type'], undefined);
  });

  it('the website’s own words for an error, else words for its status', async () => {
    const { api } = client();
    web.handler = (_req, res) => json(res, 409, { error: 'You’re already clocked in.', code: 'clocked_in' });
    assert.deepEqual(await api.request('POST', '/my/clock-in'), { ok: false, status: 409, error: 'You’re already clocked in.', code: 'clocked_in' });
    web.handler = (_req, res) => {
      res.writeHead(502, { 'Content-Type': 'text/html' });
      res.end('<html>Bad gateway</html>');
    };
    const r = await api.request('GET', '/live');
    assert.equal(r.ok, false);
    assert.match(!r.ok ? r.error : '', /error 502/);
    web.handler = (_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end('<html>a login page</html>');
    };
    assert.deepEqual(await api.request('GET', '/live'), { ok: false, status: 200, error: WORDS.strange, code: 'strange' });
  });

  it('a 401 tells the session (with the token it was for); a redirect is never followed', async () => {
    const { api, signedOut, reached } = client();
    web.handler = (_req, res) => json(res, 401, { error: 'This account is switched off. Ask an admin.', code: 'signed_out' });
    await api.request('GET', '/my/state');
    assert.deepEqual(signedOut, [['This account is switched off. Ask an admin.', 'tok-1']]);
    web.handler = (_req, res) => {
      res.writeHead(301, { Location: 'https://elsewhere.example/api/chatterops/my/state' });
      res.end();
    };
    const moved = await api.request('GET', '/my/state');
    assert.equal(!moved.ok && moved.code, 'moved');
    assert.equal(web.seen.filter((s) => s.url.includes('elsewhere')).length, 0);
    assert.deepEqual(reached, [true, true]);
  });

  it('no internet, a website that’s down, and one that takes too long', async () => {
    const offline = new ApiClient({ server: () => 'http://127.0.0.1:9', token: () => null, deviceId: 'd', version: '1', platform: 'linux' });
    const r = await offline.request('GET', '/ping');
    assert.deepEqual(r, { ok: false, status: 0, error: WORDS.offline, code: 'offline' });
    web.handler = () => {
      // Never answers.
    };
    const { api, reached } = client();
    const slow = await api.request('GET', '/live', undefined, { timeoutMs: 150 });
    assert.deepEqual(slow, { ok: false, status: 0, error: WORDS.timeout, code: 'timeout' });
    assert.deepEqual(reached, [false]);
    web.handler = (_req, res) => json(res, 503, { error: 'Down for a moment.' });
    await api.request('GET', '/live');
    assert.deepEqual(reached, [false, false], 'a 5xx means the website didn’t answer');
  });

  it('uploads raw bytes and reads files back', async () => {
    const { api } = client();
    web.handler = (_req, res) => json(res, 201, { id: 44 });
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 1, 2]);
    assert.deepEqual(await api.upload('/my/shots?shiftId=1', jpeg, 'image/jpeg'), { ok: true, status: 201, data: { id: 44 } });
    const up = web.seen.at(-1)!;
    assert.equal(up.method, 'PUT');
    assert.equal(up.headers['content-type'], 'image/jpeg');
    assert.deepEqual([...up.body], [...jpeg]);
    web.handler = (_req, res) => {
      res.writeHead(200, { 'Content-Type': 'image/webp' });
      res.end(Buffer.from([1, 2, 3]));
    };
    const file = await api.binary('/shots/44/thumb');
    assert.ok(file.ok);
    assert.deepEqual([...file.data], [1, 2, 3]);
    assert.equal(file.type, 'image/webp');
    web.handler = (_req, res) => json(res, 404, { error: 'That screenshot is no longer kept.', code: 'not_found' });
    assert.deepEqual(await api.binary('/shots/45'), { ok: false, status: 404, error: 'That screenshot is no longer kept.', code: 'not_found' });
  });

  it('a copy with no server: every request says so, in words, and nothing is sent', async () => {
    const api = new ApiClient({ server: () => null, token: () => 'tok', deviceId: 'd', version: '1.0.0', platform: 'win32' });
    const before = web.seen.length;
    assert.deepEqual(await api.request('GET', '/me'), { ok: false, status: 0, error: WORDS.noServer, code: 'no_server' });
    assert.deepEqual(await api.binary('/shots/1'), { ok: false, status: 0, error: WORDS.noServer, code: 'no_server' });
    assert.equal(web.seen.length, before);
  });
});

describe('Session', () => {
  const plainBox: SecretBox = {
    available: async () => false,
    encrypt: async () => Buffer.alloc(0),
    decrypt: async () => ({ text: '', stale: false }),
  };
  const me = { id: 2, username: 'mia', name: 'Mia', role: 'chatter', teamId: null, teamName: null, mustChangePassword: false, createdAt: '2026-12-01T00:00:00.000Z' };
  const settings = { inactiveMinutes: 30, shotEveryMinutes: 5 };

  function make() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'co-session-'));
    const config = new ConfigStore(path.join(dir, 'config.json'), plainBox);
    const session = new Session(config, { version: '1.0.0', platform: 'darwin', server: web.url, log: { info: () => {}, warn: () => {} } });
    const events: SessionInfo[] = [];
    session.onChange((info) => events.push(info));
    return { dir, config, session, events };
  }

  it('signs in (with this computer’s name), keeps the token, and is signed in again after a restart', async () => {
    web.handler = (req, res) => {
      if (req.url.endsWith('/login')) return json(res, 200, { token: 'tok-9', expiresAt: '2027-01-01T00:00:00.000Z', me, settings, now: new Date().toISOString() });
      return json(res, 404, { error: 'Not found.' });
    };
    const { dir, config, session, events } = make();
    const r = await session.signIn('mia', 'pw');
    assert.ok(r.ok);
    assert.equal(r.data.me?.username, 'mia');
    const login = JSON.parse(web.seen.at(-1)!.body.toString());
    assert.deepEqual([login.username, login.password], ['mia', 'pw']);
    assert.match(login.deviceName, / \(macOS\)$/);
    assert.equal(events.length, 1);
    assert.equal(session.account?.id, 2);
    assert.equal(session.userKey, `${serverKey(web.url)}#2`);
    assert.ok(!fs.readFileSync(path.join(dir, 'config.json'), 'utf8').includes(web.url), 'the address is never kept on the computer');
    const again = new Session(config, { version: '1.0.0', platform: 'darwin', server: web.url, log: { info: () => {}, warn: () => {} } });
    await again.load();
    assert.equal(again.info().signedIn, true);
    assert.equal(again.info().me?.name, 'Mia');
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('a wrong password, or an answer it doesn’t understand, signs nobody in', async () => {
    const { dir, session } = make();
    web.handler = (_req, res) => json(res, 401, { error: 'Wrong username or password.' });
    assert.deepEqual(await session.signIn('mia', 'nope'), { ok: false, status: 401, error: 'Wrong username or password.' });
    web.handler = (_req, res) => json(res, 200, { token: '', me: null });
    assert.equal((await session.signIn('mia', 'pw')).ok, false);
    assert.equal(session.info().signedIn, false);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('signed out by the website: back to sign-in with its words; signing out here: no notice', async () => {
    const { dir, session, events } = make();
    web.handler = (req, res) => {
      if (req.url.endsWith('/login')) return json(res, 200, { token: 'tok-9', expiresAt: '', me, settings, now: '' });
      return json(res, 401, { error: 'You were signed out everywhere by an admin.', code: 'signed_out' });
    };
    await session.signIn('mia', 'pw');
    await session.api.request('GET', '/my/state');
    assert.deepEqual([session.info().signedIn, session.info().notice], [false, 'You were signed out everywhere by an admin.']);
    await session.signIn('mia', 'pw');
    const before = events.length;
    const out = await session.signOut();
    assert.deepEqual([out.signedIn, out.notice], [false, null]);
    assert.ok(web.seen.at(-1)!.url.endsWith('/logout'));
    assert.equal(events.length, before + 1, 'one change, not a "signed out by the website" first');
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('refresh reads the account again; newer rules from a state are kept', async () => {
    const { dir, session, events } = make();
    web.handler = (req, res) => {
      if (req.url.endsWith('/login')) return json(res, 200, { token: 'tok-9', expiresAt: '', me, settings, now: '' });
      return json(res, 200, { me: { ...me, name: 'Mia Santos' }, settings, now: '' });
    };
    await session.signIn('mia', 'pw');
    assert.equal((await session.refresh()).me?.name, 'Mia Santos');
    const count = events.length;
    session.setSettings(settings as never);
    assert.equal(events.length, count, 'the same rules: nothing to tell');
    session.setSettings({ ...settings, shotEveryMinutes: 10 } as never);
    assert.equal(session.currentSettings?.shotEveryMinutes, 10);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('no server built in: signing in says so', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'co-session-'));
    const config = new ConfigStore(path.join(dir, 'config.json'), plainBox);
    const session = new Session(config, { version: '1.0.0', platform: 'darwin', server: null, log: { info: () => {}, warn: () => {} } });
    const r = await session.signIn('mia', 'pw');
    assert.equal(!r.ok && r.code, 'no_server');
    assert.equal(session.info().signedIn, false);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('what an earlier version kept under the server’s address goes by its key, and the address goes', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'co-session-'));
    const file = path.join(dir, 'config.json');
    fs.writeFileSync(
      file,
      JSON.stringify({
        version: 1,
        serverUrl: web.url,
        token: { kind: 'plain', value: 'tok-old', server: web.url },
        me,
        settings,
        activeShift: { server: web.url, userId: 2, shiftId: 7, clockIn: '2026-12-01T00:00:00.000Z' },
        users: { [`${web.url}#2`]: { startAtLoginDecided: true }, 'https://elsewhere.example#5': { startAtLoginDecided: true } },
      }),
    );
    const config = new ConfigStore(file, plainBox);
    config.load();
    const session = new Session(config, { version: '1.0.0', platform: 'darwin', server: web.url, log: { info: () => {}, warn: () => {} } });
    await session.load();
    assert.equal(session.info().signedIn, true, 'still signed in after the update');
    assert.equal(config.activeShift?.server, session.serverKey);
    assert.deepEqual(config.user(`${session.serverKey}#2`), { startAtLoginDecided: true });
    const kept = fs.readFileSync(file, 'utf8');
    assert.ok(!kept.includes('://'), kept);
    const queue = { from: '', to: '', retag(from: string, to: string) { this.from = from; this.to = to; return 1; } };
    session.adoptQueuedShots(queue);
    assert.deepEqual([queue.from, queue.to], [web.url, session.serverKey]);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
