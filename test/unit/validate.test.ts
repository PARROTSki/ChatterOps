// Everything the window sends the main process is checked (src/main/validate.ts).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  checkAlertId,
  checkApiCall,
  checkApiPath,
  checkBreakKind,
  checkCopyText,
  checkExternalUrl,
  checkNothing,
  checkPrefsPatch,
  checkSignIn,
  isAppPage,
  isLocalHost,
  MAX_BODY_BYTES,
  normalizeServerUrl,
} from '../../src/main/validate';

const ok = <T>(r: { ok: true; value: T } | { ok: false; error: string }): T => {
  assert.ok(r.ok, r.ok ? '' : r.error);
  return r.value;
};

describe('checkApiPath', () => {
  it('takes the website’s routes, with a query', () => {
    for (const p of ['/live', '/users/12/sign-out', '/violations?status=open&before=40&limit=50', '/apps?days=7', '/shifts?from=2026-12-01&to=2026-12-11', '/x?q=Mi%C3%A1+S']) {
      assert.equal(ok(checkApiPath(p)), p);
    }
  });
  it('refuses anything that could leave the API: other websites, dots, doubled slashes, encoded paths', () => {
    for (const p of [
      '',
      'live',
      'https://evil.example/x',
      '//evil.example/x',
      '/a//b',
      '/../etc/passwd',
      '/users/../login',
      '/./live',
      '/%2e%2e/x',
      '/live\\..\\x',
      '/a b',
      '/live#x',
      '/live?x=1#y',
      '/live?x=<script>',
      `/${'a'.repeat(3000)}`,
      42,
      null,
    ]) {
      assert.equal(checkApiPath(p).ok, false, String(p));
    }
  });
  it('keeps signing in and out to the main process (they hold the token)', () => {
    for (const p of ['/login', '/logout', '/LOGIN', '/login/', '/logout?x=1']) assert.equal(checkApiPath(p).ok, false, p);
    assert.equal(checkApiPath('/login-help').ok, true);
  });
});

describe('checkApiCall', () => {
  it('takes the five methods and a JSON body (a copy)', () => {
    const body = { name: 'Mia', team: { id: 1 } };
    const v = ok(checkApiCall('PATCH', '/users/2', body));
    assert.deepEqual(v, { method: 'PATCH', path: '/users/2', body });
    assert.notEqual(v.body, body);
    assert.deepEqual(ok(checkApiCall('GET', '/live', undefined)), { method: 'GET', path: '/live', body: undefined });
    assert.deepEqual(ok(checkApiCall('DELETE', '/teams/3', null)).body, undefined);
  });
  it('refuses other methods, a GET with a body, and bodies too big or not JSON', () => {
    assert.equal(checkApiCall('TRACE', '/live', undefined).ok, false);
    assert.equal(checkApiCall('get', '/live', undefined).ok, false);
    assert.equal(checkApiCall('GET', '/live', { a: 1 }).ok, false);
    assert.equal(checkApiCall('POST', '/teams', { name: 'x'.repeat(MAX_BODY_BYTES) }).ok, false);
    const loop: Record<string, unknown> = {};
    loop.self = loop;
    assert.equal(checkApiCall('POST', '/teams', loop).ok, false);
    assert.equal(checkApiCall('POST', '/teams', () => 1).ok, false);
  });
});

describe('checkSignIn', () => {
  it('trims the username, keeps the password as typed', () => {
    assert.deepEqual(ok(checkSignIn({ username: '  mia ', password: ' secret ' })), { username: 'mia', password: ' secret ' });
  });
  it('says what’s missing or wrong in words', () => {
    assert.equal((checkSignIn(null) as { error: string }).error, 'Type your username and password.');
    assert.equal((checkSignIn({ username: ' ', password: 'x' }) as { error: string }).error, 'Type your username.');
    assert.equal((checkSignIn({ username: 'mia', password: '' }) as { error: string }).error, 'Type your password.');
    assert.equal(checkSignIn({ username: 'm'.repeat(65), password: 'x' }).ok, false);
    assert.equal(checkSignIn({ username: 'mia', password: 'p'.repeat(201) }).ok, false);
  });
});

