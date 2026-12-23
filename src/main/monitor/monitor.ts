/*
  The monitoring on a chatter's computer (docs/DESIGN.md, "The monitoring"). While the chatter is clocked in on this
  computer and not on a break:
  - every sampleEverySeconds (15 s) a sample: idle time, locked or not, the app and window title in front, and how
    much that window changed; sent every sendEverySeconds (30 s) to POST /my/activity, kept in memory while the
    website can't be reached;
  - while the Head Admin has screenshots switched on (settings.screenshots, off until switched on): a screenshot of each
    display right after clock-in and after a break, then every shotEveryMinutes, and when an admin asks (captureNow);
    queued on disk and uploaded one at a time. Switched off, none is taken and the ones waiting on disk are deleted.
  Chatting itself is decided on the website from those samples, whatever chat software is used.
*/
import { randomBytes } from 'node:crypto';
import { powerMonitor } from 'electron';
import type { ActivityAnswer, ActivitySample, BreakKind, ChatterShift, ChatterState, ClosedBy, PublicSettings } from '../../shared/api';
import type { ApiResult, MonitorState } from '../../shared/bridge';
import { shotsOn } from '../../shared/settings';
import { clock } from '../../shared/time';
import type { ApiClient } from '../api';
import type { ConfigStore } from '../config';
import type { Env } from '../env';
import { Capture, CAPTURE_WORDS } from './capture';
import { createForegroundReader, type Foreground, type ForegroundReader } from './foreground';
import { SampleQueue } from './sampleQueue';
import { screenAccess } from './screenAccess';
import { ShotQueue } from './shotQueue';
import { ShotUploader } from './uploader';

export interface Owner {
  userId: number;
  server: string;
}

export interface MonitorDeps {
  api: ApiClient;
  config: ConfigStore;
  queueDir: string;
  helpersDir: string;
  env: Env;
  platform: NodeJS.Platform;
  log: { info(...p: unknown[]): void; warn(...p: unknown[]): void };
  /** Shows a computer notification (the caller checks that notifications are on); a click opens the window. */
  notify(message: { title: string; body: string }): void;
  notificationsOn(): boolean;
  /** The website's monitoring rules as the session last heard them. */
  settings(): PublicSettings | null;
  /** The website sent newer rules (with a state). */
  onSettings(settings: PublicSettings): void;
  onChange(state: MonitorState): void;
}

const DEFAULT_SAMPLE_MS = 15_000;
const DEFAULT_SEND_MS = 30_000;
const DEFAULT_SHOT_MS = 5 * 60_000;
/** While not monitoring (not clocked in, on a break, another computer's shift), the state is asked this often. */
const IDLE_REFRESH_MS = 60_000;
/** The website keeps samples up to 12 hours old. */
const MAX_SAMPLE_AGE_MS = 12 * 3_600_000 - 5 * 60_000;
/** After a break's planned end, the website is asked (it ends the break itself) this much later. */
const BREAK_CHECK_MS = 2_000;
/** An admin's "take a screenshot now" isn't repeated within this long (it may come with two answers in a row). */
const CAPTURE_NOW_GAP_MS = 20_000;
/** After the chatter's own action, answers already on their way don't announce its effects to them either. */
const ACTING_GRACE_MS = 5_000;

/** What the chatter did themselves (their buttons, or the window calling the same routes). */
export type ChatterAction = 'clock-in' | 'clock-out' | 'break' | 'end-break' | 'take-over';

const NOT_A_CHATTER: ApiResult<ChatterState> = { ok: false, status: 403, error: 'Only chatters clock in.', code: 'forbidden' };

function secondsToMs(value: number | undefined, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 1 ? Math.round(value * 1000) : fallback;
}

function iso(ms: number | null): string | null {
  return ms === null ? null : new Date(ms).toISOString();
}

function captureId(): string {
  return `${Date.now().toString(36)}-${randomBytes(4).toString('hex')}`;
}

