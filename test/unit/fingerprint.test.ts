// The screen-change number's pixel math (docs/API.md, "The screen-change number").
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  ChangeTracker,
  changeRatio,
  grayRegion,
  isBlack,
  luminance,
  sideBySide,
  windowCrop,
  windowKey,
  type Bitmap,
} from '../../src/main/monitor/fingerprint';
import { FINGERPRINT } from '../../src/shared/constants';

/** A BGRA bitmap filled by a function of (x, y) → [r, g, b]. */
function bitmap(width: number, height: number, color: (x: number, y: number) => [number, number, number]): Bitmap {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b] = color(x, y);
      const i = (y * width + x) * 4;
      data[i] = b;
      data[i + 1] = g;
      data[i + 2] = r;
      data[i + 3] = 255;
    }
  }
  return { data, width, height };
}

describe('luminance', () => {
  it('weighs red, green and blue as 0.299 / 0.587 / 0.114', () => {
    assert.equal(Math.round(luminance(255, 255, 255)), 255);
    assert.equal(Math.round(luminance(255, 0, 0)), 76);
    assert.equal(Math.round(luminance(0, 255, 0)), 150);
    assert.equal(Math.round(luminance(0, 0, 255)), 29);
  });
});

describe('grayRegion', () => {
  it('reads BGRA (blue byte first)', () => {
    const red = bitmap(4, 4, () => [255, 0, 0]);
    assert.deepEqual([...grayRegion(red, { x: 0, y: 0, width: 4, height: 4 }, 1, 1)], [76]);
  });
  it('averages areas down to the fingerprint size', () => {
    // Left half white, right half black: 64 × 36 keeps the edge exactly in the middle.
    const half = bitmap(320, 180, (x) => (x < 160 ? [255, 255, 255] : [0, 0, 0]));
    const fp = grayRegion(half, { x: 0, y: 0, width: 320, height: 180 }, 64, 36);
    assert.equal(fp.length, 64 * 36);
    assert.equal(fp[0], 255);
    assert.equal(fp[31], 255);
    assert.equal(fp[32], 0);
    assert.equal(fp[63], 0);
  });
  it('weighs partly covered pixels by their share (3 source pixels into 2)', () => {
    const bmp = bitmap(3, 1, (x) => (x === 1 ? [255, 255, 255] : [0, 0, 0]));
    // Each output pixel covers 1.5 source pixels: the white middle one counts half for each.
    assert.deepEqual([...grayRegion(bmp, { x: 0, y: 0, width: 3, height: 1 }, 2, 1)], [85, 85]);
  });
  it('enlarges a region smaller than the fingerprint', () => {
    const bmp = bitmap(2, 2, (x, y) => (x === y ? [255, 255, 255] : [0, 0, 0]));
    const fp = grayRegion(bmp, { x: 0, y: 0, width: 2, height: 2 }, 4, 4);
    assert.deepEqual([...fp.subarray(0, 4)], [255, 255, 0, 0]);
  });
  it('clamps a region partly outside the bitmap', () => {
    const bmp = bitmap(10, 10, () => [200, 200, 200]);
    const fp = grayRegion(bmp, { x: -5, y: -5, width: 10, height: 10 }, 2, 2);
    assert.deepEqual([...fp], [200, 200, 200, 200]);
    assert.ok(grayRegion(bmp, { x: 20, y: 20, width: 5, height: 5 }, 2, 2).every((v) => v === 0));
  });
});

describe('sideBySide', () => {
  it('gives each display columns by its width, filling 64', () => {
    const wide = bitmap(320, 180, () => [255, 255, 255]);
    const narrow = bitmap(180, 320, () => [0, 0, 0]);
    const fp = sideBySide([wide, narrow]);
    assert.equal(fp.length, FINGERPRINT.width * FINGERPRINT.height);
    // 16:9 next to 9:16 at the same height: about 76 % of the columns for the wide one.
    const row = [...fp.subarray(0, 64)];
    const white = row.filter((v) => v === 255).length;
    assert.ok(white >= 47 && white <= 51, `white columns: ${white}`);
    assert.equal(white + row.filter((v) => v === 0).length, 64);
  });
  it('one display fills it all; none gives zeros', () => {
    const one = sideBySide([bitmap(16, 9, () => [255, 255, 255])]);
    assert.ok(one.every((v) => v === 255));
    assert.ok(sideBySide([]).every((v) => v === 0));
  });
});

describe('windowCrop', () => {
  const displays = [
    { bounds: { x: 0, y: 0, width: 1920, height: 1080 }, thumb: { width: 320, height: 180 } },
    { bounds: { x: 1920, y: 0, width: 1280, height: 1024 }, thumb: { width: 320, height: 256 } },
  ];
  it('cuts the window from the display holding most of it, in thumbnail pixels', () => {
    assert.deepEqual(windowCrop({ x: 960, y: 540, width: 960, height: 540 }, displays), {
      index: 0,
      region: { x: 160, y: 90, width: 160, height: 90 },
    });
    // Mostly on the second display: only its part there counts.
    assert.deepEqual(windowCrop({ x: 1820, y: 0, width: 1380, height: 1024 }, displays), {
      index: 1,
      region: { x: 0, y: 0, width: 320, height: 256 },
    });
  });
  it('rounds outward', () => {
    const crop = windowCrop({ x: 1, y: 1, width: 100, height: 100 }, displays);
    assert.deepEqual(crop?.region, { x: 0, y: 0, width: 17, height: 17 });
  });
  it('gives null for a tiny window or one on no display', () => {
    assert.equal(windowCrop({ x: 10, y: 10, width: 30, height: 20 }, displays), null);
    assert.equal(windowCrop({ x: 5000, y: 5000, width: 800, height: 600 }, displays), null);
  });
});

