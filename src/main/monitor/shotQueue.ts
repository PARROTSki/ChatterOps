/*
  Screenshots waiting to be uploaded, on disk (the app data folder's queue/), so none is lost when the internet is
  down or the computer restarts. Each display of a capture is two files: <capture>-<screen>.jpg and its .json (written
  last: a .json means the pair is complete). Oldest first; at most MAX_QUEUED_SHOTS and MAX_QUEUED_SHOT_BYTES (then
  the oldest go). Plain Node (fs), tested in a temporary folder.
*/
import fs from 'node:fs';
import path from 'node:path';
import { MAX_QUEUED_SHOTS, MAX_QUEUED_SHOT_BYTES } from '../../shared/constants';

export interface ShotMeta {
  /** The capture's id (all its displays share it): letters, digits and -, ≤ 40. */
  capture: string;
  /** 0-based display index (0 = the main display) and how many were captured at that moment. */
  screen: number;
  screens: number;
  width: number;
  height: number;
  /** When it was taken (ms since 1970). */
  takenAt: number;
  shiftId: number;
  /** Whose it is: only that account, on that server (its key, src/main/server.ts), uploads it. */
  userId: number;
  server: string;
}

export interface QueuedShot extends ShotMeta {
  /** The file name without .jpg / .json. */
  name: string;
  bytes: number;
  /** Upload tries that failed, when it may be tried again, and why the last one failed. */
  attempts: number;
  nextTryAt: number;
  lastError: string | null;
}

export const CAPTURE_ID = /^[A-Za-z0-9-]{1,40}$/;

/** The wait after the n-th failure in a row: 5 s, doubling, at most 5 minutes. */
export function backoffMs(failures: number): number {
  return Math.min(5_000 * 2 ** Math.max(0, failures - 1), 300_000);
}

function isMeta(v: unknown): v is QueuedShot {
  if (!v || typeof v !== 'object') return false;
  const o = v as Record<string, unknown>;
  const ints = ['screen', 'screens', 'width', 'height', 'takenAt', 'shiftId', 'userId'];
  return (
    typeof o.capture === 'string' &&
    CAPTURE_ID.test(o.capture) &&
    typeof o.server === 'string' &&
    ints.every((k) => typeof o[k] === 'number' && Number.isFinite(o[k] as number))
  );
}

export class ShotQueue {
  private items: QueuedShot[] = [];

  constructor(
    readonly dir: string,
    private readonly limits = { count: MAX_QUEUED_SHOTS, bytes: MAX_QUEUED_SHOT_BYTES },
  ) {}

  get count(): number {
    return this.items.length;
  }

  get bytes(): number {
    return this.items.reduce((sum, item) => sum + item.bytes, 0);
  }

  /** What's on disk: complete pairs kept, leftovers (half-written files, a .jpg without its .json) removed. */
  load(): void {
    fs.mkdirSync(this.dir, { recursive: true });
    const names = fs.readdirSync(this.dir);
    const items: QueuedShot[] = [];
    const keep = new Set<string>();
    for (const file of names) {
      if (!file.endsWith('.json')) continue;
      const name = file.slice(0, -5);
      try {
        const meta = JSON.parse(fs.readFileSync(path.join(this.dir, file), 'utf8')) as unknown;
        const jpg = path.join(this.dir, `${name}.jpg`);
        if (!isMeta(meta) || !fs.existsSync(jpg)) continue;
        const bytes = fs.statSync(jpg).size;
        if (!bytes) continue;
        items.push({
          ...meta,
          name,
          bytes,
          attempts: typeof meta.attempts === 'number' ? meta.attempts : 0,
          nextTryAt: typeof meta.nextTryAt === 'number' ? meta.nextTryAt : 0,
          lastError: typeof meta.lastError === 'string' ? meta.lastError : null,
        });
        keep.add(`${name}.json`).add(`${name}.jpg`);
      } catch {
        // Unreadable: removed below with the other leftovers.
      }
    }
    for (const file of names) if (!keep.has(file)) this.unlink(file);
    this.items = items.sort(order);
    this.trim();
  }

