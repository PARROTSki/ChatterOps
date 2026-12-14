/*
  Activity samples waiting to be sent (POST /my/activity). Kept in memory, oldest first, at most MAX_QUEUED_SAMPLES
  (6 hours at one every 15 s; then the oldest go). Each request takes the oldest samples of one shift, at most
  SAMPLES_PER_REQUEST, with `ago` measured when it's sent (the website places them by it, so this computer's clock
  doesn't matter).
*/
import type { ActivitySample } from '../../shared/api';
import { MAX_QUEUED_SAMPLES, SAMPLES_PER_REQUEST } from '../../shared/constants';

export interface QueuedSample {
  shiftId: number;
  /** When it was taken (ms since 1970, this computer's clock). */
  takenAt: number;
  sample: Omit<ActivitySample, 'ago'>;
}

export interface SampleBatch {
  shiftId: number;
  samples: ActivitySample[];
  /** The last one in the batch: acknowledge up to it once the website stored them. */
  lastSeq: number;
}

export class SampleQueue {
  private items: (QueuedSample & { seq: number })[] = [];
  private seq = 0;
  /** How many were dropped because the queue was full (since the program started). */
  dropped = 0;

  constructor(private readonly max: number = MAX_QUEUED_SAMPLES) {}

  get length(): number {
    return this.items.length;
  }

  push(item: QueuedSample): void {
    this.items.push({ ...item, seq: ++this.seq });
    while (this.items.length > this.max) {
      this.items.shift();
      this.dropped++;
    }
  }

  /** The next request: the oldest samples of one shift (≤ `per`), `ago` measured at `now`. */
  batch(now: number, per: number = SAMPLES_PER_REQUEST): SampleBatch | null {
    const first = this.items[0];
    if (!first) return null;
    const run: (QueuedSample & { seq: number })[] = [];
    for (const item of this.items) {
      if (item.shiftId !== first.shiftId || run.length >= per) break;
      run.push(item);
    }
    return {
      shiftId: first.shiftId,
      samples: run.map((item) => ({ ago: Math.max(0, Math.round(now - item.takenAt)), ...item.sample })),
      lastSeq: run[run.length - 1].seq,
    };
  }

  /** The website took (or refused for good) a batch: drop those samples. Samples added meanwhile stay. */
  ack(batch: SampleBatch): void {
    this.items = this.items.filter((item) => !(item.shiftId === batch.shiftId && item.seq <= batch.lastSeq));
  }

  /** Drops every sample of a shift (the website won't take them: another device, not this account's shift). */
  dropShift(shiftId: number): void {
    this.items = this.items.filter((item) => item.shiftId !== shiftId);
  }

  /** Samples older than `maxAgeMs` are no use to the website (it keeps 12 hours): drop them. */
  dropOlderThan(now: number, maxAgeMs: number): void {
    this.items = this.items.filter((item) => now - item.takenAt <= maxAgeMs);
  }

  clear(): void {
    this.items = [];
  }
}