function closedWords(by: ClosedBy | null): string {
  switch (by) {
    case 'admin':
      return 'An admin clocked you out. Open ChatterOps to clock in again.';
    case 'offline':
      return 'ChatterOps couldn’t reach its server from this computer for a while, so your shift was closed.';
    case 'limit':
      return 'Your shift was closed because it went past 16 hours.';
    case 'disabled':
      return 'Your account was switched off. Ask an admin.';
    default:
      return 'Your shift was closed. Open ChatterOps to clock in again.';
  }
}

export class Monitor {
  private owner: Owner | null = null;
  private chatter: ChatterState | null = null;
  /** The website's clock in the newest state applied: an older answer arriving late is ignored. */
  private chatterNow = 0;
  /** The shift monitored on this computer (on a break too); null when none. */
  private shiftId: number | null = null;
  private active = false;
  private breakId: number | null = null;
  private breakUntil: number | null = null;
  private otherDevice: string | null = null;
  private online = true;
  private captureProblem: string | null = null;
  private lastShotAt: number | null = null;
  private nextShotAt: number | null = null;
  private lastStateAt = 0;
  private locked = false;
  private asleep = false;
  private shotWhenUnlocked = false;
  private sampling = false;
  private sending: Promise<void> | null = null;
  private shooting = false;
  private lastAskedShotAt = 0;
  private warnedShift: number | null = null;
  /** The chatter's own action under way (and a few seconds after): the changes it brings aren't announced to them. */
  private acting: { kind: ChatterAction; until: number } | null = null;
  private intervals = { sample: 0, send: 0 };
  private timers: {
    sample?: NodeJS.Timeout;
    send?: NodeJS.Timeout;
    shot?: NodeJS.Timeout;
    breakEnd?: NodeJS.Timeout;
    breakWarn?: NodeJS.Timeout;
  } = {};
  private readonly samples = new SampleQueue();
  readonly shots: ShotQueue;
  private readonly uploader: ShotUploader;
  private readonly capture: Capture;
  private foreground: ForegroundReader | null = null;
  private lastEmitted = '';
  private emitTimer: NodeJS.Timeout | null = null;

  constructor(private readonly d: MonitorDeps) {
    this.capture = new Capture({ platform: d.platform, log: (m) => d.log.warn(m) });
    this.shots = new ShotQueue(d.queueDir);
    try {
      this.shots.load();
    } catch (err) {
      d.log.warn('The screenshot queue couldn’t be read:', err);
    }
    this.uploader = new ShotUploader({
      queue: this.shots,
      owner: () => this.owner,
      upload: (item, data, ago) => {
        const q = new URLSearchParams({
          shiftId: String(item.shiftId),
          capture: item.capture,
          ago: String(Math.round(ago)),
          screen: String(item.screen),
          screens: String(item.screens),
          width: String(item.width),
          height: String(item.height),
        });
        return this.d.api.upload<{ id: number }>(`/my/shots?${q.toString()}`, data, 'image/jpeg');
      },
      onChange: () => this.emitSoon(),
      log: (m) => d.log.warn(m),
    });
    powerMonitor.on('lock-screen', () => {
      this.locked = true;
      this.emitSoon();
    });
    powerMonitor.on('unlock-screen', () => {
      this.locked = false;
      this.capture.reset();
      if (this.shotWhenUnlocked && this.active) void this.takeShot();
      this.emitSoon();
    });
    powerMonitor.on('suspend', () => {
      this.asleep = true;
      this.pauseTimers();
      this.emitSoon();
    });
    powerMonitor.on('resume', () => {
      this.asleep = false;
      this.capture.reset();
      this.resumeTimers();
      if (this.owner) {
        // It may have been clocked out meanwhile (the website closes a shift that stopped reporting).
        void this.refreshState();
        // Screenshots waiting since before the sleep go now, not after the wait their last failure set.
        this.uploader.kick(true);
      }
      this.emitSoon();
    });
  }

  // ---- Who is monitored ----------------------------------------------------------------------------------------

