// The built-in server: scrambled by the build, read back by the program, and never kept on the computer as an address.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
// @ts-expect-error plain JavaScript (the build's own scripts)
import { SERVER, serverFromEnv } from '../../scripts/build.mjs';
// @ts-expect-error plain JavaScript (the build's own scripts)
import { scramble } from '../../scripts/scramble.mjs';
import { ShotQueue } from '../../src/main/monitor/shotQueue';
import { builtInServer, serverKey, unscramble } from '../../src/main/server';
import { normalizeServerUrl } from '../../src/main/validate';

describe('the built-in server', () => {
  it('the build scrambles it and the program reads it back; it isn’t plain text', () => {
    for (const url of ['https://chatterops.example.com', 'https://example.org/sub/path', 'http://localhost:5190', 'https://ünïcode.example/é']) {
      const s = scramble(url) as string;
      assert.equal(unscramble(s), url);
      assert.ok(!s.includes('example') && !s.includes('chatterops') && !s.includes('localhost'), s);
    }
  });

  it('the one every build has is a proper https address; the source run as it is has none', () => {
    const url = unscramble(SERVER);
    assert.ok(url.startsWith('https://'));
    assert.deepEqual(normalizeServerUrl(url), { ok: true, value: url });
    assert.equal(builtInServer(), null);
  });

  it('the build takes only a proper address', () => {
    assert.equal(serverFromEnv(''), null);
    assert.equal(serverFromEnv('none'), null);
    assert.equal(serverFromEnv(' https://chatterops.example.com/ '), 'https://chatterops.example.com');
    assert.equal(serverFromEnv('http://localhost:5190'), 'http://localhost:5190');
    for (const bad of ['http://chatterops.example.com', 'chatterops.example.com', 'https://u:p@example.com', 'https://example.com/?a=1']) {
      assert.throws(() => serverFromEnv(bad), /CHATTEROPS_SERVER/, bad);
    }
  });

  it('its key: the same for the same address, different for another, never the address', () => {
    const a = serverKey('https://chatterops.example.com');
    assert.equal(a, serverKey('https://chatterops.example.com'));
    assert.notEqual(a, serverKey('https://other.example.com'));
    assert.match(a, /^s-[0-9a-f]{16}$/);
  });

  it('screenshots queued under an earlier version’s address go by the key, on disk too', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'co-retag-'));
    const queue = new ShotQueue(dir);
    queue.load();
    const meta = { capture: 'c1', screen: 0, screens: 1, width: 10, height: 10, takenAt: Date.now(), shiftId: 3, userId: 2 };
    queue.add({ ...meta, server: 'https://chatterops.example.com' }, new Uint8Array([0xff, 0xd8, 0xff, 1]));
    queue.add({ ...meta, capture: 'c2', server: 's-other' }, new Uint8Array([0xff, 0xd8, 0xff, 2]));
    assert.equal(queue.retag('https://chatterops.example.com', 's-abc'), 1);
    const again = new ShotQueue(dir);
    again.load();
    assert.deepEqual(
      [again.next(Date.now(), true)?.server, again.count],
      ['s-abc', 2],
    );
    for (const f of fs.readdirSync(dir)) if (f.endsWith('.json')) assert.ok(!fs.readFileSync(path.join(dir, f), 'utf8').includes('://'));
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
