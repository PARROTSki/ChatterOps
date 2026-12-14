/*
  Which app and window are in front, asked of the system by a small helper per OS:
  - Windows: one long-running hidden PowerShell (helperScripts.ts) answering one JSON line per line it reads;
    restarted when it stops or stops answering.
  - macOS: `osascript -l JavaScript foreground.js` for each sample.
  - Linux (tests only): xdotool when it's installed.
  - Anywhere: CHATTEROPS_FAKE_FOREGROUND="App|Title" (tests and demos).
  Every read answers within `timeoutMs` (4 s) with the app or null, and never throws: a helper that fails only makes
  the samples' app unknown (the website then counts it as an unlisted app).
*/
import { execFile, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { MAC_SCRIPT, WINDOWS_SCRIPT } from './helperScripts';
import { parseFake, parseMacOutput, parseWindowsLine, parseXdotool, splitXdotool, type Foreground } from './foregroundParse';

export type { Foreground } from './foregroundParse';

export interface ForegroundReader {
  /** The app in front now; null when it couldn't be read. Never throws; answers within the timeout. */
  read(): Promise<Foreground | null>;
  /** `unavailable`: there's no way to read it here (no helper), or the helper keeps failing. */
  status(): 'ok' | 'unavailable';
  stop(): void;
}

export interface ReaderOptions {
  timeoutMs?: number;
  log?(message: string): void;
}

const TIMEOUT_MS = 4_000;

/**
 * Several failures within this long pause the helper for a while (no tight restart loop): a minute, doubling each time
 * it pauses again without having worked in between, at most 10 minutes.
 */
const FAILURE_WINDOW_MS = 120_000;
const FAILURES_BEFORE_PAUSE = 3;
const PAUSE_MS = 60_000;
const MAX_PAUSE_MS = 600_000;

/** Tracks a helper's failures; too many in a row pauses it. */
export class Failures {
  private times: number[] = [];
  private pausedUntil = 0;
  private pauses = 0;
  private lastOk = true;

  failed(now = Date.now()): void {
    this.lastOk = false;
    this.times = this.times.filter((t) => now - t < FAILURE_WINDOW_MS);
    this.times.push(now);
    if (this.times.length >= FAILURES_BEFORE_PAUSE) {
      this.pausedUntil = now + Math.min(PAUSE_MS * 2 ** this.pauses, MAX_PAUSE_MS);
      this.pauses++;
      this.times = [];
    }
  }

  worked(): void {
    this.lastOk = true;
    this.times = [];
    this.pauses = 0;
  }

  paused(now = Date.now()): boolean {
    return now < this.pausedUntil;
  }

  get ok(): boolean {
    return this.lastOk;
  }
}

export interface WindowsReaderOptions extends ReaderOptions {
  scriptPath: string;
  /** powershell.exe (absolute, so nothing on PATH can stand in for it). Tests pass pwsh. */
  powershell: string;
  /** How long PowerShell may take to start (Add-Type compiles the C# part: a few seconds on a slow PC). */
  readyTimeoutMs?: number;
}

/** Windows: the long-running PowerShell helper. */
export class WindowsReader implements ForegroundReader {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private ready = false;
  private buffer = '';
  private nextId = 1;
  private readonly answers = new Map<number, (fg: Foreground | null) => void>();
  private onReady: (() => void)[] = [];
  private readyTimer: NodeJS.Timeout | null = null;
  private readonly failures = new Failures();
  private stderr = '';
  private stopped = false;
  private fatal: string | null = null;
  private answered = 0;
  private problem: string | null = null;

  constructor(private readonly o: WindowsReaderOptions) {}

  /** For the self-test: how many answers came (an answer may be "nothing in front"), and the last problem. */
  stats(): { answers: number; ready: boolean; problem: string | null; stderr: string } {
    return { answers: this.answered, ready: this.ready, problem: this.fatal ?? this.problem, stderr: this.stderr.trim().slice(-500) };
  }

  status(): 'ok' | 'unavailable' {
    return this.failures.paused() || this.fatal ? 'unavailable' : 'ok';
  }

  read(): Promise<Foreground | null> {
    return new Promise((resolve) => {
      let finished = false;
      const finish = (fg: Foreground | null) => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        resolve(fg);
      };
      const timer = setTimeout(() => {
        finish(null);
        // Started and still no answer: it's stuck. Started again at the next read.
        if (this.ready) {
          this.problem = 'no answer in time';
          this.o.log?.('Foreground helper: no answer in time, restarting it.');
          this.failures.failed();
          this.kill();
        }
      }, this.o.timeoutMs ?? TIMEOUT_MS);
      if (this.stopped || this.failures.paused()) return finish(null);
      if (!this.start()) return finish(null);
      const ask = () => {
        if (finished || !this.proc) return finish(null);
        const id = this.nextId++;
        this.answers.set(id, (fg) => {
          this.answers.delete(id);
          finish(fg);
        });
        try {
          this.proc.stdin.write(`${id}\n`);
        } catch {
          this.answers.delete(id);
          finish(null);
        }
      };
      if (this.ready) ask();
      else this.onReady.push(ask);
    });
  }

  /** Starts PowerShell if it isn't running. False when it can't be started now. */
  private start(): boolean {
    if (this.proc) return true;
    if (this.fatal && this.failures.paused()) return false;
    let proc: ChildProcessWithoutNullStreams;
    try {
      proc = spawn(
        this.o.powershell,
        ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', this.o.scriptPath],
        { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] },
      );
    } catch (err) {
      this.problem = `couldn't start: ${String(err)}`;
      this.o.log?.(`Foreground helper couldn't start: ${String(err)}`);
      this.failures.failed();
      return false;
    }
    this.proc = proc;
    this.ready = false;
    this.buffer = '';
    this.stderr = '';
    this.fatal = null;
    proc.stdout.setEncoding('utf8');
    proc.stdout.on('data', (chunk: string) => this.onData(proc, chunk));
    proc.stderr.setEncoding('utf8');
    proc.stderr.on('data', (chunk: string) => {
      this.stderr = (this.stderr + chunk).slice(-2000);
    });
    proc.stdin.on('error', () => {
      // The helper went away mid-write: 'exit' handles it.
    });
    proc.on('error', (err) => {
      this.problem = `failed: ${err.message}`;
      this.o.log?.(`Foreground helper failed: ${err.message}`);
      this.onExit(proc);
    });
    proc.on('exit', (code) => {
      if (this.proc === proc && !this.stopped) {
        this.problem = `stopped (code ${code})`;
        this.o.log?.(`Foreground helper stopped (code ${code}).${this.stderr ? ` ${this.stderr.trim().slice(-500)}` : ''}`);
      }
      this.onExit(proc);
    });
    this.readyTimer = setTimeout(() => {
      if (this.proc === proc && !this.ready) {
        this.problem = 'took too long to start';
        this.o.log?.('Foreground helper: took too long to start.');
        this.failures.failed();
        this.kill();
      }
    }, this.o.readyTimeoutMs ?? 30_000);
    return true;
  }

  private onData(proc: ChildProcessWithoutNullStreams, chunk: string): void {
    if (this.proc !== proc) return;
    this.buffer += chunk;
    if (this.buffer.length > 1_000_000) this.buffer = '';
    let nl: number;
    while ((nl = this.buffer.indexOf('\n')) !== -1) {
      const line = this.buffer.slice(0, nl);
      this.buffer = this.buffer.slice(nl + 1);
      const parsed = parseWindowsLine(line);
      if (!parsed) continue;
      if (parsed.kind === 'ready') {
        this.ready = true;
        if (this.readyTimer) clearTimeout(this.readyTimer);
        for (const ask of this.onReady.splice(0)) ask();
      } else if (parsed.kind === 'fatal') {
        this.fatal = parsed.error;
        this.o.log?.(`Foreground helper can't run: ${parsed.error}`);
        this.failures.failed();
      } else if (parsed.id !== null) {
        this.failures.worked();
        this.answered++;
        this.problem = null;
        this.answers.get(parsed.id)?.(parsed.fg);
      }
    }
  }

  private onExit(proc: ChildProcessWithoutNullStreams): void {
    if (this.proc !== proc) return;
    this.proc = null;
    this.ready = false;
    if (this.readyTimer) clearTimeout(this.readyTimer);
    for (const answer of [...this.answers.values()]) answer(null);
    this.answers.clear();
    // Reads waiting for it to start get nothing (their own timer answers null).
    this.onReady = [];
    if (!this.stopped) this.failures.failed();
  }

  private kill(): void {
    const proc = this.proc;
    if (!proc) return;
    try {
      proc.stdin.end();
      proc.kill();
    } catch {
      // Gone already.
    }
    this.onExit(proc);
  }

  stop(): void {
    this.stopped = true;
    this.kill();
  }
}

