/*
  Times as people in the Philippines read them (Asia/Manila is UTC+8 all year, no daylight saving).
  Shared by the window and the main process (notifications, the tray).
*/
import { TIME_ZONE } from './constants';

const OFFSET_MS = 8 * 3_600_000;
const formatters = new Map<string, Intl.DateTimeFormat>();

function format(d: Date | string | number, options: Intl.DateTimeFormatOptions): string {
  const date = d instanceof Date ? d : new Date(d);
  if (!Number.isFinite(date.getTime())) return '';
  const key = JSON.stringify(options);
  let f = formatters.get(key);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: TIME_ZONE, ...options });
    formatters.set(key, f);
  }
  return f.format(date);
}

/** "3:42 PM" */
export function clock(d: Date | string | number): string {
  return format(d, { hour: 'numeric', minute: '2-digit' });
}

/** "Dec 11" */
export function day(d: Date | string | number): string {
  return format(d, { month: 'short', day: 'numeric' });
}

/** "Thu, Dec 11" */
export function weekdayDay(d: Date | string | number): string {
  return format(d, { weekday: 'short', month: 'short', day: 'numeric' });
}

/** "Dec 11, 3:42 PM" */
export function dayClock(d: Date | string | number): string {
  return format(d, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

/** "YYYY-MM-DD" of the Philippine day containing `d`. */
export function phtDayKey(d: Date | string | number = Date.now()): string {
  const t = new Date(d).getTime();
  return new Date(t + OFFSET_MS).toISOString().slice(0, 10);
}

/** The Philippine day `n` days before the one containing `d`. */
export function phtDayKeyAgo(n: number, d: Date | string | number = Date.now()): string {
  return phtDayKey(new Date(d).getTime() - n * 86_400_000);
}

/** "Today", "Yesterday", or "Thu, Dec 11". */
export function relativeDay(d: Date | string | number, now: Date | string | number = Date.now()): string {
  const key = phtDayKey(d);
  if (key === phtDayKey(now)) return 'Today';
  if (key === phtDayKeyAgo(1, now)) return 'Yesterday';
  return weekdayDay(d);
}

/** "2h 14m", "45m", "0m" */
export function duration(minutes: number): string {
  const m = Math.max(0, Math.floor(minutes));
  const h = Math.floor(m / 60);
  return h ? `${h}h ${m % 60}m` : `${m}m`;
}

/** "02:14:33" (a running timer). */
export function stopwatch(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(Math.floor(s / 3600))}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`;
}

/** "12:45" (minutes and seconds left). */
export function countdown(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** "just now", "4 min ago", "2 h ago", "Dec 9". */
export function ago(d: Date | string | number, now: Date | string | number = Date.now()): string {
  const diff = new Date(now).getTime() - new Date(d).getTime();
  if (!Number.isFinite(diff)) return '';
  if (diff < 60_000) return 'just now';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} min ago`;
  if (diff < 24 * 3_600_000) return `${Math.floor(diff / 3_600_000)} h ago`;
  return day(d);
}

/** "Good morning" / "Good afternoon" / "Good evening" by the Philippine hour. */
export function greeting(now: Date | string | number = Date.now()): string {
  const h = Number(format(now, { hour: 'numeric', hourCycle: 'h23' }));
  return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
}

/** "8:00 AM" from "08:00". */
export function hhmmLabel(hhmm: string): string {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm);
  if (!m) return hhmm;
  const h = Number(m[1]);
  return `${h % 12 === 0 ? 12 : h % 12}:${m[2]} ${h < 12 ? 'AM' : 'PM'}`;
}
