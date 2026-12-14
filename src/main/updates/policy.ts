/*
  When ChatterOps looks for a new version, and when a Windows computer installs a downloaded one by itself. Plain
  functions (no Electron), unit-tested; updater.ts acts on them.
*/
import type { Role } from '../../shared/api';
import type { UpdateState } from '../../shared/bridge';
import { BUSY_WORDS, OFFLINE_WORDS } from './release';

/** The first check comes this long after the program starts (it doesn't slow the start down). */
export const FIRST_CHECK_MS = 30_000;
/** Then one every 6 hours. */
export const CHECK_EVERY_MS = 6 * 3_600_000;
/** A check that failed is tried again after an hour. */
export const RETRY_AFTER_ERROR_MS = 3_600_000;
/** "Check again" isn't asked more often than this (GitHub lets a program without a key ask 60 times an hour). */
export const MANUAL_CHECK_GAP_MS = 60_000;
/** A chatter's computer installs a downloaded version by itself once they've been out of work this long. */
export const AUTO_INSTALL_AFTER_MS = 60_000;
/** The "ChatterOps is updating…" notification comes this long before the restart. */
export const AUTO_INSTALL_NOTICE_MS = 8_000;
/** A restart to update that didn't happen isn't tried by itself again for this long. */
export const RETRY_AFTER_FAILED_INSTALL_MS = 6 * 3_600_000;

/** How this computer gets new versions (UpdateState.support). */
export function updateSupport(o: { platform: NodeJS.Platform; packaged: boolean; test: boolean; testFeed: string | null }): UpdateState['support'] {
  // Tests can point the Mac way at a stand-in for GitHub (CHATTEROPS_UPDATE_FEED); nothing else updates in tests.
  if (o.test) return o.testFeed ? 'download' : 'none';
  // A development copy would update the Electron it runs on.
  if (!o.packaged) return 'none';
  if (o.platform === 'win32') return 'auto';
  if (o.platform === 'darwin') return 'download';
  return 'none';
}

export interface CheckInputs {
  now: number;
  startedAt: number;
  support: UpdateState['support'];
  state: UpdateState['state'];
  /** When the last check that worked finished (null: none yet). */
  lastOkAt: number | null;
  /** When the last check was started, whatever came of it (null: none yet). */
  lastTryAt: number | null;
  /** How long after the start the first check comes (FIRST_CHECK_MS; tests make it sooner). */
  firstAfterMs?: number;
}

/** An automatic check is due now. */
export function checkDue(i: CheckInputs): boolean {
  if (i.support === 'none') return false;
  // Busy, or a version waits to be installed: nothing to ask.
  if (i.state === 'checking' || i.state === 'downloading' || i.state === 'ready') return false;
  if (i.lastTryAt === null) return i.now - i.startedAt >= (i.firstAfterMs ?? FIRST_CHECK_MS);
  if (i.lastOkAt === null || i.lastOkAt < i.lastTryAt) return i.now - i.lastTryAt >= RETRY_AFTER_ERROR_MS;
  return i.now - i.lastOkAt >= CHECK_EVERY_MS;
}

export interface InstallInputs {
  now: number;
  support: UpdateState['support'];
  state: UpdateState['state'];
  /** Who is signed in here (null: nobody, or still choosing a password). */
  role: Role | null;
  /** A chatter is clocked in or on a break on this computer, or their state isn't known yet. */
  working: boolean;
  /** Since when the chatter hasn't been working here (their clock-out, or when it was first known); null while working. */
  freeSince: number | null;
  /** When a restart to update was last tried and didn't happen. */
  failedAt: number | null;
}

/** never: not by itself (on quit or with the button only); wait: look again at `until`; now: install now. */
export type InstallPlan = { kind: 'never' } | { kind: 'wait'; until: number } | { kind: 'now' };

/**
 * Windows installs a downloaded version when the program quits, and with "Restart to update". On a chatter's computer
 * it also installs by itself once they've been out of work for a minute (clocked out and not clocked in again);
 * never while they're clocked in or on a break. Admins' computers and signed-out ones only on quit or the button.
 */
export function autoInstallPlan(i: InstallInputs): InstallPlan {
  if (i.support !== 'auto' || i.state !== 'ready') return { kind: 'never' };
  if (i.role !== 'chatter' || i.working || i.freeSince === null) return { kind: 'never' };
  let at = i.freeSince + AUTO_INSTALL_AFTER_MS;
  if (i.failedAt !== null) at = Math.max(at, i.failedAt + RETRY_AFTER_FAILED_INSTALL_MS);
  return i.now >= at ? { kind: 'now' } : { kind: 'wait', until: at };
}

function describe(err: unknown): string {
  if (!err) return '';
  const e = err as { code?: unknown; message?: unknown };
  const code = typeof e.code === 'string' ? e.code : '';
  const message = typeof e.message === 'string' ? e.message : String(err);
  return `${code} ${message}`;
}

const NETWORK = /ERR_INTERNET_DISCONNECTED|ERR_NETWORK_CHANGED|ERR_NAME_NOT_RESOLVED|ERR_CONNECTION_\w+|ERR_PROXY_\w+|ERR_TIMED_OUT|ERR_ADDRESS_UNREACHABLE|ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENETUNREACH|EHOSTUNREACH|socket hang up|fetch failed|net::ERR/i;

/** There's no release on GitHub yet (not a problem: nothing is newer). Network trouble wrapped in the same code isn't. */
export function isNoRelease(err: unknown): boolean {
  const text = describe(err);
  if (NETWORK.test(text)) return false;
  return /ERR_UPDATER_NO_PUBLISHED_VERSIONS|No published versions/i.test(text) || (/ERR_UPDATER_LATEST_VERSION_NOT_FOUND/.test(text) && /\b404\b/.test(text));
}

/** What went wrong with a check or a download, in words (electron-updater's errors, Node's network errors). */
export function updateErrorWords(err: unknown): string {
  const text = describe(err);
  if (NETWORK.test(text)) return OFFLINE_WORDS;
  if (/ENOSPC/.test(text)) return 'There isn’t enough free space on this computer to download the new version.';
  if (/sha512 checksum mismatch|checksum mismatch|ERR_CHECKSUM_MISMATCH/i.test(text)) return 'The new version didn’t download properly. ChatterOps tries again later.';
  if (/ERR_UPDATER_CHANNEL_FILE_NOT_FOUND|latest\.yml/i.test(text)) return 'The newest version can’t be installed automatically yet. ChatterOps tries again later.';
  return BUSY_WORDS;
}