export interface MacReaderOptions extends ReaderOptions {
  scriptPath: string;
  osascript?: string;
}

/** macOS: osascript for each read. */
export class MacReader implements ForegroundReader {
  private readonly failures = new Failures();
  private answered = 0;
  private problem: string | null = null;

  constructor(private readonly o: MacReaderOptions) {}

  /** For the self-test: how many times osascript answered, and the last problem. */
  stats(): { answers: number; problem: string | null } {
    return { answers: this.answered, problem: this.problem };
  }

  status(): 'ok' | 'unavailable' {
    return this.failures.paused() ? 'unavailable' : 'ok';
  }

  read(): Promise<Foreground | null> {
    if (this.failures.paused()) return Promise.resolve(null);
    return new Promise((resolve) => {
      execFile(
        this.o.osascript ?? '/usr/bin/osascript',
        ['-l', 'JavaScript', this.o.scriptPath],
        { timeout: this.o.timeoutMs ?? TIMEOUT_MS, maxBuffer: 256 * 1024, encoding: 'utf8', killSignal: 'SIGKILL' },
        (err, stdout, stderr) => {
          if (err) {
            this.failures.failed();
            this.problem = `${err.message}${stderr ? ` ${String(stderr).trim().slice(-300)}` : ''}`;
            this.o.log?.(`Foreground helper (osascript) failed: ${this.problem}`);
            return resolve(null);
          }
          this.answered++;
          this.problem = null;
          const fg = parseMacOutput(String(stdout));
          if (fg) this.failures.worked();
          resolve(fg);
        },
      );
    });
  }

