/*
  One violation (docs/DESIGN.md "Violations"): every minute of it as a strip, what was in front, the screenshots taken
  in it (5 minutes either side included) big, and the decision with a note. params: { id }.
*/
import clsx from 'clsx';
import { CalendarClock, Clock3, ImageOff, Images, ListTree, ShieldAlert, ShieldQuestion } from 'lucide-react';
import { useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import type { MinuteView, ShotGroup, ViolationDetail, ViolationView } from '../../../shared/api';
import { STATE_LABEL } from '../../../shared/constants';
import { shotsOn } from '../../../shared/settings';
import {
  Avatar,
  Badge,
  Button,
  CardHeader,
  EmptyState,
  Page,
  PageError,
  PageHeader,
  ShotImage,
  Skeleton,
  StateDot,
  TooltipBubble,
  groupShots,
  segmentBackground,
} from '../../components';
import { cleanTitle } from '../../lib/apps';
import { clock, count, dayClock, firstName, minutesText, relativeDay, weekdayDay } from '../../lib/format';
import { useApi } from '../../lib/hooks';
import { useStore } from '../../lib/store';
import { appIcon, paramId, RefreshProblem, TeamTag, useDirectory, useShotViewer } from './parts';
import type { PageProps } from './routes';
import { ReviewControls, StateBreakdown, StatusBadge } from './violationParts';

export function Violation({ params }: PageProps) {
  const id = paramId(params.id);
  const navigate = useStore((s) => s.navigate);
  const refreshBadges = useStore((s) => s.refreshBadges);
  const hasHistory = useStore((s) => s.history.length > 0);
  const { data, error, loading, refreshing, refetch, setData } = useApi<ViolationDetail>(id ? `/violations/${id}` : null);
  const directory = useDirectory();
  const viewer = useShotViewer();
  const shots = useStore((st) => shotsOn(st.session?.settings));

  const v = data?.violation;
  const team = v?.teamId !== null && v?.teamId !== undefined ? directory.teamById.get(v.teamId) : undefined;
  const groups = useMemo(() => groupShots(data?.shots ?? []).sort((a, b) => Date.parse(a.takenAt) - Date.parse(b.takenAt)), [data?.shots]);

  const reviewed = (next: ViolationView) => {
    setData((d) => (d ? { ...d, violation: next } : d));
    refreshBadges();
  };

  const header = (
    <PageHeader
      title={v ? v.userName : 'Violation'}
      subtitle={v ? `Not chatting for ${minutesText(v.minutes)} · ${relativeDay(v.from)}, ${clock(v.from)} – ${clock(v.to)}` : 'What happened, minute by minute, with the screenshots.'}
      back={hasHistory ? 'Back' : 'All violations'}
      onBack={hasHistory ? undefined : () => navigate('violations')}
      refreshing={refreshing}
      actions={
        v?.shiftId ? (
          <Button icon={Clock3} onClick={() => navigate('shift', { id: v.shiftId! })}>
            Open the shift
          </Button>
        ) : null
      }
    />
  );

  if (!id) {
    return (
      <Page>
        {header}
        <div className="card">
          <EmptyState icon={ShieldQuestion} title="Pick a violation" body="Open one from the list to see it minute by minute." action={<Button onClick={() => navigate('violations')}>See the violations</Button>} />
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
              icon={ShieldQuestion}
              title="This violation isn’t there any more"
              body="Its chatter’s account may have been deleted, with its shifts and violations."
              action={<Button onClick={() => navigate('violations')}>See the violations</Button>}
            />
          </div>
        ) : (
          <PageError title="This violation couldn’t be loaded" error={error.error} onRetry={refetch} />
        )
      ) : null}
      {error && data ? <RefreshProblem error={error.error} /> : null}
      {loading && !data ? <DetailSkeleton /> : null}

      {data && v ? (
        <div className="grid grid-cols-1 items-start gap-5 @min-[1000px]:grid-cols-[minmax(0,1fr)_300px]">
          <div className="flex min-w-0 flex-col gap-5">
            <section className="card p-5" aria-labelledby="minutes-title">
              <CardHeader
                icon={ListTree}
                title={<span id="minutes-title">Minute by minute</span>}
                subtitle="Each block is a minute. Point at one for what was in front."
              />
              <p className="mt-4 text-[13px] leading-relaxed text-text">{v.summary}</p>
              <MinuteStrip minutes={data.minutes} className="mt-4" />
              <StateBreakdown states={v.breakdown.states} className="mt-4" />
              <InFrontList v={v} />
            </section>

            <section className="card @container p-5" aria-labelledby="shots-title">
              <CardHeader
                icon={Images}
                title={
                  <span id="shots-title">
                    Screenshots <span className="font-normal text-text-3">· {groups.length}</span>
                  </span>
                }
                subtitle="Taken during it, and 5 minutes either side. The ones during it are kept as evidence."
              />
              {groups.length ? (
                <ul className="mt-4 grid grid-cols-2 gap-3 @min-[560px]:grid-cols-3">
                  {groups.map((g) => (
                    <li key={g.shots[0].capture ?? g.takenAt}>
                      <CaptureTile
                        group={g}
                        when={whenOf(g, v)}
                        onOpen={() => void viewer.open(groups, { title: [v.userName, v.teamName].filter(Boolean).join(' · '), start: g.shots[0].id })}
                      />
                    </li>
                  ))}
                </ul>
              ) : shots ? (
                <EmptyState
                  compact
                  icon={Images}
                  title="No screenshots from this stretch"
                  body="Nothing was captured: the app on their computer may not have been reporting, or the screen was locked."
                />
              ) : (
                <EmptyState compact icon={ImageOff} title="Screenshots are off" body="The Head Admin switched them off in Settings, so none were taken." />
              )}
            </section>
          </div>

          <aside className="order-first grid grid-cols-1 items-start gap-5 @min-[720px]:grid-cols-2 @min-[1000px]:sticky @min-[1000px]:top-[112px] @min-[1000px]:order-none @min-[1000px]:grid-cols-1">
            <section className="card p-5" aria-labelledby="review-title">
              <div className="mb-4 flex items-center justify-between gap-3">
                <h2 id="review-title" className="text-[15px] font-semibold tracking-tight text-text">
                  Your decision
                </h2>
                <StatusBadge status={v.status} size="md" />
              </div>
              <ReviewControls v={v} variant="panel" onReviewed={reviewed} />
            </section>

            <section className="card p-5" aria-label="About this violation">
              <div className="flex items-center gap-3">
                <Avatar name={v.userName} color={team?.color} size={40} />
                <div className="min-w-0 leading-tight">
                  <p className="truncate text-sm font-semibold text-text">{v.userName}</p>
                  <TeamTag team={team} name={v.teamName} className="mt-1 text-xs text-text-2" />
                </div>
              </div>
              <dl className="mt-4 flex flex-col gap-2.5 text-[13px]">
                <Fact label="Day">{weekdayDay(v.from)}</Fact>
                <Fact label="From – to">
                  {clock(v.from)} – {clock(v.to)}
                </Fact>
                <Fact label="Not chatting">{minutesText(v.minutes)}</Fact>
                <Fact label="Admins alerted">{dayClock(v.createdAt)}</Fact>
              </dl>
              <Button
                size="sm"
                variant="secondary"
                icon={CalendarClock}
                fullWidth
                className="mt-4"
                onClick={() => navigate('violations', { status: 'all', userId: v.userId })}
              >
                {`All of ${firstName(v.userName)}’s violations`}
              </Button>
            </section>
          </aside>
        </div>
      ) : null}
      {viewer.lightbox}
    </Page>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4">
      <dt className="text-text-2">{label}</dt>
      <dd className="text-right font-medium text-text tabular-nums">{children}</dd>
    </div>
  );
}

