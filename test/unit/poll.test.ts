// useApi's polling (src/renderer/lib/poll.ts): one round at a time, skipped while hidden, and stopped for good, above all
// when it's stopped while a request is on its way (a page that moved on must never leave a loop behind).
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import { startPolling } from '../../src/renderer/lib/poll';

/** Lets promise continuations run (setImmediate isn't mocked). */
const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

/** A request the test answers when it wants. */
function requests() {
  const pending: (() => void)[] = [];
  return {
    count: 0,
    pending,
    run() {
      this.count++;
      return new Promise<void>((resolve) => pending.push(resolve));
    },
    async answerAll() {
      while (pending.length) pending.shift()!();
      await settle();
    },
  };
}

describe('startPolling', () => {
  beforeEach(() => mock.timers.enable({ apis: ['setTimeout'] }));
  afterEach(() => mock.timers.reset());

  it('stopped while a request is on its way: that request is the last (the leak the review found)', async () => {
    // Every 100 ms, a request takes 300 ms; the page moves on 150 ms in, while the second round's request is out.
    const r = requests();
    const stop = startPolling({ every: 100, run: () => r.run() });
    mock.timers.tick(100);
    assert.equal(r.count, 1);
    stop();
    mock.timers.tick(300);
    await r.answerAll();
    mock.timers.tick(2_000);
    await settle();
    mock.timers.tick(2_000);
    assert.equal(r.count, 1, 'no round after the one that was on its way');
    assert.equal(r.pending.length, 0);
  });

  it('asks every `every` ms after the last answer, one round at a time', async () => {
    const r = requests();
    const stop = startPolling({ every: 100, run: () => r.run() });
    mock.timers.tick(99);
    assert.equal(r.count, 0, 'the first round comes after `every`');
    mock.timers.tick(1);
    assert.equal(r.count, 1);
    // Its answer takes a long time: no second request meanwhile.
    mock.timers.tick(1_000);
    assert.equal(r.count, 1);
    await r.answerAll();
    mock.timers.tick(99);
    assert.equal(r.count, 1);
    mock.timers.tick(1);
    assert.equal(r.count, 2, 'the next one `every` ms after the answer');
    await r.answerAll();
    mock.timers.tick(100);
    assert.equal(r.count, 3);
    stop();
    await r.answerAll();
    mock.timers.tick(1_000);
    assert.equal(r.count, 3);
  });

  it('skips rounds while hidden, and carries on once shown', async () => {
    const r = requests();
    let hidden = true;
    const stop = startPolling({ every: 100, run: () => r.run(), hidden: () => hidden });
    mock.timers.tick(100);
    await settle();
    mock.timers.tick(100);
    await settle();
    assert.equal(r.count, 0);
    hidden = false;
    mock.timers.tick(100);
    assert.equal(r.count, 1);
    stop();
  });

  it('a request that fails doesn’t end it', async () => {
    let count = 0;
    const stop = startPolling({
      every: 100,
      run: async () => {
        count++;
        throw new Error('offline');
      },
    });
    mock.timers.tick(100);
    await settle();
    mock.timers.tick(100);
    await settle();
    assert.equal(count, 2);
    stop();
  });

  it('stopped before its first round: never asks', async () => {
    const r = requests();
    const stop = startPolling({ every: 100, run: () => r.run() });
    stop();
    stop();
    mock.timers.tick(1_000);
    await settle();
    assert.equal(r.count, 0);
  });

  it('stopped while hidden between rounds: nothing after', async () => {
    const r = requests();
    let hidden = false;
    const stop = startPolling({ every: 100, run: () => r.run(), hidden: () => hidden });
    mock.timers.tick(100);
    await r.answerAll();
    hidden = true;
    mock.timers.tick(100);
    await settle();
    stop();
    hidden = false;
    mock.timers.tick(1_000);
    await settle();
    assert.equal(r.count, 1);
  });
});