  /** A chatter signed in: their state is asked, and a shift open on this computer is monitored again. */
  start(owner: Owner): void {
    if (this.owner && this.owner.userId === owner.userId && this.owner.server === owner.server) return;
    this.halt();
    this.owner = owner;
    if (!this.foreground) {
      this.foreground = createForegroundReader({
        platform: this.d.platform,
        helpersDir: this.d.helpersDir,
        fake: this.d.env.fakeForeground,
        log: (m) => this.d.log.warn(m),
      });
    }
    this.armSending();
    this.uploader.kick(true);
    void this.firstState(owner);
    this.emit();
  }

  /** Signed out, another account, or quitting: monitoring stops (samples are sent first, for up to `flushMs`). */
  async stop(flushMs = 0): Promise<void> {
    if (!this.owner) return;
    if (flushMs > 0) await this.flush(flushMs);
    this.halt();
    this.emit();
  }

  /** Stops everything at once (no sending). */
  private halt(): void {
    this.becomeIdle();
    if (this.timers.send) clearInterval(this.timers.send);
    this.timers.send = undefined;
    this.intervals = { sample: 0, send: 0 };
    this.uploader.stop();
    this.foreground?.stop();
    this.foreground = null;
    this.owner = null;
    this.chatter = null;
    this.chatterNow = 0;
    this.otherDevice = null;
    this.captureProblem = null;
    this.lastShotAt = null;
    this.warnedShift = null;
    this.samples.clear();
  }

  /** Quitting: nothing left running. */
  dispose(): void {
    this.halt();
    if (this.emitTimer) clearTimeout(this.emitTimer);
  }

  /** Clocked in on this computer (monitoring, or on a break). */
  clockedInHere(): boolean {
    return this.owner !== null && this.shiftId !== null;
  }

  // ---- The website's state --------------------------------------------------------------------------------------

  private async firstState(owner: Owner): Promise<void> {
    const ok = await this.refreshState();
    if (ok || this.owner !== owner || this.chatter) return;
    // The website can't be reached (a restart without internet yet): carry on with the shift this computer was
    // monitoring. Samples and screenshots wait until it can be reached; its answer then sets things right.
    const saved = this.d.config.activeShift;
    if (!saved || saved.userId !== owner.userId || saved.server !== owner.server) return;
    this.d.log.info(`The server can't be reached: monitoring shift ${saved.shiftId} goes on meanwhile.`);
    const breakUntil = saved.breakUntil ? Date.parse(saved.breakUntil) : NaN;
    if (Number.isFinite(breakUntil) && breakUntil > Date.now()) {
      this.enterBreak(saved.shiftId, { id: saved.breakId ?? -1, until: saved.breakUntil as string });
    } else {
      this.becomeActive(saved.shiftId, false);
    }
    this.emit();
  }

  /** GET /my/state. True when the website answered (for the account still monitored). */
  async refreshState(): Promise<boolean> {
    const owner = this.owner;
    if (!owner) return false;
    const r = await this.d.api.request<ChatterState>('GET', '/my/state');
    // Signed out (or another account) meanwhile: the answer is someone else's business now.
    if (this.owner !== owner) return false;
    if (r.ok && r.data && typeof r.data === 'object') {
      this.applyState(r.data);
      return true;
    }
    return false;
  }

