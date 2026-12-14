// The displays as screenshots number them, which capture source is which display, and the screenshots' sizes.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { layoutKey, matchSources, orderDisplays, physicalSize, shotBox, shotWidth, type DisplayInfo } from '../../src/main/monitor/displays';

const laptop: DisplayInfo = { id: 1, bounds: { x: 0, y: 0, width: 1440, height: 900 }, scaleFactor: 2 };
const left: DisplayInfo = { id: 7, bounds: { x: -1920, y: 0, width: 1920, height: 1080 }, scaleFactor: 1 };
const above: DisplayInfo = { id: 3, bounds: { x: 0, y: -1080, width: 1920, height: 1080 }, scaleFactor: 1.25 };
const portrait: DisplayInfo = { id: 9, bounds: { x: 1440, y: 0, width: 1080, height: 1920 }, scaleFactor: 1 };

describe('orderDisplays', () => {
  it('puts the main display first, then the others left to right, top to bottom', () => {
    assert.deepEqual(orderDisplays([portrait, above, laptop, left], 1).map((d) => d.id), [1, 7, 3, 9]);
    assert.deepEqual(orderDisplays([laptop, left], 7).map((d) => d.id), [7, 1]);
  });
  it('keeps one display as it is, and doesn’t change the list it was given', () => {
    const list = [portrait, laptop];
    assert.deepEqual(orderDisplays([laptop], 1), [laptop]);
    orderDisplays(list, 1);
    assert.deepEqual(list, [portrait, laptop]);
  });
});

describe('layoutKey', () => {
  it('changes when a display is added, moved, resized or rescaled', () => {
    const base = layoutKey([laptop, left]);
    assert.equal(layoutKey([laptop, left]), base);
    assert.notEqual(layoutKey([laptop]), base);
    assert.notEqual(layoutKey([laptop, { ...left, bounds: { ...left.bounds, x: 1440 } }]), base);
    assert.notEqual(layoutKey([{ ...laptop, scaleFactor: 1 }, left]), base);
  });
});

describe('matchSources', () => {
  it('matches each display to its source by display_id', () => {
    const sources = [{ display_id: '9' }, { display_id: '1' }, { display_id: '7' }];
    assert.deepEqual(matchSources(sources, [{ id: 1 }, { id: 7 }, { id: 9 }]), [1, 2, 0]);
  });
  it('gives sources without an id (Linux) to the displays left over, in order', () => {
    assert.deepEqual(matchSources([{ display_id: '' }, { display_id: '' }], [{ id: 1 }, { id: 7 }]), [0, 1]);
    assert.deepEqual(matchSources([{ display_id: '' }, { display_id: '7' }], [{ id: 1 }, { id: 7 }]), [0, 1]);
  });
  it('gives -1 to a display with no source, and never one source to two displays', () => {
    assert.deepEqual(matchSources([{ display_id: '1' }], [{ id: 1 }, { id: 7 }]), [0, -1]);
    assert.deepEqual(matchSources([], [{ id: 1 }]), [-1]);
    assert.deepEqual(matchSources([{ display_id: '1' }, { display_id: '1' }], [{ id: 1 }, { id: 2 }]), [0, -1]);
  });
  it('a source naming a display that isn’t there stands in for one that has none', () => {
    assert.deepEqual(matchSources([{ display_id: '55' }], [{ id: 1 }]), [0]);
  });
});

describe('screenshot sizes', () => {
  it('real pixels, at most 1600 wide', () => {
    assert.deepEqual(physicalSize(laptop), { width: 2880, height: 1800 });
    assert.equal(shotWidth(laptop), 1600);
    assert.equal(shotWidth(portrait), 1080);
    assert.equal(shotWidth({ ...portrait, scaleFactor: 0 }), 1);
    assert.equal(shotWidth(above, 1000), 1000);
  });
  it('one box for every display, so none comes out narrower than its own width', () => {
    assert.deepEqual(shotBox([laptop]), { width: 1600, height: 1000 });
    // The portrait display needs the box tall enough to be 1080 wide at its shape.
    assert.deepEqual(shotBox([laptop, portrait]), { width: 1600, height: 1920 });
    assert.deepEqual(shotBox([]), { width: 1600, height: 1600 });
  });
});
