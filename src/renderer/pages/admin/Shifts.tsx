/*
  Shifts (docs/DESIGN.md "Shifts"): who worked when, their breaks and how much of it was chatting, over Today,
  Yesterday, the last 7 or 30 Philippine days, by team and chatter. A row opens the shift.
  params: { range?, teamId?, userId? } (kept when going to a shift and back).
*/
import clsx from 'clsx';
import { CalendarClock, CalendarRange, Clock3, FilterX, MessagesSquare, ShieldAlert } from 'lucide-react';
import { useEffect, useMemo, useState, type KeyboardEvent } from 'react';
import type { ShiftSummary } from '../../../shared/api';
import { Avatar, Button, EmptyState, Kpi, Page, PageError, PageHeader, Segmented, Skeleton, type SegmentedOption } from '../../components';
import { query } from '../../lib/api';
import { clock, closedByLabel, count, duration, percent, phtDayKey, phtDayKeyAgo, relativeDay } from '../../lib/format';
import { useApi, useServerNow } from '../../lib/hooks';
import { useStore } from '../../lib/store';
import { ChatterFilter, paramId, RefreshProblem, TeamFilter, TeamTag, useDirectory } from './parts';
import type { PageProps } from './routes';

type Range = 'today' | 'yesterday' | '7d' | '30d';

const RANGES: SegmentedOption<Range>[] = [
  { value: 'today', label: 'Today' },
  { value: 'yesterday', label: 'Yesterday' },
  { value: '7d', label: 'Last 7 days' },
  { value: '30d', label: 'Last 30 days' },
];

const RANGE_WORDS: Record<Range, string> = { today: 'today', yesterday: 'yesterday', '7d': 'in the last 7 days', '30d': 'in the last 30 days' };

function readRange(value: unknown): Range {
  return RANGES.find((r) => r.value === value)?.value ?? '7d';
}

/** The Philippine days of a range, as GET /shifts takes them. */
export function rangeDays(range: Range, now: number): { from: string; to: string } {
  const today = phtDayKey(now);
  switch (range) {
    case 'today':
      return { from: today, to: today };
    case 'yesterday': {
      const day = phtDayKeyAgo(1, now);
      return { from: day, to: day };
    }
    case '7d':
      return { from: phtDayKeyAgo(6, now), to: today };
    case '30d':
      return { from: phtDayKeyAgo(29, now), to: today };
  }
}

export function Shifts({ params }: PageProps) {
  const setParams = useStore((s) => s.setParams);
  const navigate = useStore((s) => s.navigate);
  const directory = useDirectory();
  // The day changes at midnight in the Philippines: a minute's precision is plenty.
  const now = useServerNow(60_000);

  const [range, setRange] = useState<Range>(() => readRange(params.range));
  const [teamId, setTeamId] = useState<number | null>(() => paramId(params.teamId));
  const [userId, setUserId] = useState<number | null>(() => paramId(params.userId));

  useEffect(() => {
    setParams({ range, teamId, userId });
  }, [range, teamId, userId, setParams]);

  const days = rangeDays(range, now);
  const path = `/shifts${query({ from: days.from, to: days.to, teamId, userId })}`;
  const { data, error, loading, refreshing, refetch } = useApi<{ shifts: ShiftSummary[] }>(path, { poll: 60_000 });
  const shifts = data?.shifts;

  const totals = useMemo(() => {
    const list = shifts ?? [];
    const work = list.reduce((sum, s) => sum + s.workMinutes, 0);
    const chatting = list.reduce((sum, s) => sum + s.chattingMinutes, 0);
    return {
      shifts: list.length,
      people: new Set(list.map((s) => s.userId)).size,
      work,
      chattingPct: work >= 1 ? Math.min(100, Math.round((chatting / work) * 100)) : null,
      violations: list.reduce((sum, s) => sum + s.violations, 0),
      running: list.filter((s) => s.open).length,
    };
  }, [shifts]);

  const filtered = teamId !== null || userId !== null;
  const clearFilters = () => {
    setTeamId(null);
    setUserId(null);
  };

  return (
    <Page>
      <PageHeader title="Shifts" subtitle="Who worked when, their breaks, and how much of it was chatting." refreshing={refreshing} />

      <div className="mb-5 flex flex-wrap items-center gap-2">
        <Segmented ariaLabel="Which days" value={range} onChange={setRange} options={RANGES} />
        <TeamFilter
          teams={directory.teams}
          value={teamId}
          onChange={(value) => {
            const id = typeof value === 'number' ? value : null;
            setTeamId(id);
            if (id !== null && userId !== null && directory.chatters.find((c) => c.id === userId)?.teamId !== id) setUserId(null);
          }}
        />
        <ChatterFilter chatters={directory.chatters} value={userId} teamId={teamId} onChange={setUserId} />
        {filtered ? (
          <Button variant="ghost" size="sm" icon={FilterX} onClick={clearFilters}>
            Show everyone
          </Button>
        ) : null}
      </div>

      {error && !data ? <PageError title="Shifts couldn’t be loaded" error={error.error} onRetry={refetch} /> : null}
      {error && data ? <RefreshProblem error={error.error} /> : null}
      {loading ? <ShiftsSkeleton /> : null}

      {shifts ? (
        <>
          <section aria-label="In these days" className="mb-5 grid grid-cols-2 gap-3 @min-[760px]:grid-cols-4">
            <Kpi
              label="Shifts"
              value={totals.shifts.toLocaleString('en-US')}
              hint={totals.shifts ? `${count(totals.people, 'chatter')}${totals.running ? ` · ${totals.running} running now` : ''}` : 'None yet'}
              icon={CalendarClock}
              tone="primary"
            />
            <Kpi label="Worked" value={hours(totals.work)} hint="Breaks not counted" icon={Clock3} tone="info" />
            <Kpi label="Chatting" value={percent(totals.chattingPct)} hint="Of the time worked" icon={MessagesSquare} tone="success" />
            <Kpi
              label="Violations"
              value={totals.violations}
              hint={totals.violations ? 'Open the list' : 'None in these days'}
              icon={ShieldAlert}
              tone={totals.violations ? 'danger' : 'neutral'}
              onClick={totals.violations ? () => navigate('violations', { status: 'all', teamId, userId }) : undefined}
            />
          </section>

          {shifts.length === 0 ? (
            <div className="card">
              <EmptyState
                icon={CalendarRange}
                title={`No shifts ${RANGE_WORDS[range]}${filtered ? ' for this choice' : ''}`}
                body={filtered ? 'Try another team or chatter, or more days.' : 'Shifts show up here as soon as chatters clock in.'}
                action={
                  <>
                    {range !== '30d' ? <Button onClick={() => setRange('30d')}>Show the last 30 days</Button> : null}
                    {filtered ? (
                      <Button variant="ghost" icon={FilterX} onClick={clearFilters}>
                        Show everyone
                      </Button>
                    ) : null}
                  </>
                }
              />
            </div>
          ) : (
            <ShiftTable shifts={shifts} teams={directory.teamById} onOpen={(id) => navigate('shift', { id })} />
          )}
        </>
      ) : null}
    </Page>
  );
}

