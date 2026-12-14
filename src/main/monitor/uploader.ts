/*
  Uploads the queued screenshots (PUT /my/shots), one at a time, oldest first. A failure that may pass (no internet,
  the website down, too many at once, its disk full) waits 5 s, doubling to 5 minutes, then tries the same one again;
  an answer that won't change (the shift is closed, too big, not a JPEG…) drops it.
*/
import type { ApiResult } from '../../shared/bridge';
import { backoffMs, type QueuedShot, type ShotQueue } from './shotQueue';

/** The website keeps screenshots up to 12 hours old; older ones are refused, so they're dropped before that. */
export const MAX_SHOT_AGE_MS = 12 * 3_600_000 - 5 * 60_000;

export type ShotVerdict = 'done' | 'drop' | 'retry' | 'stop';

/** What to do with a screenshot after an upload answered. */
export function shotVerdict(result: ApiResult<unknown>): ShotVerdict {
  if (result.ok) return 'done';
  const { status, code } = result;
  if (status === 0 || status === 429 || status === 507 || status >= 500) return 'retry';
  // Signed out: the session goes back to sign-in; the screenshot waits (the same account may sign in again).
  if (status === 401) return 'stop';
  if (status === 403 && code === 'password_change') return 'retry';
  // 400, 403, 404, 409 (shift_closed, other_device), 413, 415: it won't ever be taken.
  return 'drop';
}

export interface UploaderDeps {
  queue: ShotQueue;
  /** Uploads one screenshot (`ago` = ms since it was taken). */
  upload(item: QueuedShot, data: Buffer, ago: number): Promise<ApiResult<unknown>>;
  /** Who is signed in now (null: nobody, or not a chatter): only their screenshots are uploaded. */
  owner(): { userId: number; server: string } | null;
  onChange?(): void;
  log?(message: string): void;
  now?(): number;
}

export class ShotUploader {
  private running = false;
  private again = false;
  private timer: NodeJS.Timeout | null = null;
  private failures = 0;
  private waitUntil = 0;
  private stopped = false;

  constructor(private readonly d: UploaderDeps) {}

  private now(): number {
    return this.d.now ? this.d.now() : Date.now();
  }

  /** Try now. `fresh`: the website was just reached, so don't wait out an earlier failure. */
  kick(fresh = false): void {
    this.stopped = false;
    if (fresh) {
      this.failures = 0;
      this.waitUntil = 0;
    }
    void this.run(fresh);
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  /** Waiting after a failure (for tests and the footer line). */
  get waiting(): boolean {
    return this.waitUntil > this.now();
  }

  /** Runs until the queue is empty, nobody is signed in, or an upload failed; resolves when this round is over. */
  async run(ignoreWaits = false): Promise<void> {
    if (this.running) {
      this.again = true;
      return;
    }
    this.running = true;
    try {
      do {
        this.again = false;
        await this.round(ignoreWaits);
        ignoreWaits = false;
      } while (this.again && !this.stopped);
    } finally {
      this.running = false;
      this.d.onChange?.();
      this.schedule();
    }
  }

  private async round(ignoreWaits: boolean): Promise<void> {
    for (;;) {
      if (this.stopped) return;
      const owner = this.d.owner();
      if (!owner) return;
      const now = this.now();
      if (now < this.waitUntil && !ignoreWaits) return;
      const item = this.d.queue.next(now, ignoreWaits);
      if (!item) return;
      ignoreWaits = false;
      if (item.userId !== owner.userId || item.server !== owner.server) {
        // Another account's (signed out since): it can't be sent as them.
        this.d.queue.remove(item);
        continue;
      }
      if (now - item.takenAt > MAX_SHOT_AGE_MS) {
        this.d.queue.remove(item);
        continue;
      }
      let data: Buffer;
      try {
        data = this.d.queue.read(item);
      } catch {
        this.d.queue.remove(item);
        continue;
      }
      const result = await this.d.upload(item, data, Math.max(0, this.now() - item.takenAt));
      const verdict = shotVerdict(result);
      if (verdict === 'done' || verdict === 'drop') {
        if (verdict === 'drop' && !result.ok) this.d.log?.(`Screenshot ${item.name} dropped: ${result.status} ${result.code ?? ''} ${result.error}`);
        this.d.queue.remove(item);
        this.failures = 0;
        this.waitUntil = 0;
        this.d.onChange?.();
        continue;
      }
      if (verdict === 'stop') {
        // Signed out: nothing more until someone signs in (kick()), and never a fast loop meanwhile.
        this.waitUntil = this.now() + 60_000;
        return;
      }
      this.failures++;
      const wait = backoffMs(this.failures);
      this.waitUntil = this.now() + wait;
      this.d.queue.markFailed(item, this.now(), wait, result.ok ? '' : result.error);
      return;
    }
  }

  private schedule(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.stopped || !this.d.queue.count || !this.d.owner()) return;
    const soonest = this.d.queue.soonest() ?? this.now();
    const at = Math.max(this.waitUntil, soonest);
    this.timer = setTimeout(() => void this.run(), Math.max(50, at - this.now()));
    this.timer.unref?.();
  }
}
