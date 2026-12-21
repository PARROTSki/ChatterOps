// What waits to be sent: activity samples in memory (batches, `ago`), and screenshots on disk (order, limits, retries),
// with the uploader's decisions.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import type { ApiResult } from '../../src/shared/bridge';
import { SampleQueue } from '../../src/main/monitor/sampleQueue';
import { backoffMs, ShotQueue, type QueuedShot, type ShotMeta } from '../../src/main/monitor/shotQueue';
import { MAX_SHOT_AGE_MS, ShotUploader, shotVerdict } from '../../src/main/monitor/uploader';

const sample = (idle: number) => ({ idle, app: 'Google Chrome', title: 'Messages | Fanvue', change: 0.01 });

describe('SampleQueue', () => {
  it('batches the oldest samples of one shift, with ago measured when sending', () => {
    const q = new SampleQueue();
    q.push({ shiftId: 1, takenAt: 1_000, sample: sample(1) });
    q.push({ shiftId: 1, takenAt: 16_000, sample: sample(2) });
    const batch = q.batch(30_000);
    assert.ok(batch);
    assert.equal(batch.shiftId, 1);
    assert.deepEqual(
      batch.samples.map((s) => [s.ago, s.idle]),
      [
        [29_000, 1],
        [14_000, 2],
      ],
    );
    assert.equal(batch.samples[0].app, 'Google Chrome');
  });

  it('never mixes shifts in a request, and caps it', () => {
    const q = new SampleQueue();
    for (let i = 0; i < 5; i++) q.push({ shiftId: 1, takenAt: i, sample: sample(i) });
    q.push({ shiftId: 2, takenAt: 10, sample: sample(9) });
    const first = q.batch(100, 3);
    assert.equal(first?.samples.length, 3);
    q.ack(first!);
    const second = q.batch(100, 3);
    assert.deepEqual([second?.shiftId, second?.samples.length], [1, 2]);
    q.ack(second!);
    assert.deepEqual([q.batch(100)?.shiftId, q.length], [2, 1]);
  });

  it('acknowledging keeps samples added while the request was on its way', () => {
    const q = new SampleQueue();
    q.push({ shiftId: 1, takenAt: 0, sample: sample(0) });
    const batch = q.batch(10)!;
    q.push({ shiftId: 1, takenAt: 5, sample: sample(5) });
    q.ack(batch);
    assert.equal(q.length, 1);
    assert.equal(q.batch(10)?.samples[0].idle, 5);
  });

  it('never gives a negative ago (the clock went back)', () => {
    const q = new SampleQueue();
    q.push({ shiftId: 1, takenAt: 5_000, sample: sample(0) });
    assert.equal(q.batch(4_000)?.samples[0].ago, 0);
  });

  it('drops the oldest past its limit, a whole shift, and samples too old to send', () => {
    const q = new SampleQueue(3);
    for (let i = 0; i < 5; i++) q.push({ shiftId: i < 4 ? 1 : 2, takenAt: i * 1_000, sample: sample(i) });
    assert.equal(q.length, 3);
    assert.equal(q.dropped, 2);
    assert.equal(q.batch(10_000)?.samples[0].idle, 2);
    q.dropShift(1);
    assert.equal(q.length, 1);
    q.dropOlderThan(100_000, 50_000);
    assert.equal(q.length, 0);
    assert.equal(q.batch(0), null);
  });
});

