/*
  One shift (docs/DESIGN.md "Shift"): the facts, the timeline of the whole shift with a legend, its breaks (and how each
  ended), its violations, and every screenshot by time (newest first), each opening the lightbox. params: { id }.
*/
import clsx from 'clsx';
import { CalendarClock, ChevronDown, Clock3, Coffee, ImageOff, Images, LogIn, MessagesSquare, Monitor, ShieldAlert, ShieldCheck, Waypoints } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { ActivityState, BreakView, ClosedBy, ShiftDetail, ShotGroup } from '../../../shared/api';
import { STATE_HINT, STATE_LABEL } from '../../../shared/constants';
import { shotsOn } from '../../../shared/settings';
import {
  Badge,
  Button,
  CardHeader,
  EmptyState,
  Kpi,
  Page,
  PageError,
  PageHeader,
  ShotImage,
  Skeleton,
  TimelineBar,
  groupShots,
  segmentBackground,
} from '../../components';
import { breakName, clock, count, duration, firstName, minutesText, percent, weekdayDay } from '../../lib/format';
import { useApi } from '../../lib/hooks';
import { useStore } from '../../lib/store';
import { paramId, RefreshProblem, TeamTag, useDirectory, useShotViewer } from './parts';
import type { PageProps } from './routes';
import { ViolationRow } from './violationParts';

const SHOTS_AT_FIRST = 24;

/** How a shift ended when it wasn't the chatter clocking out. */
const ENDED_HOW: Record<Exclude<ClosedBy, 'chatter'>, string> = {
  admin: 'clocked out by an admin',
  offline: 'clocked out by itself: the app stopped reporting',
  limit: 'clocked out by itself after 16 hours',
  disabled: 'clocked out when the account was switched off',
};

