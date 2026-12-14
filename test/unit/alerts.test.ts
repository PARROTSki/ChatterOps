// Admins' alerts: which notifications new alerts make, where clicking them goes, and the watcher's checks
// (the first one only remembers where things are).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { AlertList, AlertView } from '../../src/shared/api';
import type { ApiResult } from '../../src/shared/bridge';
import { alertNotices, alertTarget, AlertsWatcher, type AlertNotice } from '../../src/main/alerts';
import type { ApiClient } from '../../src/main/api';

function alert(id: number, extra: Partial<AlertView> = {}): AlertView {
  return {
    id,
    kind: 'violation',
    title: `Alert ${id}`,
    body: `Body ${id}`,
    createdAt: '2026-12-11T06:30:00.000Z',
    resolvedAt: null,
    resolvedNote: null,
    userId: 2,
    teamId: 1,
    violationId: id * 10,
    unread: true,
    ...extra,
  };
}

describe('alertTarget', () => {
  it('a violation opens it; coverage opens Teams', () => {
    assert.deepEqual(alertTarget(alert(1)), { page: 'violation', id: 10 });
    assert.deepEqual(alertTarget(alert(1, { violationId: null })), { page: 'violations' });
    assert.deepEqual(alertTarget(alert(1, { kind: 'coverage', violationId: null })), { page: 'teams' });
  });
});

describe('alertNotices', () => {
  it('one notification each for up to 3, the newest last (so it ends up on top)', () => {
    const notices = alertNotices([alert(3), alert(2, { body: null })]);
    assert.deepEqual(notices.map((n) => n.title), ['Alert 2', 'Alert 3']);
    assert.equal(notices[0].body, '');
  });
  it('one summary for more than 3, saying what they are', () => {
    const fresh = [alert(9), alert(8, { kind: 'coverage' }), alert(7), alert(6), alert(5, { kind: 'coverage' })];
    assert.deepEqual(alertNotices(fresh), [
      { title: '5 new alerts', body: '3 violations and 2 team coverage alerts. Open ChatterOps to see them.', target: { page: 'violations' } },
    ]);
    const coverage = [1, 2, 3, 4].map((id) => alert(id, { kind: 'coverage' }));
    assert.deepEqual(alertNotices(coverage)[0].target, { page: 'teams' });
    assert.match(alertNotices(coverage)[0].body, /^4 team coverage alerts\./);
  });
  it('nothing for nothing', () => {
    assert.deepEqual(alertNotices([]), []);
  });
});

/** A stand-in website for GET /alerts and POST /alerts/seen. */
function website(alerts: AlertView[]) {
  const asked: string[] = [];
  let seen = 0;
  let down = false;
  const api = {
    async request<T>(method: string, path: string, body?: unknown): Promise<ApiResult<T>> {
      asked.push(`${method} ${path}`);
      if (down) return { ok: false, status: 0, error: 'No internet', code: 'offline' };
      if (method === 'POST' && path === '/alerts/seen') {
        seen = (body as { upTo: number }).upTo;
        return { ok: true, status: 200, data: { unread: alerts.filter((a) => a.id > seen).length } as T };
      }
      const q = new URLSearchParams(path.split('?')[1]);
      const after = Number(q.get('after') ?? 0);
      const list = alerts.filter((a) => a.id > after).sort((a, b) => b.id - a.id).slice(0, Number(q.get('limit') ?? 50));
      const answer: AlertList = {
        alerts: list,
        unread: alerts.filter((a) => a.id > seen).length,
        latestId: Math.max(0, ...alerts.map((a) => a.id)),
      };
      return { ok: true, status: 200, data: answer as T };
    },
  };
  return { api: api as unknown as ApiClient, asked, setDown: (v: boolean) => (down = v) };
}

describe('AlertsWatcher', () => {
  it('the first check only remembers; later ones announce what’s new', async () => {
    const alerts = [alert(1), alert(2)];
    const w = website(alerts);
    const notified: AlertNotice[][] = [];
    const changes: [number, number[]][] = [];
    const watcher = new AlertsWatcher({
      api: w.api,
      intervalMs: 3_600_000,
      notify: (n) => notified.push(n),
      onChange: (unread, fresh) => changes.push([unread, fresh.map((a) => a.id)]),
    });
    watcher.start();
    await watcher.poll();
    assert.equal(w.asked[0], 'GET /alerts?limit=1');
    assert.equal(notified.length, 0);
    assert.equal(watcher.unread, 2);
    alerts.push(alert(3, { title: 'Mia wasn’t chatting for 30 minutes' }));
    await watcher.poll();
    assert.equal(w.asked.at(-1), 'GET /alerts?after=2&limit=50');
    assert.deepEqual(notified.flat().map((n) => n.title), ['Mia wasn’t chatting for 30 minutes']);
    assert.deepEqual(changes.at(-1), [3, [3]]);
    await watcher.poll();
    assert.equal(notified.length, 1, 'nothing new: nothing announced');
    assert.equal(await watcher.markSeen(3), 0);
    assert.deepEqual(changes.at(-1), [0, []]);
    watcher.stop();
    assert.equal(watcher.unread, 0);
  });

  it('can’t reach the website at first: the next check is a first check again', async () => {
    const alerts = [alert(1)];
    const w = website(alerts);
    const notified: AlertNotice[][] = [];
    const watcher = new AlertsWatcher({ api: w.api, intervalMs: 3_600_000, notify: (n) => notified.push(n), onChange: () => {} });
    w.setDown(true);
    watcher.start();
    await watcher.poll();
    w.setDown(false);
    await watcher.poll();
    assert.equal(notified.length, 0, 'old alerts never announced');
    alerts.push(alert(2));
    await watcher.poll();
    assert.equal(notified.flat().length, 1);
    watcher.stop();
  });

  it('follows the unread count the window read itself, only while running', () => {
    const changes: number[] = [];
    const watcher = new AlertsWatcher({ api: website([]).api, intervalMs: 3_600_000, notify: () => {}, onChange: (u) => changes.push(u) });
    watcher.noteUnread(4);
    assert.equal(watcher.unread, 0);
    watcher.start();
    watcher.noteUnread(4);
    watcher.noteUnread(-1);
    watcher.noteUnread(1.5);
    assert.equal(watcher.unread, 4);
    watcher.stop();
    assert.deepEqual(changes, [4, 0]);
  });
});
