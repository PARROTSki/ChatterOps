/*
  The ChatterOps API's shapes: what the server (the database) answers and takes.
  docs/API.md says what each route does. The server mirrors these in its own code: change both together.
  Times are ISO 8601 UTC strings; days are Philippine calendar days "YYYY-MM-DD".
*/

export type Role = 'head' | 'admin' | 'chatter';

/** What the website last saw a chatter doing. `offline` = clocked in but the app isn't reporting; `out` = not clocked in. */
export type ActivityState = 'chatting' | 'other' | 'idle' | 'static' | 'locked' | 'offline' | 'break';
export type LiveStatus = ActivityState | 'out';

/** A break is a long one or a short one: how long each lasts, and how many a shift has, are in the settings. */
export type BreakKind = 'long' | 'short';

export interface Me {
  id: number;
  username: string;
  name: string;
  role: Role;
  teamId: number | null;
  teamName: string | null;
  mustChangePassword: boolean;
  createdAt: string;
}

/** The settings every signed-in account gets (the monitoring rules). */
export interface PublicSettings {
  inactiveMinutes: number;
  /** Screenshots are taken (every shotEveryMinutes, and when an admin asks); off = none are taken. A server from before sends none: on. */
  screenshots: boolean;
  shotEveryMinutes: number;
  longBreakMinutes: number;
  /** 0 = none. */
  longBreaksPerShift: number;
  shortBreakMinutes: number;
  shortBreaksPerShift: number;
  idleSeconds: number;
  /** How an app or site on no list counts (docs/API.md: How "chatting" is decided). */
  unlistedCounts: 'chatting' | 'other';
  requireScreenChange: boolean;
  warnChatters: boolean;
  coverMinutes: number;
  /** How often the app samples activity, and sends what it sampled. */
  sampleEverySeconds: number;
  sendEverySeconds: number;
}

/** Everything the Head Admin can change (Settings); every admin can change the breaks. */
export interface Settings {
  inactiveMinutes: number;
  screenshots: boolean;
  shotEveryMinutes: number;
  longBreakMinutes: number;
  longBreaksPerShift: number;
  shortBreakMinutes: number;
  shortBreaksPerShift: number;
  idleSeconds: number;
  unlistedCounts: 'chatting' | 'other';
  requireScreenChange: boolean;
  warnChatters: boolean;
  coverMinutes: number;
  offlineClockOutMinutes: number;
  keepShotsDays: number;
  keepEvidenceDays: number;
  maxShotsMb: number;
}

export interface SettingsBoard {
  settings: Settings;
  storage: { shots: number; bytes: number; freeBytes: number | null };
  /** All of them (the Head Admin). */
  canEdit: boolean;
  /** The breaks (every admin). */
  canEditBreaks: boolean;
}

export interface LoginAnswer {
  token: string;
  expiresAt: string;
  me: Me;
  settings: PublicSettings;
  now: string;
}

export interface MeAnswer {
  me: Me;
  settings: PublicSettings;
  now: string;
}

// ---- Chatters ----------------------------------------------------------------------------

export interface ActivitySample {
  /** Milliseconds between taking the sample and sending it (≥ 0). */
  ago: number;
  /** Seconds since the last keyboard or mouse input. */
  idle: number;
  /** The screen was locked or the computer asleep. */
  locked?: boolean;
  /** The app in front ("Google Chrome"), ≤ 80 characters; null = couldn't be read. */
  app?: string | null;
  /** Its window title, ≤ 300 characters; null = couldn't be read. */
  title?: string | null;
  /** Share (0..1) of the screen fingerprint that changed (docs/API.md); null = unknown. */
  change?: number | null;
}

export interface BreakView {
  id: number;
  kind: BreakKind;
  start: string;
  /** null while the break is on. */
  end: string | null;
  plannedEnd: string;
  endedBy: 'chatter' | 'auto' | 'clock-out' | 'admin' | null;
  minutes: number;
}

/** A kind of break a shift has. */
export interface BreakChoice {
  kind: BreakKind;
  minutes: number;
  perShift: number;
  /** Still to take this shift. */
  left: number;
}