/** Before, during or after the violation (screenshots 5 minutes either side are included). */
function whenOf(group: ShotGroup, v: ViolationView): 'before' | 'during' | 'after' {
  const t = Date.parse(group.takenAt);
  if (t < Date.parse(v.from)) return 'before';
  if (t > Date.parse(v.to)) return 'after';
  return 'during';
}

function CaptureTile({ group, when, onOpen }: { group: ShotGroup; when: 'before' | 'during' | 'after'; onOpen: () => void }) {
  const main = group.shots[0];
  const extra = group.shots.length - 1;
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`Screenshot at ${clock(group.takenAt)}${when === 'during' ? '' : `, ${when} the violation`}`}
      className={clsx(
        'group block w-full overflow-hidden rounded-xl text-left ring-1 transition-shadow',
        when === 'during' ? 'ring-danger/35 hover:ring-danger/60' : 'ring-border hover:ring-border-strong',
      )}
    >
      <span className="relative block">
        <ShotImage id={main.id} alt="" className="aspect-video w-full transition-transform duration-300 group-hover:scale-[1.02]" />
        {extra > 0 ? (
          <span className="absolute bottom-2 left-2 rounded-full bg-black/55 px-2 py-0.5 text-2xs font-semibold text-white backdrop-blur">+{count(extra, 'screen')}</span>
        ) : null}
      </span>
      <span className="flex items-center justify-between gap-2 bg-surface px-3 py-2">
        <span className="text-[13px] font-medium text-text tabular-nums">{clock(group.takenAt)}</span>
        {when === 'during' ? (
          <Badge tone="danger" icon={ShieldAlert}>
            During
          </Badge>
        ) : (
          <Badge>{when === 'before' ? 'Before' : 'After'}</Badge>
        )}
      </span>
    </button>
  );
}