  /**
   * A state from the website (an answer to anything): start, pause or stop monitoring to match it. `by`: the answer to
   * the chatter's own action (nothing it brings is announced to them).
   */
  applyState(state: ChatterState, by?: ChatterAction): void {
    if (!this.owner || !state || typeof state !== 'object' || !('shift' in state)) return;
    if (by) this.noteAction(by);
    const at = Date.parse(state.now);
    if (Number.isFinite(at)) {
      if (at < this.chatterNow) return;
      this.chatterNow = at;
    }
    const wasShift = this.shiftId;
    const wasOnBreak = this.breakUntil !== null;
    const acting = this.actingNow();
    this.chatter = state;
    this.lastStateAt = Date.now();
    if (state.settings) {
      this.d.onSettings(state.settings);
      this.rearm();
      this.followShotsSwitch();
    }
    const shift = state.shift;
    if (shift && shift.thisDevice) {
      this.otherDevice = null;
      const serverShot = shift.lastShotAt ? Date.parse(shift.lastShotAt) : NaN;
      if (wasShift !== shift.id) this.lastShotAt = Number.isFinite(serverShot) ? serverShot : null;
      else if (Number.isFinite(serverShot) && serverShot > (this.lastShotAt ?? 0)) this.lastShotAt = serverShot;
      if (shift.onBreak) {
        this.enterBreak(shift.id, shift.onBreak);
      } else {
        const afterBreak = wasOnBreak && wasShift === shift.id;
        if (afterBreak && acting !== 'end-break') this.tellBreakOver();
        this.becomeActive(shift.id, afterBreak);
        if (shift.captureNow) this.captureNow();
        this.warnIfInactive(shift, state.settings ?? this.d.settings());
      }
      this.saveShift(shift);
    } else {
      if (wasShift !== null && acting !== 'clock-out') {
        if (shift) this.tellMoved(shift.deviceName);
        else this.tellClosed(state.lastShift?.closedBy ?? null);
      }
      this.otherDevice = shift ? (shift.deviceName ?? 'another computer') : null;
      this.becomeIdle();
      this.d.config.setActiveShift(null);
    }
    this.emit();
  }

  private saveShift(shift: ChatterShift): void {
    if (!this.owner) return;
    this.d.config.setActiveShift({
      server: this.owner.server,
      userId: this.owner.userId,
      shiftId: shift.id,
      clockIn: shift.clockIn,
      breakId: shift.onBreak?.id ?? null,
      breakUntil: shift.onBreak?.until ?? null,
    });
  }

  // ---- Monitoring on and off ------------------------------------------------------------------------------------

  private becomeActive(shiftId: number, afterBreak: boolean): void {
    this.clearBreakTimers();
    this.breakId = null;
    this.breakUntil = null;
    if (this.active && this.shiftId === shiftId) return;
    this.shiftId = shiftId;
    this.active = true;
    this.capture.reset();
    this.startSampling();
    // A screenshot right away after clock-in and after a break; after a restart, when the next one is due.
    const now = Date.now();
    const due = afterBreak || this.lastShotAt === null ? now : Math.max(now, this.lastShotAt + this.shotMs());
    if (this.shotsOn()) this.scheduleShot(due);
    this.d.log.info(`Monitoring shift ${shiftId}${afterBreak ? ' (after a break)' : ''}.`);
  }

  private enterBreak(shiftId: number, onBreak: { id: number; until: string }): void {
    if (this.active) this.d.log.info(`Shift ${shiftId}: on a break until ${onBreak.until}.`);
    this.stopSampling();
    this.stopShots();
    this.active = false;
    this.shiftId = shiftId;
    const until = Date.parse(onBreak.until);
    if (!Number.isFinite(until) || (this.breakId === onBreak.id && this.breakUntil === until)) return;
    this.breakId = onBreak.id;
    this.breakUntil = until;
    this.clearBreakTimers();
    const now = Date.now();
    this.timers.breakEnd = setTimeout(() => void this.breakCheck(), Math.max(0, until - now) + BREAK_CHECK_MS);
    if (until - 60_000 > now) this.timers.breakWarn = setTimeout(() => this.tellBreakEnding(until), until - 60_000 - now);
  }

  /** The break's time is up: the website ended it by itself. Ask, and carry on even if it can't be reached. */
  private async breakCheck(): Promise<void> {
    if (this.breakUntil === null || !this.owner) return;
    const ok = await this.refreshState();
    if (this.breakUntil === null) return;
    if (!ok && Date.now() >= this.breakUntil && this.shiftId !== null) {
      // No answer: the break is over on the website all the same, so monitoring goes on (samples wait).
      this.tellBreakOver();
      this.becomeActive(this.shiftId, true);
      this.emit();
      return;
    }
    this.timers.breakEnd = setTimeout(() => void this.breakCheck(), ok ? 5_000 : 15_000);
  }

