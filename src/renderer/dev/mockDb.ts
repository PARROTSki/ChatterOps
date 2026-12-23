/*
  The mock's made-up agency, kept in memory: 3 teams, chatters in every state (one team with nobody clocked in), a few
  admins, a week of shifts with their minute-by-minute segments, breaks, violations and screenshots, alerts, apps and
  sites with rules, and the settings. Views turn it into the API's shapes (src/shared/api.ts); mockApi.ts answers the
  routes with them and mock.ts is the bridge around it. Time passes for real (tick()): open shifts grow, screenshots keep
  coming, breaks end, violations and coverage alerts happen.
*/
import type {
  ActivityState,
  AlertView,
  AppRule,
  AppView,
  AppsBoard,
  BreakChoice,
  BreakKind,
  BreakView,
  Breakdown,
  ChatterShift,
  ChatterState,
  ClosedBy,
  LiveBoard,
  LiveChatter,
  LiveShift,
  Me,
  MinuteView,
  PublicSettings,
  Role,
  Segment,
  Settings,
  ShiftDetail,
  ShiftSummary,
  ShotGroup,
  ShotView,
  TeamView,
  UserView,
  ViolationStatus,
  ViolationView,
} from '../../shared/api';
import { clock, phtDayKey } from '../../shared/time';
import { appKey, BUILT_IN_CHAT, BUILT_IN_OTHER, categorize } from './mockClassify';
import type { DrawSpec } from './mockScreens';

export const MIN = 60_000;
export const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
/** "Take a screenshot now" arrives with the chatter's app's next round (the real one: within about 30 s). */
const CAPTURE_DELAY_MS = 12_000;

export type ChatterScenario = 'out' | 'working' | 'warning' | 'break' | 'mac-permission' | 'other-device' | 'offline';

/** What's in front on a chatter's computer: the app, its window title, and how a screenshot of it looks. */
interface Front {
  app: string;
  title: string;
  draw: Omit<DrawSpec, 'seed' | 'w' | 'h'>;
}

/** Chat tools of every kind (the point: any of them counts), and the things that aren't chatting. */
const FRONTS = {
  fanvueChrome: { app: 'Google Chrome', title: 'Messages | Fanvue - Google Chrome', draw: { kind: 'chat', brand: 'Fanvue', color: '#0EA5A4', browser: true, url: 'fanvue.com/messages' } },
  fanvueEdge: { app: 'Microsoft Edge', title: 'Chats · Fanvue - Microsoft Edge', draw: { kind: 'chat', brand: 'Fanvue', color: '#0EA5A4', browser: true, url: 'fanvue.com/chats' } },
  onlyfansChrome: { app: 'Google Chrome', title: 'Messages | OnlyFans - Google Chrome', draw: { kind: 'chat', brand: 'OnlyFans', color: '#00AFF0', browser: true, url: 'onlyfans.com/my/chats' } },
  onlyfansSafari: { app: 'Safari', title: 'Chats — OnlyFans', draw: { kind: 'chat', brand: 'OnlyFans', color: '#00AFF0', browser: true, url: 'onlyfans.com/my/chats' } },
  infloww: { app: 'Infloww', title: 'Infloww — Inbox', draw: { kind: 'chat', brand: 'Infloww', color: '#7C5CFC', browser: false } },
  creatorhero: { app: 'CreatorHero', title: 'Inbox · CreatorHero', draw: { kind: 'chat', brand: 'CreatorHero', color: '#F97316', browser: false } },
  flirtflow: { app: 'FlirtFlow', title: 'FlirtFlow – Inbox (4)', draw: { kind: 'chat', brand: 'FlirtFlow', color: '#EC4899', browser: false } },
  telegram: { app: 'Telegram', title: 'Telegram', draw: { kind: 'chat', brand: 'Telegram', color: '#2AABEE', browser: false } },
  youtube: { app: 'Google Chrome', title: 'Funny cats compilation 2026 - YouTube - Google Chrome', draw: { kind: 'video', brand: 'YouTube', color: '#FF0033', browser: true, url: 'youtube.com/watch?v=kX3f9' } },
  netflix: { app: 'Microsoft Edge', title: 'Netflix - Microsoft Edge', draw: { kind: 'video', brand: 'Netflix', color: '#E50914', browser: true, url: 'netflix.com/watch' } },
  facebook: { app: 'Google Chrome', title: '(3) Facebook - Google Chrome', draw: { kind: 'feed', brand: 'Facebook', color: '#1877F2', browser: true, url: 'facebook.com' } },
  messenger: { app: 'Messenger', title: 'Messenger', draw: { kind: 'chat', brand: 'Messenger', color: '#0866FF', browser: false } },
  sheets: { app: 'Google Chrome', title: 'Shift tracker - Google Sheets - Google Chrome', draw: { kind: 'sheet', brand: 'Google Sheets', color: '#0F9D58', browser: true, url: 'docs.google.com/spreadsheets' } },
  notion: { app: 'Notion', title: 'Scripts & openers', draw: { kind: 'notes', brand: 'Notion', color: '#191919', browser: false } },
  spotify: { app: 'Spotify', title: 'Spotify Premium', draw: { kind: 'music', brand: 'Spotify', color: '#1DB954', browser: false } },
  desktop: { app: 'File Explorer', title: 'Downloads', draw: { kind: 'desktop', brand: 'Desktop', color: '#3B82F6', browser: false } },
} satisfies Record<string, Front>;

type FrontKey = keyof typeof FRONTS;

export interface MockUser {
  id: number;
  username: string;
  name: string;
  role: Role;
  /** Every made-up account starts with MOCK_PASSWORD. */
  password: string;
  teamId: number | null;
  disabled: boolean;
  mustChangePassword: boolean;
  createdAt: number;
  createdBy: string | null;
  lastLoginAt: number | null;
  lastSeenAt: number | null;
  appVersion: string | null;
  platform: string | null;
  device: string;
  screens: 1 | 2;
  tool: FrontKey;
  distractions: FrontKey[];
  second: FrontKey;
}

export interface MockTeam {
  id: number;
  name: string;
  color: string;
  coverage: boolean;
  coverFrom: string | null;
  coverTo: string | null;
  createdAt: number;
  /** When coverage was switched on (a gap counts from then at the earliest). */
  coverageSince: number;
}

export interface MockSegment {
  from: number;
  /** null = still going (an open shift's last segment). */
  to: number | null;
  state: ActivityState;
  front: FrontKey | null;
}

export interface MockBreak {
  id: number;
  kind: BreakKind;
  start: number;
  end: number | null;
  plannedEnd: number;
  endedBy: BreakView['endedBy'];
}

export interface MockShift {
  id: number;
  userId: number;
  clockIn: number;
  clockOut: number | null;
  closedBy: ClosedBy | null;
  note: string | null;
  deviceName: string;
  thisDevice: boolean;
  segments: MockSegment[];
  breaks: MockBreak[];
  captureAskedAt: number | null;
}

export interface MockShot {
  id: number;
  shiftId: number;
  userId: number;
  takenAt: number;
  capture: string;
  screen: number;
  screens: number;
  width: number;
  height: number;
  evidence: boolean;
  front: FrontKey;
}

export interface MockViolation {
  id: number;
  userId: number;
  shiftId: number;
  from: number;
  to: number;
  status: ViolationStatus;
  reviewedBy: string | null;
  reviewedAt: number | null;
  note: string | null;
  createdAt: number;
}

export interface MockAlert {
  id: number;
  kind: 'violation' | 'coverage';
  title: string;
  body: string | null;
  createdAt: number;
  resolvedAt: number | null;
  resolvedNote: string | null;
  userId: number | null;
  teamId: number | null;
  violationId: number | null;
}