describe('changeRatio', () => {
  it('counts pixels that moved by more than the threshold', () => {
    const a = new Uint8Array([0, 0, 0, 0]);
    assert.equal(changeRatio(a, new Uint8Array([18, 0, 0, 0])), 0);
    assert.equal(changeRatio(a, new Uint8Array([19, 0, 0, 0])), 0.25);
    assert.equal(changeRatio(a, new Uint8Array([255, 255, 255, 255])), 1);
  });
  it('gives null for fingerprints that can’t be compared', () => {
    assert.equal(changeRatio(new Uint8Array(4), new Uint8Array(5)), null);
    assert.equal(changeRatio(new Uint8Array(0), new Uint8Array(0)), null);
  });
});

describe('ChangeTracker', () => {
  const fp = (v: number) => new Uint8Array(10).fill(v);

  it('starts fresh for a new window, then compares with the oldest of the last 75 s', () => {
    const t = new ChangeTracker();
    assert.equal(t.measure('w1', fp(0), 0), null);
    assert.equal(t.measure('w1', fp(0), 15_000), 0);
    assert.equal(t.measure('w1', fp(100), 30_000), 1);
    // Still compared with the first (0 s) until it's older than 75 s.
    assert.equal(t.measure('w1', fp(100), 75_000), 1);
    // Now the oldest kept is the one at 15 s (value 0)…
    assert.equal(t.measure('w1', fp(100), 90_000), 1);
    // …then 30 s (value 100): no change since.
    assert.equal(t.measure('w1', fp(100), 105_000), 0);
  });

  it('a different window, a moved one or a long gap starts afresh', () => {
    const t = new ChangeTracker();
    t.measure(windowKey('1', { x: 0, y: 0, width: 800, height: 600 }, 'L'), fp(0), 0);
    assert.equal(t.measure(windowKey('1', { x: 0, y: 0, width: 800, height: 600 }, 'L'), fp(50), 15_000), 1);
    assert.equal(t.measure(windowKey('1', { x: 10, y: 0, width: 800, height: 600 }, 'L'), fp(50), 30_000), null);
    assert.equal(t.measure(windowKey('2', { x: 10, y: 0, width: 800, height: 600 }, 'L'), fp(50), 45_000), null);
    assert.equal(t.measure(windowKey('2', { x: 10, y: 0, width: 800, height: 600 }, 'L2'), fp(50), 60_000), null);
    // Same window, but nothing kept from the last 75 s (the screen was locked).
    assert.equal(t.measure(windowKey('2', { x: 10, y: 0, width: 800, height: 600 }, 'L2'), fp(50), 300_000), null);
    assert.equal(t.measure(windowKey('2', { x: 10, y: 0, width: 800, height: 600 }, 'L2'), fp(50), 315_000), 0);
  });

  it('a real-looking chat: typing a line changes a little, a new message more', () => {
    const chat = (lines: number, typed: number) =>
      bitmap(320, 180, (x, y) => {
        // Messages: dark bars on white, one every 20 px; the typing box at the bottom with `typed` px of text.
        if (y >= 160 && y < 172 && x >= 20 && x < 20 + typed) return [30, 30, 30];
        if (y < lines * 20 && y % 20 < 10 && x >= 20 && x < 220) return [40, 40, 40];
        return [255, 255, 255];
      });
    const area = { x: 0, y: 0, width: 320, height: 180 };
    const t = new ChangeTracker();
    t.measure('chat', grayRegion(chat(3, 0), area, 64, 36), 0);
    const typing = t.measure('chat', grayRegion(chat(3, 120), area, 64, 36), 15_000);
    assert.ok(typing !== null && typing >= 0.003, `typing: ${typing}`);
    const t2 = new ChangeTracker();
    t2.measure('chat', grayRegion(chat(3, 0), area, 64, 36), 0);
    const message = t2.measure('chat', grayRegion(chat(5, 0), area, 64, 36), 15_000);
    assert.ok(message !== null && message > (typing ?? 0), `message: ${message}`);
    const t3 = new ChangeTracker();
    t3.measure('chat', grayRegion(chat(3, 0), area, 64, 36), 0);
    assert.equal(t3.measure('chat', grayRegion(chat(3, 0), area, 64, 36), 15_000), 0, 'nothing moved');
  });
});

describe('isBlack', () => {
  it('spots an all-black capture', () => {
    assert.ok(isBlack(new Uint8Array(64).fill(3)));
    assert.ok(!isBlack(new Uint8Array(64).fill(3).fill(200, 10, 11)));
    assert.ok(isBlack(new Uint8Array(0)));
  });
});