export interface ChatterShift {
  id: number;
  clockIn: string;
  /** Minutes since the clock-in. */
  minutes: number;
  breaks: BreakView[];
  onBreak: null | { id: number; since: string; until: string };
  /** The breaks this shift has, the long one first (a kind with none a shift isn't in it). */
  breakChoices: BreakChoice[];
  status: ActivityState;
  statusAt: string | null;
  app: string | null;
  title: string | null;
  /** Minutes counted toward a violation right now (break time excluded: a break pauses it, never restarts it). */
  notChattingMinutes: number;
  chattingMinutes: number;
  violations: number;
  lastShotAt: string | null;
  /** An admin asked for a screenshot now. */
  captureNow: boolean;
  /** The computer the shift belongs to. */
  deviceName: string | null;
  thisDevice: boolean;
}

export interface ChatterState {
  now: string;
  shift: ChatterShift | null;
  /** The last shift, when it was closed for the chatter (automatically or by an admin) in the last 12 hours. */
  lastShift: null | { id: number; clockIn: string; clockOut: string; closedBy: ClosedBy; note: string | null };
  /** This Philippine day. */
  today: { minutes: number; breaks: number; violations: number };
  settings: PublicSettings;
}

export type ClosedBy = 'chatter' | 'admin' | 'offline' | 'limit' | 'disabled';

export interface ActivityAnswer {
  state: ChatterState;
  stored: number;
}

// ---- Admins ------------------------------------------------------------------------------

export interface TeamView {
  id: number;
  name: string;
  color: string;
  coverage: boolean;
  coverFrom: string | null;
  coverTo: string | null;
  /** Active chatters in the team. */
  members: number;
  clockedIn: number;
  /** Inside its hours with nobody clocked in since then (null = covered, outside its hours, coverage off or no members). */
  gapSince: string | null;
  createdAt: string;
}

export interface UserView {
  id: number;
  username: string;
  name: string;
  role: Role;
  teamId: number | null;
  teamName: string | null;
  disabled: boolean;
  mustChangePassword: boolean;
  createdAt: string;
  createdBy: string | null;
  lastLoginAt: string | null;
  lastSeenAt: string | null;
  appVersion: string | null;
  platform: string | null;
  clockedIn: boolean;
  /** The one asking may change / delete this account. */
  editable: boolean;
  deletable: boolean;
}

export interface ShotView {
  id: number;
  takenAt: string;
  /** The capture it belongs to (its displays share it). */
  capture: string | null;
  /** 0-based display index, of `screens` captured at that moment. */
  screen: number;
  screens: number;
  width: number | null;
  height: number | null;
  /** Kept as a violation's evidence. */
  evidence: boolean;
}

/** One capture: the displays taken at the same moment. */
export interface ShotGroup {
  takenAt: string;
  shots: ShotView[];
}

export interface LiveShift {
  id: number;
  clockIn: string;
  minutes: number;
  breaks: number;
  breakMinutes: number;
  onBreak: null | { since: string; until: string };
  status: ActivityState;
  statusAt: string | null;
  app: string | null;
  title: string | null;
  notChattingMinutes: number;
  /** Chatting minutes ÷ worked minutes (0–100); null before the first minute. */
  chattingPct: number | null;
  violations: number;
  lastShot: ShotGroup | null;
  captureAskedAt: string | null;
  lastSeenAt: string | null;
  deviceName: string | null;
}

export interface LiveChatter {
  id: number;
  name: string;
  username: string;
  teamId: number | null;
  status: LiveStatus;
  shift: LiveShift | null;
  lastClockOut: string | null;
  violationsToday: number;
  appVersion: string | null;
  platform: string | null;
}

export interface LiveBoard {
  now: string;
  teams: TeamView[];
  chatters: LiveChatter[];
  unreadAlerts: number;
  settings: PublicSettings;
}

export interface Breakdown {
  /** Minutes in each state (chatting is always 0 in a violation; a break inside one is `break`, not counted). */
  states: Partial<Record<ActivityState, number>>;
  /** What was in front, most minutes first (≤ 8): the app or site (its key's label) and a title seen with it. */
  apps: { label: string; kind: 'app' | 'site'; title: string | null; minutes: number }[];
}

