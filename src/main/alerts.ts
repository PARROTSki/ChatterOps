/*
  Admins' alerts (docs/DESIGN.md, "Alerts"): GET /alerts?after=<the last one told about> every 15 s while an admin is
  signed in, the window open or not. New ones become computer notifications (more than 3 at once: one summary);
  clicking one opens the window on the violation (or Teams for coverage). The first check after signing in only
  remembers where things are (old alerts aren't announced).
*/
import type { AlertList, AlertView } from '../shared/api';
import type { NavigateEvent } from '../shared/bridge';
import type { ApiClient } from './api';

export interface AlertNotice {
  title: string;
  body: string;
  target: NavigateEvent;
}

const ALERTS_MS = 15_000;

/** Where clicking an alert goes. */
export function alertTarget(alert: AlertView): NavigateEvent {
  if (alert.kind === 'violation') return alert.violationId ? { page: 'violation', id: alert.violationId } : { page: 'violations' };
  return { page: 'teams' };
}

/** The notifications for alerts that just arrived (newest first): one each, or one summary for more than 3. */
export function alertNotices(fresh: AlertView[]): AlertNotice[] {
  if (!fresh.length) return [];
  if (fresh.length <= 3) {
    // Oldest first, so the newest ends up on top.
    return [...fresh].reverse().map((a) => ({ title: a.title, body: a.body ?? '', target: alertTarget(a) }));
  }
  const violations = fresh.filter((a) => a.kind === 'violation').length;
  const coverage = fresh.length - violations;
  const parts: string[] = [];
  if (violations) parts.push(`${violations} ${violations === 1 ? 'violation' : 'violations'}`);
  if (coverage) parts.push(`${coverage} team coverage ${coverage === 1 ? 'alert' : 'alerts'}`);
  return [
    {
      title: `${fresh.length} new alerts`,
      body: `${parts.join(' and ')}. Open ChatterOps to see them.`,
      target: violations ? { page: 'violations' } : { page: 'teams' },
    },
  ];
}

export interface AlertsDeps {
  api: ApiClient;
  intervalMs?: number;
  /** New alerts, to show as notifications. */
  notify(notices: AlertNotice[]): void;
  /** The unread count (and the alerts that just arrived) changed. */
  onChange(unread: number, fresh: AlertView[]): void;
  log?(message: string): void;
}

export class AlertsWatcher {
  private timer: NodeJS.Timeout | null = null;
  private lastId: number | null = null;
  private unreadCount = 0;
  private polling = false;
  private running = false;

  constructor(private readonly d: AlertsDeps) {}

  get unread(): number {
    return this.unreadCount;
  }

  /** An admin signed in: start checking (the first check only remembers the latest alert). */
  start(): void {
    if (this.running) return;
    this.running = true;
    this.lastId = null;
    void this.poll();
    this.timer = setInterval(() => void this.poll(), this.d.intervalMs ?? ALERTS_MS);
  }

  stop(): void {
    this.running = false;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.lastId = null;
    this.setUnread(0, []);
  }

  async poll(): Promise<void> {
    if (!this.running || this.polling) return;
    this.polling = true;
    try {
      const first = this.lastId === null;
      const path = first ? '/alerts?limit=1' : `/alerts?after=${this.lastId}&limit=50`;
      const r = await this.d.api.request<AlertList>('GET', path);
      if (!this.running || !r.ok || !r.data || !Array.isArray(r.data.alerts)) return;
      const { alerts, unread, latestId } = r.data;
      const fresh = first ? [] : alerts.filter((a) => typeof a.id === 'number' && a.id > (this.lastId ?? 0));
      const highest = Math.max(this.lastId ?? 0, typeof latestId === 'number' ? latestId : 0, ...alerts.map((a) => a.id || 0));
      this.lastId = highest;
      if (fresh.length) this.d.notify(alertNotices(fresh));
      this.setUnread(typeof unread === 'number' ? unread : this.unreadCount, fresh);
    } catch (err) {
      this.d.log?.(`Alerts couldn’t be checked: ${String(err)}`);
    } finally {
      this.polling = false;
    }
  }

  /** POST /alerts/seen: everything up to `upTo` read. */
  async markSeen(upTo: number): Promise<number> {
    const r = await this.d.api.request<{ unread: number }>('POST', '/alerts/seen', { upTo });
    if (r.ok && typeof r.data?.unread === 'number') this.setUnread(r.data.unread, []);
    return this.unreadCount;
  }

  /** The window read the unread count itself (GET /alerts, /live): kept in step. */
  noteUnread(unread: number): void {
    if (this.running && Number.isInteger(unread) && unread >= 0) this.setUnread(unread, []);
  }

  private setUnread(unread: number, fresh: AlertView[]): void {
    const changed = unread !== this.unreadCount || fresh.length > 0;
    this.unreadCount = unread;
    if (changed) this.d.onChange(unread, fresh);
  }
}
