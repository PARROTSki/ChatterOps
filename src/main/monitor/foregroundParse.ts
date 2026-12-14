/*
  Reading what the foreground helpers answer (src/main/monitor/foreground.ts): the app in front, its window title, the
  window's id and where it is. Plain functions so the parsing is tested with realistic lines (non-ASCII titles, empty
  answers, garbage): a helper that answers something odd gives null, never an error.
*/

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Foreground {
  /** The app as people know it: "Google Chrome", "Infloww" (the program's own name when there's no better one). */
  app: string | null;
  /** The program itself: "chrome" (Windows), "com.google.Chrome" (macOS), "chrome" (Linux). */
  exe: string | null;
  title: string | null;
  /** The window's id: Windows its handle, macOS its CGWindow number, Linux the X window. */
  id: string | null;
  /** Where the window is, in the helper's units: Windows physical pixels, macOS points, Linux pixels. */
  bounds: Rect | null;
}

/** As the website takes them (ActivitySample: app ≤ 80, title ≤ 300 characters). */
export const TEXT_LIMITS = { app: 80, title: 300 } as const;

/** Text from a helper made safe: no control characters or broken surrogates, spaces tidied, cut to `max`. */
export function cleanText(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null;
  let text = value
    // Lone surrogate halves (a title cut in the middle of an emoji) can't be sent as JSON text.
    .replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '')
    .replace(/[\u0000-\u001F\u007F-\u009F\u200B\u2028\u2029\uFEFF]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return null;
  if (text.length > max) {
    text = text.slice(0, max);
    // Never leave half of a surrogate pair at the end.
    if (/[\uD800-\uDBFF]$/.test(text)) text = text.slice(0, -1);
    text = text.trimEnd();
  }
  return text || null;
}

function num(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && /^-?\d+(\.\d+)?$/.test(value.trim())) return Number(value);
  return null;
}

export function boundsOf(x: unknown, y: unknown, w: unknown, h: unknown): Rect | null {
  const [nx, ny, nw, nh] = [num(x), num(y), num(w), num(h)];
  if (nx === null || ny === null || nw === null || nh === null) return null;
  if (nw <= 0 || nh <= 0) return null;
  // Minimized windows sit at -32000 on Windows; anything that far is no real place on a screen.
  if ([nx, ny, nw, nh].some((n) => Math.abs(n) > 100_000) || nx <= -30_000 || ny <= -30_000) return null;
  return { x: Math.round(nx), y: Math.round(ny), width: Math.round(nw), height: Math.round(nh) };
}

function idOf(value: unknown): string | null {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) return String(Math.trunc(value));
  if (typeof value === 'string' && /^[A-Za-z0-9_.:-]{1,40}$/.test(value.trim()) && value.trim() !== '0') return value.trim();
  return null;
}

/** The helpers' shared answer: {app, exe, title, id, x, y, w, h}. */
export function fromHelperObject(value: unknown): Foreground | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const o = value as Record<string, unknown>;
  const exe = cleanText(o.exe, 120);
  const app = cleanText(o.app, TEXT_LIMITS.app) ?? (exe ? cleanText(exe.replace(/\.exe$/i, ''), TEXT_LIMITS.app) : null);
  const title = cleanText(o.title, TEXT_LIMITS.title);
  const id = idOf(o.id);
  const bounds = boundsOf(o.x, o.y, o.w, o.h);
  if (!app && !title && !id) return null;
  return { app, exe, title, id, bounds };
}

export type WindowsLine =
  | { kind: 'ready' }
  | { kind: 'fatal'; error: string }
  | { kind: 'answer'; id: number | null; fg: Foreground | null };

/**
 * One line from the Windows helper (PowerShell): {"ready":true} once started, {"fatal":"…"} when it can't run, then
 * {"id":<n>,"fg":{…}|null} for each request. Anything else → null (ignored).
 */
