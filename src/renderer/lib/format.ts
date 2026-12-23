/*
  Words and numbers as people read them. Times are Philippine Time (src/shared/time.ts, re-exported here so pages
  import from one place).
*/
import type { ClosedBy, Role } from '../../shared/api';
import { ROLE_LABEL } from '../../shared/bridge';
import { clock, duration } from '../../shared/time';

export {
  ago,
  clock,
  countdown,
  day,
  dayClock,
  duration,
  greeting,
  hhmmLabel,
  phtDayKey,
  phtDayKeyAgo,
  relativeDay,
  stopwatch,
  weekdayDay,
} from '../../shared/time';

/** "Mia" from "Mia Santos". */
export function firstName(name: string | null | undefined): string {
  return (name ?? '').trim().split(/\s+/)[0] ?? '';
}

/** "MS" from "Mia Santos", "M" from "Mia". */
export function initials(name: string | null | undefined): string {
  const parts = (name ?? '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  const first = [...parts[0]][0] ?? '';
  const last = parts.length > 1 ? ([...parts[parts.length - 1]][0] ?? '') : '';
  return (first + last).toUpperCase();
}

/** "1 break", "2 breaks" (plural: the word with an s unless given). */
export function count(n: number, one: string, many = `${one}s`): string {
  return `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
}

/** "12 min", "1 h 5 min" (a number of minutes in a sentence). */
export function minutesText(minutes: number): string {
  const m = Math.max(0, Math.round(minutes));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  return m % 60 ? `${h} h ${m % 60} min` : `${h} h`;
}

/** "20-minute break": a break by its whole length, from its start to its planned end. */
export function breakName(start: string, plannedEnd: string): string {
  return `${Math.round((Date.parse(plannedEnd) - Date.parse(start)) / 60_000)}-minute break`;
}

/** "82%" (null = "—"). */
export function percent(value: number | null | undefined): string {
  return value === null || value === undefined || !Number.isFinite(value) ? '—' : `${Math.round(value)}%`;
}

/** "1.2 GB", "340 MB". */
export function bytes(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '—';
  const units = ['bytes', 'KB', 'MB', 'GB', 'TB'];
  let value = n;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value >= 100 || unit === 0 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`;
}

export function roleLabel(role: Role): string {
  return ROLE_LABEL[role];
}

/** "Windows", "Mac". */
export function platformLabel(platform: string | null | undefined): string {
  if (platform === 'win32') return 'Windows';
  if (platform === 'darwin') return 'Mac';
  if (platform === 'linux') return 'Linux';
  return platform ?? '';
}

/** How a shift ended, in a sentence for the chatter: "An admin clocked you out at 2:15 PM." */
export function clockedOutNotice(closedBy: ClosedBy, at: string, note?: string | null): string {
  const time = clock(at);
  switch (closedBy) {
    case 'offline':
      return `You were clocked out at ${time} because ChatterOps couldn’t reach your computer for a while.`;
    case 'admin':
      return note ? `An admin clocked you out at ${time}: ${note}` : `An admin clocked you out at ${time}.`;
    case 'limit':
      return `You were clocked out at ${time} because the shift was longer than 16 hours.`;
    case 'disabled':
      return `You were clocked out at ${time} when your account was switched off.`;
    default:
      return `You clocked out at ${time}.`;
  }
}

/** How a shift ended, short (admin tables): "By an admin", "App stopped reporting". */
export function closedByLabel(closedBy: ClosedBy | null): string {
  switch (closedBy) {
    case 'chatter':
      return 'Clocked out';
    case 'admin':
      return 'By an admin';
    case 'offline':
      return 'App stopped reporting';
    case 'limit':
      return 'Over 16 hours';
    case 'disabled':
      return 'Account switched off';
    default:
      return '';
  }
}

/** "2h 14m" between two times (to = now when null). */
export function span(from: string, to: string | null, now = Date.now()): string {
  const end = to ? Date.parse(to) : now;
  return duration((end - Date.parse(from)) / 60_000);
}