/** "What was in front": each app or site, its minutes as a bar, and a title seen with it. */
function InFrontList({ v }: { v: ViolationView }) {
  const apps = v.breakdown.apps;
  if (!apps.length) return null;
  const most = Math.max(...apps.map((a) => a.minutes), 1);
  return (
    <div className="mt-5 border-t border-border pt-4">
      <h3 className="mb-2.5 text-[13px] font-semibold text-text">What was in front</h3>
      <ul className="flex flex-col gap-2.5">
        {apps.map((a) => {
          const Icon = appIcon(a.kind);
          const title = cleanTitle(a.title);
          return (
            <li key={`${a.kind}:${a.label}`} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1">
              <span className="flex min-w-0 items-center gap-2 text-[13px]">
                <Icon size={15} aria-hidden className="shrink-0 text-text-3" />
                <span className="shrink-0 font-medium text-text">{a.label}</span>
                {title ? <span className="min-w-0 truncate text-text-3">{title}</span> : null}
              </span>
              <span className="text-[13px] font-medium text-text tabular-nums">{minutesText(a.minutes)}</span>
              <span className="col-span-2 h-1.5 overflow-hidden rounded-full bg-surface-3">
                <span className="block h-full rounded-full bg-text-3/70" style={{ width: `${(a.minutes / most) * 100}%` }} />
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Every minute as a block colored by its state; pointing at one (or the arrow keys) says what was in front. */
function MinuteStrip({ minutes, className }: { minutes: MinuteView[]; className?: string }) {
  const strip = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState<number | null>(null);
  const n = minutes.length;
  if (!n) return null;
  const gap = n <= 60 ? 3 : n <= 120 ? 1 : 0;
  const every = n <= 40 ? 5 : n <= 90 ? 10 : n <= 180 ? 30 : 60;
  const end = Date.parse(minutes[n - 1].at) + 60_000;

  const indexAt = (clientX: number) => {
    const rect = strip.current?.getBoundingClientRect();
    if (!rect) return null;
    const i = Math.floor(((clientX - rect.left) / rect.width) * n);
    return i >= 0 && i < n ? i : null;
  };
  const onPointerMove = (e: PointerEvent) => setActive(indexAt(e.clientX));
  const onKeyDown = (e: KeyboardEvent) => {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      setActive(e.key === 'Home' ? 0 : n - 1);
      return;
    }
    if (!step) return;
    e.preventDefault();
    setActive((a) => (a === null ? 0 : Math.min(n - 1, Math.max(0, a + step))));
  };

  const current = active !== null ? minutes[active] : null;
  let anchor: DOMRect | null = null;
  if (current && active !== null && strip.current) {
    const rect = strip.current.getBoundingClientRect();
    const width = rect.width / n;
    anchor = new DOMRect(rect.left + width * active, rect.top, width, rect.height);
  }

  const summary = `${n} minutes from ${clock(minutes[0].at)} to ${clock(end)}`;
  return (
    <div className={className}>
      <div
        ref={strip}
        role="img"
        tabIndex={0}
        aria-label={`Minute by minute: ${summary}. Use the arrow keys to go through them.`}
        onPointerMove={onPointerMove}
        onPointerLeave={() => setActive(null)}
        onKeyDown={onKeyDown}
        onBlur={() => setActive(null)}
        className="grid h-9 w-full rounded-md outline-offset-4"
        style={{ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))`, gap }}
      >
        {minutes.map((m, i) => (
          <div
            key={m.at}
            className={clsx('h-full transition-opacity', n <= 120 ? 'rounded-[3px]' : '', active !== null && active !== i && 'opacity-55')}
            style={{ background: segmentBackground(m.state) }}
          />
        ))}
      </div>
      <div className="relative mt-1.5 h-4 text-2xs text-text-3 tabular-nums" aria-hidden>
        <span className="absolute left-0">{clock(minutes[0].at)}</span>
        {minutes.map((m, i) =>
          i > 0 && i % every === 0 && i / n < 0.9 && i / n > 0.08 ? (
            <span key={m.at} className="absolute -translate-x-1/2" style={{ left: `${(i / n) * 100}%` }}>
              {clock(m.at)}
            </span>
          ) : null,
        )}
        <span className="absolute right-0">{clock(end)}</span>
      </div>
      {current && anchor ? (
        <TooltipBubble anchor={anchor} side="top">
          <span className="block text-white/75 tabular-nums">{clock(current.at)}</span>
          <span className="mt-0.5 flex items-center gap-1.5 text-[13px] font-semibold">
            <StateDot state={current.state} />
            {STATE_LABEL[current.state]}
          </span>
          {current.app || current.title ? (
            <span className="mt-0.5 block max-w-64 truncate text-white/80">{[current.app, cleanTitle(current.title)].filter(Boolean).join(' — ')}</span>
          ) : null}
        </TooltipBubble>
      ) : null}
    </div>
  );
}

function DetailSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading" className="grid grid-cols-1 items-start gap-5 @min-[1000px]:grid-cols-[minmax(0,1fr)_300px]">
      <div className="flex flex-col gap-5">
        <div className="card flex flex-col gap-4 p-5">
          <Skeleton className="h-5 w-48" />
          <Skeleton className="h-3 w-full" />
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-2 w-full" rounded="rounded-full" />
        </div>
        <div className="card p-5">
          <Skeleton className="h-5 w-40" />
          <div className="mt-4 grid grid-cols-2 gap-3">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="aspect-video w-full" rounded="rounded-xl" />
            ))}
          </div>
        </div>
      </div>
      <div className="flex flex-col gap-5">
        <Skeleton className="h-48 w-full" rounded="rounded-card" />
        <Skeleton className="h-56 w-full" rounded="rounded-card" />
      </div>
    </div>
  );
}