  private becomeIdle(): void {
    if (this.active) this.d.log.info(`Monitoring stopped (shift ${this.shiftId}).`);
    this.stopSampling();
    this.stopShots();
    this.clearBreakTimers();
    this.active = false;
    this.shiftId = null;
    this.breakId = null;
    this.breakUntil = null;
    this.shotWhenUnlocked = false;
    this.capture.reset();
  }

  private clearBreakTimers(): void {
    if (this.timers.breakEnd) clearTimeout(this.timers.breakEnd);
    if (this.timers.breakWarn) clearTimeout(this.timers.breakWarn);
    this.timers.breakEnd = undefined;
    this.timers.breakWarn = undefined;
  }

  private settings(): PublicSettings | null {
    return this.chatter?.settings ?? this.d.settings();
  }

  private sampleMs(): number {
    return this.d.env.sampleMs ?? secondsToMs(this.settings()?.sampleEverySeconds, DEFAULT_SAMPLE_MS);
  }

  private sendMs(): number {
    return this.d.env.sendMs ?? secondsToMs(this.settings()?.sendEverySeconds, DEFAULT_SEND_MS);
  }

  /** Screenshots are taken now (the Head Admin's switch). */
  private shotsOn(): boolean {
    return shotsOn(this.settings());
  }

  private shotMs(): number {
    const minutes = this.settings()?.shotEveryMinutes;
    return this.d.env.shotMs ?? (typeof minutes === 'number' && minutes > 0 ? Math.round(minutes * 60_000) : DEFAULT_SHOT_MS);
  }

  /** The website changed its intervals: the timers follow. */
  private rearm(): void {
    if (this.timers.send && this.intervals.send !== this.sendMs()) this.armSending();
    if (this.timers.sample && this.intervals.sample !== this.sampleMs()) this.startSampling();
  }

  private armSending(): void {
    if (this.timers.send) clearInterval(this.timers.send);
    this.intervals.send = this.sendMs();
    this.timers.send = setInterval(() => void this.sendTick(), this.intervals.send);
  }

  private startSampling(): void {
    this.stopSampling();
    this.intervals.sample = this.sampleMs();
    this.timers.sample = setInterval(() => void this.sampleTick(), this.intervals.sample);
    void this.sampleTick();
  }

  private stopSampling(): void {
    if (this.timers.sample) clearInterval(this.timers.sample);
    this.timers.sample = undefined;
    this.intervals.sample = 0;
  }

  private pauseTimers(): void {
    this.stopSampling();
    if (this.timers.shot) clearTimeout(this.timers.shot);
    this.timers.shot = undefined;
  }

  private resumeTimers(): void {
    if (!this.active) return;
    this.startSampling();
    if (this.shotsOn()) this.scheduleShot(Math.max(Date.now(), this.nextShotAt ?? Date.now()));
  }

  // ---- Samples --------------------------------------------------------------------------------------------------

  private isLocked(): boolean {
    if (this.locked || this.asleep) return true;
    try {
      const idleSeconds = Math.max(1, Math.round(this.settings()?.idleSeconds ?? 180));
      return powerMonitor.getSystemIdleState(idleSeconds) === 'locked';
    } catch {
      return false;
    }
  }

  private async sampleTick(): Promise<void> {
    if (!this.active || this.sampling || this.asleep || this.shiftId === null || !this.foreground) return;
    this.sampling = true;
    const shiftId = this.shiftId;
    try {
      const takenAt = Date.now();
      const idle = Math.max(0, Math.round(powerMonitor.getSystemIdleTime()));
      const locked = this.isLocked();
      let fg: Foreground | null = null;
      let change: number | null = null;
      if (!locked) {
        fg = await this.foreground.read();
        change = await this.capture.change(fg);
      }
      if (!this.active || this.shiftId !== shiftId) return;
      const sample: Omit<ActivitySample, 'ago'> = { idle };
      if (locked) sample.locked = true;
      sample.app = fg?.app ?? null;
      sample.title = fg?.title ?? null;
      sample.change = change === null ? null : Math.round(change * 10_000) / 10_000;
      this.samples.push({ shiftId, takenAt, sample });
    } catch (err) {
      this.d.log.warn('A sample couldn’t be taken:', err);
    } finally {
      this.sampling = false;
      this.emitSoon();
    }
  }

