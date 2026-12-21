/*
  New versions of ChatterOps, from the GitHub releases .github/workflows/build.yml makes (README, "Updates"):
  - Windows (support `auto`): electron-updater looks 30 s after the start and every 6 hours, downloads in the
    background, and installs when the program quits. On a chatter's computer it also installs by itself a minute after
    they clock out (never while they're clocked in or on a break: policy.ts), after a notification, silently, and
    ChatterOps starts again. Anyone can press "Restart to update" (the tray, the Account page).
  - macOS (`download`): GitHub's latest release is asked at the same times; a newer version is offered as a download in
    the browser (macOS refuses updates to an app signed without an Apple Developer ID).
  - Linux, a development copy, tests (`none`): nothing. Tests can point the Mac way at a stand-in for GitHub.
  No Electron in this file (index.ts passes electron-updater in): it's unit-tested with stand-ins.
*/
import type { Role } from '../../shared/api';
import type { UpdateState } from '../../shared/bridge';
import { AUTO_INSTALL_NOTICE_MS, autoInstallPlan, checkDue, FIRST_CHECK_MS, isNoRelease, MANUAL_CHECK_GAP_MS, updateErrorWords } from './policy';
import { checkGitHub } from './release';

/** What's used of electron-updater's NsisUpdater. */
export interface UpdaterLike {
  autoDownload: boolean;
  autoInstallOnAppQuit: boolean;
  disableWebInstaller: boolean;
  logger: { info(message?: unknown): void; warn(message?: unknown): void; error(message?: unknown): void } | null;
  on(event: 'checking-for-update', listener: () => void): unknown;
  on(event: 'update-available' | 'update-not-available' | 'update-downloaded', listener: (info: { version: string }) => void): unknown;
  on(event: 'download-progress', listener: (progress: { percent: number }) => void): unknown;
  on(event: 'error', listener: (error: Error) => void): unknown;
  checkForUpdates(): Promise<{ downloadPromise?: Promise<unknown> | null } | null>;
  quitAndInstall(isSilent?: boolean, isForceRunAfter?: boolean): void;
}

export interface UpdatesDeps {
  support: UpdateState['support'];
  /** The running version ("1.0.0"). */
  version: string;
  /** The Mac's chip, for its disk image ("arm64" or "x64"). */
  arch: string;
  log: { info(...parts: unknown[]): void; warn(...parts: unknown[]): void };
  /** Windows: electron-updater's NsisUpdater, loaded only when it's needed. */
  loadUpdater?(): Promise<UpdaterLike>;
  /** The Mac way: GitHub's API (a stand-in in tests), and the fetch to ask it with. */
  apiBase?: string;
  fetch?: typeof fetch;
  /** A computer notification (the caller checks they're switched on). */
  notify(title: string, body: string): void;
  onChange(state: UpdateState): void;
  /** Opens an address (already one of GitHub's) in the browser. */
  openExternal(url: string): Promise<void>;
  /** Cleans up and calls quitAndInstall(); false when the restart didn't happen. */
  restart(): Promise<boolean>;
  now?(): number;
  /** Tests: the first check sooner, "Check again" without the minute's wait. */
  firstCheckMs?: number;
  manualGapMs?: number;
}

/** How often the timer looks whether a check is due (the computer may have slept through the 6 hours). */
const TICK_MS = 10 * 60_000;

export class Updates {
  private s: UpdateState;
  private updater: UpdaterLike | null = null;
  private loading: Promise<UpdaterLike | null> | null = null;
  private checking: Promise<UpdateState> | null = null;
  private startedAt = 0;
  private lastTryAt: number | null = null;
  private lastOkAt: number | null = null;
  private lastManualAt: number | null = null;
  /** The Mac's disk image for the version on offer (or its release page). */
  private downloadUrl: string | null = null;
  private role: Role | null = null;
  private working = true;
  private freeSince: number | null = null;
  private failedAt: number | null = null;
  private timers: { first?: NodeJS.Timeout; tick?: NodeJS.Timeout; plan?: NodeJS.Timeout; notice?: NodeJS.Timeout } = {};
  private stopped = false;

