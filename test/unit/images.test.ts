// Screenshots in the window (co-img://shot/<id>): the address, the memory cache, and serving them with the token
// (a stand-in for the website's answer).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { BinaryResult } from '../../src/main/api';
import { parseShotUrl, ShotCache, ShotImages } from '../../src/main/images';

describe('parseShotUrl', () => {
  it('reads co-img://shot/<id> and its thumbnail', () => {
    assert.deepEqual(parseShotUrl('co-img://shot/12'), { id: 12, thumb: false });
    assert.deepEqual(parseShotUrl('co-img://shot/12/thumb'), { id: 12, thumb: true });
    assert.deepEqual(parseShotUrl('co-img://shot/12/'), { id: 12, thumb: false });
    assert.deepEqual(parseShotUrl('co-img://shot/12?again'), { id: 12, thumb: false });
    // Dot segments are resolved as in any address (it's what the page then asks for).
    assert.deepEqual(parseShotUrl('co-img://shot/1/../2'), { id: 2, thumb: false });
  });
  it('refuses anything else', () => {
    for (const url of ['co-img://shot/0', 'co-img://shot/-1', 'co-img://shot/x', 'co-img://other/12', 'https://shot/12', 'co-img://shot/12/full', 'co-img://shot/1/2', 'nope']) {
      assert.equal(parseShotUrl(url), null, url);
    }
  });
});

describe('ShotCache', () => {
  const item = (n: number) => ({ data: Buffer.alloc(n), type: 'image/jpeg' });
  it('keeps the most recently used within its size', () => {
    const cache = new ShotCache(100);
    cache.set('a', item(40));
    cache.set('b', item(40));
    assert.ok(cache.get('a'));
    cache.set('c', item(40));
    assert.equal(cache.get('b'), undefined, 'b was used least recently');
    assert.ok(cache.get('a'));
    assert.ok(cache.get('c'));
    assert.equal(cache.size, 80);
  });
  it('never keeps one bigger than everything, and replaces a key', () => {
    const cache = new ShotCache(100);
    cache.set('big', item(101));
    assert.equal(cache.size, 0);
    cache.set('a', item(10));
    cache.set('a', item(30));
    assert.equal(cache.size, 30);
    cache.clear();
    assert.equal(cache.size, 0);
  });
});

describe('ShotImages', () => {
  function setup(scope: { value: string | null }, answer: (route: string) => BinaryResult) {
    const asked: string[] = [];
    const images = new ShotImages({
      fetch: async (route) => {
        asked.push(route);
        await new Promise((r) => setTimeout(r, 5));
        return answer(route);
      },
      scope: () => scope.value,
    });
    return { images, asked };
  }
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);

  it('fetches once with the token, then answers from memory', async () => {
    const { images, asked } = setup({ value: 'https://chatterops.example.com#1' }, () => ({ ok: true, status: 200, data: jpeg, type: 'image/jpeg' }));
    const [first, second] = await Promise.all([images.respond('co-img://shot/5'), images.respond('co-img://shot/5')]);
    assert.equal(first.status, 200);
    assert.equal(first.headers.get('content-type'), 'image/jpeg');
    assert.deepEqual(Buffer.from(await first.arrayBuffer()), jpeg);
    assert.equal(second.status, 200);
    await images.respond('co-img://shot/5');
    await images.respond('co-img://shot/5/thumb');
    assert.deepEqual(asked, ['/shots/5', '/shots/5/thumb'], 'asked together: one request');
  });

  it('answers the website’s refusal, and nothing for a bad address or while signed out', async () => {
    const scope = { value: 'https://chatterops.example.com#1' as string | null };
    const { images, asked } = setup(scope, (route) =>
      route === '/shots/404' ? { ok: false, status: 404, error: 'Gone' } : { ok: false, status: 0, error: 'No internet', code: 'offline' },
    );
    assert.equal((await images.respond('co-img://shot/404')).status, 404);
    assert.equal((await images.respond('co-img://shot/7')).status, 502);
    assert.equal((await images.respond('co-img://elsewhere/7')).status, 404);
    scope.value = null;
    assert.equal((await images.respond('co-img://shot/8')).status, 401);
    assert.deepEqual(asked, ['/shots/404', '/shots/7']);
  });

  it('never shows one account’s screenshots to another', async () => {
    const scope = { value: 'https://chatterops.example.com#1' as string | null };
    const { images, asked } = setup(scope, () => ({ ok: true, status: 200, data: jpeg, type: 'image/jpeg' }));
    await images.respond('co-img://shot/5');
    scope.value = 'https://chatterops.example.com#2';
    await images.respond('co-img://shot/5');
    assert.equal(asked.length, 2);
  });
});