function ShiftTable({
  shifts,
  teams,
  onOpen,
}: {
  shifts: ShiftSummary[];
  teams: Map<number, { name: string; color: string }>;
  onOpen: (id: number) => void;
}) {
  const head = 'px-2.5 py-2.5 text-left text-xs font-medium text-text-2 first:pl-4 last:pr-4 @min-[900px]:px-3';
  return (
    <div className="card overflow-hidden">
      <table className="w-full border-collapse text-[13px]">
        <caption className="sr-only">Shifts, newest first. Press a row to open the shift.</caption>
        <thead className="border-b border-border bg-surface-2/55">
          <tr>
            <th scope="col" className={head}>
              Chatter
            </th>
            <th scope="col" className={clsx(head, 'hidden @min-[900px]:table-cell')}>
              Team
            </th>
            <th scope="col" className={clsx(head, 'hidden @min-[900px]:table-cell')}>
              Day
            </th>
            <th scope="col" className={head}>
              Clock in → out
            </th>
            <th scope="col" className={clsx(head, 'text-right')}>
              Worked
            </th>
            <th scope="col" className={clsx(head, 'text-right')}>
              Breaks
            </th>
            <th scope="col" className={head}>
              Chatting
            </th>
            <th scope="col" className={clsx(head, 'text-right')}>
              <span className="hidden @min-[900px]:inline">Violations</span>
              <span className="@min-[900px]:hidden" title="Violations">
                <ShieldAlert size={14} aria-label="Violations" className="ml-auto" />
              </span>
            </th>
          </tr>
        </thead>
        <tbody>
          {shifts.map((s) => (
            <ShiftRow key={s.id} shift={s} team={s.teamId !== null ? teams.get(s.teamId) : undefined} onOpen={() => onOpen(s.id)} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ShiftRow({ shift: s, team, onOpen }: { shift: ShiftSummary; team?: { name: string; color: string }; onOpen: () => void }) {
  const cell = 'px-2.5 py-3 align-middle first:pl-4 last:pr-4 @min-[900px]:px-3';
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onOpen();
    }
  };
  const ended = s.open ? null : closedByLabel(s.closedBy);
  return (
    <tr
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={onKeyDown}
      aria-label={`${s.userName}, ${relativeDay(s.clockIn)}, ${clock(s.clockIn)} to ${s.clockOut ? clock(s.clockOut) : 'now'}. Open the shift.`}
      className="cursor-pointer border-t border-border transition-colors first:border-t-0 hover:bg-surface-2/70 focus-visible:bg-surface-2/70 focus-visible:outline-offset-[-2px]"
    >
      <td className={cell}>
        <span className="flex min-w-0 items-center gap-2.5">
          <Avatar name={s.userName} color={team?.color} size={28} />
          <span className="min-w-0 leading-tight">
            <span className="block truncate font-medium text-text">{s.userName}</span>
            <TeamTag team={team} name={s.teamName} className="mt-0.5 text-xs text-text-3 @min-[900px]:hidden" />
          </span>
        </span>
      </td>
      <td className={clsx(cell, 'hidden text-text-2 @min-[900px]:table-cell')}>
        <TeamTag team={team} name={s.teamName} />
      </td>
      <td className={clsx(cell, 'hidden whitespace-nowrap text-text-2 @min-[900px]:table-cell')}>{relativeDay(s.clockIn)}</td>
      <td className={clsx(cell, 'whitespace-nowrap')}>
        <span className="mb-0.5 block text-xs text-text-3 @min-[900px]:hidden">{relativeDay(s.clockIn)}</span>
        <span className="flex items-center gap-1.5 text-text tabular-nums">
          {clock(s.clockIn)}
          <span aria-hidden className="text-text-3">
            →
          </span>
          {s.open ? <NowPill /> : clock(s.clockOut!)}
        </span>
        {ended && s.closedBy !== 'chatter' ? <span className="mt-0.5 block text-xs text-text-3">{ended}</span> : null}
      </td>
      <td className={clsx(cell, 'text-right font-medium whitespace-nowrap text-text tabular-nums')}>{duration(s.workMinutes)}</td>
      <td className={clsx(cell, 'text-right whitespace-nowrap text-text-2 tabular-nums')}>
        {s.breaks ? (
          <>
            {s.breaks} <span className="text-text-3">·</span> {s.breakMinutes} min
          </>
        ) : (
          <span className="text-text-3">None</span>
        )}
      </td>
      <td className={cell}>
        <ChattingMeter pct={s.chattingPct} />
      </td>
      <td className={clsx(cell, 'text-right tabular-nums')}>
        {s.violations ? (
          <span className="inline-flex h-6 min-w-6 items-center justify-center rounded-full bg-danger/12 px-2 text-xs font-semibold text-danger-ink">{s.violations}</span>
        ) : (
          <span className="pr-2 text-text-3">0</span>
        )}
      </td>
    </tr>
  );
}

/** Hours worked as a tile shows them: "7h 12m", or "505h" past 100 hours (the minutes don't matter there). */
function hours(minutes: number): string {
  return minutes >= 100 * 60 ? `${Math.round(minutes / 60).toLocaleString('en-US')}h` : duration(minutes);
}

/** A running shift's end: "Now", with a live dot. */
export function NowPill() {
  return (
    <span className="inline-flex h-5 items-center gap-1 rounded-full bg-success/12 px-2 text-2xs font-semibold text-success-ink">
      <span aria-hidden className="size-1.5 animate-live-dot rounded-full bg-success" style={{ ['--dot-color' as string]: 'var(--success)' }} />
      Now
    </span>
  );
}

/** "82%" with a small bar. */
export function ChattingMeter({ pct }: { pct: number | null }) {
  if (pct === null) return <span className="text-text-3">—</span>;
  return (
    <span className="flex items-center gap-2" title={`Chatting ${pct}% of the time worked`}>
      <span className="hidden h-1.5 w-14 shrink-0 overflow-hidden rounded-full bg-surface-3 @min-[900px]:block" aria-hidden>
        <span className="block h-full rounded-full bg-state-chatting" style={{ width: `${pct}%` }} />
      </span>
      <span className="font-medium text-text tabular-nums">{percent(pct)}</span>
    </span>
  );
}

function ShiftsSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading">
      <div className="mb-5 grid grid-cols-2 gap-3 @min-[760px]:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-[106px]" rounded="rounded-card" />
        ))}
      </div>
      <div className="card overflow-hidden">
        <div className="h-10 border-b border-border bg-surface-2/55" />
        {Array.from({ length: 8 }, (_, i) => (
          <div key={i} className="flex items-center gap-4 border-t border-border px-4 py-3 first:border-t-0">
            <Skeleton className="size-7" rounded="rounded-full" />
            <Skeleton className="h-3.5 w-32" />
            <Skeleton className="ml-auto h-3.5 w-20" />
            <Skeleton className="h-3.5 w-32" />
            <Skeleton className="h-3.5 w-14" />
            <Skeleton className="h-3.5 w-16" />
            <Skeleton className="h-1.5 w-20" rounded="rounded-full" />
          </div>
        ))}
      </div>
    </div>
  );
}