  /** Screenshots queued for the server `from` (an earlier version's full address) are now for `to` (its key). */
  retag(from: string, to: string): number {
    let n = 0;
    for (const item of this.items) {
      if (item.server !== from) continue;
      item.server = to;
      n++;
      try {
        writeAtomic(path.join(this.dir, `${item.name}.json`), JSON.stringify(item));
      } catch {
        // Kept in memory: it uploads all the same this run.
      }
    }
    return n;
  }

  /** Adds one display's screenshot. Returns it (or null when it couldn't be written). */
  add(meta: ShotMeta, jpeg: Uint8Array): QueuedShot | null {
    if (!CAPTURE_ID.test(meta.capture)) throw new Error('bad capture id');
    fs.mkdirSync(this.dir, { recursive: true });
    const name = `${meta.capture}-${meta.screen}`;
    const item: QueuedShot = { ...meta, name, bytes: jpeg.byteLength, attempts: 0, nextTryAt: 0, lastError: null };
    try {
      writeAtomic(path.join(this.dir, `${name}.jpg`), jpeg);
      writeAtomic(path.join(this.dir, `${name}.json`), JSON.stringify(item));
    } catch {
      this.unlink(`${name}.jpg`);
      this.unlink(`${name}.json`);
      return null;
    }
    this.items = this.items.filter((i) => i.name !== name);
    this.items.push(item);
    this.items.sort(order);
    this.trim();
    return this.items.includes(item) ? item : null;
  }

  /** The oldest one that may be tried now (`ignoreWaits`: also the ones waiting after a failure). */
  next(now: number, ignoreWaits = false): QueuedShot | null {
    return this.items.find((i) => ignoreWaits || i.nextTryAt <= now) ?? null;
  }

  /** When the next one may be tried (null: nothing queued). */
  soonest(): number | null {
    if (!this.items.length) return null;
    return Math.min(...this.items.map((i) => i.nextTryAt));
  }

  read(item: QueuedShot): Buffer {
    return fs.readFileSync(path.join(this.dir, `${item.name}.jpg`));
  }

  remove(item: QueuedShot): void {
    this.items = this.items.filter((i) => i.name !== item.name);
    this.unlink(`${item.name}.json`);
    this.unlink(`${item.name}.jpg`);
  }

  /** An upload failed: remember it and when to try again (kept on disk, so it survives a restart). */
  markFailed(item: QueuedShot, now: number, waitMs: number, error: string): void {
    const current = this.items.find((i) => i.name === item.name);
    if (!current) return;
    current.attempts++;
    current.nextTryAt = now + waitMs;
    current.lastError = error.slice(0, 300);
    try {
      writeAtomic(path.join(this.dir, `${current.name}.json`), JSON.stringify(current));
    } catch {
      // Only the bookkeeping is lost.
    }
  }

  /** Everything (the queue folder emptied). */
  clear(): void {
    for (const item of [...this.items]) this.remove(item);
  }

  all(): readonly QueuedShot[] {
    return this.items;
  }

  /** Over the limits: the oldest go first. */
  private trim(): void {
    let bytes = this.bytes;
    while (this.items.length > 1 && (this.items.length > this.limits.count || bytes > this.limits.bytes)) {
      const oldest = this.items[0];
      bytes -= oldest.bytes;
      this.remove(oldest);
    }
    if (this.items.length > this.limits.count) this.items.splice(0).forEach((i) => this.remove(i));
  }

  private unlink(file: string): void {
    try {
      fs.rmSync(path.join(this.dir, file), { force: true });
    } catch {
      // Gone already, or locked for a moment: tried again at the next start.
    }
  }
}

function order(a: QueuedShot, b: QueuedShot): number {
  return a.takenAt - b.takenAt || a.capture.localeCompare(b.capture) || a.screen - b.screen;
}

function writeAtomic(file: string, data: Uint8Array | string): void {
  const temp = `${file}.tmp`;
  fs.writeFileSync(temp, data);
  fs.renameSync(temp, file);
}
