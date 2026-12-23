import clsx from 'clsx';
import {
  AppWindow,
  Camera,
  CircleSlash,
  Clock3,
  Coffee,
  Ellipsis,
  Globe,
  ImageOff,
  Lock,
  LogOut,
  MessagesSquare,
  Monitor,
  ShieldAlert,
  TriangleAlert,
  Users,
  UserRoundCheck,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import type { LiveBoard, LiveChatter, ShiftDetail, ShotGroup, TeamView } from '../../../shared/api';
import { shotsOn } from '../../../shared/settings';
import {
  Avatar,
  Button,
  ConfirmDialog,
  EmptyState,
  IconButton,
  Kpi,
  Lightbox,
  Menu,
  MinutesSince,
  Page,
  PageError,
  PageHeader,
  ProgressBar,
  ShotImage,
  Skeleton,
  Spinner,
  StatusPill,
  TimeAgo,
  groupShots,
  notChattingTone,
  toast,
} from '../../components';
import { act, call } from '../../lib/api';
import { cleanTitle, isBrowser } from '../../lib/apps';
import { breakName, clock, count, duration, firstName, minutesText, relativeDay } from '../../lib/format';
import { useApi, useServerNow } from '../../lib/hooks';
import { useStore } from '../../lib/store';
import type { PageProps } from './routes';

type TeamFilter = number | 'all' | 'none';
const FILTER_KEY = 'chatterops.live.team';

function readFilter(): TeamFilter {
  const saved = localStorage.getItem(FILTER_KEY);
  if (saved === 'none') return 'none';
  const id = Number(saved);
  return saved && Number.isInteger(id) ? id : 'all';
}

/**
 * Live: who's clocked in right now, their latest screenshot (while screenshots are on) and whether they're chatting.
 * Refreshes every 10 s.
 */
export function Live(_: PageProps) {
  const { data: board, error, loading, refetch } = useApi<LiveBoard>('/live', { poll: 10_000 });
  const setUnread = useStore((s) => s.setUnread);
  const navigate = useStore((s) => s.navigate);
  const [filter, setFilterState] = useState<TeamFilter>(readFilter);
  const [viewing, setViewing] = useState<{ chatter: LiveChatter; groups: ShotGroup[]; loading: boolean; start?: number } | null>(null);
  const [clockingOut, setClockingOut] = useState<LiveChatter | null>(null);

  useEffect(() => {
    if (board) setUnread(board.unreadAlerts);
  }, [board, setUnread]);

  const setFilter = (next: TeamFilter) => {
    setFilterState(next);
    localStorage.setItem(FILTER_KEY, String(next));
  };

  const teams = useMemo(() => new Map((board?.teams ?? []).map((t) => [t.id, t])), [board?.teams]);
  // A team picked earlier that no longer exists: show everyone.
  const activeFilter: TeamFilter = typeof filter === 'number' && board && !teams.has(filter) ? 'all' : filter;
  const shown = useMemo(
    () =>
      (board?.chatters ?? []).filter((c) =>
        activeFilter === 'all' ? true : activeFilter === 'none' ? c.teamId === null : c.teamId === activeFilter,
      ),
    [board?.chatters, activeFilter],
  );
  const working = shown.filter((c) => c.shift);
  const notWorking = shown.filter((c) => !c.shift);
  const gaps = (board?.teams ?? []).filter((t) => t.gapSince && (activeFilter === 'all' || activeFilter === t.id));

  const openShots = async (chatter: LiveChatter) => {
    const shift = chatter.shift;
    if (!shift?.lastShot) return;
    setViewing({ chatter, groups: [shift.lastShot], loading: true, start: shift.lastShot.shots[0]?.id });
    const result = await call<ShiftDetail>('GET', `/shifts/${shift.id}`);
    setViewing((v) => {
      if (!v || v.chatter.id !== chatter.id) return v;
      return result.ok ? { ...v, groups: groupShots(result.data.shots), loading: false } : { ...v, loading: false };
    });
    if (!result.ok) toast.error('Couldn’t load the other screenshots', result.error);
  };

  const askForScreenshot = async (chatter: LiveChatter) => {
    const ok = await act('POST', `/users/${chatter.id}/capture`, undefined, { failTitle: 'No screenshot this time' });
    if (ok) {
      toast.success(`Screenshot asked for`, `${firstName(chatter.name)}’s new screenshot arrives within about 30 seconds.`);
      void refetch();
    }
  };

  return (
    <Page>
      <PageHeader
        title="Live"
        subtitle={
          board && !shotsOn(board.settings)
            ? 'Who’s clocked in right now. Updates every 10 seconds. Screenshots are off (Settings).'
            : 'Who’s clocked in right now. Updates every 10 seconds.'
        }
      />

      {error && !board ? <PageError title="Live couldn’t be loaded" error={error.error} onRetry={refetch} /> : null}
      {error && board ? (
        <p role="status" className="mb-4 flex items-center gap-2 rounded-control bg-warning/10 px-3.5 py-2.5 text-[13px] text-warning-ink">
          <TriangleAlert size={15} aria-hidden className="shrink-0" />
          Couldn’t refresh: {error.error} Showing what was there before.
        </p>
      ) : null}

      {loading ? <LiveSkeleton /> : null}

      {board ? (
        <>
          <Kpis chatters={shown} onViolations={() => navigate('violations')} settings={board.settings} />

          {board.teams.length ? (
            <TeamChips teams={board.teams} chatters={board.chatters} filter={activeFilter} onChange={setFilter} />
          ) : null}

          {gaps.length ? (
            <div className="mb-5 flex flex-col gap-2">
              {gaps.map((team) => (
                <CoverageBanner key={team.id} team={team} onOpen={() => navigate('teams')} />
              ))}
            </div>
          ) : null}

          {board.chatters.length === 0 ? (
            <div className="card">
              <EmptyState
                icon={Users}
                title="No chatters yet"
                body="Add one on Chatters: they sign in to ChatterOps on their computer and clock in."
                action={
                  <Button variant="primary" icon={Users} onClick={() => navigate('chatters')}>
                    Go to Chatters
                  </Button>
                }
              />
            </div>
          ) : working.length === 0 ? (
            <div className="card">
              <EmptyState
                compact
                icon={UserRoundCheck}
                title={activeFilter === 'all' ? 'Nobody is clocked in right now' : 'Nobody from this team is clocked in right now'}
                body={shotsOn(board.settings) ? 'Their screens show up here as soon as they clock in.' : 'They show up here as soon as they clock in.'}
              />
            </div>
          ) : (
            <section aria-label="Clocked in" className="grid grid-cols-1 gap-4 @min-[700px]:grid-cols-2 @min-[1040px]:grid-cols-3 @min-[1440px]:grid-cols-4">
              {working.map((c) => (
                <ChatterCard
                  key={c.id}
                  chatter={c}
                  team={c.teamId !== null ? teams.get(c.teamId) : undefined}
                  limit={board.settings.inactiveMinutes}
                  shots={shotsOn(board.settings)}
                  onShots={() => void openShots(c)}
                  onOpenShift={() => c.shift && navigate('shift', { id: c.shift.id })}
                  onScreenshot={() => void askForScreenshot(c)}
                  onClockOut={() => setClockingOut(c)}
                />
              ))}
            </section>
          )}

          {notWorking.length ? <NotClockedIn chatters={notWorking} teams={teams} /> : null}
        </>
      ) : null}

      {viewing ? (
        <Lightbox
          groups={viewing.groups}
          startShotId={viewing.start}
          loading={viewing.loading}
          title={[viewing.chatter.name, viewing.chatter.teamId !== null ? teams.get(viewing.chatter.teamId)?.name : null].filter(Boolean).join(' · ')}
          onClose={() => setViewing(null)}
        />
      ) : null}

      <ConfirmDialog
        open={clockingOut !== null}
        onClose={() => setClockingOut(null)}
        icon={LogOut}
        tone="danger"
        title={`Clock out ${clockingOut ? firstName(clockingOut.name) : ''}?`}
        body="Their shift ends now and ChatterOps stops checking. They can clock in again themselves."
        confirmLabel="Clock out"
        onConfirm={async () => {
          if (!clockingOut) return;
          const ok = await act('POST', `/users/${clockingOut.id}/clock-out`, undefined, {
            success: `${firstName(clockingOut.name)} is clocked out`,
            failTitle: 'Couldn’t clock out',
          });
          if (ok === null) return false;
          void refetch();
        }}
      />
    </Page>
  );
}

/** "20- or 5-minute breaks": the kinds a shift has. */
function breaksHint(s: LiveBoard['settings']): string {
  const lengths = [s.longBreaksPerShift && s.longBreakMinutes, s.shortBreaksPerShift && s.shortBreakMinutes].filter(Boolean);
  return lengths.length ? `${lengths.join('- or ')}-minute breaks` : 'Breaks are switched off';
}

function Kpis({ chatters, onViolations, settings }: { chatters: LiveChatter[]; onViolations: () => void; settings: LiveBoard['settings'] }) {
  const working = chatters.filter((c) => c.shift);
  const chatting = working.filter((c) => c.status === 'chatting').length;
  const quiet = working.filter((c) => c.shift && !c.shift.onBreak && c.shift.notChattingMinutes >= 10).length;
  const onBreak = working.filter((c) => c.shift?.onBreak).length;
  const violations = chatters.reduce((sum, c) => sum + c.violationsToday, 0);
  return (
    <section aria-label="Right now" className="mb-6 grid grid-cols-2 gap-3 @min-[760px]:grid-cols-5">
      <Kpi
        label="Clocked in"
        value={working.length}
        hint={chatters.length ? `of ${count(chatters.length, 'chatter')}` : 'No chatters yet'}
        icon={UserRoundCheck}
        tone="primary"
      />
      <Kpi
        label="Chatting now"
        value={chatting}
        hint={working.length ? `${Math.round((chatting / working.length) * 100)}% of clocked in` : 'Nobody clocked in'}
        icon={MessagesSquare}
        tone="success"
      />
      <Kpi
        label="Not chatting 10+ min"
        value={quiet}
        hint={`A violation at ${settings.inactiveMinutes} min`}
        icon={Clock3}
        tone={quiet ? 'warning' : 'neutral'}
      />
      <Kpi label="On break" value={onBreak} hint={breaksHint(settings)} icon={Coffee} tone="info" />
      <Kpi label="Violations today" value={violations} hint="Open the list" icon={ShieldAlert} tone={violations ? 'danger' : 'neutral'} onClick={onViolations} />
    </section>
  );
}

function TeamChips({
  teams,
  chatters,
  filter,
  onChange,
}: {
  teams: TeamView[];
  chatters: LiveChatter[];
  filter: TeamFilter;
  onChange: (f: TeamFilter) => void;
}) {
  const clockedIn = (pick: (c: LiveChatter) => boolean) => chatters.filter((c) => c.shift && pick(c)).length;
  const withoutTeam = chatters.filter((c) => c.teamId === null);
  const chips: { key: TeamFilter; label: string; color?: string; count: number }[] = [
    { key: 'all', label: 'All teams', count: clockedIn(() => true) },
    ...teams.map((t) => ({ key: t.id as TeamFilter, label: t.name, color: t.color, count: clockedIn((c) => c.teamId === t.id) })),
    ...(withoutTeam.length ? [{ key: 'none' as TeamFilter, label: 'No team', color: '#8a94a8', count: clockedIn((c) => c.teamId === null) }] : []),
  ];
  return (
    <div role="radiogroup" aria-label="Show a team" className="mb-5 flex flex-wrap items-center gap-2">
      {chips.map((chip) => {
        const selected = chip.key === filter;
        return (
          <button
            key={String(chip.key)}
            type="button"
            role="radio"
            aria-checked={selected}
            onClick={() => onChange(chip.key)}
            className={clsx(
              'inline-flex h-8 items-center gap-2 rounded-full border px-3 text-[13px] font-medium transition-colors',
              selected ? 'border-primary/50 bg-primary-soft text-primary-ink' : 'border-border bg-surface text-text-2 hover:border-border-strong hover:text-text',
            )}
          >
            {chip.color ? <span aria-hidden className="size-2.5 rounded-full" style={{ background: chip.color }} /> : null}
            {chip.label}
            <span className={clsx('text-xs tabular-nums', selected ? 'text-primary-ink/80' : 'text-text-3')}>{chip.count}</span>
          </button>
        );
      })}
    </div>
  );
}

function CoverageBanner({ team, onOpen }: { team: TeamView; onOpen: () => void }) {
  if (!team.gapSince) return null;
  return (
    <div role="alert" className="flex items-center gap-3 rounded-card border border-danger/30 bg-danger/8 px-4 py-3">
      <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-danger/15 text-danger-ink">
        <Users size={16} aria-hidden />
      </span>
      <p className="min-w-0 flex-1 text-[13px] leading-snug text-text">
        <span className="font-semibold">{team.name}:</span> nobody has been clocked in since {clock(team.gapSince)} (
        <MinutesSince at={team.gapSince} />
        ).
      </p>
      <Button size="sm" variant="ghost" onClick={onOpen}>
        Open Teams
      </Button>
    </div>
  );
}

function ChatterCard({
  chatter,
  team,
  limit,
  shots,
  onShots,
  onOpenShift,
  onScreenshot,
  onClockOut,
}: {
  chatter: LiveChatter;
  team?: TeamView;
  limit: number;
  /** Screenshots are on (Settings): the latest one shows; off, only the state. */
  shots: boolean;
  onShots: () => void;
  onOpenShift: () => void;
  onScreenshot: () => void;
  onClockOut: () => void;
}) {
  const shift = chatter.shift!;
  const shot = shift.lastShot;
  const main = shot?.shots[0];
  const extraScreens = shot ? shot.shots.length - 1 : 0;
  const state = shift.onBreak ? 'break' : shift.status;
  const askedFor = shift.captureAskedAt && (!shot || Date.parse(shot.takenAt) < Date.parse(shift.captureAskedAt));

  return (
    <article className="card flex min-w-0 flex-col overflow-hidden" aria-label={chatter.name}>
      {shots ? null : (
        <div className="flex items-center border-b border-border bg-surface-2 px-4 py-2.5">
          <StatusPill state={state} variant="solid" />
        </div>
      )}
      {shots ? (
        <button
          type="button"
          onClick={onShots}
          disabled={!main}
          aria-label={main ? `See ${firstName(chatter.name)}’s screenshots` : `${firstName(chatter.name)} has no screenshot yet`}
          className="group relative block aspect-video w-full overflow-hidden bg-surface-2 text-left disabled:cursor-default"
        >
          {main ? (
            <ShotImage id={main.id} alt="" className="absolute inset-0 transition-transform duration-300 group-hover:scale-[1.015]" />
          ) : (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-text-3">
              {shift.onBreak ? <Coffee size={22} aria-hidden /> : <ImageOff size={22} aria-hidden />}
              <span className="text-xs">{shift.onBreak ? 'Nothing is captured during a break' : 'Waiting for the first screenshot'}</span>
            </div>
          )}
          <div aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t from-black/35 to-transparent opacity-80" />
          <span className="absolute top-2.5 left-2.5 max-w-[calc(100%-20px)]">
            <StatusPill state={state} variant="solid" />
          </span>
          {askedFor ? (
            <span className="absolute top-2.5 right-2.5 inline-flex h-6 items-center gap-1.5 rounded-full bg-surface/95 px-2.5 text-2xs font-semibold text-text shadow-pop">
              <Spinner size={11} /> Screenshot asked for
            </span>
          ) : null}
          {extraScreens > 0 ? (
            <span className="absolute bottom-2.5 left-2.5 inline-flex h-6 items-center gap-1 rounded-full bg-black/55 px-2.5 text-2xs font-semibold text-white backdrop-blur">
              <Monitor size={11} aria-hidden /> +{count(extraScreens, 'screen')}
            </span>
          ) : null}
          {shot ? (
            <TimeAgo
              at={shot.takenAt}
              className="absolute right-2.5 bottom-2.5 inline-flex h-6 items-center rounded-full bg-black/55 px-2.5 text-2xs font-semibold text-white tabular-nums backdrop-blur"
            />
          ) : null}
        </button>
      ) : null}

      <div className="flex flex-1 flex-col gap-3 p-4">
        <div className="flex items-center gap-3">
          <Avatar name={chatter.name} color={team?.color} size={36} />
          <div className="min-w-0 flex-1 leading-tight">
            <p className="truncate text-sm font-semibold text-text">{chatter.name}</p>
            <p className="mt-0.5 flex items-center gap-1.5 truncate text-xs text-text-2">
              {team ? <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ background: team.color }} /> : null}
              {team?.name ?? 'No team'}
            </p>
          </div>
          <Menu
            label={`Actions for ${chatter.name}`}
            trigger={<IconButton icon={Ellipsis} label={`Actions for ${firstName(chatter.name)}`} tooltip={false} />}
            items={[
              { label: 'Open shift', icon: Clock3, onSelect: onOpenShift },
              ...(shots
                ? [
                    {
                      label: 'Take a screenshot now',
                      icon: Camera,
                      onSelect: onScreenshot,
                      disabled: Boolean(shift.onBreak),
                      hint: shift.onBreak ? 'Not during a break' : undefined,
                    },
                  ]
                : []),
              { separator: true },
              { label: 'Clock out', icon: LogOut, onSelect: onClockOut, danger: true },
            ]}
          />
        </div>

        <InFront chatter={chatter} />

        {shift.onBreak ? (
          <BreakBar since={shift.onBreak.since} until={shift.onBreak.until} />
        ) : (
          <div>
            <ProgressBar
              value={shift.notChattingMinutes}
              max={limit}
              tone={notChattingTone(shift.notChattingMinutes, limit)}
              height={4}
              label={`Not chatting: ${shift.notChattingMinutes} of ${limit} minutes`}
            />
            <p className="mt-1.5 flex justify-between text-2xs text-text-3 tabular-nums">
              <span>Not chatting</span>
              <span className={clsx(shift.notChattingMinutes >= limit - 5 && 'font-semibold text-danger-ink')}>
                {shift.notChattingMinutes} of {limit} min
              </span>
            </p>
          </div>
        )}

        <div className="mt-auto flex flex-wrap gap-1.5 pt-0.5">
          <Chip
            icon={Clock3}
            title={`Clocked in at ${clock(shift.clockIn)}${shift.chattingPct !== null ? ` · chatting ${shift.chattingPct}% of the time` : ''}`}
          >
            {duration(shift.minutes)}
          </Chip>
          <Chip icon={Coffee} title={shift.breakMinutes ? `${minutesText(shift.breakMinutes)} of breaks` : undefined}>
            {count(shift.breaks, 'break')}
          </Chip>
          <Chip icon={ShieldAlert} tone={shift.violations ? 'danger' : 'neutral'} title="Violations this shift">
            {count(shift.violations, 'violation')}
          </Chip>
        </div>
      </div>
    </article>
  );
}