  stop(): void {}
}

/** Linux (tests): xdotool when it's installed. */
export class LinuxReader implements ForegroundReader {
  private available: boolean | null = null;
  private readonly failures = new Failures();

  constructor(private readonly o: ReaderOptions & { xdotool?: string } = {}) {}

  status(): 'ok' | 'unavailable' {
    return this.available === false || this.failures.paused() ? 'unavailable' : 'ok';
  }

  private run(args: string[]): Promise<{ ok: boolean; out: string; missing: boolean }> {
    return new Promise((resolve) => {
      execFile(this.o.xdotool ?? 'xdotool', args, { timeout: this.o.timeoutMs ?? TIMEOUT_MS, encoding: 'utf8' }, (err, stdout) => {
        const missing = (err as NodeJS.ErrnoException | null)?.code === 'ENOENT';
        resolve({ ok: !err, out: String(stdout ?? ''), missing });
      });
    });
  }

  async read(): Promise<Foreground | null> {
    if (this.available === false || this.failures.paused()) return null;
    const tail = ['getwindowname', 'getwindowpid', 'getwindowgeometry', '--shell'];
    // Without a window manager there's no "active" window; the focused one does.
    let r = await this.run(['getactivewindow', ...tail]);
    if (r.missing) {
      this.available = false;
      return null;
    }
    this.available = true;
    if (!r.ok || !r.out.trim()) r = await this.run(['getwindowfocus', '-f', ...tail]);
    if (!r.out.trim()) {
      this.failures.failed();
      return null;
    }
    const { pid } = splitXdotool(r.out);
    let comm: string | null = null;
    if (pid) {
      try {
        comm = fs.readFileSync(`/proc/${pid}/comm`, 'utf8').trim();
      } catch {
        comm = null;
      }
    }
    const fg = parseXdotool(r.out, comm);
    if (fg) this.failures.worked();
    return fg;
  }

