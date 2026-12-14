/*
  A violation as the admin pages show it (docs/DESIGN.md "Violations"): its status, the stacked bar of what they were
  doing instead, the apps in front, a few screenshots, and confirming or dismissing it with a note.
*/
import clsx from 'clsx';
import {
  Check,
  ChevronRight,
  CircleDot,
  Clock3,
  Ellipsis,
  ImageOff,
  NotebookPen,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  ShieldX,
  X,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import type { ActivityState, Breakdown, ShotView, TeamView, ViolationDetail, ViolationStatus, ViolationView } from '../../../shared/api';
import { STATE_HINT, STATE_LABEL } from '../../../shared/constants';
import { Avatar, Badge, Button, IconButton, Menu, ShotImage, Textarea, groupShots, segmentBackground, toast, type Tone } from '../../components';
import { call, failText } from '../../lib/api';
import { cleanTitle } from '../../lib/apps';
import { clock, dayClock, minutesText } from '../../lib/format';
import { appIcon, dayAndTimes, TeamTag } from './parts';

export const STATUS_WORDS: Record<ViolationStatus, string> = { open: 'Open', confirmed: 'Confirmed', dismissed: 'Dismissed' };
const STATUS_TONE: Record<ViolationStatus, Tone> = { open: 'danger', confirmed: 'warning', dismissed: 'neutral' };
const STATUS_ICON: Record<ViolationStatus, LucideIcon> = { open: CircleDot, confirmed: ShieldCheck, dismissed: ShieldX };

/** "Open" / "Confirmed" / "Dismissed", colored. */
export function StatusBadge({ status, size = 'sm' }: { status: ViolationStatus; size?: 'sm' | 'md' }) {
  return (
    <Badge tone={STATUS_TONE[status]} icon={STATUS_ICON[status]} size={size}>
      {STATUS_WORDS[status]}
    </Badge>
  );
}

/** The round icon at the start of a violation: red while open. */
export function ViolationIcon({ status, size = 36 }: { status: ViolationStatus; size?: number }) {
  return (
    <span
      aria-hidden
      className={clsx(
        'inline-flex shrink-0 items-center justify-center rounded-full',
        status === 'open' ? 'bg-danger/12 text-danger-ink' : status === 'confirmed' ? 'bg-warning/15 text-warning-ink' : 'bg-surface-2 text-text-3',
      )}
      style={{ width: size, height: size }}
    >
      <ShieldAlert size={Math.round(size * 0.46)} />
    </span>
  );
}

/** Who decided and when: "Confirmed by Lena Park · Dec 9, 4:12 PM", or "Dismissed by itself" (late activity). */
export function reviewedLine(v: ViolationView): string | null {
  if (v.status === 'open') return null;
  const by = v.reviewedBy ? `by ${v.reviewedBy}` : v.status === 'dismissed' ? 'by itself' : '';
  const when = v.reviewedAt ? ` · ${dayClock(v.reviewedAt)}` : '';
  return `${STATUS_WORDS[v.status]} ${by}${when}`.replace(/\s+·/, ' ·').trim();
}

const STATE_ORDER: ActivityState[] = ['other', 'static', 'idle', 'locked', 'offline', 'break', 'chatting'];

/** The states of a breakdown, most minutes first (only those with time). */
function stateParts(states: Breakdown['states']): { state: ActivityState; minutes: number }[] {
  return STATE_ORDER.map((state) => ({ state, minutes: states[state] ?? 0 }))
    .filter((p) => p.minutes > 0)
    .sort((a, b) => b.minutes - a.minutes);
}

/** What they were doing instead, as one stacked bar and a legend with the minutes. */
export function StateBreakdown({ states, height = 8, className }: { states: Breakdown['states']; height?: number; className?: string }) {
  const parts = stateParts(states);
  const total = parts.reduce((sum, p) => sum + p.minutes, 0);
  if (!total) return null;
  const label = parts.map((p) => `${STATE_LABEL[p.state]} ${minutesText(p.minutes)}`).join(', ');
  return (
    <div className={className}>
      <div role="img" aria-label={`What they were doing: ${label}`} className="flex w-full gap-[2px] overflow-hidden rounded-full" style={{ height }}>
        {parts.map((p) => (
          <div
            key={p.state}
            title={`${STATE_LABEL[p.state]}: ${minutesText(p.minutes)}`}
            className="h-full first:rounded-l-full last:rounded-r-full"
            style={{ flexGrow: p.minutes, flexBasis: 0, minWidth: 3, background: segmentBackground(p.state) }}
          />
        ))}
      </div>
      <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1" aria-hidden>
        {parts.map((p) => (
          <li key={p.state} className="flex items-center gap-1.5 text-xs text-text-2" title={STATE_HINT[p.state]}>
            <span className="inline-block h-2.5 w-2.5 rounded-[3px]" style={{ background: segmentBackground(p.state) }} />
            {STATE_LABEL[p.state]}
            <span className="font-medium text-text tabular-nums">{minutesText(p.minutes)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The apps and sites in front during it, as small chips ("YouTube · 18 min"). */
export function AppChips({ apps, max = 4, className }: { apps: Breakdown['apps']; max?: number; className?: string }) {
  if (!apps.length) return null;
  const shown = apps.slice(0, max);
  const rest = apps.length - shown.length;
  return (
    <ul className={clsx('flex flex-wrap gap-1.5', className)} aria-label="What was in front">
      {shown.map((a) => {
        const Icon = appIcon(a.kind);
        const title = cleanTitle(a.title);
        return (
          <li
            key={`${a.kind}:${a.label}`}
            title={title ? `${a.label} — ${title}` : a.label}
            className="inline-flex h-7 max-w-full items-center gap-1.5 rounded-lg bg-surface-2 px-2.5 text-xs ring-1 ring-border/70 ring-inset"
          >
            <Icon size={13} aria-hidden className="shrink-0 text-text-3" />
            <span className="truncate font-medium text-text">{a.label}</span>
            <span className="shrink-0 text-text-2 tabular-nums">{minutesText(a.minutes)}</span>
          </li>
        );
      })}
      {rest > 0 ? <li className="inline-flex h-7 items-center px-1 text-xs text-text-3">+{rest} more</li> : null}
    </ul>
  );
}

/** PATCH /violations/:id. Gives the violation as it is now, or null (the problem was shown in a toast). */
export async function reviewViolation(v: ViolationView, status: ViolationStatus, note?: string | null): Promise<ViolationView | null> {
  const body: { status: ViolationStatus; note?: string | null } = { status };
  if (note !== undefined) body.note = note && note.trim() ? note.trim() : null;
  const result = await call<{ violation: ViolationView }>('PATCH', `/violations/${v.id}`, body);
  if (result.ok) return result.data.violation;
  toast.error(status === 'open' ? 'Couldn’t open it again' : status === 'confirmed' ? 'Couldn’t confirm it' : 'Couldn’t dismiss it', failText(result));
  return null;
}

/** GET /violations/:id's screenshots (all of them, for the lightbox), or null when it failed. */
export async function violationShots(id: number): Promise<ShotView[] | null> {
  const result = await call<ViolationDetail>('GET', `/violations/${id}`);
  return result.ok ? result.data.shots : null;
}

export interface ReviewControlsProps {
  v: ViolationView;
  /** The website answered with the violation as it is now (`before` = as it was, for an undo). */
  onReviewed: (next: ViolationView, before: ViolationView) => void;
  /** inline: a card's footer; panel: the detail page's side card (the note always open). */
  variant?: 'inline' | 'panel';
}

/** Confirm / Dismiss with an optional note; once decided: who decided, the note, and a way to change it. */
export function ReviewControls({ v, onReviewed, variant = 'inline' }: ReviewControlsProps) {
  const noteId = useId();
  const [busy, setBusy] = useState<ViolationStatus | 'note' | null>(null);
  const [editing, setEditing] = useState(variant === 'panel' && v.status === 'open');
  const [note, setNote] = useState(v.note ?? '');

  // The website's note when it changes (another admin, an undo), unless it's being typed.
  useEffect(() => {
    if (!editing) setNote(v.note ?? '');
  }, [v.note, editing]);

  const decide = async (status: ViolationStatus, withNote = editing) => {
    setBusy(status === v.status && withNote ? 'note' : status);
    const next = await reviewViolation(v, status, withNote ? note : undefined);
    setBusy(null);
    if (!next) return;
    setEditing(variant === 'panel' && next.status === 'open');
    onReviewed(next, v);
  };

  const noteChanged = note.trim() !== (v.note ?? '').trim();
  const noteBox = (
    <Textarea
      id={noteId}
      label={variant === 'panel' ? 'Note' : undefined}
      aria-label={variant === 'panel' ? undefined : 'Note'}
      hint={variant === 'panel' ? 'Optional. The other admins see it. At most 500 characters.' : undefined}
      placeholder={v.status === 'open' ? 'What happened, what they said… (optional)' : 'A note for the other admins'}
      value={note}
      onChange={(e) => setNote(e.target.value)}
      maxLength={500}
      rows={2}
      autoFocus={variant === 'inline'}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && variant === 'inline') {
          e.stopPropagation();
          setEditing(false);
          setNote(v.note ?? '');
        }
      }}
    />
  );

  if (v.status === 'open') {
    return (
      <div className={clsx('flex flex-col gap-3', variant === 'panel' && 'gap-4')}>
        {editing ? noteBox : null}
        <div className={clsx('flex flex-wrap items-center gap-2', variant === 'panel' && 'flex-col items-stretch')}>
          <Button variant="primary" size={variant === 'panel' ? 'md' : 'sm'} icon={Check} loading={busy === 'confirmed'} disabled={busy !== null} onClick={() => void decide('confirmed')}>
            Confirm
          </Button>
          <Button size={variant === 'panel' ? 'md' : 'sm'} icon={X} loading={busy === 'dismissed'} disabled={busy !== null} onClick={() => void decide('dismissed')}>
            Dismiss
          </Button>
          {variant === 'inline' && !editing ? (
            <Button variant="ghost" size="sm" icon={NotebookPen} onClick={() => setEditing(true)} disabled={busy !== null}>
              Add a note
            </Button>
          ) : null}
        </div>
        {variant === 'panel' ? (
          <p className="text-xs leading-relaxed text-text-3">
            <span className="font-medium text-text-2">Confirm</span> if they really weren’t working.{' '}
            <span className="font-medium text-text-2">Dismiss</span> if there was a good reason.
          </p>
        ) : null}
      </div>
    );
  }

  const other: ViolationStatus = v.status === 'confirmed' ? 'dismissed' : 'confirmed';
  return (
    <div className={clsx('flex flex-col', variant === 'panel' ? 'gap-4' : 'gap-2.5')}>
      {v.note && !editing ? <NoteQuote text={v.note} /> : null}
      {editing ? noteBox : null}
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <p className="min-w-0 text-xs text-text-2">{reviewedLine(v)}</p>
        {editing ? (
          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setEditing(false);
                setNote(v.note ?? '');
              }}
            >
              Cancel
            </Button>
            <Button variant="primary" size="sm" loading={busy === 'note'} disabled={!noteChanged || busy !== null} onClick={() => void decide(v.status, true)}>
              Save note
            </Button>
          </div>
        ) : variant === 'panel' ? null : (
          <Menu
            label="Change the decision"
            trigger={<IconButton icon={Ellipsis} size="sm" label="Change the decision" tooltip={false} loading={busy !== null} />}
            items={[
              { label: other === 'confirmed' ? 'Confirm instead' : 'Dismiss instead', icon: other === 'confirmed' ? Check : X, onSelect: () => void decide(other, false) },
              { label: v.note ? 'Edit the note' : 'Add a note', icon: NotebookPen, onSelect: () => setEditing(true) },
              { separator: true },
              { label: 'Mark as open again', icon: RotateCcw, onSelect: () => void decide('open', false) },
            ]}
          />
        )}
      </div>
      {variant === 'panel' && !editing ? (
        <div className="flex flex-col gap-2">
          <Button icon={other === 'confirmed' ? Check : X} loading={busy === other} disabled={busy !== null} onClick={() => void decide(other, false)}>
            {other === 'confirmed' ? 'Confirm instead' : 'Dismiss instead'}
          </Button>
          <div className="flex gap-2">
            <Button variant="ghost" size="sm" icon={NotebookPen} className="flex-1" onClick={() => setEditing(true)} disabled={busy !== null}>
              {v.note ? 'Edit the note' : 'Add a note'}
            </Button>
            <Button variant="ghost" size="sm" icon={RotateCcw} className="flex-1" loading={busy === 'open'} disabled={busy !== null} onClick={() => void decide('open', false)}>
              Open again
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function NoteQuote({ text }: { text: string }) {
  return (
    <blockquote className="rounded-lg border-l-[3px] border-border-strong bg-surface-2/70 px-3 py-2 text-[13px] leading-snug whitespace-pre-line text-text-2">
      {text}
    </blockquote>
  );
}

/** Up to 4 screenshots in a row (the first display of each capture). */
export function ShotThumbs({
  shots,
  onOpen,
  className,
  columns = 4,
}: {
  shots: ShotView[];
  onOpen: (shot: ShotView) => void;
  className?: string;
  columns?: 2 | 4;
}) {
  if (!shots.length) {
    return (
      <p className={clsx('flex items-center gap-2 text-xs text-text-3', className)}>
        <ImageOff size={14} aria-hidden /> No screenshots in this stretch (the app may not have been reporting).
      </p>
    );
  }
  return (
    <ul className={clsx('grid gap-2', columns === 4 ? 'grid-cols-4' : 'grid-cols-2', className)} aria-label="Screenshots from it">
      {shots.slice(0, 4).map((shot) => (
        <li key={shot.id}>
          <button
            type="button"
            onClick={() => onOpen(shot)}
            aria-label={`Screenshot at ${clock(shot.takenAt)}`}
            className="group relative block w-full overflow-hidden rounded-lg ring-1 ring-border/70 transition-shadow hover:ring-border-strong"
          >
            <ShotImage id={shot.id} alt="" className="aspect-video w-full transition-transform duration-300 group-hover:scale-[1.03]" />
            <span className="absolute right-1 bottom-1 rounded bg-black/55 px-1.5 py-px text-2xs font-semibold text-white tabular-nums">{clock(shot.takenAt)}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

export interface ViolationCardProps {
  v: ViolationView;
  team?: TeamView;
  onOpen: () => void;
  onShots: (start: ShotView) => void;
  onReviewed: ReviewControlsProps['onReviewed'];
}

/** One violation in the list: who, when, what instead, the screenshots, and the decision. */
export function ViolationCard({ v, team, onOpen, onShots, onReviewed }: ViolationCardProps) {
  return (
    <article aria-label={`${v.userName}, ${dayAndTimes(v.from, v.to)}`} className="card @container overflow-hidden">
      <div className="flex flex-col gap-4 p-4 @min-[640px]:flex-row @min-[640px]:gap-5 @min-[640px]:p-5">
        <div className="flex min-w-0 flex-1 gap-3.5">
          <ViolationIcon status={v.status} />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
              <h3 className="text-[15px] font-semibold tracking-tight text-text">
                <button type="button" onClick={onOpen} className="rounded text-left hover:underline hover:decoration-text-3 hover:underline-offset-4">
                  Not chatting for {minutesText(v.minutes)}
                </button>
              </h3>
              <StatusBadge status={v.status} />
            </div>
            <p className="mt-1.5 flex flex-wrap items-center gap-x-3.5 gap-y-1 text-[13px] text-text-2">
              <span className="inline-flex min-w-0 items-center gap-1.5 font-medium text-text">
                <Avatar name={v.userName} color={team?.color} size={20} />
                <span className="truncate">{v.userName}</span>
              </span>
              <TeamTag team={team} name={v.teamName} />
              <span className="inline-flex items-center gap-1.5 tabular-nums">
                <Clock3 size={13} aria-hidden className="shrink-0 text-text-3" />
                {dayAndTimes(v.from, v.to)}
              </span>
            </p>
            <p className="mt-2.5 text-[13px] leading-relaxed text-text">{v.summary}</p>
            <StateBreakdown states={v.breakdown.states} className="mt-3" />
            <AppChips apps={v.breakdown.apps} className="mt-3" />
          </div>
        </div>
        <ShotThumbs
          shots={v.preview}
          onOpen={onShots}
          columns={2}
          className="w-full shrink-0 self-start @min-[640px]:w-[44%] @min-[640px]:max-w-[340px]"
        />
      </div>
      <div className="flex items-start justify-between gap-3 border-t border-border bg-surface-2/35 px-4 py-3 @min-[640px]:px-5">
        <div className="min-w-0 flex-1">
          <ReviewControls v={v} onReviewed={onReviewed} />
        </div>
        <Button variant="ghost" size="sm" iconRight={ChevronRight} onClick={onOpen} className="-mr-1">
          Details
        </Button>
      </div>
    </article>
  );
}

/** A violation as one row (a shift's violations): when, what instead, its status. Opens the detail. */
export function ViolationRow({ v, onOpen }: { v: ViolationView; onOpen: () => void }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex w-full items-start gap-3 rounded-lg px-2.5 py-2.5 text-left transition-colors hover:bg-surface-2 focus-visible:bg-surface-2"
    >
      <ViolationIcon status={v.status} size={32} />
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="text-[13px] font-semibold text-text">
            {clock(v.from)} – {clock(v.to)}
          </span>
          <StatusBadge status={v.status} />
        </span>
        <span className="mt-0.5 line-clamp-2 block text-xs leading-snug text-text-2">{v.summary}</span>
      </span>
      <ChevronRight size={16} aria-hidden className="mt-2 shrink-0 text-text-3" />
    </button>
  );
}

/** The groups for the lightbox from a violation's preview (shown while the rest loads). */
export function previewGroups(v: ViolationView) {
  return groupShots(v.preview);
}