  /** Sends what's queued now (a backlog goes out in batches back to back). */
  private sendTick(): Promise<void> {
    if (!this.sending) {
      this.sending = this.send().finally(() => {
        this.sending = null;
        this.emitSoon();
      });
    }
    return this.sending;
  }

  private async send(): Promise<void> {
    const owner = this.owner;
    if (!owner) return;
    this.samples.dropOlderThan(Date.now(), MAX_SAMPLE_AGE_MS);
    let answered = false;
    for (;;) {
      const batch = this.samples.batch(Date.now());
      if (!batch || this.owner !== owner) break;
      const r = await this.d.api.request<ActivityAnswer>('POST', '/my/activity', { shiftId: batch.shiftId, samples: batch.samples });
      if (this.owner !== owner) return;
      if (r.ok) {
        this.samples.ack(batch);
        answered = true;
        if (r.data?.state) this.applyState(r.data.state);
        continue;
      }
      // No internet, the website down or busy, or signed out (the session handles it): they wait.
      if (r.status === 0 || r.status >= 500 || r.status === 429 || r.status === 401) break;
      if (r.status === 403 && r.code === 'password_change') break;
      if (r.status === 409 && r.code === 'other_device') {
        // The shift was taken over on another computer: this one stops.
        this.samples.dropShift(batch.shiftId);
        await this.refreshState();
        break;
      }
      // Anything else (400, 404…) won't change by sending them again.
      this.d.log.warn(`Activity for shift ${batch.shiftId} refused (${r.status} ${r.code ?? ''}): ${r.error}`);
      this.samples.ack(batch);
    }
    // Nothing to send while not monitoring: the state is still asked now and then (an admin may clock in for them…).
    if (!answered && !this.active && Date.now() - this.lastStateAt >= this.idleRefreshMs()) await this.refreshState();
  }

  private idleRefreshMs(): number {
    return this.d.env.sendMs ? Math.max(this.d.env.sendMs * 2, 1_000) : IDLE_REFRESH_MS;
  }

  /** Sends what's queued, waiting at most `ms`. */
  async flush(ms: number): Promise<void> {
    if (!this.samples.length) return;
    await Promise.race([this.sendTick(), new Promise((r) => setTimeout(r, ms))]);
  }

  /** The website answered something (or nothing): online or not. Coming back online sends what waited. */
  noteReach(reached: boolean): void {
    if (reached === this.online) return;
    this.online = reached;
    // Admins' requests come through here too: only a chatter's window hears about it.
    if (!this.owner) return;
    if (reached) {
      this.uploader.kick(true);
      void this.sendTick();
    }
    this.emitSoon();
  }

  // ---- Screenshots ----------------------------------------------------------------------------------------------

  private scheduleShot(at: number): void {
    if (this.timers.shot) clearTimeout(this.timers.shot);
    this.nextShotAt = at;
    this.timers.shot = setTimeout(() => void this.takeShot(), Math.max(0, at - Date.now()));
  }

  private stopShots(): void {
    if (this.timers.shot) clearTimeout(this.timers.shot);
    this.timers.shot = undefined;
    this.nextShotAt = null;
  }

  /**
   * The Head Admin switched screenshots off or on (with any state): switched off, none is taken and the ones waiting on
   * this computer are deleted (the server wouldn't take them); switched on during a shift, the next one is due as usual.
   */
  private followShotsSwitch(): void {
    if (!this.shotsOn()) {
      this.stopShots();
      this.shotWhenUnlocked = false;
      this.captureProblem = null;
      this.dropQueuedShots();
      return;
    }
    if (this.active && this.shiftId !== null && !this.timers.shot && !this.shooting && !this.asleep) {
      const now = Date.now();
      this.scheduleShot(this.lastShotAt === null ? now : Math.max(now, this.lastShotAt + this.shotMs()));
    }
  }

