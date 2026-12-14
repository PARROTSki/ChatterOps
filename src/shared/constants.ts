import type { ActivityState, LiveStatus } from './api';

/** Every route is under this path on the server (src/main/server.ts). */
export const API_BASE = '/api/chatterops';

export const TIME_ZONE = 'Asia/Manila';

/** The screen fingerprint (docs/API.md): each display's thumbnail as 64 × 36 grayscale pixels. */
export const FINGERPRINT = { width: 64, height: 36, threshold: 18, windowMs: 75_000 } as const;

/** Screenshots: at most this wide, as JPEG of this quality. */
export const SHOT = { maxWidth: 1600, quality: 62 } as const;

/** Activity samples kept while the website can't be reached (6 hours at one every 15 s); then the oldest go. */
export const MAX_QUEUED_SAMPLES = 1440;
/** Samples per POST /my/activity. */
export const SAMPLES_PER_REQUEST = 300;
/** Screenshots kept waiting on disk at most (count and size); then the oldest go. */
export const MAX_QUEUED_SHOTS = 300;
export const MAX_QUEUED_SHOT_BYTES = 200 * 1024 * 1024;

/** The words for each state, as people read them. */
export const STATE_LABEL: Record<LiveStatus, string> = {
  chatting: 'Chatting',
  other: 'Other app',
  idle: 'Idle',
  static: 'Screen not changing',
  locked: 'Locked / asleep',
  offline: 'App not reporting',
  break: 'On break',
  out: 'Not clocked in',
};

/** A short line saying what each state means (tooltips, legends). */
export const STATE_HINT: Record<LiveStatus, string> = {
  chatting: 'Typing or clicking in a chat app or site (any of them), with its window changing.',
  other: 'Keyboard or mouse in use, but in something that isn’t chatting (an app or site marked “Not chatting”).',
  idle: 'No keyboard or mouse for a while.',
  static: 'A chat app in front with the mouse moving, but nothing in its window changing (a mouse jiggler?).',
  locked: 'The screen was locked or the computer asleep.',
  offline: 'Clocked in, but ChatterOps on their computer isn’t sending anything (closed, no internet, or asleep).',
  break: 'On a break: nothing is captured.',
  out: 'Not clocked in.',
};

/** The CSS variable holding each state's color (styles: --state-chatting, …). */
export function stateColorVar(state: LiveStatus | ActivityState): string {
  return `var(--state-${state})`;
}

/** Team colors to pick from. */
export const TEAM_COLORS = ['#6366F1', '#8B5CF6', '#EC4899', '#F43F5E', '#F97316', '#EAB308', '#22C55E', '#14B8A6', '#0EA5E9', '#64748B'] as const;
