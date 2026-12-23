/*
  The mock's answers to every route of docs/API.md, from the made-up agency in mockDb.ts. It follows the website's rules
  where the window can see them: who may call what (401 signed_out, 403 forbidden / password_change), the checks and
  their words (400), state conflicts (409), filters and pages. Only the dev mock (mock.ts) uses it.
*/
import type {
  ActivitySample,
  AlertList,
  AppCategory,
  LoginAnswer,
  Me,
  MeAnswer,
  Settings,
  SettingsBoard,
  ShiftSummary,
  TeamView,
  UserView,
  ViolationDetail,
  ViolationList,
  ViolationStatus,
} from '../../shared/api';
import type { ApiResult, HttpMethod } from '../../shared/bridge';
import { phtDayKey, phtDayKeyAgo } from '../../shared/time';
import { HOUR, MIN, type MockDb, type MockShift, type MockUser } from './mockDb';

/** A refusal, the way the website words it: an HTTP status, words a person can read, and a machine code. */
export class Refusal extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code?: string,
  ) {
    super(message);
  }
}

// Function declarations (not arrow functions), so TypeScript knows nothing runs after them.
function bad(words: string): never {
  throw new Refusal(400, words, 'invalid');
}
function conflict(code: string, words: string): never {
  throw new Refusal(409, words, code);
}
function forbidden(words: string): never {
  throw new Refusal(403, words, 'forbidden');
}
function notFound(words = 'That isn’t there any more.'): never {
  throw new Refusal(404, words, 'not_found');
}

/**
 * Who may call a route: anyone (ping, login); the routes that work while the account must still choose its password;
 * any signed-in account; chatters; admins (and the Head Admin).
 */
type Access = 'public' | 'account' | 'signed-in' | 'chatter' | 'admin';

interface Call {
  me: MockUser;
  params: Record<string, string>;
  query: URLSearchParams;
  body: Record<string, unknown>;
  now: number;
}

interface Answer {
  status: number;
  data: unknown;
}

type Handler = (call: Call) => Answer;

interface Route {
  method: HttpMethod;
  pattern: RegExp;
  keys: string[];
  access: Access;
  handler: Handler;
}

const ok = (data: unknown, status = 200): Answer => ({ status, data });
const iso = (t: number) => new Date(t).toISOString();

// ---- Checking what was sent ----------------------------------------------------------------------

function textField(body: Record<string, unknown>, key: string, what: string, min: number, max: number): string {
  const value = body[key];
  if (typeof value !== 'string' || !value.trim()) return bad(`Type ${what}.`);
  const trimmed = value.trim();
  if (trimmed.length < min) return bad(`${capital(what)} needs at least ${min} characters.`);
  if (trimmed.length > max) return bad(`${capital(what)} can be at most ${max} characters.`);
  return trimmed;
}

function capital(words: string): string {
  const plain = words.replace(/^(a|an|the|your) /i, '');
  return plain.charAt(0).toUpperCase() + plain.slice(1);
}

function passwordField(value: unknown, what: string): string {
  if (typeof value !== 'string' || !value) return bad(`Type ${what}.`);
  if (value.length < 8) return bad(`Use at least 8 characters for ${what}.`);
  if (value.length > 200) return bad(`Use at most 200 characters for ${what}.`);
  return value;
}

function idParam(value: string | undefined): number {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : notFound();
}

/** A number from the address (e.g. ?limit=20); null when it isn't there. */
function queryInt(query: URLSearchParams, key: string, min: number, max: number, what: string): number | null {
  const raw = query.get(key);
  if (raw === null || raw === '') return null;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min || n > max) return bad(`${capital(what)} must be a whole number from ${min} to ${max}.`);
  return n;
}

function queryDay(query: URLSearchParams, key: string): string | null {
  const raw = query.get(key);
  if (raw === null || raw === '') return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw) || Number.isNaN(Date.parse(`${raw}T00:00:00+08:00`))) return bad('Use days like 2026-12-11.');
  return raw;
}

const USERNAME = /^[A-Za-z0-9][A-Za-z0-9._-]{2,31}$/;
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const COLOR = /^#[0-9A-Fa-f]{6}$/;