  /** Screenshots waiting for this server, deleted (screenshots are off there). */
  private dropQueuedShots(): void {
    const server = this.owner?.server;
    if (!server) return;
    const waiting = this.shots.all().filter((item) => item.server === server);
    if (!waiting.length) return;
    for (const item of waiting) this.shots.remove(item);
    this.d.log.info(`Screenshots are off: ${waiting.length} waiting on this computer deleted.`);
  }

  private captureNow(): void {
    if (!this.shotsOn()) return;
    if (!this.active || Date.now() - this.lastAskedShotAt < CAPTURE_NOW_GAP_MS) return;
    this.lastAskedShotAt = Date.now();
    this.d.log.info('An admin asked for a screenshot now.');
    void this.takeShot();
  }

  private async takeShot(): Promise<void> {
    const owner = this.owner;
    const shiftId = this.shiftId;
    if (!this.active || shiftId === null || !owner || this.shooting) return;
    if (!this.shotsOn()) {
      this.stopShots();
      return;
    }
    if (this.isLocked()) {
      // The lock screen isn't worth a screenshot: taken once it's unlocked (checked again in a minute too).
      this.shotWhenUnlocked = true;
      this.scheduleShot(Date.now() + 60_000);
      return;
    }
    this.shotWhenUnlocked = false;
    this.shooting = true;
    try {
      const result = await this.capture.screenshots();
      this.captureProblem = result.problem;
      // A break or the clock-out began while the screens were being captured, or screenshots were switched off: the
      // server wouldn't take it.
      if (result.shots.length && this.owner === owner && this.active && this.shiftId === shiftId && this.shotsOn()) {
        const capture = captureId();
        const takenAt = Date.now();
        for (const part of result.shots) {
          this.shots.add(
            {
              capture,
              screen: part.screen,
              screens: result.shots.length,
              width: part.width,
              height: part.height,
              takenAt,
              shiftId,
              userId: owner.userId,
              server: owner.server,
            },
            part.jpeg,
          );
        }
        this.lastShotAt = takenAt;
        this.uploader.kick();
      }
    } catch (err) {
      this.d.log.warn('A screenshot couldn’t be taken:', err);
      this.captureProblem = CAPTURE_WORDS.failed;
    } finally {
      this.shooting = false;
      if (this.active && this.shiftId === shiftId && this.shotsOn()) this.scheduleShot(Date.now() + this.shotMs());
      this.emitSoon();
    }
  }

  // ---- The chatter's buttons ------------------------------------------------------------------------------------

  private noteAction(kind: ChatterAction): void {
    this.acting = { kind, until: Date.now() + ACTING_GRACE_MS };
  }

  private actingNow(): ChatterAction | null {
    return this.acting && Date.now() <= this.acting.until ? this.acting.kind : null;
  }

  private async act(path: string, kind: ChatterAction, body?: unknown): Promise<ApiResult<ChatterState>> {
    const owner = this.owner;
    if (!owner) return NOT_A_CHATTER;
    this.acting = { kind, until: Infinity };
    try {
      const r = await this.d.api.request<ChatterState>('POST', path, body);
      if (this.owner !== owner) return r;
      if (r.ok) this.applyState(r.data, kind);
      // Already done another way (the tray, another window, an admin): the state as it is now.
      else if (r.status === 409) await this.refreshState();
      return r;
    } finally {
      this.noteAction(kind);
    }
  }

  clockIn(): Promise<ApiResult<ChatterState>> {
    if (!this.owner) return Promise.resolve(NOT_A_CHATTER);
    if (!this.capture.allowed()) {
      return Promise.resolve({ ok: false, status: 0, error: CAPTURE_WORDS.macAccess, code: 'screen_access' });
    }
    return this.act('/my/clock-in', 'clock-in');
  }

  clockOut(): Promise<ApiResult<ChatterState>> {
    return this.act('/my/clock-out', 'clock-out');
  }