  constructor(private readonly d: UpdatesDeps) {
    this.s = { support: d.support, state: d.support === 'none' ? 'unsupported' : 'idle', version: null, percent: null, error: null, checkedAt: null };
  }

  private now(): number {
    return this.d.now ? this.d.now() : Date.now();
  }

  /** Starts the checks: the first after 30 s, then every 6 hours (an hour after one that failed). */
  start(): void {
    if (this.d.support === 'none' || this.stopped) return;
    this.startedAt = this.now();
    this.timers.first = setTimeout(() => this.firstCheck(), this.d.firstCheckMs ?? FIRST_CHECK_MS);
    this.timers.tick = setInterval(() => this.maybeCheck(), TICK_MS);
    this.timers.first.unref?.();
    this.timers.tick.unref?.();
  }

  stop(): void {
    this.stopped = true;
    for (const timer of Object.values(this.timers)) if (timer) clearTimeout(timer);
    this.timers = {};
  }

  state(): UpdateState {
    return { ...this.s };
  }

  private set(patch: Partial<UpdateState>): void {
    const next = { ...this.s, ...patch };
    if (JSON.stringify(next) === JSON.stringify(this.s)) return;
    this.s = next;
    this.d.onChange(this.state());
    this.plan();
  }

  /**
   * The first check. Its timer has counted the wait, so the clock isn't asked again: a computer corrects its clock soon
   * after it starts, and a second lost there would leave the first check to the timer's next look, 10 minutes later.
   */
  private firstCheck(): void {
    if (this.stopped || this.lastTryAt !== null) return;
    void this.run();
  }

  /** The computer woke up, or time passed: a check now if one is due. */
  maybeCheck(): void {
    if (this.stopped) return;
    const due = checkDue({
      now: this.now(),
      startedAt: this.startedAt,
      support: this.d.support,
      state: this.s.state,
      lastOkAt: this.lastOkAt,
      lastTryAt: this.lastTryAt,
      firstAfterMs: this.d.firstCheckMs,
    });
    if (due) void this.run();
  }

  /** "Check again" (the Account page): now, unless a check is under way, a version waits, or it was just done. */
  async check(): Promise<UpdateState> {
    if (this.d.support === 'none') return this.state();
    if (this.checking) return this.checking;
    if (this.s.state === 'downloading' || this.s.state === 'ready') return this.state();
    const gap = this.d.manualGapMs ?? MANUAL_CHECK_GAP_MS;
    if (this.s.state === 'idle' && this.lastOkAt !== null && this.now() - this.lastOkAt < gap) return this.state();
    if (this.lastManualAt !== null && this.now() - this.lastManualAt < gap / 4) return this.state();
    this.lastManualAt = this.now();
    return this.run();
  }

  private run(): Promise<UpdateState> {
    if (this.checking) return this.checking;
    this.lastTryAt = this.now();
    const work = this.d.support === 'auto' ? this.checkWindows() : this.checkMac();
    this.checking = work.finally(() => {
      this.checking = null;
    });
    return this.checking;
  }

  // ---- Windows: electron-updater --------------------------------------------------------------------------------

  private loadUpdater(): Promise<UpdaterLike | null> {
    if (this.updater) return Promise.resolve(this.updater);
    if (!this.d.loadUpdater) return Promise.resolve(null);
    this.loading ??= this.d.loadUpdater().then(
      (u) => {
        this.wire(u);
        this.updater = u;
        return u;
      },
      (err: unknown) => {
        this.loading = null;
        this.d.log.warn('The updater couldn’t be loaded:', err);
        return null;
      },
    );
    return this.loading;
  }