/** What each setting is called on the Settings page, and what it takes (docs/API.md "Settings"). */
const SETTING_RULES: Record<keyof Settings, { label: string; range?: [number, number]; unit?: string; kind: 'number' | 'boolean' | 'unlisted' }> = {
  inactiveMinutes: { label: 'Not chatting before a violation', range: [10, 240], unit: 'minutes', kind: 'number' },
  screenshots: { label: 'Take screenshots', kind: 'boolean' },
  shotEveryMinutes: { label: 'Screenshot every', range: [1, 60], unit: 'minutes', kind: 'number' },
  longBreakMinutes: { label: 'A long break lasts', range: [1, 60], unit: 'minutes', kind: 'number' },
  longBreaksPerShift: { label: 'Long breaks per shift', range: [0, 10], kind: 'number' },
  shortBreakMinutes: { label: 'A short break lasts', range: [1, 60], unit: 'minutes', kind: 'number' },
  shortBreaksPerShift: { label: 'Short breaks per shift', range: [0, 10], kind: 'number' },
  idleSeconds: { label: 'Keyboard or mouse counts for', range: [60, 900], unit: 'seconds', kind: 'number' },
  unlistedCounts: { label: 'Apps and sites that aren’t sorted count as', kind: 'unlisted' },
  requireScreenChange: { label: 'The window must change', kind: 'boolean' },
  warnChatters: { label: 'Warn chatters', kind: 'boolean' },
  coverMinutes: { label: 'Team coverage alert after', range: [5, 240], unit: 'minutes', kind: 'number' },
  offlineClockOutMinutes: { label: 'Automatic clock-out after', range: [15, 720], unit: 'minutes', kind: 'number' },
  keepShotsDays: { label: 'Keep screenshots for', range: [1, 90], unit: 'days', kind: 'number' },
  keepEvidenceDays: { label: 'Keep evidence for', range: [7, 365], unit: 'days', kind: 'number' },
  maxShotsMb: { label: 'Space for screenshots', range: [100, 50000], unit: 'MB', kind: 'number' },
};

/** The pretend size of a screenshot on the website (for Settings' "space used"). */
function shotBytes(id: number): number {
  return 150_000 + ((id * 7919) % 110_000);
}

// ---- The routes --------------------------------------------------------------------------------------

export class MockApi {
  private readonly routes: Route[] = [];
  /** Failed sign-ins per username (10 within 15 minutes = wait). */
  private failures = new Map<string, number[]>();
  /** The days the Apps & sites page asked for last (POST/DELETE answer the same board). */
  private appDays = 7;

  constructor(private readonly db: MockDb) {
    this.define();
  }

  /** Answers one call as the website would, for `me` (null = not signed in). Never throws. */
  handle(method: HttpMethod, path: string, body: unknown, me: MockUser | null, now = Date.now()): ApiResult<unknown> {
    const [rawPath, search = ''] = path.split('?');
    const clean = rawPath.replace(/\/+$/, '') || '/';
    const sameRoute = this.routes.filter((r) => r.pattern.test(clean));
    const route = sameRoute.find((r) => r.method === method);
    if (!route) {
      return sameRoute.length
        ? { ok: false, status: 405, error: 'The ChatterOps server doesn’t do that here.', code: 'invalid' }
        : { ok: false, status: 404, error: 'The ChatterOps server doesn’t know that (error 404). Make sure the app is up to date.', code: 'not_found' };
    }
    try {
      const signedIn = this.checkAccess(route.access, me);
      const match = route.pattern.exec(clean)!;
      const params: Record<string, string> = {};
      route.keys.forEach((key, i) => (params[key] = decodeURIComponent(match[i + 1])));
      const plainBody = body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
      const answer = route.handler({ me: signedIn, params, query: new URLSearchParams(search), body: plainBody, now });
      return { ok: true, status: answer.status, data: answer.data };
    } catch (err) {
      if (err instanceof Refusal) return { ok: false, status: err.status, error: err.message, code: err.code };
      console.error('The mock failed to answer', method, path, err);
      return { ok: false, status: 500, error: 'The ChatterOps server had a problem (error 500). Try again in a moment.' };
    }
  }

  /** POST /login's check: the account for a username and password, or why not. */
  login(username: string, password: string, now = Date.now()): { ok: true; user: MockUser } | { ok: false; status: number; error: string; code?: string } {
    const key = username.trim().toLowerCase();
    const recent = (this.failures.get(key) ?? []).filter((t) => now - t < 15 * MIN);
    if (recent.length >= 10) return { ok: false, status: 429, error: 'Too many tries. Wait 15 minutes and try again.', code: 'too_many' };
    const user = this.db.users.find((u) => u.username.toLowerCase() === key);
    if (!user || user.password !== password) {
      this.failures.set(key, [...recent, now]);
      return { ok: false, status: 401, error: 'Wrong username or password.' };
    }
    if (user.disabled) return { ok: false, status: 403, error: 'This account is switched off. Ask an admin.', code: 'forbidden' };
    this.failures.delete(key);
    user.lastLoginAt = now;
    return { ok: true, user };
  }

