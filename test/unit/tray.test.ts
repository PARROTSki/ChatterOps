// The tray's status line and which buttons its menu offers (trayView).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { ChatterShift, ChatterState, Me, PublicSettings } from '../../src/shared/api';
import type { MonitorState, SessionInfo, UpdateState } from '../../src/shared/bridge';
import { trayUpdateItem, trayView } from '../../src/main/tray';

const settings = {} as PublicSettings;
const me = (role: Me['role'], extra: Partial<Me> = {}): Me => ({
  id: 2,
  username: 'mia',
  name: 'Mia',
  role,
  teamId: null,
  teamName: null,
  mustChangePassword: false,
  createdAt: '2026-12-01T00:00:00.000Z',
  ...extra,
});
const session = (who: Me | null): SessionInfo => ({ signedIn: !!who, me: who, settings: who ? settings : null, notice: null });
const shift = (extra: Partial<ChatterShift> = {}): ChatterShift => ({
  id: 9,
  clockIn: '2026-12-11T04:16:00.000Z',
  minutes: 134,
  breaks: [],
  onBreak: null,
  breakChoices: [
    { kind: 'long', minutes: 20, perShift: 1, left: 1 },
    { kind: 'short', minutes: 5, perShift: 2, left: 2 },
  ],
  status: 'chatting',
  statusAt: null,
  app: null,
  title: null,
  notChattingMinutes: 0,
  chattingMinutes: 100,
  violations: 0,
  lastShotAt: null,
  captureNow: false,
  deviceName: 'DESKTOP-4KQ2 (Windows)',
  thisDevice: true,
  ...extra,
});
const monitor = (s: ChatterShift | null | undefined, extra: Partial<MonitorState> = {}): MonitorState => ({
  chatter: s === undefined ? null : ({ now: '', shift: s, lastShift: null, today: { minutes: 0, breaks: 0, violations: 0 }, settings } as ChatterState),
  active: !!s && !s.onBreak && s.thisDevice,
  screenAccess: 'granted',
  foreground: 'ok',
  online: true,
  lastShotAt: null,
  nextShotAt: null,
  queued: { shots: 0, samples: 0 },
  otherDevice: null,
  problem: null,
  ...extra,
});
const now = Date.parse('2026-12-11T06:30:33.000Z');

describe('trayView', () => {
  it('signed out, or still to choose a password', () => {
    assert.equal(trayView(session(null), monitor(undefined), 0).status, 'Not signed in');
    assert.equal(trayView(session(me('chatter', { mustChangePassword: true })), monitor(undefined), 0).kind, 'signed-out');
  });
  it('admins: the unread alerts', () => {
    assert.deepEqual(trayView(session(me('admin')), monitor(undefined), 3).status, '3 unread alerts');
    assert.deepEqual(trayView(session(me('head')), monitor(undefined), 1).status, '1 unread alert');
    assert.equal(trayView(session(me('admin')), monitor(undefined), 0).status, 'No unread alerts');
  });
  it('a chatter clocked in: for how long, and the buttons', () => {
    const v = trayView(session(me('chatter')), monitor(shift()), 0, now);
    assert.equal(v.status, 'Clocked in · 2h 14m');
    assert.deepEqual([v.clockedIn, v.onBreak, v.canClockIn], [true, false, false]);
    assert.deepEqual(v.breaks, [
      { kind: 'long', label: 'Take a break: 20 min (1 left)', enabled: true },
      { kind: 'short', label: 'Take a break: 5 min (2 left)', enabled: true },
    ]);
    // None left of the only kind the shift has; no breaks at all.
    const used = trayView(session(me('chatter')), monitor(shift({ breakChoices: [{ kind: 'short', minutes: 5, perShift: 2, left: 0 }] })), 0, now);
    assert.deepEqual(used.breaks, [{ kind: 'short', label: 'Take a break: 5 min (none left)', enabled: false }]);
    assert.deepEqual(trayView(session(me('chatter')), monitor(shift({ breakChoices: [] })), 0, now).breaks, []);
  });
  it('on a break: until when', () => {
    const v = trayView(session(me('chatter')), monitor(shift({ onBreak: { id: 1, since: '2026-12-11T06:30:00.000Z', until: '2026-12-11T06:50:00.000Z' } })), 0, now);
    assert.equal(v.status, 'On break until 2:50 PM');
    assert.deepEqual([v.clockedIn, v.onBreak, v.breaks], [true, true, []]);
  });
  it('the shift runs on another computer: no buttons', () => {
    const v = trayView(session(me('chatter')), monitor(shift({ thisDevice: false })), 0, now);
    assert.equal(v.status, 'Your shift is running on DESKTOP-4KQ2 (Windows)');
    assert.deepEqual([v.clockedIn, v.canClockIn], [false, false]);
  });
  it('not clocked in, still checking, or offline', () => {
    assert.deepEqual(trayView(session(me('chatter')), monitor(null), 0).status, 'Not clocked in');
    assert.equal(trayView(session(me('chatter')), monitor(null), 0).canClockIn, true);
    assert.equal(trayView(session(me('chatter')), monitor(undefined), 0).status, 'Checking…');
    assert.equal(trayView(session(me('chatter')), monitor(undefined, { online: false }), 0).status, 'Offline');
    // Monitoring carried on from before a restart, the website not answering yet.
    assert.equal(trayView(session(me('chatter')), monitor(undefined, { active: true }), 0).status, 'Clocked in');
  });
});

describe('the tray’s update item', () => {
  const update = (extra: Partial<UpdateState>): UpdateState => ({ support: 'auto', state: 'idle', version: null, percent: null, error: null, checkedAt: null, ...extra });
  it('Windows: “Restart to update” once a version is downloaded', () => {
    assert.deepEqual(trayUpdateItem(update({ state: 'ready', version: '1.0.1', percent: 100 })), { label: 'Restart to update', action: 'install' });
    for (const state of ['idle', 'checking', 'downloading', 'error', 'unsupported'] as const) assert.equal(trayUpdateItem(update({ state })), null, state);
  });
  it('a Mac: “Download version X” once a newer one is out', () => {
    assert.deepEqual(trayUpdateItem(update({ support: 'download', state: 'available', version: '1.2.0' })), { label: 'Download version 1.2.0', action: 'download' });
    assert.equal(trayUpdateItem(update({ support: 'download', state: 'ready' })), null);
    assert.equal(trayUpdateItem(null), null);
  });
  it('shown for everyone: signed out, chatters, admins', () => {
    const ready = update({ state: 'ready', version: '1.0.1' });
    assert.equal(trayView(session(null), monitor(undefined), 0, now, ready).update?.label, 'Restart to update');
    assert.equal(trayView(session(me('chatter')), monitor(shift()), 0, now, ready).update?.action, 'install');
    assert.equal(trayView(session(me('admin')), monitor(undefined), 2, now, ready).update?.action, 'install');
    assert.equal(trayView(session(me('admin')), monitor(undefined), 2, now).update, null);
  });
});