  private wire(u: UpdaterLike): void {
    const log = this.d.log;
    u.logger = {
      info: (m) => log.info('Updates:', m),
      warn: (m) => log.warn('Updates:', m),
      error: (m) => log.warn('Updates:', m),
    };
    // Downloaded in the background; installed when the program quits (or sooner: plan()).
    u.autoDownload = true;
    u.autoInstallOnAppQuit = true;
    // There's no web installer: only the full one is ever downloaded.
    u.disableWebInstaller = true;
    u.on('checking-for-update', () => {
      if (this.s.state !== 'downloading' && this.s.state !== 'ready') this.set({ state: 'checking', error: null });
    });
    u.on('update-available', (info) => {
      this.d.log.info(`Updates: version ${info.version} is out; downloading it.`);
      this.set({ state: 'downloading', version: info.version ?? null, percent: 0, error: null });
    });
    u.on('update-not-available', () => {
      this.lastOkAt = this.now();
      this.set({ state: 'idle', version: null, percent: null, error: null, checkedAt: new Date(this.now()).toISOString() });
    });
    u.on('download-progress', (progress) => {
      if (this.s.state !== 'downloading') return;
      const percent = Math.max(0, Math.min(99, Math.floor(Number(progress?.percent) || 0)));
      if (percent !== this.s.percent) this.set({ percent });
    });
    u.on('update-downloaded', (info) => {
      this.d.log.info(`Updates: version ${info.version} is downloaded; it installs when ChatterOps restarts.`);
      this.lastOkAt = this.now();
      this.set({ state: 'ready', version: info.version ?? this.s.version, percent: 100, error: null, checkedAt: new Date(this.now()).toISOString() });
    });
    u.on('error', (err) => this.failed(err));
  }

  private failed(err: unknown): void {
    if (isNoRelease(err)) {
      // No release on GitHub yet: nothing is newer.
      this.lastOkAt = this.now();
      this.set({ state: 'idle', version: null, percent: null, error: null, checkedAt: new Date(this.now()).toISOString() });
      return;
    }
    // A version already downloaded stays ready (a later check failing changes nothing about it).
    if (this.s.state === 'ready') return;
    this.set({ state: 'error', percent: null, error: updateErrorWords(err), checkedAt: new Date(this.now()).toISOString() });
  }

  private async checkWindows(): Promise<UpdateState> {
    const u = await this.loadUpdater();
    if (!u) {
      this.set({ state: 'error', error: 'Updates can’t be checked on this computer right now.', checkedAt: new Date(this.now()).toISOString() });
      return this.state();
    }
    if (this.s.state !== 'downloading' && this.s.state !== 'ready') this.set({ state: 'checking', error: null });
    try {
      const result = await u.checkForUpdates();
      // The download goes on by itself; how it ends comes as events (a failure too).
      result?.downloadPromise?.catch(() => undefined);
      if (this.s.state === 'checking') {
        // No event said otherwise (an inactive updater answers null).
        this.lastOkAt = this.now();
        this.set({ state: 'idle', checkedAt: new Date(this.now()).toISOString() });
      }
    } catch (err) {
      this.failed(err);
    }
    return this.state();
  }

  /** A downloaded version waits to be installed (Windows). */
  canInstall(): boolean {
    return this.d.support === 'auto' && this.s.state === 'ready' && this.updater !== null;
  }

  /**
   * Starts the installer and quits (electron-updater): silently, and the installer starts ChatterOps again when it's
   * done. The caller cleans up first (restart). False when nothing waits.
   */
  quitAndInstall(): boolean {
    if (!this.canInstall() || !this.updater) return false;
    this.d.log.info(`Updates: installing version ${this.s.version}; ChatterOps restarts.`);
    try {
      this.updater.quitAndInstall(true, true);
      return true;
    } catch (err) {
      this.d.log.warn('Updates: the installer couldn’t be started:', err);
      return false;
    }
  }

  /** The restart to update didn't happen (the caller gave up on it): not tried by itself again for a while. */
  installFailed(): void {
    this.failedAt = this.now();
    this.plan();
  }

  /** The computer is shutting down or logging off: installing now could be cut off half-way, so it waits for next time. */
  dontInstallOnQuit(): void {
    if (this.updater) this.updater.autoInstallOnAppQuit = false;
  }