  stop(): void {}
}

/** CHATTEROPS_FAKE_FOREGROUND: the value itself, or "@<file>" whose text is read at each sample (tests change it). */
export class FakeReader implements ForegroundReader {
  constructor(private readonly value: string) {}

  status(): 'ok' | 'unavailable' {
    return 'ok';
  }

  read(): Promise<Foreground | null> {
    if (!this.value.startsWith('@')) return Promise.resolve(parseFake(this.value));
    return fs.promises.readFile(this.value.slice(1), 'utf8').then(
      (text) => parseFake(text.trim()),
      () => null,
    );
  }

  stop(): void {}
}

/** Nothing can be read here. */
export class NoReader implements ForegroundReader {
  status(): 'ok' | 'unavailable' {
    return 'unavailable';
  }

  read(): Promise<Foreground | null> {
    return Promise.resolve(null);
  }

  stop(): void {}
}

/** Writes a helper's script into the helpers folder (as plain ASCII; Windows gets CRLF line ends). */
export function writeScript(dir: string, name: string, text: string, crlf = false): string {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, name);
  const body = crlf ? text.replace(/\r?\n/g, '\r\n') : text;
  if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== body) fs.writeFileSync(file, body, 'ascii');
  return file;
}

export function windowsPowerShell(): string {
  const root = process.env.SystemRoot || process.env.windir || 'C:\\Windows';
  const file = path.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  return fs.existsSync(file) ? file : 'powershell.exe';
}

/** The helper script each system needs (none on Linux), as written into the helpers folder. */
export const HELPER_SCRIPTS: Partial<Record<NodeJS.Platform, { name: string; text: string; crlf: boolean }>> = {
  win32: { name: 'foreground.ps1', text: WINDOWS_SCRIPT, crlf: true },
  darwin: { name: 'foreground.js', text: MAC_SCRIPT, crlf: false },
};

/** The reader for this computer. `timeoutMs` / `readyTimeoutMs`: longer waits (the self-test, on a cold machine). */
export function createForegroundReader(o: {
  platform: NodeJS.Platform;
  helpersDir: string;
  fake: string | null;
  log?(message: string): void;
  timeoutMs?: number;
  readyTimeoutMs?: number;
}): ForegroundReader {
  if (o.fake) return new FakeReader(o.fake);
  try {
    const helper = HELPER_SCRIPTS[o.platform];
    if (o.platform === 'win32' && helper) {
      const scriptPath = writeScript(o.helpersDir, helper.name, helper.text, helper.crlf);
      return new WindowsReader({ scriptPath, powershell: windowsPowerShell(), log: o.log, timeoutMs: o.timeoutMs, readyTimeoutMs: o.readyTimeoutMs });
    }
    if (o.platform === 'darwin' && helper) {
      const scriptPath = writeScript(o.helpersDir, helper.name, helper.text, helper.crlf);
      return new MacReader({ scriptPath, log: o.log, timeoutMs: o.timeoutMs });
    }
    if (o.platform === 'linux') return new LinuxReader({ log: o.log, timeoutMs: o.timeoutMs });
  } catch (err) {
    o.log?.(`Foreground helper couldn't be set up: ${String(err)}`);
  }
  return new NoReader();
}