  startBreak(kind: BreakKind): Promise<ApiResult<ChatterState>> {
    return this.act('/my/break', 'break', { kind });
  }

  endBreak(): Promise<ApiResult<ChatterState>> {
    return this.act('/my/break/end', 'end-break');
  }

  takeOver(): Promise<ApiResult<ChatterState>> {
    if (this.owner && !this.capture.allowed()) {
      return Promise.resolve({ ok: false, status: 0, error: CAPTURE_WORDS.macAccess, code: 'screen_access' });
    }
    return this.act('/my/take-over', 'take-over');
  }

  // ---- Telling the chatter --------------------------------------------------------------------------------------

  private warningsOn(): boolean {
    return this.d.notificationsOn() && this.settings()?.warnChatters !== false;
  }

  private warnIfInactive(shift: ChatterShift, settings: PublicSettings | null): void {
    if (!settings) return;
    const at = settings.inactiveMinutes - 5;
    if (at <= 0) return;
    if (shift.notChattingMinutes < at) {
      if (this.warnedShift === shift.id) this.warnedShift = null;
      return;
    }
    if (this.warnedShift === shift.id) return;
    this.warnedShift = shift.id;
    if (!settings.warnChatters || !this.d.notificationsOn()) return;
    const minutes = Math.floor(shift.notChattingMinutes);
    this.d.notify({
      title: 'Are you still chatting?',
      body: `You haven’t been chatting for ${minutes} minutes. At ${settings.inactiveMinutes}, the admins are notified.`,
    });
  }

  private tellBreakEnding(until: number): void {
    if (!this.warningsOn() || this.breakUntil !== until) return;
    this.d.notify({ title: '1 minute left on your break', body: `Your break ends at ${clock(until)}.` });
  }

  private tellBreakOver(): void {
    if (!this.warningsOn()) return;
    this.d.notify({ title: 'Your break is over', body: 'Welcome back! ChatterOps is checking your activity again.' });
  }

  private tellClosed(by: ClosedBy | null): void {
    if (!this.d.notificationsOn()) return;
    this.d.notify({ title: 'You were clocked out', body: closedWords(by) });
  }

  private tellMoved(device: string | null): void {
    if (!this.d.notificationsOn()) return;
    this.d.notify({
      title: 'Your shift moved to another computer',
      body: `It continues on ${device ?? 'another computer'}. ChatterOps stopped checking this one.`,
    });
  }

  // ---- What the window sees -------------------------------------------------------------------------------------

  private foregroundStatus(): MonitorState['foreground'] {
    if (this.d.platform === 'darwin' && screenAccess() !== 'granted') return 'needs-permission';
    if (this.foreground) return this.foreground.status();
    if (this.d.env.fakeForeground) return 'ok';
    return this.d.platform === 'linux' ? 'unavailable' : 'ok';
  }

  private problem(): string | null {
    if (this.captureProblem) return this.captureProblem;
    if (this.active && this.d.platform !== 'linux' && this.foreground?.status() === 'unavailable') {
      return 'ChatterOps can’t see which app is in front right now. It keeps trying.';
    }
    return null;
  }

  state(): MonitorState {
    return {
      chatter: this.chatter,
      active: this.active,
      screenAccess: screenAccess(),
      foreground: this.foregroundStatus(),
      online: this.online,
      lastShotAt: iso(this.lastShotAt),
      nextShotAt: this.active ? iso(this.nextShotAt) : null,
      queued: { shots: this.shots.count, samples: this.samples.length },
      otherDevice: this.otherDevice,
      problem: this.problem(),
    };
  }

  /** Tells the window and the tray, when something changed. */
  emit(): void {
    if (this.emitTimer) clearTimeout(this.emitTimer);
    this.emitTimer = null;
    const state = this.state();
    const text = JSON.stringify(state);
    if (text === this.lastEmitted) return;
    this.lastEmitted = text;
    this.d.onChange(state);
  }

  private emitSoon(): void {
    if (this.emitTimer) return;
    this.emitTimer = setTimeout(() => this.emit(), 200);
  }
}