/**
 * The app and window in front ("Google Chrome · Messages | Fanvue"), or what stands in for it: on a break, the screen
 * locked, or when the app was last heard from.
 */
function InFront({ chatter }: { chatter: LiveChatter }) {
  const shift = chatter.shift!;
  if (shift.onBreak) {
    return <Quiet icon={Coffee}>{breakName(shift.onBreak.since, shift.onBreak.until)}: nothing is captured</Quiet>;
  }
  if (shift.status === 'offline') {
    return (
      <Quiet icon={CircleSlash}>
        {shift.lastSeenAt ? <TimeAgo at={shift.lastSeenAt} prefix="App not reporting · last heard from " /> : 'App not reporting yet'}
      </Quiet>
    );
  }
  if (shift.status === 'locked') {
    return <Quiet icon={Lock}>Screen locked or computer asleep</Quiet>;
  }
  if (!shift.app && !shift.title) {
    return <Quiet icon={AppWindow}>Nothing in front yet</Quiet>;
  }
  const Icon: LucideIcon = isBrowser(shift.app) ? Globe : AppWindow;
  const title = cleanTitle(shift.title);
  return (
    <p className="flex min-w-0 items-center gap-2 text-[13px]" title={[shift.app, shift.title].filter(Boolean).join(' — ')}>
      <Icon size={15} aria-hidden className="shrink-0 text-text-3" />
      <span className="shrink-0 font-medium text-text">{shift.app}</span>
      {title ? <span className="min-w-0 truncate text-text-2">{title}</span> : null}
    </p>
  );
}