describe('ShotQueue', () => {
  let dir: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'co-queue-'));
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  const meta = (capture: string, screen: number, takenAt: number, extra: Partial<ShotMeta> = {}): ShotMeta => ({
    capture,
    screen,
    screens: 2,
    width: 1600,
    height: 900,
    takenAt,
    shiftId: 7,
    userId: 3,
    server: 'https://chatterops.example.com',
    ...extra,
  });
  const jpeg = (size: number) => new Uint8Array(size).fill(0xab);

  it('keeps screenshots on disk, oldest first, and finds them again after a restart', () => {
    const q = new ShotQueue(dir);
    q.add(meta('b-2', 0, 2_000), jpeg(10));
    q.add(meta('a-1', 1, 1_000), jpeg(20));
    q.add(meta('a-1', 0, 1_000), jpeg(30));
    assert.deepEqual(q.all().map((s) => s.name), ['a-1-0', 'a-1-1', 'b-2-0']);
    assert.equal(q.bytes, 60);
    const again = new ShotQueue(dir);
    again.load();
    assert.deepEqual(again.all().map((s) => [s.name, s.bytes, s.shiftId, s.userId]), [
      ['a-1-0', 30, 7, 3],
      ['a-1-1', 20, 7, 3],
      ['b-2-0', 10, 7, 3],
    ]);
    assert.deepEqual([...again.read(again.all()[0])], [...jpeg(30)]);
  });

  it('cleans up half-written leftovers when loading', () => {
    const q = new ShotQueue(dir);
    q.add(meta('ok-1', 0, 1_000), jpeg(5));
    fs.writeFileSync(path.join(dir, 'lonely-0.jpg'), 'x');
    fs.writeFileSync(path.join(dir, 'broken-0.json'), '{nope');
    fs.writeFileSync(path.join(dir, 'broken-0.jpg'), 'x');
    fs.writeFileSync(path.join(dir, 'half-0.jpg.tmp'), 'x');
    fs.writeFileSync(path.join(dir, 'nojpg-0.json'), JSON.stringify(meta('nojpg', 0, 1)));
    const again = new ShotQueue(dir);
    again.load();
    assert.deepEqual(again.all().map((s) => s.name), ['ok-1-0']);
    assert.deepEqual(fs.readdirSync(dir).sort(), ['ok-1-0.jpg', 'ok-1-0.json']);
  });

  it('drops the oldest past its count or size limits', () => {
    const q = new ShotQueue(dir, { count: 3, bytes: 1_000 });
    for (let i = 0; i < 5; i++) q.add(meta(`c-${i}`, 0, i * 1_000), jpeg(100));
    assert.deepEqual(q.all().map((s) => s.capture), ['c-2', 'c-3', 'c-4']);
    // 900 more bytes: the oldest go until the rest fit in 1000.
    q.add(meta('big', 0, 9_000), jpeg(900));
    assert.deepEqual(q.all().map((s) => s.capture), ['c-4', 'big']);
    assert.equal(q.bytes, 1_000);
    assert.equal(fs.readdirSync(dir).length, 4);
    // One bigger than everything allowed is still kept, on its own (better than losing the newest).
    q.add(meta('huge', 0, 10_000), jpeg(1_500));
    assert.deepEqual(q.all().map((s) => s.capture), ['huge']);
  });

  it('remembers failed tries and when to try again, also across a restart', () => {
    const q = new ShotQueue(dir);
    const item = q.add(meta('t-1', 0, 1_000), jpeg(5))!;
    assert.equal(q.next(0), item);
    q.markFailed(item, 10_000, backoffMs(1), 'No internet');
    assert.equal(q.next(12_000), null, 'waits 5 s');
    assert.equal(q.next(15_000)?.name, 't-1-0');
    assert.equal(q.next(12_000, true)?.name, 't-1-0', 'unless told to ignore the wait');
    assert.equal(q.soonest(), 15_000);
    const again = new ShotQueue(dir);
    again.load();
    assert.deepEqual([again.all()[0].attempts, again.all()[0].nextTryAt, again.all()[0].lastError], [1, 15_000, 'No internet']);
    again.remove(again.all()[0]);
    assert.equal(again.count, 0);
    assert.equal(again.soonest(), null);
    assert.deepEqual(fs.readdirSync(dir), []);
  });

  it('refuses a capture id the website wouldn’t take', () => {
    const q = new ShotQueue(dir);
    assert.throws(() => q.add(meta('../escape', 0, 1), jpeg(1)));
    assert.throws(() => q.add(meta('x'.repeat(41), 0, 1), jpeg(1)));
  });
});

describe('backoffMs', () => {
  it('waits 5 s, doubling, at most 5 minutes', () => {
    assert.deepEqual([1, 2, 3, 4, 7, 20].map(backoffMs), [5_000, 10_000, 20_000, 40_000, 300_000, 300_000]);
  });
});

describe('shotVerdict', () => {
  const fail = (status: number, code?: string): ApiResult<unknown> => ({ ok: false, status, error: 'x', code });
  it('keeps trying what may pass, drops what never will', () => {
    assert.equal(shotVerdict({ ok: true, status: 201, data: { id: 1 } }), 'done');
    for (const r of [fail(0, 'offline'), fail(0, 'timeout'), fail(429, 'too_many'), fail(507, 'disk_full'), fail(502), fail(503)]) {
      assert.equal(shotVerdict(r), 'retry', `${r.ok ? '' : r.status}`);
    }
    // shots_off: the Head Admin switched screenshots off (an app from before the switch still sends them).
    for (const r of [fail(409, 'shift_closed'), fail(409, 'other_device'), fail(409, 'shots_off'), fail(413, 'too_big'), fail(415, 'not_jpeg'), fail(404), fail(400), fail(403, 'forbidden')]) {
      assert.equal(shotVerdict(r), 'drop', `${r.ok ? '' : r.status}`);
    }
    assert.equal(shotVerdict(fail(401, 'signed_out')), 'stop');
    assert.equal(shotVerdict(fail(403, 'password_change')), 'retry');
  });
});