export function parseWindowsLine(line: string): WindowsLine | null {
  const text = line.trim().replace(/^\uFEFF/, '');
  if (!text.startsWith('{')) return null;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const o = value as Record<string, unknown>;
  if (o.ready === true) return { kind: 'ready' };
  if (typeof o.fatal === 'string') return { kind: 'fatal', error: o.fatal.slice(0, 500) };
  if (!('fg' in o)) return null;
  const id = typeof o.id === 'number' && Number.isInteger(o.id) ? o.id : null;
  return { kind: 'answer', id, fg: fromHelperObject(o.fg) };
}

/** What `osascript -l JavaScript foreground.js` printed: one JSON object (the last line with one). */
export function parseMacOutput(stdout: string): Foreground | null {
  const lines = stdout.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.startsWith('{'));
  for (let i = lines.length - 1; i >= 0; i--) {
    try {
      return fromHelperObject(JSON.parse(lines[i]));
    } catch {
      // Not this line.
    }
  }
  return null;
}

/**
 * What `xdotool getactivewindow getwindowname getwindowpid getwindowgeometry --shell` printed, in its parts: the
 * title, the process id, then WINDOW=, X=, Y=, WIDTH=, HEIGHT=, SCREEN= lines.
 */
export function splitXdotool(stdout: string): { title: string | null; pid: number | null; vars: Record<string, string> } {
  const lines = stdout.split(/\r?\n/);
  while (lines.length && lines[lines.length - 1] === '') lines.pop();
  const vars: Record<string, string> = {};
  // The geometry lines come last; whatever comes before them is the title and the process id.
  let end = lines.length;
  while (end > 0 && /^(WINDOW|X|Y|WIDTH|HEIGHT|SCREEN)=-?\d+$/.test(lines[end - 1])) {
    const [k, v] = lines[end - 1].split('=');
    vars[k] = v;
    end--;
  }
  const head = lines.slice(0, end);
  let pid: number | null = null;
  if (head.length >= 2 && /^\d{1,9}$/.test(head[head.length - 1])) pid = Number(head.pop());
  return { title: head.length ? head.join(' ') : null, pid, vars };
}

/** xdotool's answer as the app in front. `comm` is the program's name (/proc/<pid>/comm). */
export function parseXdotool(stdout: string, comm?: string | null): Foreground | null {
  const { title, vars } = splitXdotool(stdout);
  if (title === null && !vars.WINDOW) return null;
  const app = cleanText(comm, TEXT_LIMITS.app);
  return fromHelperObject({ app, exe: app, title, id: vars.WINDOW ?? null, x: vars.X, y: vars.Y, w: vars.WIDTH, h: vars.HEIGHT });
}

const FOUR_NUMBERS = /^\s*-?\d+(\.\d+)?\s*(,\s*-?\d+(\.\d+)?\s*){3}$/;

/**
 * CHATTEROPS_FAKE_FOREGROUND: "App|Title", or "App|Title|x,y,w,h" (bounds in screen pixels). The title may itself
 * hold "|" ("Messages | Fanvue"): only a last part of four numbers is read as the bounds.
 */
export function parseFake(value: string): Foreground | null {
  const parts = value.replace(/\r?\n/g, ' ').split('|');
  const app = parts[0] ?? '';
  let rest = parts.slice(1);
  let bounds: Rect | null = null;
  const last = rest[rest.length - 1];
  if (rest.length >= 2 && last !== undefined && FOUR_NUMBERS.test(last)) {
    const [x, y, w, h] = last.split(',').map((s) => s.trim());
    bounds = boundsOf(x, y, w, h);
    rest = rest.slice(0, -1);
  }
  const title = rest.join('|');
  // Nothing written: nothing in front.
  if (!app.trim() && !title.trim()) return null;
  return fromHelperObject({ app, exe: app, title, id: 'fake', x: bounds?.x, y: bounds?.y, w: bounds?.width, h: bounds?.height });
}