function Quiet({ icon: Icon, children }: { icon: LucideIcon; children: ReactNode }) {
  return (
    <p className="flex min-w-0 items-center gap-2 text-[13px] text-text-2">
      <Icon size={15} aria-hidden className="shrink-0 text-text-3" />
      <span className="truncate">{children}</span>
    </p>
  );
}

/** A break filling up toward its end: when they're back, and the minutes left. */
function BreakBar({ since, until }: { since: string; until: string }) {
  const now = useServerNow(15_000);
  const total = Math.max(1, Date.parse(until) - Date.parse(since));
  const used = Math.min(total, Math.max(0, now - Date.parse(since)));
  const left = Math.ceil((total - used) / 60_000);
  return (
    <div>
      <ProgressBar value={used} max={total} tone="info" height={4} label={`Break: ${minutesText(left)} left`} />
      <p className="mt-1.5 flex justify-between text-2xs text-text-3 tabular-nums">
        <span>Back at {clock(until)}</span>
        <span>{left > 0 ? `${minutesText(left)} left` : 'Ending now'}</span>
      </p>
    </div>
  );
}

function Chip({
  icon: Icon,
  tone = 'neutral',
  title,
  children,
}: {
  icon: LucideIcon;
  tone?: 'neutral' | 'danger';
  title?: string;
  children: ReactNode;
}) {
  return (
    <span
      title={title}
      className={clsx(
        'inline-flex h-6 items-center gap-1 rounded-md px-2 text-2xs font-medium tabular-nums',
        tone === 'danger' ? 'bg-danger/10 text-danger-ink' : 'bg-surface-2 text-text-2',
      )}
    >
      <Icon size={12} aria-hidden />
      {children}
    </span>
  );
}

