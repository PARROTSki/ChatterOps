// Times as people in the Philippines read them (src/shared/time.ts): UTC+8 all year, whatever this computer's zone.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ago, clock, countdown, day, dayClock, duration, greeting, hhmmLabel, phtDayKey, phtDayKeyAgo, relativeDay, stopwatch, weekdayDay } from '../../src/shared/time';

// 2026-12-11 06:30 UTC = 2:30 PM in Manila, a Friday.
const at = '2026-12-11T06:30:00.000Z';

describe('clock and days', () => {
  it('shows Philippine Time', () => {
    assert.equal(clock(at), '2:30 PM');
    assert.equal(day(at), 'Dec 11');
    assert.equal(weekdayDay(at), 'Fri, Dec 11');
    assert.equal(dayClock(at), 'Dec 11, 2:30 PM');
    assert.equal(clock(Date.parse('2026-12-10T16:05:00Z')), '12:05 AM');
  });
  it('gives nothing for a time that isn’t one', () => {
    assert.equal(clock('not a time'), '');
    assert.equal(ago('nope'), '');
  });
  it('the Philippine day turns at 4 PM UTC', () => {
    assert.equal(phtDayKey('2026-12-10T15:59:59.999Z'), '2026-12-10');
    assert.equal(phtDayKey('2026-12-10T16:00:00.000Z'), '2026-12-11');
    assert.equal(phtDayKeyAgo(1, at), '2026-12-10');
    assert.equal(phtDayKeyAgo(11, at), '2026-11-30');
  });
  it('today, yesterday, or the day', () => {
    assert.equal(relativeDay('2026-12-10T16:30:00Z', at), 'Today');
    assert.equal(relativeDay('2026-12-10T10:00:00Z', at), 'Yesterday');
    assert.equal(relativeDay('2026-12-09T10:00:00Z', at), 'Wed, Dec 9');
  });
});

describe('lengths of time', () => {
  it('durations', () => {
    assert.equal(duration(0), '0m');
    assert.equal(duration(45.9), '45m');
    assert.equal(duration(134), '2h 14m');
    assert.equal(duration(-3), '0m');
  });
  it('a running timer and a countdown', () => {
    assert.equal(stopwatch(8_073_000), '02:14:33');
    assert.equal(stopwatch(-5), '00:00:00');
    assert.equal(countdown(765_000), '12:45');
    assert.equal(countdown(500), '0:01', 'rounds up: never 0:00 while time is left');
    assert.equal(countdown(-1), '0:00');
  });
  it('how long ago', () => {
    const now = Date.parse(at);
    assert.equal(ago(now - 30_000, now), 'just now');
    assert.equal(ago(now - 4 * 60_000, now), '4 min ago');
    assert.equal(ago(now - 2 * 3_600_000, now), '2 h ago');
    assert.equal(ago('2026-12-09T06:30:00Z', now), 'Dec 9');
  });
});

describe('greeting and hours', () => {
  it('by the Philippine hour', () => {
    assert.equal(greeting('2026-12-11T00:30:00Z'), 'Good morning');
    assert.equal(greeting(at), 'Good afternoon');
    assert.equal(greeting('2026-12-11T11:00:00Z'), 'Good evening');
  });
  it('HH:MM as people read it', () => {
    assert.equal(hhmmLabel('08:00'), '8:00 AM');
    assert.equal(hhmmLabel('00:30'), '12:30 AM');
    assert.equal(hhmmLabel('12:00'), '12:00 PM');
    assert.equal(hhmmLabel('22:15'), '10:15 PM');
    assert.equal(hhmmLabel('later'), 'later');
  });
});