describe('the website’s address', () => {
  it('reads it as people type it', () => {
    assert.equal(ok(normalizeServerUrl('chatterops.example.com')), 'https://chatterops.example.com');
    assert.equal(ok(normalizeServerUrl(' https://chatterops.example.com/ ')), 'https://chatterops.example.com');
    assert.equal(ok(normalizeServerUrl('HTTPS://ChatterOps.Example.COM')), 'https://chatterops.example.com');
    assert.equal(ok(normalizeServerUrl('https://example.com/chatterops/')), 'https://example.com/chatterops');
    assert.equal(ok(normalizeServerUrl('http://localhost:5190')), 'http://localhost:5190');
    assert.equal(ok(normalizeServerUrl('http://192.168.1.20:5190')), 'http://192.168.1.20:5190');
  });
  it('wants https, except on this computer or a private network', () => {
    for (const bad of ['', '   ', 'http://chatterops.example.com', 'ftp://x.org', 'https://user:pw@x.org', 'https://x.org/?a=1', 'https://x.org/#a', 'not a url at all', 42]) {
      assert.equal(normalizeServerUrl(bad).ok, false, String(bad));
    }
  });
  it('knows private addresses', () => {
    for (const h of ['localhost', '127.0.0.1', '10.1.2.3', '192.168.0.9', '172.16.0.1', '172.31.255.1', '[::1]', 'app.localhost']) assert.ok(isLocalHost(h), h);
    for (const h of ['172.32.0.1', '8.8.8.8', 'example.org', '192.169.0.1']) assert.ok(!isLocalHost(h), h);
  });
});

describe('preferences, alerts, breaks, links, copying', () => {
  it('prefs: only known switches with the right kind of value', () => {
    assert.deepEqual(ok(checkPrefsPatch({ theme: 'dark', notifications: false })), { theme: 'dark', notifications: false });
    for (const bad of [null, [], 'dark', { theme: 'purple' }, { openAtLogin: 'yes' }, { admin: true }]) assert.equal(checkPrefsPatch(bad).ok, false);
  });
  it('alert ids are whole numbers', () => {
    assert.equal(ok(checkAlertId(0)), 0);
    assert.equal(ok(checkAlertId(4012)), 4012);
    for (const bad of [-1, 1.5, '3', NaN, 2 ** 53]) assert.equal(checkAlertId(bad).ok, false, String(bad));
  });
  it('a break is the long one or a short one', () => {
    for (const kind of ['long', 'short']) assert.equal(ok(checkBreakKind(kind)), kind);
    for (const bad of [undefined, null, '', 'Long', 'lunch', 20, ['long']]) assert.equal(checkBreakKind(bad).ok, false, String(bad));
  });
  it('only web addresses open in the browser', () => {
    assert.equal(ok(checkExternalUrl('https://chatterops.example.com/help')), 'https://chatterops.example.com/help');
    for (const bad of ['file:///etc/passwd', 'javascript:alert(1)', 'x-apple.systempreferences:x', 'https://a:b@x.org', 'nope', 7]) {
      assert.equal(checkExternalUrl(bad).ok, false, String(bad));
    }
  });
  it('copying: text, not too much', () => {
    assert.equal(ok(checkCopyText('mia / Temp-Pass-42')), 'mia / Temp-Pass-42');
    assert.equal(checkCopyText(12).ok, false);
    assert.equal(checkCopyText('x'.repeat(100_001)).ok, false);
  });
  it('program updates take nothing', () => {
    assert.equal(checkNothing([]).ok, true);
    assert.equal(checkNothing([undefined]).ok, true);
    for (const bad of [[1], ['https://evil.example/x.exe'], [{ silent: false }], [undefined, null]]) assert.equal(checkNothing(bad).ok, false, JSON.stringify(bad));
  });
});

describe('isAppPage', () => {
  const page = 'file:///C:/Users/Mia/AppData/Local/Programs/ChatterOps/resources/app.asar/dist/renderer/index.html';
  it('is the built page, any route, any case of the drive letter', () => {
    assert.ok(isAppPage(page, page, null));
    assert.ok(isAppPage(`${page}#/violations/12`, page, null));
    assert.ok(isAppPage(page.replace('C:', 'c:'), page, null));
    assert.ok(isAppPage(page.replace('Programs', 'Program%73'), page, null));
  });
  it('is not another file, another website or nothing', () => {
    assert.ok(!isAppPage(page.replace('index.html', 'other.html'), page, null));
    assert.ok(!isAppPage('https://chatterops.example.com/', page, null));
    assert.ok(!isAppPage(undefined, page, null));
    assert.ok(!isAppPage('', page, null));
  });
  it('in development, the dev server too', () => {
    assert.ok(isAppPage('http://localhost:5173/#/live', page, 'http://localhost:5173/'));
    assert.ok(!isAppPage('http://localhost:5174/', page, 'http://localhost:5173/'));
  });
});