export type ViolationStatus = 'open' | 'confirmed' | 'dismissed';

export interface ViolationView {
  id: number;
  userId: number;
  userName: string;
  teamId: number | null;
  teamName: string | null;
  shiftId: number | null;
  kind: 'inactive';
  from: string;
  to: string;
  minutes: number;
  /**
   * In words: "Not chatting for 30 minutes: YouTube 18 min, idle 12 min." (", not counting a 15-minute break" after the
   * minutes when it held one).
   */
  summary: string;
  breakdown: Breakdown;
  status: ViolationStatus;
  reviewedBy: string | null;
  reviewedAt: string | null;
  note: string | null;
  createdAt: string;
  /** Up to 4 screenshots from the violation, for the list. */
  preview: ShotView[];
}

export interface ViolationList {
  violations: ViolationView[];
  counts: { open: number; confirmed: number; dismissed: number };
  next: number | null;
}

export interface MinuteView {
  at: string;
  state: ActivityState;
  app: string | null;
  title: string | null;
}

export interface ViolationDetail {
  violation: ViolationView;
  minutes: MinuteView[];
  shots: ShotView[];
}

export interface Segment {
  from: string;
  to: string;
  state: ActivityState;
  app: string | null;
  title: string | null;
}

export interface ShiftSummary {
  id: number;
  userId: number;
  userName: string;
  teamId: number | null;
  teamName: string | null;
  clockIn: string;
  clockOut: string | null;
  closedBy: ClosedBy | null;
  /** Clock-in to clock-out (or now). */
  minutes: number;
  breaks: number;
  breakMinutes: number;
  /** minutes − breakMinutes. */
  workMinutes: number;
  chattingMinutes: number;
  /** chattingMinutes ÷ workMinutes (0–100); null when nothing was worked yet. */
  chattingPct: number | null;
  violations: number;
  open: boolean;
  deviceName: string | null;
}

export interface ShiftDetail {
  shift: ShiftSummary;
  breaks: BreakView[];
  segments: Segment[];
  shots: ShotView[];
  violations: ViolationView[];
}

export interface AlertView {
  id: number;
  kind: 'violation' | 'coverage';
  title: string;
  body: string | null;
  createdAt: string;
  resolvedAt: string | null;
  resolvedNote: string | null;
  userId: number | null;
  teamId: number | null;
  violationId: number | null;
  unread: boolean;
}

export interface AlertList {
  alerts: AlertView[];
  unread: number;
  latestId: number;
}

// ---- Apps & sites ----------------------------------------------------------------------

export type AppCategory = 'chat' | 'other';

export interface AppView {
  /** "site:fanvue" / "app:infloww" (docs/API.md: App or site key). */
  key: string;
  /** As people read it: "Fanvue", "Infloww". */
  label: string;
  kind: 'app' | 'site';
  /** A window title seen with it lately. */
  exampleTitle: string | null;
  /** Minutes in front during shifts in the last `days` × 24 hours, and by how many chatters. */
  minutes: number;
  chatters: number;
  lastSeen: string;
  /** Its category now, as its samples count (by its name, else a title seen with it): a rule, built-in words or none. */
  category: AppCategory | 'unlisted';
  /** How it counts now (unlisted follows settings.unlistedCounts). */
  countsAs: 'chatting' | 'other';
  source: 'rule' | 'built-in' | 'unlisted';
  /** The rule that decides it (to undo), when source is rule. */
  ruleId: number | null;
  /** The word that matched (a rule's pattern or a built-in word). */
  matched: string | null;
}

export interface AppRule {
  id: number;
  pattern: string;
  category: AppCategory;
  by: string | null;
  at: string;
}

export interface AppsBoard {
  days: number;
  apps: AppView[];
  rules: AppRule[];
  /** The built-in words; `other` ends with the sites matched only as a whole name (x, kick). */
  builtIn: { chat: string[]; other: string[] };
  unlistedCounts: 'chatting' | 'other';
}

/** An error the website answered with. */
export interface ApiErrorBody {
  error: string;
  code?: string;
}