  private checkAccess(access: Access, me: MockUser | null): MockUser {
    // Public routes (ping, login) never read who's asking.
    if (access === 'public') return me as MockUser;
    // An account switched off or deleted since it signed in is signed out (the app goes back to sign-in).
    const live = me ? this.db.user(me.id) : undefined;
    if (!live || live.disabled) throw new Refusal(401, 'You were signed out. Please sign in again.', 'signed_out');
    if (live.mustChangePassword && access !== 'account') {
      throw new Refusal(403, 'Choose your own password first.', 'password_change');
    }
    if (access === 'chatter' && live.role !== 'chatter') forbidden('Only chatters can do that.');
    if (access === 'admin' && live.role === 'chatter') forbidden('Only admins can see that.');
    return live;
  }

  private on(method: HttpMethod, path: string, access: Access, handler: Handler) {
    const keys: string[] = [];
    const pattern = new RegExp(
      `^${path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/:(\w+)/g, (_, key: string) => {
        keys.push(key);
        return '([^/]+)';
      })}$`,
    );
    this.routes.push({ method, pattern, keys, access, handler });
  }

  private define() {
    const db = this.db;

    // ---- Sign-in and account ----
    this.on('GET', '/ping', 'public', ({ now }) => ok({ ok: true, now: iso(now), name: 'ChatterOps' }));

    this.on('POST', '/login', 'public', ({ body, now }) => {
      const username = typeof body.username === 'string' ? body.username : '';
      const password = typeof body.password === 'string' ? body.password : '';
      if (!username.trim() || !password) bad('Type your username and password.');
      const result = this.login(username, password, now);
      if (!result.ok) throw new Refusal(result.status, result.error, result.code);
      const answer: LoginAnswer = {
        token: `mock-${result.user.id}-${now.toString(36)}`,
        expiresAt: iso(now + 30 * 24 * HOUR),
        me: db.me(result.user),
        settings: db.publicSettings(),
        now: iso(now),
      };
      return ok(answer);
    });

    this.on('POST', '/logout', 'account', () => ok({ ok: true }));

    this.on('GET', '/me', 'account', ({ me, now }) => ok({ me: db.me(me), settings: db.publicSettings(), now: iso(now) } satisfies MeAnswer));

    this.on('POST', '/me/password', 'account', ({ me, body }) => {
      if (typeof body.current !== 'string' || !body.current) bad('Type your current password.');
      if (body.current !== me.password) bad('Your current password isn’t right.');
      const next = passwordField(body.next, 'the new password');
      if (next === me.password) bad('Choose a new password that’s different from the current one.');
      me.password = next;
      me.mustChangePassword = false;
      return ok({ me: db.me(me) } satisfies { me: Me });
    });

    this.on('PATCH', '/me', 'signed-in', ({ me, body }) => {
      me.name = textField(body, 'name', 'your name', 1, 60);
      return ok({ me: db.me(me) });
    });

    // ---- Chatters ----
    const myOpenShift = (me: MockUser, words = 'You’re not clocked in.'): MockShift => db.openShiftOf(me.id) ?? conflict('not_clocked_in', words);
    const onThisDevice = (shift: MockShift) => {
      if (!shift.thisDevice) conflict('other_device', `Your shift is running on ${shift.deviceName}. Continue it here first.`);
    };

    this.on('GET', '/my/state', 'chatter', ({ me, now }) => ok(db.chatterState(me, now)));

    this.on('POST', '/my/clock-in', 'chatter', ({ me, now }) => {
      if (db.openShiftOf(me.id)) conflict('clocked_in', 'You’re already clocked in.');
      db.clockIn(me, now);
      return ok(db.chatterState(me, now));
    });

    this.on('POST', '/my/clock-out', 'chatter', ({ me, now }) => {
      const shift = myOpenShift(me);
      onThisDevice(shift);
      db.clockOut(shift, 'chatter', now);
      return ok(db.chatterState(me, now));
    });

    this.on('POST', '/my/break', 'chatter', ({ me, body, now }) => {
      const shift = myOpenShift(me, 'Clock in first: breaks are part of a shift.');
      onThisDevice(shift);
      if (shift.breaks.some((b) => b.end === null)) conflict('on_break', 'You’re already on a break.');
      const choice = db.breakChoices(shift).find((c) => c.kind === body.kind) ?? bad('Say which break: long or short.');
      if (!choice.left) conflict('break_limit', `You’ve had all your ${choice.minutes}-minute breaks this shift.`);
      db.startBreak(shift, choice.kind, now);
      return ok(db.chatterState(me, now));
    });

    this.on('POST', '/my/break/end', 'chatter', ({ me, now }) => {
      const shift = myOpenShift(me);
      onThisDevice(shift);
      if (!shift.breaks.some((b) => b.end === null)) conflict('not_on_break', 'You’re not on a break.');
      db.endBreak(shift, now, 'chatter');
      return ok(db.chatterState(me, now));
    });

    this.on('POST', '/my/take-over', 'chatter', ({ me, now }) => {
      const shift = myOpenShift(me);
      shift.thisDevice = true;
      shift.deviceName = me.device;
      return ok(db.chatterState(me, now));
    });

    this.on('POST', '/my/activity', 'chatter', ({ me, body, now }) => {
      const shift = db.shifts.find((s) => s.id === body.shiftId && s.userId === me.id) ?? notFound('That shift isn’t one of yours.');
      const samples = body.samples;
      if (!Array.isArray(samples) || samples.length < 1 || samples.length > 300) bad('Send 1 to 300 samples at a time.');
      onThisDevice(shift);
      // Only samples inside the shift (and not older than 12 hours) are kept.
      const stored = (samples as ActivitySample[]).filter((sample) => {
        const at = now - Number(sample?.ago ?? 0);
        return Number.isFinite(at) && now - at <= 12 * HOUR && at >= shift.clockIn && (shift.clockOut === null || at <= shift.clockOut);
      }).length;
      return ok({ state: db.chatterState(me, now), stored });
    });

    this.on('PUT', '/my/shots', 'chatter', ({ me, query, now }) => {
      if (!db.settings.screenshots) conflict('shots_off', 'Screenshots are switched off (Settings → Screenshots).');
      const shiftId = queryInt(query, 'shiftId', 1, Number.MAX_SAFE_INTEGER, 'shiftId') ?? bad('Say which shift (shiftId).');
      const shift = db.shifts.find((s) => s.id === shiftId && s.userId === me.id) ?? notFound('That shift isn’t one of yours.');
      const capture = query.get('capture') ?? '';
      if (!/^[A-Za-z0-9-]{1,40}$/.test(capture)) bad('The capture id is letters, digits and dashes (at most 40).');
      const ago = queryInt(query, 'ago', 0, 12 * HOUR, 'ago') ?? 0;
      onThisDevice(shift);
      const at = now - ago;
      const inBreak = shift.breaks.some((b) => at >= b.start && at < (b.end ?? now));
      if (at < shift.clockIn || (shift.clockOut !== null && at > shift.clockOut) || inBreak) {
        conflict('shift_closed', 'That screenshot isn’t inside the shift.');
      }
      const screens = queryInt(query, 'screens', 1, 16, 'screens') ?? 1;
      const screen = queryInt(query, 'screen', 0, screens - 1, 'screen') ?? 0;
      const width = queryInt(query, 'width', 1, 20_000, 'width') ?? 1600;
      const height = queryInt(query, 'height', 1, 20_000, 'height') ?? 900;
      // A retry after a lost answer: the same capture and display are stored once.
      const same = db.shotsOf(shift.id).find((s) => s.capture === capture && s.screen === screen);
      if (same) return ok({ id: same.id }, 201);
      return ok({ id: db.uploadShot(shift, at, { capture, screen, screens, width, height }).id }, 201);
    });

    // ---- Admins: live ----
    this.on('GET', '/live', 'admin', ({ me, now }) => ok(db.liveBoard(me, now)));

    // ---- Admins: accounts ----
    const ROLE_ORDER = { head: 0, admin: 1, chatter: 2 } as const;
    const target = (id: string | undefined): MockUser => db.user(idParam(id)) ?? notFound('That account doesn’t exist any more.');
    /** The asker may change this account (admins change chatters; the Head Admin changes chatters and admins). */
    const mayChange = (me: MockUser, user: MockUser) => {
      if (user.role === 'chatter') return;
      if (me.role !== 'head') forbidden('Only the Head Admin can change admin accounts.');
    };
    const usernameTaken = (username: string, except?: number) =>
      db.users.some((u) => u.id !== except && u.username.toLowerCase() === username.toLowerCase());
    const teamField = (value: unknown): number | null => {
      if (value === null || value === undefined || value === '') return null;
      const id = Number(value);
      if (!Number.isInteger(id) || !db.team(id)) bad('That team doesn’t exist any more.');
      return id;
    };

    this.on('GET', '/users', 'admin', ({ me, now }) => {
      const users = [...db.users]
        .sort((a, b) => ROLE_ORDER[a.role] - ROLE_ORDER[b.role] || a.name.localeCompare(b.name))
        .map((u) => db.userView(u, me, now));
      return ok({ users, teams: db.teams.map((t) => db.teamView(t, now)) } satisfies { users: UserView[]; teams: TeamView[] });
    });

    this.on('POST', '/users', 'admin', ({ me, body, now }) => {
      const role = body.role;
      if (role !== 'chatter' && role !== 'admin') bad('Pick Chatter or Admin.');
      if (role === 'admin' && me.role !== 'head') forbidden('Only the Head Admin can add admins.');
      const username = typeof body.username === 'string' ? body.username.trim() : '';
      if (!USERNAME.test(username)) {
        bad('A username is 3 to 32 letters, digits, dots, dashes or underscores, starting with a letter or digit.');
      }
      if (usernameTaken(username)) conflict('taken', `Someone already has the username “${username}”.`);
      const name = textField(body, 'name', 'a name', 1, 60);
      const password = passwordField(body.password, 'the temporary password');
      const teamId = role === 'chatter' ? teamField(body.teamId) : null;
      const user = db.newUser({ role: role as 'chatter' | 'admin', username, name, password, teamId }, me);
      return ok({ user: db.userView(user, me, now) }, 201);
    });

    this.on('PATCH', '/users/:id', 'admin', ({ me, params, body, now }) => {
      const user = target(params.id);
      mayChange(me, user);
      const next = { ...user };
      if ('name' in body) next.name = textField(body, 'name', 'a name', 1, 60);
      if ('username' in body) {
        const username = typeof body.username === 'string' ? body.username.trim() : '';
        if (!USERNAME.test(username)) {
          bad('A username is 3 to 32 letters, digits, dots, dashes or underscores, starting with a letter or digit.');
        }
        if (usernameTaken(username, user.id)) conflict('taken', `Someone already has the username “${username}”.`);
        next.username = username;
      }
      if ('teamId' in body) {
        if (user.role !== 'chatter' && body.teamId !== null) bad('Only chatters are in teams.');
        next.teamId = teamField(body.teamId);
      }
      if ('disabled' in body) {
        if (typeof body.disabled !== 'boolean') bad('Switch the account on or off.');
        if (body.disabled && user.role === 'head') forbidden('The Head Admin can’t be switched off.');
        if (body.disabled && user.id === me.id) bad('You can’t switch off your own account.');
        next.disabled = body.disabled;
      }
      // Everything checked: save. Switching an account off signs it out and clocks it out.
      const switchedOff = next.disabled && !user.disabled;
      Object.assign(user, next);
      if (switchedOff) {
        const open = db.openShiftOf(user.id);
        if (open) db.clockOut(open, 'disabled', now);
      }
      return ok({ user: db.userView(user, me, now) });
    });

    this.on('POST', '/users/:id/password', 'admin', ({ me, params, body, now }) => {
      const user = target(params.id);
      mayChange(me, user);
      if (user.role === 'head') forbidden('The Head Admin changes their own password on the Account page.');
      user.password = passwordField(body.password, 'the temporary password');
      user.mustChangePassword = true;
      return ok({ user: db.userView(user, me, now) });
    });

    this.on('POST', '/users/:id/sign-out', 'admin', ({ me, params }) => {
      const user = target(params.id);
      mayChange(me, user);
      return ok({ ok: true });
    });

    this.on('DELETE', '/users/:id', 'admin', ({ me, params }) => {
      const user = target(params.id);
      if (user.role === 'head') forbidden('The Head Admin can’t be deleted.');
      if (user.role === 'admin' && me.role !== 'head') forbidden('Only the Head Admin can delete admins.');
      if (user.id === me.id) bad('You can’t delete your own account.');
      db.removeUser(user.id);
      return ok({ ok: true });
    });

    const chatterAt = (id: string | undefined) => {
      const user = target(id);
      if (user.role !== 'chatter') bad('Only chatters clock in.');
      return user;
    };

    this.on('POST', '/users/:id/capture', 'admin', ({ params, now }) => {
      const user = chatterAt(params.id);
      if (!db.settings.screenshots) conflict('shots_off', 'Screenshots are switched off (Settings → Screenshots).');
      const shift = db.openShiftOf(user.id) ?? conflict('not_clocked_in', `${user.name} isn’t clocked in.`);
      if (shift.breaks.some((b) => b.end === null)) conflict('on_break', `${user.name} is on a break: nothing is captured until it ends.`);
      shift.captureAskedAt = now;
      return ok({ ok: true, askedAt: iso(now) });
    });

    this.on('POST', '/users/:id/clock-out', 'admin', ({ params, now }) => {
      const user = chatterAt(params.id);
      const shift = db.openShiftOf(user.id) ?? conflict('not_clocked_in', `${user.name} isn’t clocked in.`);
      db.clockOut(shift, 'admin', now);
      return ok({ ok: true });
    });

    // ---- Admins: teams ----
    /** Checks a team's fields (the ones sent, over what it has now); gives the new values. */
    const teamValues = (body: Record<string, unknown>, current: { name: string; color: string; coverage: boolean; coverFrom: string | null; coverTo: string | null } | null, except?: number) => {
      const next = current ? { ...current } : { name: '', color: '', coverage: false, coverFrom: null as string | null, coverTo: null as string | null };
      if (!current || 'name' in body) next.name = textField(body, 'name', 'the team’s name', 1, 40);
      if (db.teams.some((t) => t.id !== except && t.name.toLowerCase() === next.name.toLowerCase())) conflict('taken', `There’s already a team called “${next.name}”.`);
      if (!current || 'color' in body) {
        if (typeof body.color !== 'string' || !COLOR.test(body.color)) bad('Pick a color for the team.');
        next.color = (body.color as string).toUpperCase();
      }
      if ('coverage' in body) {
        if (typeof body.coverage !== 'boolean') bad('Switch the coverage alert on or off.');
        next.coverage = body.coverage as boolean;
      }
      const time = (value: unknown) => (value === null || value === undefined || value === '' ? null : String(value));
      if ('coverFrom' in body) next.coverFrom = time(body.coverFrom);
      if ('coverTo' in body) next.coverTo = time(body.coverTo);
      if ((next.coverFrom === null) !== (next.coverTo === null)) bad('Set both times, or neither for all day.');
      if (next.coverFrom !== null && (!HHMM.test(next.coverFrom) || !HHMM.test(next.coverTo ?? ''))) bad('Use times like 08:00 or 22:30.');
      if (next.coverFrom !== null && next.coverFrom === next.coverTo) bad('The start and end can’t be the same time: leave both empty for all day.');
      return next;
    };

    this.on('GET', '/teams', 'admin', ({ now }) => ok({ teams: db.teams.map((t) => db.teamView(t, now)) }));

    this.on('POST', '/teams', 'admin', ({ body, now }) => {
      if (db.teams.length >= 50) bad('That’s already 50 teams.');
      const values = teamValues(body, null);
      const team = { id: db.newTeamId(), ...values, createdAt: now, coverageSince: now };
      db.teams.push(team);
      return ok({ team: db.teamView(team, now) }, 201);
    });

    this.on('PATCH', '/teams/:id', 'admin', ({ params, body, now }) => {
      const team = db.team(idParam(params.id)) ?? notFound('That team doesn’t exist any more.');
      const values = teamValues(body, team, team.id);
      const switchedOn = values.coverage && !team.coverage;
      const switchedOff = !values.coverage && team.coverage;
      Object.assign(team, values);
      if (switchedOn) team.coverageSince = now;
      if (switchedOff) db.resolveCoverage(team.id, now, 'The coverage alert was switched off.');
      return ok({ team: db.teamView(team, now) });
    });

    this.on('DELETE', '/teams/:id', 'admin', ({ params, now }) => {
      const team = db.team(idParam(params.id)) ?? notFound('That team doesn’t exist any more.');
      db.resolveCoverage(team.id, now, 'The team was deleted.');
      for (const u of db.users) if (u.teamId === team.id) u.teamId = null;
      db.teams = db.teams.filter((t) => t.id !== team.id);
      return ok({ ok: true });
    });

    // ---- Admins: violations ----
    const STATUSES = ['open', 'confirmed', 'dismissed'] as const;

    this.on('GET', '/violations', 'admin', ({ query }) => {
      const status = query.get('status') ?? 'open';
      if (status !== 'all' && !STATUSES.includes(status as ViolationStatus)) bad('Pick open, confirmed, dismissed or all.');
      const userId = queryInt(query, 'userId', 1, Number.MAX_SAFE_INTEGER, 'userId');
      const teamId = queryInt(query, 'teamId', 1, Number.MAX_SAFE_INTEGER, 'teamId');
      const from = queryDay(query, 'from');
      const to = queryDay(query, 'to');
      if (from && to && from > to) bad('The first day is after the last day.');
      const before = queryInt(query, 'before', 1, Number.MAX_SAFE_INTEGER, 'before');
      const limit = queryInt(query, 'limit', 1, 200, 'limit') ?? 50;
      const matching = db.violations.filter((v) => {
        const day = phtDayKey(v.from);
        return (
          (userId === null || v.userId === userId) &&
          (teamId === null || db.user(v.userId)?.teamId === teamId) &&
          (from === null || day >= from) &&
          (to === null || day <= to)
        );
      });
      const counts = {
        open: matching.filter((v) => v.status === 'open').length,
        confirmed: matching.filter((v) => v.status === 'confirmed').length,
        dismissed: matching.filter((v) => v.status === 'dismissed').length,
      };
      const list = matching
        .filter((v) => (status === 'all' || v.status === status) && (before === null || v.id < before))
        .sort((a, b) => b.id - a.id);
      const page = list.slice(0, limit);
      const answer: ViolationList = {
        violations: page.map((v) => db.violationView(v)),
        counts,
        next: list.length > limit ? page[page.length - 1].id : null,
      };
      return ok(answer);
    });

    const violation = (id: string | undefined) => db.violations.find((v) => v.id === idParam(id)) ?? notFound('That violation doesn’t exist any more.');

    this.on('GET', '/violations/:id', 'admin', ({ params }) => {
      const v = violation(params.id);
      // The screenshots taken in it, 5 minutes either side included.
      const shots = db
        .shotsOf(v.shiftId)
        .filter((s) => s.takenAt >= v.from - 5 * MIN && s.takenAt <= v.to + 5 * MIN)
        .sort((a, b) => a.takenAt - b.takenAt || a.screen - b.screen)
        .map((s) => db.shotView(s));
      return ok({ violation: db.violationView(v), minutes: db.minutesOf(v), shots } satisfies ViolationDetail);
    });

    this.on('PATCH', '/violations/:id', 'admin', ({ me, params, body, now }) => {
      const v = violation(params.id);
      if (!STATUSES.includes(body.status as ViolationStatus)) bad('Pick open, confirmed or dismissed.');
      let note: string | null | undefined;
      if ('note' in body) {
        if (body.note !== null && typeof body.note !== 'string') bad('A note is words.');
        note = typeof body.note === 'string' ? body.note.trim() || null : null;
        if (note && note.length > 500) bad('A note can be at most 500 characters.');
      }
      v.status = body.status as ViolationStatus;
      v.reviewedBy = v.status === 'open' ? null : me.name;
      v.reviewedAt = v.status === 'open' ? null : now;
      if (note !== undefined) v.note = note;
      // As the website: a review resolves the violation's alert; open again, the alert too.
      for (const a of db.alerts.filter((x) => x.violationId === v.id)) {
        a.resolvedAt = v.status === 'open' ? null : now;
        a.resolvedNote = v.status === 'open' ? null : `${v.status === 'confirmed' ? 'Confirmed' : 'Dismissed'} by ${me.name}.`;
      }
      return ok({ violation: db.violationView(v) });
    });

    // ---- Admins: shifts ----
    this.on('GET', '/shifts', 'admin', ({ query, now }) => {
      const userId = queryInt(query, 'userId', 1, Number.MAX_SAFE_INTEGER, 'userId');
      const teamId = queryInt(query, 'teamId', 1, Number.MAX_SAFE_INTEGER, 'teamId');
      const from = queryDay(query, 'from') ?? phtDayKeyAgo(6, now);
      const to = queryDay(query, 'to') ?? phtDayKey(now);
      if (from > to) bad('The first day is after the last day.');
      const shifts: ShiftSummary[] = db.shifts
        .filter((s) => {
          const day = phtDayKey(s.clockIn);
          return (userId === null || s.userId === userId) && (teamId === null || db.user(s.userId)?.teamId === teamId) && day >= from && day <= to;
        })
        .sort((a, b) => b.clockIn - a.clockIn)
        .slice(0, 500)
        .map((s) => db.summaryOf(s, now));
      return ok({ shifts });
    });

    this.on('GET', '/shifts/:id', 'admin', ({ params, now }) => {
      const shift = db.shifts.find((s) => s.id === idParam(params.id)) ?? notFound('That shift doesn’t exist any more.');
      return ok(db.shiftDetail(shift, now));
    });

    // Screenshot files: the window shows them with shotUrl() (co-img://); asked here they answer the picture's address.
    this.on('GET', '/shots/:id', 'admin', ({ params }) => {
      const shot = db.shot(idParam(params.id)) ?? notFound('That screenshot was deleted.');
      return ok({ id: shot.id, takenAt: iso(shot.takenAt) });
    });
    this.on('GET', '/shots/:id/thumb', 'admin', ({ params }) => {
      const shot = db.shot(idParam(params.id)) ?? notFound('That screenshot was deleted.');
      return ok({ id: shot.id, takenAt: iso(shot.takenAt) });
    });

    // ---- Admins: alerts ----
    this.on('GET', '/alerts', 'admin', ({ me, query }) => {
      const after = queryInt(query, 'after', 0, Number.MAX_SAFE_INTEGER, 'after') ?? 0;
      const limit = queryInt(query, 'limit', 1, 200, 'limit') ?? 50;
      const alerts = db.alerts
        .filter((a) => a.id > after)
        .sort((a, b) => b.id - a.id)
        .slice(0, limit)
        .map((a) => db.alertView(a, me));
      const answer: AlertList = { alerts, unread: db.unreadFor(me), latestId: Math.max(0, ...db.alerts.map((a) => a.id)) };
      return ok(answer);
    });

    this.on('POST', '/alerts/seen', 'admin', ({ me, body }) => {
      const upTo = Number(body.upTo);
      if (!Number.isInteger(upTo) || upTo < 0) bad('Say up to which alert (upTo).');
      db.seenUpTo.set(me.id, Math.max(db.seenUpTo.get(me.id) ?? 0, upTo));
      return ok({ unread: db.unreadFor(me) });
    });

    // ---- Admins: apps & sites ----
    this.on('GET', '/apps', 'admin', ({ query, now }) => {
      this.appDays = queryInt(query, 'days', 1, 90, 'days') ?? 7;
      return ok(db.appsBoard(this.appDays, now));
    });

    this.on('POST', '/apps/rules', 'admin', ({ me, body, now }) => {
      const pattern = textField(body, 'pattern', 'a word or name', 2, 60);
      const category = body.category;
      if (category !== 'chat' && category !== 'other') bad('Pick Chatting or Not chatting.');
      const same = db.rules.find((r) => r.pattern.toLowerCase() === pattern.toLowerCase());
      if (same) {
        Object.assign(same, { category: category as AppCategory, by: me.name, at: iso(now) });
      } else {
        if (db.rules.length >= 300) bad('That’s already 300 rules: undo some first.');
        db.rules.push({ id: db.newRuleId(), pattern, category: category as AppCategory, by: me.name, at: iso(now) });
      }
      return ok(db.appsBoard(this.appDays, now), 201);
    });

    this.on('DELETE', '/apps/rules/:id', 'admin', ({ params, now }) => {
      const id = idParam(params.id);
      if (!db.rules.some((r) => r.id === id)) notFound('That rule was already undone.');
      db.rules = db.rules.filter((r) => r.id !== id);
      return ok(db.appsBoard(this.appDays, now));
    });

    // ---- Settings ----
    const settingsBoard = (me: MockUser): SettingsBoard => ({
      settings: { ...db.settings },
      storage: {
        shots: db.shots.length,
        bytes: db.shots.reduce((sum, s) => sum + shotBytes(s.id), 0),
        freeBytes: 41_700_000_000,
      },
      canEdit: me.role === 'head',
      canEditBreaks: true,
    });

    this.on('GET', '/settings', 'admin', ({ me }) => ok(settingsBoard(me)));

    this.on('PUT', '/settings', 'admin', ({ me, body }) => {
      if (me.role !== 'head' && Object.keys(body).some((key) => !/Breaks?(Minutes|PerShift)$/.test(key))) {
        forbidden('Admins can change the breaks. Only the Head Admin can change the rest.');
      }
      const changes: Partial<Settings> = {};
      for (const [key, value] of Object.entries(body)) {
        const rule = SETTING_RULES[key as keyof Settings];
        if (!rule) bad(`There’s no setting called “${key}”.`);
        if (rule.kind === 'boolean') {
          if (typeof value !== 'boolean') bad(`“${rule.label}” is on or off.`);
        } else if (rule.kind === 'unlisted') {
          if (value !== 'chatting' && value !== 'other') bad(`“${rule.label}” is Chatting or Not chatting.`);
        } else {
          const [min, max] = rule.range!;
          if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
            bad(`“${rule.label}” must be a whole number from ${min} to ${max}${rule.unit ? ` ${rule.unit}` : ''}.`);
          }
        }
        (changes as Record<string, unknown>)[key] = value;
      }
      Object.assign(db.settings, changes);
      return ok(settingsBoard(me));
    });
  }
}