export function Shift({ params }: PageProps) {
  const id = paramId(params.id);
  const navigate = useStore((s) => s.navigate);
  const hasHistory = useStore((s) => s.history.length > 0);
  const directory = useDirectory();
  const viewer = useShotViewer();
  const shots = useStore((st) => shotsOn(st.session?.settings));
  const [open, setOpen] = useState(true);
  // An open shift keeps changing: ask again every 30 s (a closed one never changes).
  const { data, error, loading, refreshing, refetch } = useApi<ShiftDetail>(id ? `/shifts/${id}` : null, { poll: open ? 30_000 : undefined });
  if (data && open !== data.shift.open) setOpen(data.shift.open);

  const s = data?.shift;
  const team = s?.teamId !== null && s?.teamId !== undefined ? directory.teamById.get(s.teamId) : undefined;
  const groups = useMemo(() => groupShots(data?.shots ?? []).sort((a, b) => Date.parse(b.takenAt) - Date.parse(a.takenAt)), [data?.shots]);

  const header = (
    <PageHeader
      title={s ? s.userName : 'Shift'}
      subtitle={
        s ? (
          <span className="inline-flex flex-wrap items-center gap-x-2">
            <span>
              {weekdayDay(s.clockIn)} · {clock(s.clockIn)} → {s.clockOut ? clock(s.clockOut) : 'now'}
              {s.closedBy && s.closedBy !== 'chatter' ? ` (${ENDED_HOW[s.closedBy]})` : ''}
            </span>
            {s.teamName || team ? (
              <>
                <span aria-hidden className="text-text-3">·</span>
                <TeamTag team={team} name={s.teamName} />
              </>
            ) : null}
            {s.deviceName ? (
              <>
                <span aria-hidden className="text-text-3">·</span>
                <span className="inline-flex items-center gap-1">
                  <Monitor size={13} aria-hidden className="text-text-3" /> {s.deviceName}
                </span>
              </>
            ) : null}
          </span>
        ) : (
          'The whole shift: its timeline, breaks, violations and screenshots.'
        )
      }
      back={hasHistory ? 'Back' : 'All shifts'}
      onBack={hasHistory ? undefined : () => navigate('shifts')}
      refreshing={refreshing}
      actions={s?.open ? <Badge tone="success" size="md" icon={LogIn}>Clocked in now</Badge> : null}
    />
  );

  if (!id) {
    return (
      <Page>
        {header}
        <div className="card">
          <EmptyState icon={CalendarClock} title="Pick a shift" body="Open one from the list of shifts." action={<Button onClick={() => navigate('shifts')}>See the shifts</Button>} />
        </div>
      </Page>
    );
  }

  return (
    <Page>
      {header}
      {error && !data ? (
        error.status === 404 ? (
          <div className="card">
            <EmptyState
              icon={CalendarClock}
              title="This shift isn’t there any more"
              body="Its chatter’s account may have been deleted, with its shifts."
              action={<Button onClick={() => navigate('shifts')}>See the shifts</Button>}
            />
          </div>
        ) : (
          <PageError title="This shift couldn’t be loaded" error={error.error} onRetry={refetch} />
        )
      ) : null}
      {error && data ? <RefreshProblem error={error.error} /> : null}
      {loading ? <ShiftSkeleton /> : null}

      {data && s ? (
        <div className="flex flex-col gap-5">
          <section aria-label="This shift" className="grid grid-cols-2 gap-3 @min-[760px]:grid-cols-4">
            <Kpi label="Worked" value={duration(s.workMinutes)} hint={`of ${duration(s.minutes)} clocked in`} icon={Clock3} tone="primary" />
            <Kpi label="Breaks" value={s.breaks} hint={s.breaks ? `${minutesText(s.breakMinutes)} in all` : 'None taken'} icon={Coffee} tone="info" />
            <Kpi label="Chatting" value={percent(s.chattingPct)} hint={`${duration(s.chattingMinutes)} of chatting`} icon={MessagesSquare} tone="success" />
            <Kpi
              label="Violations"
              value={s.violations}
              hint={s.violations ? 'Listed below' : 'None this shift'}
              icon={ShieldAlert}
              tone={s.violations ? 'danger' : 'neutral'}
            />
          </section>

          <section className="card p-5" aria-labelledby="timeline-title">
            <CardHeader
              icon={Waypoints}
              title={<span id="timeline-title">Timeline</span>}
              subtitle="What they were doing through the shift. Point at it for the time and the app in front."
            />
            {data.segments.length ? (
              <>
                <TimelineBar
                  segments={data.segments}
                  from={s.clockIn}
                  to={data.segments[data.segments.length - 1]?.to ?? s.clockOut ?? undefined}
                  height={26}
                  showTimes
                  label={`${s.userName}’s shift, ${clock(s.clockIn)} to ${s.clockOut ? clock(s.clockOut) : 'now'}`}
                  className="mt-5"
                />
                <StateTotals segments={data.segments} />
              </>
            ) : (
              <p className="mt-4 text-[13px] text-text-2">Nothing was heard from their computer yet.</p>
            )}
          </section>

          <div className="grid grid-cols-1 items-start gap-5 @min-[900px]:grid-cols-2">
            <section className="card p-5" aria-labelledby="breaks-title">
              <CardHeader icon={Coffee} title={<span id="breaks-title">Breaks</span>} subtitle={data.breaks.length ? `${count(data.breaks.length, 'break')} · ${minutesText(s.breakMinutes)}` : undefined} />
              {data.breaks.length ? (
                <ul className="mt-3 flex flex-col">
                  {data.breaks.map((b) => (
                    <BreakRow key={b.id} b={b} name={firstName(s.userName)} />
                  ))}
                </ul>
              ) : (
                <p className="mt-4 text-[13px] text-text-2">No breaks this shift.</p>
              )}
            </section>

            <section className="card p-5" aria-labelledby="violations-title">
              <CardHeader
                icon={ShieldAlert}
                title={<span id="violations-title">Violations</span>}
                subtitle={data.violations.length ? count(data.violations.length, 'violation') : undefined}
              />
              {data.violations.length ? (
                <ul className="mt-2 -mx-2.5 flex flex-col">
                  {data.violations.map((v) => (
                    <li key={v.id}>
                      <ViolationRow v={v} onOpen={() => navigate('violation', { id: v.id })} />
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-4 flex items-center gap-2 text-[13px] text-text-2">
                  <ShieldCheck size={15} aria-hidden className="text-success" /> None: they kept chatting.
                </p>
              )}
            </section>
          </div>

          <Screenshots
            groups={groups}
            open={s.open}
            shots={shots}
            onOpen={(g) => void viewer.open(groups, { title: [s.userName, s.teamName].filter(Boolean).join(' · '), start: g.shots[0].id })}
          />
        </div>
      ) : null}
      {viewer.lightbox}
    </Page>
  );
}

/** How long in each state, under the timeline ("Chatting 5h 12m · Other app 18m"). */
function StateTotals({ segments }: { segments: ShiftDetail['segments'] }) {
  const totals = new Map<ActivityState, number>();
  for (const seg of segments) totals.set(seg.state, (totals.get(seg.state) ?? 0) + (Date.parse(seg.to) - Date.parse(seg.from)) / 60_000);
  const parts = [...totals.entries()].filter(([, m]) => m >= 1).sort((a, b) => b[1] - a[1]);
  if (!parts.length) return null;
  return (
    <ul className="mt-4 flex flex-wrap gap-x-5 gap-y-1.5" aria-label="Time in each state">
      {parts.map(([state, minutes]) => (
        <li key={state} className="flex items-center gap-1.5 text-[13px] text-text-2" title={STATE_HINT[state]}>
          <span aria-hidden className="inline-block h-2.5 w-2.5 rounded-[3px]" style={{ background: segmentBackground(state) }} />
          {STATE_LABEL[state]}
          <span className="font-semibold text-text tabular-nums">{duration(minutes)}</span>
        </li>
      ))}
    </ul>
  );
}

const ENDED: Record<NonNullable<BreakView['endedBy']>, (name: string) => string> = {
  chatter: (name) => `${name} came back`,
  auto: () => 'ended by itself',
  'clock-out': () => 'ended at the clock-out',
  admin: () => 'ended by an admin',
};

function BreakRow({ b, name }: { b: BreakView; name: string }) {
  const running = b.end === null;
  return (
    <li className="flex items-center gap-3 border-t border-border py-2.5 first:border-t-0">
      <span className={clsx('inline-flex size-8 shrink-0 items-center justify-center rounded-full', running ? 'bg-info/15 text-info-ink' : 'bg-surface-2 text-text-2')}>
        <Coffee size={15} aria-hidden />
      </span>
      <div className="min-w-0 flex-1 leading-tight">
        <p className="text-[13px] font-medium text-text tabular-nums">
          {clock(b.start)} → {running ? `until ${clock(b.plannedEnd)}` : clock(b.end!)}
        </p>
        <p className="mt-0.5 text-xs text-text-2">
          {breakName(b.start, b.plannedEnd)} · {running ? 'on it now' : b.endedBy ? ENDED[b.endedBy](name) : 'ended'}
        </p>
      </div>
      <span className="text-[13px] font-medium text-text tabular-nums">{minutesText(b.minutes)}</span>
    </li>
  );
}

/** Every capture, newest first, grouped by hour; the first few at once, then the rest on request. */
function Screenshots({ groups, open, shots, onOpen }: { groups: ShotGroup[]; open: boolean; shots: boolean; onOpen: (g: ShotGroup) => void }) {
  const [all, setAll] = useState(false);
  const shown = all ? groups : groups.slice(0, SHOTS_AT_FIRST);
  const hours = useMemo(() => {
    const out: { label: string; groups: ShotGroup[] }[] = [];
    for (const g of shown) {
      const label = clock(g.takenAt).replace(/:\d{2}/, '');
      const last = out[out.length - 1];
      if (last && last.label === label) last.groups.push(g);
      else out.push({ label, groups: [g] });
    }
    return out;
  }, [shown]);

  return (
    <section className="card p-5" aria-labelledby="screens-title">
      <CardHeader
        icon={Images}
        title={
          <span id="screens-title">
            Screenshots <span className="font-normal text-text-3">· {groups.length}</span>
          </span>
        }
        subtitle="Newest first. Press one to see it big; ← and → go through them."
      />
      {groups.length ? (
        <div className="mt-4 flex flex-col gap-5">
          {hours.map((h) => (
            <div key={`${h.label}-${h.groups[0].takenAt}`}>
              <h3 className="mb-2 text-xs font-semibold tracking-wide text-text-3 uppercase">{h.label}</h3>
              <ul className="grid grid-cols-3 gap-3 @min-[1000px]:grid-cols-4 @min-[1240px]:grid-cols-5">
                {h.groups.map((g) => (
                  <li key={g.shots[0].capture ?? g.takenAt}>
                    <Thumb group={g} onOpen={() => onOpen(g)} />
                  </li>
                ))}
              </ul>
            </div>
          ))}
          {groups.length > shown.length ? (
            <div className="flex justify-center">
              <Button icon={ChevronDown} onClick={() => setAll(true)}>
                Show all {groups.length} screenshots
              </Button>
            </div>
          ) : null}
        </div>
      ) : shots ? (
        <EmptyState
          compact
          icon={Images}
          title="No screenshots yet"
          body={open ? 'The first one arrives a minute or so after they clock in.' : 'Nothing was captured during this shift.'}
        />
      ) : (
        <EmptyState compact icon={ImageOff} title="Screenshots are off" body="The Head Admin switched them off in Settings, so none are taken." />
      )}
    </section>
  );
}

function Thumb({ group, onOpen }: { group: ShotGroup; onOpen: () => void }) {
  const main = group.shots[0];
  const extra = group.shots.length - 1;
  const evidence = group.shots.some((s) => s.evidence);
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`Screenshot at ${clock(group.takenAt)}${evidence ? ', kept as evidence' : ''}`}
      className="group block w-full text-left"
    >
      <span className={clsx('relative block overflow-hidden rounded-lg ring-1 transition-shadow', evidence ? 'ring-danger/45' : 'ring-border group-hover:ring-border-strong')}>
        <ShotImage id={main.id} alt="" className="aspect-video w-full transition-transform duration-300 group-hover:scale-[1.03]" />
        {extra > 0 ? (
          <span className="absolute bottom-1.5 left-1.5 rounded-full bg-black/55 px-1.5 py-px text-2xs font-semibold text-white">+{extra}</span>
        ) : null}
        {evidence ? (
          <span className="absolute top-1.5 right-1.5 inline-flex size-5 items-center justify-center rounded-full bg-danger-strong text-white" title="Kept as evidence">
            <ShieldAlert size={11} aria-hidden />
          </span>
        ) : null}
      </span>
      <span className="mt-1.5 block text-xs font-medium text-text-2 tabular-nums">{clock(group.takenAt)}</span>
    </button>
  );
}

function ShiftSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading" className="flex flex-col gap-5">
      <div className="grid grid-cols-2 gap-3 @min-[760px]:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-[106px]" rounded="rounded-card" />
        ))}
      </div>
      <div className="card flex flex-col gap-4 p-5">
        <Skeleton className="h-5 w-32" />
        <Skeleton className="h-[26px] w-full" />
        <Skeleton className="h-3 w-2/3" />
      </div>
      <div className="grid grid-cols-1 gap-5 @min-[900px]:grid-cols-2">
        <Skeleton className="h-44 w-full" rounded="rounded-card" />
        <Skeleton className="h-44 w-full" rounded="rounded-card" />
      </div>
    </div>
  );
}