describe('ShotUploader', () => {
  let dir: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'co-upload-'));
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  const owner = { userId: 3, server: 'https://chatterops.example.com' };
  const meta = (capture: string, takenAt: number, extra: Partial<ShotMeta> = {}): ShotMeta => ({
    capture,
    screen: 0,
    screens: 1,
    width: 10,
    height: 10,
    takenAt,
    shiftId: 7,
    ...owner,
    ...extra,
  });

  function setup(answers: ApiResult<unknown>[], now = { t: 100_000 }) {
    const queue = new ShotQueue(dir);
    const sent: { name: string; ago: number; bytes: number }[] = [];
    const uploader = new ShotUploader({
      queue,
      owner: () => owner,
      now: () => now.t,
      upload: async (item: QueuedShot, data: Buffer, ago: number) => {
        sent.push({ name: item.name, ago, bytes: data.length });
        return answers.shift() ?? { ok: true, status: 201, data: { id: 1 } };
      },
    });
    return { queue, uploader, sent, now };
  }

  it('uploads oldest first, one at a time, with ago, and deletes what was taken', async () => {
    const { queue, uploader, sent } = setup([]);
    queue.add(meta('b', 90_000), new Uint8Array(4));
    queue.add(meta('a', 80_000), new Uint8Array(3));
    await uploader.run();
    uploader.stop();
    assert.deepEqual(sent, [
      { name: 'a-0', ago: 20_000, bytes: 3 },
      { name: 'b-0', ago: 10_000, bytes: 4 },
    ]);
    assert.equal(queue.count, 0);
  });

  it('waits after a failure that may pass, then tries the same one again', async () => {
    const { queue, uploader, sent, now } = setup([{ ok: false, status: 0, error: 'No internet', code: 'offline' }]);
    queue.add(meta('a', 90_000), new Uint8Array(3));
    await uploader.run();
    assert.equal(sent.length, 1);
    assert.equal(queue.count, 1);
    assert.equal(queue.all()[0].attempts, 1);
    assert.ok(uploader.waiting);
    await uploader.run();
    assert.equal(sent.length, 1, 'not before the wait is over');
    now.t += 5_000;
    await uploader.run();
    uploader.stop();
    assert.equal(sent.length, 2);
    assert.equal(queue.count, 0);
  });

  it('drops what the website refuses for good, and carries on with the next', async () => {
    const { queue, uploader, sent } = setup([{ ok: false, status: 409, error: 'Outside the shift', code: 'shift_closed' }]);
    queue.add(meta('a', 90_000), new Uint8Array(3));
    queue.add(meta('b', 91_000), new Uint8Array(3));
    await uploader.run();
    uploader.stop();
    assert.equal(sent.length, 2);
    assert.equal(queue.count, 0);
  });

  it('never sends another account’s screenshots, nor ones too old for the website', async () => {
    const { queue, uploader, sent, now } = setup([]);
    queue.add(meta('someone-else', 90_000, { userId: 99 }), new Uint8Array(3));
    queue.add(meta('other-website', 90_000, { server: 'https://elsewhere.example' }), new Uint8Array(3));
    queue.add(meta('old', now.t - MAX_SHOT_AGE_MS - 1), new Uint8Array(3));
    queue.add(meta('fine', 95_000), new Uint8Array(3));
    await uploader.run();
    uploader.stop();
    assert.deepEqual(sent.map((s) => s.name), ['fine-0']);
    assert.equal(queue.count, 0);
  });

  it('stops while signed out (401) and keeps the screenshot', async () => {
    const { queue, uploader, sent } = setup([{ ok: false, status: 401, error: 'Signed out', code: 'signed_out' }]);
    queue.add(meta('a', 90_000), new Uint8Array(3));
    await uploader.run();
    uploader.stop();
    assert.equal(sent.length, 1);
    assert.equal(queue.count, 1);
    assert.equal(queue.all()[0].attempts, 0, 'not counted as a failed try');
  });

  it('kick(true) tries again at once after the website comes back', async () => {
    const { queue, uploader, sent } = setup([{ ok: false, status: 503, error: 'Down' }]);
    queue.add(meta('a', 90_000), new Uint8Array(3));
    await uploader.run();
    assert.equal(queue.count, 1);
    uploader.kick(true);
    await new Promise((r) => setTimeout(r, 20));
    await uploader.run();
    uploader.stop();
    assert.equal(sent.length, 2);
    assert.equal(queue.count, 0);
  });
});