function NotClockedIn({ chatters, teams }: { chatters: LiveChatter[]; teams: Map<number, TeamView> }) {
  return (
    <section aria-label="Not clocked in" className="mt-8">
      <h2 className="mb-3 text-[15px] font-semibold tracking-tight text-text">
        Not clocked in <span className="font-normal text-text-3">· {chatters.length}</span>
      </h2>
      <ul className="card grid grid-cols-1 gap-x-2 p-1.5 @min-[700px]:grid-cols-2 @min-[1040px]:grid-cols-3">
        {chatters.map((c) => {
          const team = c.teamId !== null ? teams.get(c.teamId) : undefined;
          return (
            <li key={c.id} className="flex items-center gap-3 rounded-lg px-2.5 py-2">
              <Avatar name={c.name} color={team?.color} size={30} />
              <div className="min-w-0 flex-1 leading-tight">
                <p className="truncate text-[13px] font-medium text-text">{c.name}</p>
                <p className="mt-0.5 truncate text-xs text-text-3">
                  {team?.name ?? 'No team'} ·{' '}
                  {c.lastClockOut ? `Last out ${relativeDay(c.lastClockOut).toLowerCase() === 'today' ? clock(c.lastClockOut) : `${relativeDay(c.lastClockOut)}, ${clock(c.lastClockOut)}`}` : 'Hasn’t clocked in yet'}
                </p>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function LiveSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading">
      <div className="mb-6 grid grid-cols-2 gap-3 @min-[760px]:grid-cols-5">
        {[0, 1, 2, 3, 4].map((i) => (
          <Skeleton key={i} className="h-[106px]" rounded="rounded-card" />
        ))}
      </div>
      <div className="mb-5 flex gap-2">
        {[88, 112, 96, 104].map((width) => (
          <div key={width} style={{ width }}>
            <Skeleton className="h-8" rounded="rounded-full" />
          </div>
        ))}
      </div>
      <div className="grid grid-cols-1 gap-4 @min-[700px]:grid-cols-2 @min-[1040px]:grid-cols-3 @min-[1440px]:grid-cols-4">
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <div key={i} className="card overflow-hidden">
            <Skeleton className="aspect-video w-full" rounded="rounded-none" />
            <div className="flex flex-col gap-3 p-4">
              <div className="flex items-center gap-3">
                <Skeleton className="size-9" rounded="rounded-full" />
                <div className="flex flex-1 flex-col gap-1.5">
                  <Skeleton className="h-3.5 w-28" />
                  <Skeleton className="h-3 w-20" />
                </div>
              </div>
              <Skeleton className="h-3.5 w-3/4" />
              <Skeleton className="h-1 w-full" />
              <div className="flex gap-1.5">
                <Skeleton className="h-6 w-16" />
                <Skeleton className="h-6 w-16" />
                <Skeleton className="h-6 w-20" />
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