/** A small seeded random number generator: the same agency every time. */
function seeded(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const iso = (t: number) => new Date(t).toISOString();
const minutes = (ms: number) => Math.max(0, Math.floor(ms / MIN));

/** What a clocked-in chatter is doing right now (the mock's starting point). */
interface Scene {
  /** Minutes since clock-in. */
  inAgo: number;
  /** Finished breaks: [kind, minutes after clock-in, length]. */
  breaks?: [BreakKind, number, number][];
  /** A break going on, started this many minutes ago. */
  onBreak?: [BreakKind, number];
  /** The latest stretches, oldest first, ending now: e.g. YouTube for 12 minutes. */
  tail?: { state: ActivityState; front?: FrontKey | null; minutes: number }[];
  /** A long quiet stretch earlier in the shift (makes a violation): [minutes after clock-in, length, what]. */
  quiet?: [number, number, FrontKey];
  device?: string;
  thisDevice?: boolean;
}

interface PersonSeed {
  username: string;
  name: string;
  team: number | null;
  tool: FrontKey;
  distractions: FrontKey[];
  second: FrontKey;
  screens?: 1 | 2;
  platform?: 'win32' | 'darwin';
  /** Clocked in now, or (null) not clocked in. */
  scene: Scene | null;
  /** Not clocked in: their last clock-out, minutes ago (null = never). */
  outAgo?: number | null;
  disabled?: boolean;
  mustChangePassword?: boolean;
  /** No shifts in the past week (a new account). */
  noHistory?: boolean;
}

/** The chatter the mock signs in as (?as=chatter), and the admins'. */
export const SIGNED_IN_CHATTER = 'mia';
/** The password of every made-up account. */
export const MOCK_PASSWORD = 'password';

function miaScene(scenario: ChatterScenario): Scene | null {
  switch (scenario) {
    case 'working':
      return { inAgo: 134.55, breaks: [['short', 62, 5]], tail: [{ state: 'chatting', minutes: 7 }] };
    case 'warning':
      return { inAgo: 152, breaks: [['long', 48, 20]], tail: [{ state: 'other', front: 'youtube', minutes: 6 }, { state: 'idle', minutes: 20 }] };
    case 'break':
      return { inAgo: 163, breaks: [['short', 44, 5]], onBreak: ['long', 2.25] };
    case 'other-device':
      return { inAgo: 96, tail: [{ state: 'chatting', minutes: 3 }], device: 'DESKTOP-4KQ2 (Windows)', thisDevice: false };
    case 'offline':
      return { inAgo: 78, tail: [{ state: 'chatting', minutes: 2 }] };
    default:
      return null;
  }
}

function people(scenario: ChatterScenario): PersonSeed[] {
  return [
    { username: 'mia', name: 'Mia Santos', team: 1, tool: 'fanvueChrome', distractions: ['youtube', 'facebook'], second: 'sheets', scene: miaScene(scenario), outAgo: 50 },
    {
      username: 'jasmine',
      name: 'Jasmine Cruz',
      team: 1,
      tool: 'infloww',
      distractions: ['messenger', 'spotify'],
      second: 'spotify',
      screens: 2,
      scene: { inAgo: 221, breaks: [['long', 70, 20], ['short', 160, 4]], tail: [{ state: 'chatting', minutes: 11 }] },
    },
    {
      username: 'andrea',
      name: 'Andrea Reyes',
      team: 1,
      tool: 'onlyfansChrome',
      distractions: ['youtube', 'netflix'],
      second: 'sheets',
      scene: { inAgo: 112, breaks: [['short', 30, 5]], quiet: [52, 34, 'youtube'], tail: [{ state: 'other', front: 'youtube', minutes: 12 }] },
    },
    {
      username: 'kyla',
      name: 'Kyla Ramos',
      team: 1,
      tool: 'flirtflow',
      distractions: ['facebook', 'sheets'],
      second: 'notion',
      scene: { inAgo: 241, breaks: [['short', 40, 5], ['long', 90, 20]], tail: [{ state: 'chatting', minutes: 9 }, { state: 'offline', minutes: 12 }] },
    },
    {
      username: 'nico',
      name: 'Nico Aquino',
      team: 1,
      tool: 'fanvueChrome',
      distractions: ['facebook', 'spotify'],
      second: 'sheets',
      scene: { inAgo: 199, breaks: [['long', 66, 18], ['short', 140, 5]], tail: [{ state: 'chatting', minutes: 5 }, { state: 'locked', minutes: 4 }] },
    },
    {
      username: 'carlo',
      name: 'Carlo Mendoza',
      team: 2,
      tool: 'fanvueEdge',
      distractions: ['facebook', 'netflix'],
      second: 'sheets',
      screens: 2,
      scene: { inAgo: 151, breaks: [['long', 58, 20]], tail: [{ state: 'other', front: 'facebook', minutes: 5 }, { state: 'idle', minutes: 22 }] },
    },
    {
      username: 'paolo',
      name: 'Paolo Garcia',
      team: 2,
      tool: 'telegram',
      distractions: ['youtube'],
      second: 'notion',
      scene: { inAgo: 186, breaks: [['short', 75, 5]], onBreak: ['long', 6] },
    },
    {
      username: 'bea',
      name: 'Bea Villanueva',
      team: 2,
      tool: 'creatorhero',
      distractions: ['messenger', 'notion'],
      second: 'notion',
      platform: 'darwin',
      scene: { inAgo: 71, tail: [{ state: 'chatting', minutes: 14 }, { state: 'static', minutes: 8 }] },
    },
    {
      username: 'ella',
      name: 'Ella Bautista',
      team: 2,
      tool: 'onlyfansSafari',
      distractions: ['netflix'],
      second: 'spotify',
      platform: 'darwin',
      scene: { inAgo: 46, tail: [{ state: 'chatting', minutes: 4 }] },
    },
    { username: 'joshua', name: 'Joshua Tan', team: 3, tool: 'infloww', distractions: ['youtube'], second: 'sheets', scene: null, outAgo: 25 },
    { username: 'rica', name: 'Rica Dela Cruz', team: 3, tool: 'creatorhero', distractions: ['facebook'], second: 'notion', scene: null, outAgo: 17 * 60 },
    {
      username: 'lara',
      name: 'Lara Flores',
      team: null,
      tool: 'fanvueChrome',
      distractions: ['youtube'],
      second: 'sheets',
      scene: null,
      outAgo: null,
      mustChangePassword: true,
      noHistory: true,
    },
    { username: 'ben', name: 'Ben Torres', team: 1, tool: 'fanvueChrome', distractions: ['youtube'], second: 'sheets', scene: null, outAgo: 3 * 24 * 60, disabled: true },
  ];
}

/** Each team's usual start (PHT hour) for the week's past shifts. */
const TEAM_START: Record<number, number> = { 1: 8, 2: 14, 3: 22 };

export interface MockDbOptions {
  scenario: ChatterScenario;
  /**
   * How the signed-in chatter's last shift ended when it wasn't them clocking out (the notice on the clock-in screen);
   * null = they clocked out themselves (no notice).
   */
  lastClosedBy: Exclude<ClosedBy, 'chatter'> | null;
  /** An agency with no chatters yet (admins' empty states). */
  empty?: boolean;
}

export class MockDb {
  users: MockUser[] = [];
  teams: MockTeam[] = [];
  shifts: MockShift[] = [];
  shots: MockShot[] = [];
  violations: MockViolation[] = [];
  alerts: MockAlert[] = [];
  rules: AppRule[] = [];
  /** Per admin: the newest alert id they've seen. */
  seenUpTo = new Map<number, number>();
  settings: Settings = {
    inactiveMinutes: 30,
    // On here, so the pretend data shows screenshots (the server starts with them off).
    screenshots: true,
    shotEveryMinutes: 5,
    longBreakMinutes: 20,
    longBreaksPerShift: 1,
    shortBreakMinutes: 5,
    shortBreaksPerShift: 2,
    idleSeconds: 180,
    unlistedCounts: 'chatting',
    requireScreenChange: true,
    warnChatters: true,
    coverMinutes: 15,
    offlineClockOutMinutes: 60,
    keepShotsDays: 7,
    keepEvidenceDays: 30,
    maxShotsMb: 1000,
  };
  /** The screenshots of each shift, and each screenshot by id (quick lookups for thumbnails). */
  private shotsByShift = new Map<number, MockShot[]>();
  private shotById = new Map<number, MockShot>();
  private nextIds = { user: 1, team: 4, shift: 1, shot: 1, break: 1, violation: 1, alert: 1, rule: 1 };
  private rand = seeded(20261211);

  constructor(options: MockDbOptions) {
    const now = Date.now();
    const midnight = (daysAgo: number) => Date.parse(`${phtDayKey(now)}T00:00:00+08:00`) - daysAgo * DAY;
    const r = this.rand;

    this.teams = [
      { id: 1, name: 'Aurora team', color: '#6366F1', coverage: true, coverFrom: '08:00', coverTo: '22:00', createdAt: now - 80 * DAY, coverageSince: now - 80 * DAY },
      { id: 2, name: 'Nova team', color: '#F97316', coverage: false, coverFrom: null, coverTo: null, createdAt: now - 80 * DAY, coverageSince: now - 80 * DAY },
      { id: 3, name: 'Luna team', color: '#14B8A6', coverage: true, coverFrom: null, coverTo: null, createdAt: now - 45 * DAY, coverageSince: now - 45 * DAY },
    ];

    // Admins first.
    const admin = (username: string, name: string, role: Role): MockUser => ({
      id: this.nextIds.user++,
      username,
      name,
      role,
      password: MOCK_PASSWORD,
      teamId: null,
      disabled: false,
      mustChangePassword: false,
      createdAt: now - 90 * DAY,
      createdBy: role === 'head' ? null : 'Dana Villareal',
      lastLoginAt: now - 2 * HOUR,
      lastSeenAt: now - 3 * MIN,
      appVersion: '1.0.0',
      platform: 'win32',
      device: 'OFFICE-PC (Windows)',
      screens: 1,
      tool: 'fanvueChrome',
      distractions: [],
      second: 'sheets',
    });
    this.users.push(admin('headadmin', 'Dana Villareal', 'head'), admin('lena', 'Lena Park', 'admin'), admin('marco', 'Marco Diaz', 'admin'));

    // Chatters, their open shifts now and their past week.
    type Plan = { user: MockUser; scene: Scene | null; seed: PersonSeed };
    const plans: Plan[] = [];
    for (const p of people(options.scenario)) {
      const platform = p.platform ?? 'win32';
      const user: MockUser = {
        id: this.nextIds.user++,
        username: p.username,
        name: p.name,
        role: 'chatter',
        password: MOCK_PASSWORD,
        teamId: p.team,
        disabled: Boolean(p.disabled),
        mustChangePassword: Boolean(p.mustChangePassword),
        createdAt: now - (p.noHistory ? 0.2 : 40 + Math.floor(r() * 30)) * DAY,
        createdBy: r() < 0.5 ? 'Lena Park' : 'Dana Villareal',
        lastLoginAt: p.noHistory ? null : now - (p.scene ? p.scene.inAgo * MIN : (p.outAgo ?? 60) * MIN + 8 * HOUR),
        lastSeenAt: null,
        appVersion: p.noHistory ? null : '1.0.0',
        platform: p.noHistory ? null : platform,
        device: `${p.username.toUpperCase()}-${platform === 'darwin' ? 'MACBOOK (Mac)' : 'LAPTOP (Windows)'}`,
        screens: p.screens ?? 1,
        tool: p.tool,
        distractions: p.distractions,
        second: p.second,
      };
      this.users.push(user);
      plans.push({ user, scene: p.scene, seed: p });
    }

    const shifts: MockShift[] = [];
    for (const { user, scene, seed } of plans) {
      const open = scene ? now - scene.inAgo * MIN : null;
      if (scene && open !== null) shifts.push(this.openShift(user, open, scene, now));
      if (seed.noHistory) continue;
      // Not clocked in: their last shift ended outAgo minutes ago.
      let before = open ?? now;
      if (!scene && seed.outAgo !== null && seed.outAgo !== undefined) {
        const end = now - seed.outAgo * MIN;
        const start = end - (6.5 + r() * 1.5) * HOUR;
        shifts.push(this.pastShift(user, start, end, seed));
        before = start;
      }
      // The week before, at the team's usual hours (with some days off).
      for (let daysAgo = 7; daysAgo >= 0; daysAgo--) {
        if (r() < 0.2) continue;
        const startHour = TEAM_START[seed.team ?? 0] ?? 10;
        const start = midnight(daysAgo) + startHour * HOUR + Math.floor(r() * 25) * MIN;
        const end = start + (7.6 + r() * 0.8) * HOUR;
        if (end > before - 2 * HOUR) continue;
        shifts.push(this.pastShift(user, start, end, seed));
      }
    }

    // The signed-in chatter's last shift was closed for them (the website, an admin…): the clock-in screen tells them.
    if (options.lastClosedBy) {
      const mia = this.users.find((u) => u.username === SIGNED_IN_CHATTER)!;
      const last = shifts.filter((s) => s.userId === mia.id && s.clockOut !== null).sort((a, b) => (b.clockOut ?? 0) - (a.clockOut ?? 0))[0];
      if (last) {
        last.closedBy = options.lastClosedBy;
        if (options.lastClosedBy === 'admin') last.note = 'Your shift ended at 8.';
      }
    }

    // Numbers in time order, like the website's.
    shifts.sort((a, b) => a.clockIn - b.clockIn);
    for (const s of shifts) s.id = this.nextIds.shift++;
    this.shifts = shifts;

    for (const s of shifts) this.makeShots(s, now);

    // Violations where someone went 30 minutes without chatting; older ones already reviewed.
    const found: Omit<MockViolation, 'id'>[] = [];
    for (const s of shifts) {
      for (const v of this.findViolations(s, now)) {
        const today = phtDayKey(v.from) === phtDayKey(now);
        const roll = r();
        const status: ViolationStatus = today ? 'open' : roll < 0.45 ? 'confirmed' : roll < 0.75 ? 'dismissed' : 'open';
        const reviewer = r() < 0.6 ? 'Lena Park' : 'Dana Villareal';
        found.push({
          userId: s.userId,
          shiftId: s.id,
          from: v.from,
          to: v.to,
          status,
          reviewedBy: status === 'open' ? null : reviewer,
          reviewedAt: status === 'open' ? null : v.to + (2 + r() * 20) * HOUR,
          note:
            status === 'dismissed'
              ? ['She was helping a new chatter on a call.', 'Internet was down in her area, she messaged the team.', 'Approved break that wasn’t logged.'][Math.floor(r() * 3)]
              : status === 'confirmed' && r() < 0.5
                ? 'Talked to him about it.'
                : null,
          createdAt: v.to + 2 * MIN,
        });
      }
    }
    found.sort((a, b) => a.from - b.from);
    for (const v of found) this.addViolation(v, false);

    // A team with nobody clocked in: its coverage alert, and older ones that were resolved.
    const luna = this.teams[2];
    const gap = this.teamGapSince(luna, now);
    const coverage: Omit<MockAlert, 'id'>[] = [
      {
        kind: 'coverage',
        title: `${luna.name}: nobody clocked in`,
        body: 'Nobody from the team has been clocked in for 15 minutes.',
        createdAt: now - 2 * DAY - 3 * HOUR,
        resolvedAt: now - 2 * DAY - 2.4 * HOUR,
        resolvedNote: 'Rica Dela Cruz clocked in.',
        userId: null,
        teamId: luna.id,
        violationId: null,
      },
    ];
    if (gap) {
      coverage.push({
        kind: 'coverage',
        title: `${luna.name}: nobody clocked in`,
        body: `Nobody from the team has been clocked in since ${clock(gap)}.`,
        createdAt: gap + this.settings.coverMinutes * MIN,
        resolvedAt: null,
        resolvedNote: null,
        userId: null,
        teamId: luna.id,
        violationId: null,
      });
    }
    for (const a of coverage) this.alerts.push({ ...a, id: 0 });
    this.alerts.sort((a, b) => a.createdAt - b.createdAt);
    for (const a of this.alerts) a.id = this.nextIds.alert++;
    this.nextIds.alert = this.alerts.length + 1;

    // Admins have seen everything older than two hours.
    const seen = Math.max(0, ...this.alerts.filter((a) => a.createdAt < now - 2 * HOUR).map((a) => a.id));
    for (const u of this.users) if (u.role !== 'chatter') this.seenUpTo.set(u.id, seen);

    this.rules = [
      { id: this.nextIds.rule++, pattern: 'telegram', category: 'chat', by: 'Lena Park', at: iso(now - 12 * DAY) },
      { id: this.nextIds.rule++, pattern: 'notion', category: 'other', by: 'Dana Villareal', at: iso(now - 6 * DAY) },
    ];

    for (const u of this.users) {
      if (u.role !== 'chatter') continue;
      const open = this.openShiftOf(u.id);
      u.lastSeenAt = open ? this.lastSeen(open, now) : (this.lastClockOut(u.id) ?? u.lastLoginAt);
    }

    // A brand-new agency: the teams are there, nobody else yet.
    if (options.empty) {
      for (const u of this.users.filter((x) => x.role === 'chatter')) this.removeUser(u.id);
      this.alerts = [];
    }
  }

  // ---- Making shifts ----------------------------------------------------------------------

  private front(key: FrontKey | null): Front | null {
    return key ? FRONTS[key] : null;
  }

  /** Mostly chatting, with short stretches of other things, from `from` to `to`. */
  private baseSegments(user: MockUser, from: number, to: number): MockSegment[] {
    const r = this.rand;
    const segs: MockSegment[] = [];
    let t = from;
    while (t < to) {
      const chat = (12 + r() * 32) * MIN;
      segs.push({ from: t, to: Math.min(t + chat, to), state: 'chatting', front: user.tool });
      t += chat;
      if (t >= to) break;
      const x = r();
      const blip =
        x < 0.45
          ? { state: 'other' as const, front: user.distractions[Math.floor(r() * user.distractions.length)] ?? 'youtube', len: 1.5 + r() * 5 }
          : x < 0.8
            ? { state: 'idle' as const, front: user.tool, len: 3 + r() * 4 }
            : x < 0.93
              ? { state: 'static' as const, front: user.tool, len: 3 + r() * 3 }
              : { state: 'locked' as const, front: null, len: 2 + r() * 5 };
      segs.push({ from: t, to: Math.min(t + blip.len * MIN, to), state: blip.state, front: blip.front });
      t += blip.len * MIN;
    }
    return segs;
  }

  /** Puts a stretch over whatever was there. */
  private paint(segs: MockSegment[], seg: MockSegment): MockSegment[] {
    const end = seg.to ?? Number.MAX_SAFE_INTEGER;
    const out: MockSegment[] = [];
    for (const s of segs) {
      const sEnd = s.to ?? Number.MAX_SAFE_INTEGER;
      if (sEnd <= seg.from || s.from >= end) {
        out.push(s);
        continue;
      }
      if (s.from < seg.from) out.push({ ...s, to: seg.from });
      if (sEnd > end) out.push({ ...s, from: end });
    }
    out.push(seg);
    return out.sort((a, b) => a.from - b.from);
  }

  /** Joins neighbors that are the same. */
  private merge(segs: MockSegment[]): MockSegment[] {
    const out: MockSegment[] = [];
    for (const s of segs) {
      const last = out[out.length - 1];
      if (last && last.state === s.state && last.front === s.front && last.to === s.from) last.to = s.to;
      else out.push({ ...s });
    }
    return out;
  }

  private pastShift(user: MockUser, start: number, end: number, seed: PersonSeed): MockShift {
    const r = this.rand;
    let segs = this.baseSegments(user, start, end);
    const breaks: MockBreak[] = [];
    // The long break, and one or both of the short ones around it.
    const taken: [BreakKind, number][] = [['long', 0.45 + r() * 0.1], ['short', 0.72 + r() * 0.1]];
    if (r() < 0.6) taken.unshift(['short', 0.25 + r() * 0.08]);
    for (const [kind, share] of taken) {
      const at = start + (end - start) * share;
      // Ended by itself, or back a little early.
      const planned = this.breakLength(kind);
      const length = planned * (r() < 0.5 ? 1 : 0.7 + r() * 0.25);
      breaks.push({ id: this.nextIds.break++, kind, start: at, end: at + length, plannedEnd: at + planned, endedBy: length >= planned ? 'auto' : 'chatter' });
      segs = this.paint(segs, { from: at, to: at + length, state: 'break', front: null });
    }
    // Sometimes a long stretch of not chatting (a violation), or the app not reporting for a while.
    if (r() < 0.4) {
      const at = start + (end - start) * (0.12 + r() * 0.12);
      const what = seed.distractions[Math.floor(r() * seed.distractions.length)] ?? 'youtube';
      const length = (31 + r() * 22) * MIN;
      segs = this.paint(segs, { from: at, to: at + length * 0.6, state: 'other', front: what });
      segs = this.paint(segs, { from: at + length * 0.6, to: at + length, state: 'idle', front: what });
    }
    if (r() < 0.12) {
      const at = start + (end - start) * (0.78 + r() * 0.1);
      segs = this.paint(segs, { from: at, to: at + (8 + r() * 14) * MIN, state: 'offline', front: null });
    }
    return {
      id: 0,
      userId: user.id,
      clockIn: start,
      clockOut: end,
      closedBy: r() < 0.06 ? 'admin' : 'chatter',
      note: null,
      deviceName: user.device,
      thisDevice: true,
      segments: this.merge(segs),
      breaks,
      captureAskedAt: null,
    };
  }

  private openShift(user: MockUser, clockIn: number, scene: Scene, now: number): MockShift {
    const tail = scene.tail ?? [];
    const tailMinutes = tail.reduce((sum, t) => sum + t.minutes, 0);
    const breakStart = scene.onBreak ? now - scene.onBreak[1] * MIN : null;
    const historyEnd = breakStart ?? now - tailMinutes * MIN;
    let segs = this.baseSegments(user, clockIn, historyEnd);
    // Chatting just before the latest stretch, so "not chatting" counts from there.
    segs = this.paint(segs, { from: Math.max(clockIn, historyEnd - 4 * MIN), to: historyEnd, state: 'chatting', front: user.tool });
    const breaks: MockBreak[] = [];
    for (const [kind, offset, length] of scene.breaks ?? []) {
      const at = clockIn + offset * MIN;
      const planned = this.breakLength(kind);
      breaks.push({ id: this.nextIds.break++, kind, start: at, end: at + length * MIN, plannedEnd: at + planned, endedBy: length * MIN >= planned ? 'auto' : 'chatter' });
      segs = this.paint(segs, { from: at, to: at + length * MIN, state: 'break', front: null });
    }
    if (scene.quiet) {
      const [offset, length, what] = scene.quiet;
      const at = clockIn + offset * MIN;
      segs = this.paint(segs, { from: at, to: at + length * 0.7 * MIN, state: 'other', front: what });
      segs = this.paint(segs, { from: at + length * 0.7 * MIN, to: at + length * MIN, state: 'idle', front: what });
      segs = this.paint(segs, { from: at + length * MIN, to: at + (length + 3) * MIN, state: 'chatting', front: user.tool });
    }
    segs = this.merge(segs);
    if (scene.onBreak && breakStart !== null) {
      const [kind] = scene.onBreak;
      breaks.push({ id: this.nextIds.break++, kind, start: breakStart, end: null, plannedEnd: breakStart + this.breakLength(kind), endedBy: null });
      segs.push({ from: breakStart, to: null, state: 'break', front: null });
    } else {
      let t = historyEnd;
      tail.forEach((stretch, i) => {
        const last = i === tail.length - 1;
        const front =
          stretch.state === 'offline' || stretch.state === 'locked'
            ? null
            : stretch.front !== undefined
              ? stretch.front
              : stretch.state === 'idle'
                ? (segs[segs.length - 1]?.front ?? user.tool)
                : user.tool;
        segs.push({ from: t, to: last ? null : t + stretch.minutes * MIN, state: stretch.state, front });
        t += stretch.minutes * MIN;
      });
    }
    return {
      id: 0,
      userId: user.id,
      clockIn,
      clockOut: null,
      closedBy: null,
      note: null,
      deviceName: scene.device ?? user.device,
      thisDevice: scene.thisDevice ?? true,
      segments: segs,
      breaks,
      captureAskedAt: null,
    };
  }

  /** A screenshot every few minutes while the screen was there to see (not on a break, locked or offline). */
  private makeShots(shift: MockShift, now: number) {
    const every = this.settings.shotEveryMinutes * MIN;
    const end = shift.clockOut ?? now;
    for (let t = shift.clockIn + MIN; t <= end; t += every) this.takeShot(shift, t);
  }

  /** Takes one screenshot (each display) of a shift at a time; skipped when there was nothing to see. */
  takeShot(shift: MockShift, at: number, force = false): MockShot[] {
    const seg = this.segmentAt(shift, at);
    if (!seg || (!force && (seg.state === 'break' || seg.state === 'offline' || seg.state === 'locked'))) return [];
    const user = this.user(shift.userId)!;
    const main: FrontKey = seg.front ?? 'desktop';
    const capture = `c${shift.id}-${Math.round(at / 1000)}`;
    const taken: MockShot[] = [];
    const add = (screen: number, front: FrontKey, width: number, height: number) => {
      const shot: MockShot = { id: this.nextIds.shot++, shiftId: shift.id, userId: shift.userId, takenAt: at, capture, screen, screens: user.screens, width, height, evidence: false, front };
      this.shots.push(shot);
      this.shotById.set(shot.id, shot);
      const list = this.shotsByShift.get(shift.id) ?? [];
      list.push(shot);
      this.shotsByShift.set(shift.id, list);
      taken.push(shot);
    };
    add(0, main, 1600, 900);
    if (user.screens === 2) add(1, user.second, 1600, 1000);
    return taken;
  }

  /** A screenshot the app uploaded (PUT /my/shots): one display of a capture, under the app's own capture id. */
  uploadShot(shift: MockShift, at: number, upload: { capture: string; screen: number; screens: number; width: number; height: number }): MockShot {
    const user = this.user(shift.userId)!;
    const seg = this.segmentAt(shift, at);
    const shot: MockShot = {
      id: this.nextIds.shot++,
      shiftId: shift.id,
      userId: shift.userId,
      takenAt: at,
      ...upload,
      evidence: false,
      front: upload.screen === 0 ? (seg?.front ?? 'desktop') : user.second,
    };
    this.shots.push(shot);
    this.shotById.set(shot.id, shot);
    this.shotsByShift.set(shift.id, [...this.shotsOf(shift.id), shot]);
    return shot;
  }

  segmentAt(shift: MockShift, at: number): MockSegment | null {
    return shift.segments.find((s) => s.from <= at && (s.to === null || s.to > at)) ?? null;
  }

  /** 30 minutes (inactiveMinutes) without chatting, breaks not counted; the website allows 2 minutes for late samples. */
  findViolations(shift: MockShift, now: number): { from: number; to: number }[] {
    const limit = this.settings.inactiveMinutes * MIN;
    const found: { from: number; to: number }[] = [];
    let start = shift.clockIn;
    for (const seg of shift.segments) {
      const end = seg.to ?? shift.clockOut ?? now;
      if (seg.state === 'chatting' || seg.state === 'break') {
        start = end;
        continue;
      }
      while (end - start >= limit) {
        const to = start + limit;
        if (shift.clockOut === null && to + 2 * MIN > now) break;
        found.push({ from: start, to });
        start = to;
      }
    }
    return found;
  }

  addViolation(v: Omit<MockViolation, 'id'>, withAlert = true): MockViolation {
    const violation: MockViolation = { ...v, id: this.nextIds.violation++ };
    this.violations.push(violation);
    for (const shot of this.shotsByShift.get(v.shiftId) ?? []) if (shot.takenAt >= v.from && shot.takenAt <= v.to) shot.evidence = true;
    const user = this.user(v.userId)!;
    const alert: MockAlert = {
      id: withAlert ? this.nextIds.alert++ : 0,
      kind: 'violation',
      title: `${user.name} wasn’t chatting for ${this.settings.inactiveMinutes} minutes`,
      body: this.summary(violation),
      createdAt: v.createdAt,
      resolvedAt: null,
      resolvedNote: null,
      userId: user.id,
      teamId: user.teamId,
      violationId: violation.id,
    };
    this.alerts.push(alert);
    return violation;
  }

  // ---- Lookups ------------------------------------------------------------------------

  user(id: number): MockUser | undefined {
    return this.users.find((u) => u.id === id);
  }

  team(id: number | null): MockTeam | undefined {
    return id === null ? undefined : this.teams.find((t) => t.id === id);
  }

  openShiftOf(userId: number): MockShift | undefined {
    return this.shifts.find((s) => s.userId === userId && s.clockOut === null);
  }

  shotsOf(shiftId: number): MockShot[] {
    return this.shotsByShift.get(shiftId) ?? [];
  }

  shot(id: number): MockShot | undefined {
    return this.shotById.get(id);
  }

  drawSpec(shot: MockShot): DrawSpec {
    return { ...FRONTS[shot.front].draw, seed: shot.id, w: shot.width, h: shot.height } as DrawSpec;
  }

  lastClockOut(userId: number): number | null {
    let latest: number | null = null;
    for (const s of this.shifts) if (s.userId === userId && s.clockOut !== null && (latest === null || s.clockOut > latest)) latest = s.clockOut;
    return latest;
  }

  /** When the app on their computer was last heard from. */
  lastSeen(shift: MockShift, now: number): number {
    const last = shift.segments[shift.segments.length - 1];
    if (last?.state === 'offline') return last.from;
    return now - 8_000;
  }

  /** A team with coverage on, members, inside its hours and nobody clocked in: since when. */
  teamGapSince(team: MockTeam, now: number): number | null {
    if (!team.coverage) return null;
    const members = this.users.filter((u) => u.role === 'chatter' && !u.disabled && u.teamId === team.id);
    if (!members.length || members.some((u) => this.openShiftOf(u.id))) return null;
    let hoursStart = 0;
    if (team.coverFrom && team.coverTo) {
      const at = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));
      const nowMin = Math.floor(((now + 8 * HOUR) % DAY) / MIN);
      const from = at(team.coverFrom);
      const to = at(team.coverTo);
      const inside = from < to ? nowMin >= from && nowMin < to : nowMin >= from || nowMin < to;
      if (!inside) return null;
      const startedMinutesAgo = (nowMin - from + 24 * 60) % (24 * 60);
      hoursStart = now - startedMinutesAgo * MIN;
    }
    const lastOut = Math.max(0, ...members.map((u) => this.lastClockOut(u.id) ?? 0));
    return Math.max(lastOut, hoursStart, team.coverageSince);
  }

  // ---- Views (the API's shapes) ----------------------------------------------------------

  publicSettings(): PublicSettings {
    const s = this.settings;
    return {
      inactiveMinutes: s.inactiveMinutes,
      screenshots: s.screenshots,
      shotEveryMinutes: s.shotEveryMinutes,
      longBreakMinutes: s.longBreakMinutes,
      longBreaksPerShift: s.longBreaksPerShift,
      shortBreakMinutes: s.shortBreakMinutes,
      shortBreaksPerShift: s.shortBreaksPerShift,
      idleSeconds: s.idleSeconds,
      unlistedCounts: s.unlistedCounts,
      requireScreenChange: s.requireScreenChange,
      warnChatters: s.warnChatters,
      coverMinutes: s.coverMinutes,
      sampleEverySeconds: 15,
      sendEverySeconds: 30,
    };
  }

  me(user: MockUser): Me {
    return {
      id: user.id,
      username: user.username,
      name: user.name,
      role: user.role,
      teamId: user.teamId,
      teamName: this.team(user.teamId)?.name ?? null,
      mustChangePassword: user.mustChangePassword,
      createdAt: iso(user.createdAt),
    };
  }

  teamView(team: MockTeam, now = Date.now()): TeamView {
    const members = this.users.filter((u) => u.role === 'chatter' && !u.disabled && u.teamId === team.id);
    const gap = this.teamGapSince(team, now);
    return {
      id: team.id,
      name: team.name,
      color: team.color,
      coverage: team.coverage,
      coverFrom: team.coverFrom,
      coverTo: team.coverTo,
      members: members.length,
      clockedIn: members.filter((u) => this.openShiftOf(u.id)).length,
      gapSince: gap ? iso(gap) : null,
      createdAt: iso(team.createdAt),
    };
  }

  userView(user: MockUser, viewer: MockUser, now = Date.now()): UserView {
    const head = viewer.role === 'head';
    const editable = user.role === 'chatter' || (head && user.role === 'admin') || (head && user.id === viewer.id);
    const open = this.openShiftOf(user.id);
    // A clocked-in chatter's app reports all the time.
    const lastSeen = open ? this.lastSeen(open, now) : user.lastSeenAt;
    return {
      id: user.id,
      username: user.username,
      name: user.name,
      role: user.role,
      teamId: user.teamId,
      teamName: this.team(user.teamId)?.name ?? null,
      disabled: user.disabled,
      mustChangePassword: user.mustChangePassword,
      createdAt: iso(user.createdAt),
      createdBy: user.createdBy,
      lastLoginAt: user.lastLoginAt ? iso(user.lastLoginAt) : null,
      lastSeenAt: lastSeen ? iso(lastSeen) : null,
      appVersion: user.appVersion,
      platform: user.platform,
      clockedIn: Boolean(open),
      editable,
      deletable: user.role !== 'head' && (user.role === 'chatter' || head),
    };
  }

  private breakLength(kind: BreakKind): number {
    return (kind === 'long' ? this.settings.longBreakMinutes : this.settings.shortBreakMinutes) * MIN;
  }

  /** The breaks a shift has, the long one first, and how many of each are left. */
  breakChoices(shift: MockShift): BreakChoice[] {
    const perShift = { long: this.settings.longBreaksPerShift, short: this.settings.shortBreaksPerShift };
    return (['long', 'short'] as const)
      .filter((kind) => perShift[kind] > 0)
      .map((kind) => ({
        kind,
        minutes: this.breakLength(kind) / MIN,
        perShift: perShift[kind],
        left: Math.max(0, perShift[kind] - shift.breaks.filter((b) => b.kind === kind).length),
      }));
  }

  breakView(b: MockBreak, now: number): BreakView {
    return {
      id: b.id,
      kind: b.kind,
      start: iso(b.start),
      end: b.end ? iso(b.end) : null,
      plannedEnd: iso(b.plannedEnd),
      endedBy: b.endedBy,
      minutes: minutes((b.end ?? now) - b.start),
    };
  }

  shotView(s: MockShot): ShotView {
    return { id: s.id, takenAt: iso(s.takenAt), capture: s.capture, screen: s.screen, screens: s.screens, width: s.width, height: s.height, evidence: s.evidence };
  }

  /** The latest capture (all its displays). */
  lastShotGroup(shiftId: number): ShotGroup | null {
    const list = this.shotsOf(shiftId);
    if (!list.length) return null;
    const latest = list.reduce((a, b) => (b.takenAt > a.takenAt ? b : a));
    const shots = list.filter((s) => s.capture === latest.capture).sort((a, b) => a.screen - b.screen);
    return { takenAt: iso(latest.takenAt), shots: shots.map((s) => this.shotView(s)) };
  }

  private stateMinutes(shift: MockShift, from: number, to: number): Partial<Record<ActivityState, number>> {
    const totals: Partial<Record<ActivityState, number>> = {};
    for (const seg of shift.segments) {
      const a = Math.max(seg.from, from);
      const b = Math.min(seg.to ?? to, to);
      if (b > a) totals[seg.state] = (totals[seg.state] ?? 0) + (b - a) / MIN;
    }
    return totals;
  }

  /** How long since the last chatting (breaks, the clock-in and the last violation restart the count). */
  notChatting(shift: MockShift, now: number): number {
    const last = shift.segments[shift.segments.length - 1];
    if (!last || last.state === 'break' || last.state === 'chatting') return 0;
    let start = shift.clockIn;
    for (const seg of shift.segments) if ((seg.state === 'chatting' || seg.state === 'break') && seg.to) start = Math.max(start, seg.to);
    for (const v of this.violations) if (v.shiftId === shift.id) start = Math.max(start, v.to);
    return minutes(now - start);
  }

  summaryOf(shift: MockShift, now = Date.now()): ShiftSummary {
    const user = this.user(shift.userId)!;
    const end = shift.clockOut ?? now;
    const breakMinutes = shift.breaks.reduce((sum, b) => sum + ((b.end ?? now) - b.start) / MIN, 0);
    const total = (end - shift.clockIn) / MIN;
    const work = Math.max(0, total - breakMinutes);
    const chatting = this.stateMinutes(shift, shift.clockIn, end).chatting ?? 0;
    return {
      id: shift.id,
      userId: user.id,
      userName: user.name,
      teamId: user.teamId,
      teamName: this.team(user.teamId)?.name ?? null,
      clockIn: iso(shift.clockIn),
      clockOut: shift.clockOut ? iso(shift.clockOut) : null,
      closedBy: shift.closedBy,
      minutes: Math.floor(total),
      breaks: shift.breaks.length,
      breakMinutes: Math.round(breakMinutes),
      workMinutes: Math.floor(work),
      chattingMinutes: Math.floor(chatting),
      chattingPct: work >= 1 ? Math.min(100, Math.round((chatting / work) * 100)) : null,
      violations: this.violations.filter((v) => v.shiftId === shift.id).length,
      open: shift.clockOut === null,
      deviceName: shift.deviceName,
    };
  }

  liveShift(shift: MockShift, now: number): LiveShift {
    const summary = this.summaryOf(shift, now);
    const last = shift.segments[shift.segments.length - 1];
    const onBreak = shift.breaks.find((b) => b.end === null);
    const known = [...shift.segments].reverse().find((s) => s.front && s.state !== 'offline');
    const front = this.front(last?.front ?? null) ?? (last?.state === 'idle' ? this.front(known?.front ?? null) : null);
    return {
      id: shift.id,
      clockIn: iso(shift.clockIn),
      minutes: summary.minutes,
      breaks: summary.breaks,
      breakMinutes: summary.breakMinutes,
      onBreak: onBreak ? { since: iso(onBreak.start), until: iso(onBreak.plannedEnd) } : null,
      status: onBreak ? 'break' : (last?.state ?? 'chatting'),
      statusAt: iso(last?.state === 'offline' ? last.from : now - 8_000),
      app: front?.app ?? null,
      title: front?.title ?? null,
      notChattingMinutes: onBreak ? 0 : this.notChatting(shift, now),
      chattingPct: summary.chattingPct,
      violations: summary.violations,
      lastShot: this.lastShotGroup(shift.id),
      captureAskedAt: shift.captureAskedAt ? iso(shift.captureAskedAt) : null,
      lastSeenAt: iso(this.lastSeen(shift, now)),
      deviceName: shift.deviceName,
    };
  }

  liveBoard(viewer: MockUser, now = Date.now()): LiveBoard {
    const chatters = this.users
      .filter((u) => u.role === 'chatter' && !u.disabled)
      .map((u): LiveChatter => {
        const open = this.openShiftOf(u.id);
        const shift = open ? this.liveShift(open, now) : null;
        const today = phtDayKey(now);
        return {
          id: u.id,
          name: u.name,
          username: u.username,
          teamId: u.teamId,
          status: shift ? shift.status : 'out',
          shift,
          lastClockOut: (() => {
            const t = this.lastClockOut(u.id);
            return t ? iso(t) : null;
          })(),
          violationsToday: this.violations.filter((v) => v.userId === u.id && phtDayKey(v.from) === today).length,
          appVersion: u.appVersion,
          platform: u.platform,
        };
      })
      .sort((a, b) => Number(Boolean(b.shift)) - Number(Boolean(a.shift)) || a.name.localeCompare(b.name));
    return { now: iso(now), teams: this.teams.map((t) => this.teamView(t, now)), chatters, unreadAlerts: this.unreadFor(viewer), settings: this.publicSettings() };
  }

  chatterShift(shift: MockShift, now: number): ChatterShift {
    const live = this.liveShift(shift, now);
    return {
      id: shift.id,
      clockIn: live.clockIn,
      minutes: live.minutes,
      breaks: shift.breaks.map((b) => this.breakView(b, now)),
      onBreak: (() => {
        const b = shift.breaks.find((x) => x.end === null);
        return b ? { id: b.id, since: iso(b.start), until: iso(b.plannedEnd) } : null;
      })(),
      breakChoices: this.breakChoices(shift),
      status: live.status,
      statusAt: live.statusAt,
      app: live.app,
      title: live.title,
      notChattingMinutes: live.notChattingMinutes,
      chattingMinutes: this.summaryOf(shift, now).chattingMinutes,
      violations: live.violations,
      lastShotAt: live.lastShot?.takenAt ?? null,
      captureNow: shift.captureAskedAt !== null && this.settings.screenshots,
      deviceName: shift.deviceName,
      thisDevice: shift.thisDevice,
    };
  }

  chatterState(user: MockUser, now = Date.now()): ChatterState {
    const open = this.openShiftOf(user.id);
    const today = phtDayKey(now);
    const mine = this.shifts.filter((s) => s.userId === user.id);
    const closed = mine.filter((s) => s.clockOut !== null).sort((a, b) => (b.clockOut ?? 0) - (a.clockOut ?? 0))[0];
    const lastShift =
      closed && closed.closedBy !== 'chatter' && now - (closed.clockOut ?? 0) < 12 * HOUR
        ? { id: closed.id, clockIn: iso(closed.clockIn), clockOut: iso(closed.clockOut!), closedBy: closed.closedBy!, note: closed.note }
        : null;
    const todays = mine.filter((s) => phtDayKey(s.clockIn) === today);
    return {
      now: iso(now),
      shift: open ? this.chatterShift(open, now) : null,
      lastShift,
      today: {
        minutes: todays.reduce((sum, s) => sum + this.summaryOf(s, now).workMinutes, 0),
        breaks: todays.reduce((sum, s) => sum + s.breaks.length, 0),
        violations: this.violations.filter((v) => v.userId === user.id && phtDayKey(v.from) === today).length,
      },
      settings: this.publicSettings(),
    };
  }

  breakdown(v: MockViolation): Breakdown {
    const shift = this.shifts.find((s) => s.id === v.shiftId);
    const states: Breakdown['states'] = {};
    const apps = new Map<string, { label: string; kind: 'app' | 'site'; title: string | null; minutes: number }>();
    for (const seg of shift?.segments ?? []) {
      const a = Math.max(seg.from, v.from);
      const b = Math.min(seg.to ?? v.to, v.to);
      if (b <= a) continue;
      const m = (b - a) / MIN;
      states[seg.state] = Math.round(((states[seg.state] ?? 0) + m) * 10) / 10;
      const front = this.front(seg.front);
      const key = front ? appKey(front.app, front.title) : null;
      if (front && key) {
        const entry = apps.get(key.key) ?? { label: key.label, kind: key.kind, title: front.title, minutes: 0 };
        entry.minutes += m;
        apps.set(key.key, entry);
      }
    }
    for (const k of Object.keys(states) as ActivityState[]) states[k] = Math.round(states[k] ?? 0);
    return {
      states,
      apps: [...apps.values()]
        .map((a) => ({ ...a, minutes: Math.round(a.minutes) }))
        .sort((a, b) => b.minutes - a.minutes)
        .slice(0, 8),
    };
  }

  /** The app or site in front the longest while not chatting, with the browser it was in ("YouTube in Google Chrome"). */
  private topOther(v: MockViolation): string | null {
    const shift = this.shifts.find((s) => s.id === v.shiftId);
    const totals = new Map<string, { words: string; minutes: number }>();
    for (const seg of shift?.segments ?? []) {
      if (seg.state !== 'other') continue;
      const front = this.front(seg.front);
      const key = front ? appKey(front.app, front.title) : null;
      const m = (Math.min(seg.to ?? v.to, v.to) - Math.max(seg.from, v.from)) / MIN;
      if (!front || !key || m <= 0) continue;
      const entry = totals.get(key.key) ?? { words: key.kind === 'site' ? `${key.label} in ${front.app}` : key.label, minutes: 0 };
      entry.minutes += m;
      totals.set(key.key, entry);
    }
    return [...totals.values()].sort((a, b) => b.minutes - a.minutes)[0]?.words ?? null;
  }

  /** "Not chatting for 30 minutes: YouTube in Google Chrome 18 min, idle 12 min." */
  summary(v: MockViolation): string {
    const b = this.breakdown(v);
    const parts: string[] = [];
    const other = b.states.other ?? 0;
    if (other) parts.push(`${this.topOther(v) ?? 'other apps'} ${Math.round(other)} min`);
    const words: Partial<Record<ActivityState, string>> = { idle: 'idle', static: 'screen not changing', locked: 'locked', offline: 'app not reporting' };
    for (const [state, word] of Object.entries(words) as [ActivityState, string][]) {
      const m = b.states[state];
      if (m) parts.push(`${word} ${Math.round(m)} min`);
    }
    return `Not chatting for ${Math.round((v.to - v.from) / MIN)} minutes${parts.length ? `: ${parts.join(', ')}` : ''}.`;
  }

  violationView(v: MockViolation): ViolationView {
    const user = this.user(v.userId)!;
    const breakdown = this.breakdown(v);
    const inside = this.shotsOf(v.shiftId).filter((s) => s.takenAt >= v.from && s.takenAt <= v.to && s.screen === 0);
    const step = Math.max(1, Math.floor(inside.length / 4));
    const preview = inside.filter((_, i) => i % step === 0).slice(0, 4);
    return {
      id: v.id,
      userId: user.id,
      userName: user.name,
      teamId: user.teamId,
      teamName: this.team(user.teamId)?.name ?? null,
      shiftId: v.shiftId,
      kind: 'inactive',
      from: iso(v.from),
      to: iso(v.to),
      minutes: Math.round((v.to - v.from) / MIN),
      summary: this.summary(v),
      breakdown,
      status: v.status,
      reviewedBy: v.reviewedBy,
      reviewedAt: v.reviewedAt ? iso(v.reviewedAt) : null,
      note: v.note,
      createdAt: iso(v.createdAt),
      preview: preview.map((s) => this.shotView(s)),
    };
  }

  minutesOf(v: MockViolation): MinuteView[] {
    const shift = this.shifts.find((s) => s.id === v.shiftId);
    const out: MinuteView[] = [];
    for (let t = v.from; t < v.to; t += MIN) {
      const seg = shift ? this.segmentAt(shift, t + MIN / 2) : null;
      const front = this.front(seg?.front ?? null);
      out.push({ at: iso(t), state: seg?.state ?? 'offline', app: front?.app ?? null, title: front?.title ?? null });
    }
    return out;
  }

  shiftDetail(shift: MockShift, now = Date.now()): ShiftDetail {
    const end = shift.clockOut ?? now;
    const segments: Segment[] = shift.segments.map((s) => {
      const front = this.front(s.front);
      return { from: iso(s.from), to: iso(s.to ?? end), state: s.state, app: front?.app ?? null, title: front?.title ?? null };
    });
    return {
      shift: this.summaryOf(shift, now),
      breaks: shift.breaks.map((b) => this.breakView(b, now)),
      segments,
      shots: [...this.shotsOf(shift.id)].sort((a, b) => a.takenAt - b.takenAt || a.screen - b.screen).map((s) => this.shotView(s)),
      violations: this.violations.filter((v) => v.shiftId === shift.id).map((v) => this.violationView(v)),
    };
  }

  alertView(a: MockAlert, viewer: MockUser): AlertView {
    return {
      id: a.id,
      kind: a.kind,
      title: a.title,
      body: a.body,
      createdAt: iso(a.createdAt),
      resolvedAt: a.resolvedAt ? iso(a.resolvedAt) : null,
      resolvedNote: a.resolvedNote,
      userId: a.userId,
      teamId: a.teamId,
      violationId: a.violationId,
      unread: a.id > (this.seenUpTo.get(viewer.id) ?? 0),
    };
  }

  unreadFor(viewer: MockUser | null): number {
    if (!viewer || viewer.role === 'chatter') return 0;
    const seen = this.seenUpTo.get(viewer.id) ?? 0;
    return this.alerts.filter((a) => a.id > seen).length;
  }

  appsBoard(days: number, now = Date.now()): AppsBoard {
    const since = now - days * DAY;
    const seen = new Map<string, { label: string; kind: 'app' | 'site'; title: string; app: string; minutes: number; chatters: Set<number>; lastSeen: number; best: number }>();
    for (const shift of this.shifts) {
      for (const seg of shift.segments) {
        const front = this.front(seg.front);
        if (!front || seg.state === 'break' || seg.state === 'offline' || seg.state === 'locked') continue;
        const a = Math.max(seg.from, since);
        const b = seg.to ?? now;
        if (b <= a) continue;
        const key = appKey(front.app, front.title);
        if (!key) continue;
        const entry = seen.get(key.key) ?? { label: key.label, kind: key.kind, title: front.title, app: front.app, minutes: 0, chatters: new Set<number>(), lastSeen: 0, best: 0 };
        entry.minutes += (b - a) / MIN;
        entry.chatters.add(shift.userId);
        entry.lastSeen = Math.max(entry.lastSeen, b);
        seen.set(key.key, entry);
      }
    }
    const apps: AppView[] = [...seen.entries()]
      .map(([key, e]) => {
        const c = categorize(e.app, e.title, this.rules);
        return {
          key,
          label: e.label,
          kind: e.kind,
          exampleTitle: e.title.replace(/\s+[-—–]\s+(google chrome|microsoft edge|mozilla firefox)$/i, ''),
          minutes: Math.round(e.minutes),
          chatters: e.chatters.size,
          lastSeen: iso(e.lastSeen),
          category: c.category,
          countsAs: c.category === 'chat' ? 'chatting' : c.category === 'other' ? 'other' : this.settings.unlistedCounts,
          source: c.source,
          ruleId: c.ruleId,
          matched: c.matched,
        } satisfies AppView;
      })
      .sort((a, b) => b.minutes - a.minutes)
      .slice(0, 300);
    return { days, apps, rules: [...this.rules], builtIn: { chat: [...BUILT_IN_CHAT], other: [...BUILT_IN_OTHER] }, unlistedCounts: this.settings.unlistedCounts };
  }

  // ---- Changes as time passes ----------------------------------------------------------

  /**
   * Time passing: open shifts take screenshots on time (and the ones admins asked for), breaks end by themselves,
   * violations happen, and teams left without anyone clocked in get their coverage alert.
   * Gives what changed so the bridge can tell the window.
   */
  tick(now = Date.now()): { newAlerts: MockAlert[]; brokeOff: number[] } {
    const newAlerts: MockAlert[] = [];
    const brokeOff: number[] = [];
    for (const shift of this.shifts.filter((s) => s.clockOut === null)) {
      // A break past its planned end ends by itself.
      const open = shift.breaks.find((b) => b.end === null);
      if (open && now >= open.plannedEnd) {
        this.endBreak(shift, open.plannedEnd, 'auto');
        brokeOff.push(shift.userId);
      }
      // A screenshot an admin asked for (not while the app isn't reporting: it never hears the request).
      const last = shift.segments[shift.segments.length - 1];
      if (shift.captureAskedAt !== null && now - shift.captureAskedAt >= CAPTURE_DELAY_MS && last?.state !== 'offline' && last?.state !== 'break') {
        this.takeShot(shift, now, true);
        shift.captureAskedAt = null;
      }
      // A screenshot when one is due.
      const list = this.shotsOf(shift.id);
      const lastShot = list.length ? Math.max(...list.map((s) => s.takenAt)) : shift.clockIn;
      if (now - lastShot >= this.settings.shotEveryMinutes * MIN) this.takeShot(shift, now);
      // Violations the website would make now.
      for (const v of this.findViolations(shift, now)) {
        if (this.violations.some((x) => x.shiftId === shift.id && x.from === v.from)) continue;
        const made = this.addViolation({ userId: shift.userId, shiftId: shift.id, from: v.from, to: v.to, status: 'open', reviewedBy: null, reviewedAt: null, note: null, createdAt: now });
        newAlerts.push(this.alerts.find((a) => a.violationId === made.id)!);
      }
    }
    // Team coverage: one alert per gap, after coverMinutes with nobody clocked in during the team's hours.
    for (const team of this.teams) {
      const gap = this.teamGapSince(team, now);
      if (gap === null || now - gap < this.settings.coverMinutes * MIN) continue;
      if (this.alerts.some((a) => a.kind === 'coverage' && a.teamId === team.id && a.resolvedAt === null)) continue;
      const alert: MockAlert = {
        id: this.nextIds.alert++,
        kind: 'coverage',
        title: `${team.name}: nobody clocked in`,
        body: `Nobody from the team has been clocked in since ${clock(gap)}.`,
        createdAt: now,
        resolvedAt: null,
        resolvedNote: null,
        userId: null,
        teamId: team.id,
        violationId: null,
      };
      this.alerts.push(alert);
      newAlerts.push(alert);
    }
    return { newAlerts, brokeOff };
  }

  /** A team's coverage alert is over (someone clocked in, coverage switched off, the team deleted). */
  resolveCoverage(teamId: number | null, now: number, note: string) {
    for (const a of this.alerts) {
      if (a.kind === 'coverage' && a.teamId === teamId && teamId !== null && a.resolvedAt === null) {
        a.resolvedAt = now;
        a.resolvedNote = note;
      }
    }
  }

  // ---- Chatter actions -----------------------------------------------------------------

  clockIn(user: MockUser, now = Date.now()): MockShift {
    const shift: MockShift = {
      id: this.nextIds.shift++,
      userId: user.id,
      clockIn: now,
      clockOut: null,
      closedBy: null,
      note: null,
      deviceName: user.device,
      thisDevice: true,
      segments: [{ from: now, to: null, state: 'chatting', front: user.tool }],
      breaks: [],
      captureAskedAt: null,
    };
    this.shifts.push(shift);
    // The app takes a screenshot right after clocking in.
    this.takeShot(shift, now);
    this.resolveCoverage(user.teamId, now, `${user.name} clocked in.`);
    return shift;
  }

  clockOut(shift: MockShift, closedBy: ClosedBy, now = Date.now()) {
    const open = shift.breaks.find((b) => b.end === null);
    if (open) open.end = now;
    if (open) open.endedBy = closedBy === 'admin' ? 'admin' : 'clock-out';
    const last = shift.segments[shift.segments.length - 1];
    if (last && last.to === null) last.to = now;
    shift.clockOut = now;
    shift.closedBy = closedBy;
    shift.captureAskedAt = null;
  }

  startBreak(shift: MockShift, kind: BreakKind, now = Date.now()): MockBreak {
    const b: MockBreak = { id: this.nextIds.break++, kind, start: now, end: null, plannedEnd: now + this.breakLength(kind), endedBy: null };
    shift.breaks.push(b);
    const last = shift.segments[shift.segments.length - 1];
    if (last && last.to === null) last.to = now;
    shift.segments.push({ from: now, to: null, state: 'break', front: null });
    return b;
  }

  endBreak(shift: MockShift, at: number, endedBy: BreakView['endedBy']) {
    const b = shift.breaks.find((x) => x.end === null);
    if (!b) return;
    b.end = at;
    b.endedBy = endedBy;
    const last = shift.segments[shift.segments.length - 1];
    if (last && last.to === null) last.to = at;
    const user = this.user(shift.userId)!;
    shift.segments.push({ from: at, to: null, state: 'chatting', front: user.tool });
    // The app takes a screenshot right after a break too.
    this.takeShot(shift, at);
  }

  removeUser(id: number) {
    const shiftIds = new Set(this.shifts.filter((s) => s.userId === id).map((s) => s.id));
    this.users = this.users.filter((u) => u.id !== id);
    this.shifts = this.shifts.filter((s) => s.userId !== id);
    for (const sid of shiftIds) {
      for (const shot of this.shotsByShift.get(sid) ?? []) this.shotById.delete(shot.id);
      this.shotsByShift.delete(sid);
    }
    this.shots = this.shots.filter((s) => !shiftIds.has(s.shiftId));
    this.violations = this.violations.filter((v) => v.userId !== id);
    this.alerts = this.alerts.filter((a) => a.userId !== id);
  }

  newUser(input: { role: Role; username: string; name: string; password: string; teamId: number | null }, by: MockUser): MockUser {
    const user: MockUser = {
      id: this.nextIds.user++,
      username: input.username,
      name: input.name,
      role: input.role,
      password: input.password,
      teamId: input.role === 'chatter' ? input.teamId : null,
      disabled: false,
      mustChangePassword: true,
      createdAt: Date.now(),
      createdBy: by.name,
      lastLoginAt: null,
      lastSeenAt: null,
      appVersion: null,
      platform: null,
      device: `${input.username.toUpperCase()}-LAPTOP (Windows)`,
      screens: 1,
      tool: 'fanvueChrome',
      distractions: ['youtube'],
      second: 'sheets',
    };
    this.users.push(user);
    if (user.role !== 'chatter') this.seenUpTo.set(user.id, Math.max(0, ...this.alerts.map((a) => a.id)));
    return user;
  }

  newTeamId(): number {
    return this.nextIds.team++;
  }

  newRuleId(): number {
    return this.nextIds.rule++;
  }
}