  // ---- macOS: GitHub's latest release ---------------------------------------------------------------------------

  private async checkMac(): Promise<UpdateState> {
    if (this.s.state === 'idle' || this.s.state === 'error') this.set({ state: 'checking', error: null });
    const r = await checkGitHub({ version: this.d.version, arch: this.d.arch, apiBase: this.d.apiBase, fetch: this.d.fetch });
    const checkedAt = new Date(this.now()).toISOString();
    if (r.kind === 'newer') {
      this.lastOkAt = this.now();
      if (this.s.version !== r.release.version) this.d.log.info(`Updates: version ${r.release.version} is out (${r.download}).`);
      this.downloadUrl = r.download;
      this.set({ state: 'available', version: r.release.version, percent: null, error: null, checkedAt });
    } else if (r.kind === 'current') {
      this.lastOkAt = this.now();
      this.downloadUrl = null;
      this.set({ state: 'idle', version: null, percent: null, error: null, checkedAt });
    } else {
      this.d.log.warn(`Updates: GitHub couldn’t be asked (${r.detail}).`);
      // A version already on offer stays on offer.
      if (this.s.state === 'available') this.set({ checkedAt });
      else this.set({ state: 'error', error: r.words, checkedAt });
    }
    return this.state();
  }

  /** Opens the new version's disk image (or its release page) in the browser. False when there's none on offer. */
  async download(): Promise<boolean> {
    if (this.d.support !== 'download' || this.s.state !== 'available' || !this.downloadUrl) return false;
    await this.d.openExternal(this.downloadUrl);
    return true;
  }

  // ---- Installing by itself (a chatter's Windows computer) --------------------------------------------------------

  /**
   * Who is signed in and whether a chatter is working (clocked in or on a break here, or not known yet). A chatter
   * who stops working starts the minute after which a downloaded version installs by itself.
   */
  setActivity(role: Role | null, working: boolean): void {
    const free = role === 'chatter' && !working;
    if (!free) this.freeSince = null;
    else if (this.freeSince === null) this.freeSince = this.now();
    this.role = role;
    this.working = working;
    this.plan();
  }

  private plan(): void {
    if (this.timers.plan) clearTimeout(this.timers.plan);
    this.timers.plan = undefined;
    if (this.stopped) return;
    const p = autoInstallPlan({
      now: this.now(),
      support: this.d.support,
      state: this.s.state,
      role: this.role,
      working: this.working,
      freeSince: this.freeSince,
      failedAt: this.failedAt,
    });
    if (p.kind !== 'now' && this.timers.notice) {
      // They clocked in (or signed out) while the notification showed: not now after all.
      clearTimeout(this.timers.notice);
      this.timers.notice = undefined;
      this.d.log.info('Updates: not installing now after all (ChatterOps is in use).');
    }
    if (p.kind === 'wait') {
      this.timers.plan = setTimeout(() => this.plan(), Math.max(1_000, p.until - this.now()));
      this.timers.plan.unref?.();
    } else if (p.kind === 'now' && !this.timers.notice) {
      const version = this.s.version ?? 'the new version';
      this.d.notify('Updating ChatterOps', `ChatterOps is updating to version ${version}. It’ll be back in a few seconds.`);
      this.timers.notice = setTimeout(() => {
        this.timers.notice = undefined;
        void this.installNow();
      }, AUTO_INSTALL_NOTICE_MS);
      this.timers.notice.unref?.();
    }
  }

  private async installNow(): Promise<void> {
    // Looked at again: they may have clocked in while the notification showed.
    const p = autoInstallPlan({
      now: this.now(),
      support: this.d.support,
      state: this.s.state,
      role: this.role,
      working: this.working,
      freeSince: this.freeSince,
      failedAt: this.failedAt,
    });
    if (p.kind !== 'now' || this.stopped) return this.plan();
    this.d.log.info(`Updates: installing version ${this.s.version} by itself (nobody is clocked in here).`);
    const restarted = await this.d.restart();
    if (!restarted) this.installFailed();
  }
}
