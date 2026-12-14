import clsx from 'clsx';
import { useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import type { ActivityState, LiveStatus } from '../../shared/api';
import { STATE_HINT, STATE_LABEL, stateColorVar } from '../../shared/constants';
import { clock, minutesText } from '../lib/format';
import { StateDot } from './Badge';
import { TooltipBubble } from './Tooltip';

export interface TimelineSegment {
  from: string;
  to: string;
  state: ActivityState;
  app?: string | null;
  title?: string | null;
}

export interface TimelineBarProps {
  segments: TimelineSegment[];
  /** The whole stretch shown (default: the first segment's start to the last one's end). */
  from?: string;
  to?: string;
  /** Bar thickness in px. */
  height?: number;
  /** Clock times under the bar. */
  showTimes?: boolean;
  /** What the bar is, for screen readers ("Mia's shift, 1:05 PM to 9:12 PM"). */
  label: string;
  className?: string;
}

/** How a segment is painted: its state's color; "app not reporting" striped so it never reads as a real state. */
export function segmentBackground(state: LiveStatus): string {
  const color = stateColorVar(state);
  if (state === 'offline') {
    return `repeating-linear-gradient(135deg, ${color} 0 3px, color-mix(in srgb, ${color} 28%, transparent) 3px 7px)`;
  }
  return color;
}

function hourStep(spanMs: number): number {
  const hours = spanMs / 3_600_000;
  for (const step of [1, 2, 3, 4, 6, 12]) if (hours / step <= 7) return step;
  return 24;
}

/**
 * A stretch of time as colored blocks, one per segment (chatting, idle, on break…). Hovering (or the arrow keys once
 * it has the focus) shows each block's time, state and the app in front.
 */
export function TimelineBar({ segments, from, to, height = 14, showTimes = false, label, className }: TimelineBarProps) {
  const bar = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState<{ index: number; x?: number } | null>(null);

  const start = Date.parse(from ?? segments[0]?.from ?? '');
  const end = Date.parse(to ?? segments[segments.length - 1]?.to ?? '');
  const total = Number.isFinite(start) && Number.isFinite(end) && end > start ? end - start : 0;

  const blocks = useMemo(
    () =>
      segments.map((s) => {
        const a = Math.max(Date.parse(s.from), start);
        const b = Math.min(Date.parse(s.to), end);
        return { ...s, left: total ? ((a - start) / total) * 100 : 0, width: total ? (Math.max(0, b - a) / total) * 100 : 0 };
      }),
    [segments, start, end, total],
  );

  const ticks = useMemo(() => {
    if (!showTimes || !total) return [];
    const step = hourStep(total) * 3_600_000;
    const first = Math.ceil(start / step) * step;
    const marks: { at: number; left: number }[] = [];
    for (let t = first; t < end; t += step) {
      const left = ((t - start) / total) * 100;
      if (left > 7 && left < 93) marks.push({ at: t, left });
    }
    return marks;
  }, [showTimes, total, start, end]);

  const indexAt = (clientX: number): number => {
    const rect = bar.current?.getBoundingClientRect();
    if (!rect || !total) return -1;
    const share = ((clientX - rect.left) / rect.width) * 100;
    return blocks.findIndex((b) => share >= b.left && share <= b.left + Math.max(b.width, 0.4));
  };

  const onPointerMove = (e: PointerEvent) => {
    const index = indexAt(e.clientX);
    setActive(index >= 0 ? { index, x: e.clientX } : null);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (!blocks.length) return;
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    setActive((a) => ({ index: a ? Math.min(blocks.length - 1, Math.max(0, a.index + step)) : 0 }));
  };

  const current = active ? blocks[active.index] : null;
  let anchor: DOMRect | null = null;
  if (current && bar.current) {
    const rect = bar.current.getBoundingClientRect();
    const x = active?.x ?? rect.left + ((current.left + current.width / 2) / 100) * rect.width;
    anchor = new DOMRect(x, rect.top, 1, rect.height);
  }

  return (
    <div className={clsx('w-full', className)}>
      <div
        ref={bar}
        role="img"
        aria-label={label}
        tabIndex={0}
        onPointerMove={onPointerMove}
        onPointerLeave={() => setActive(null)}
        onKeyDown={onKeyDown}
        onBlur={() => setActive(null)}
        className="relative w-full overflow-hidden rounded-md bg-surface-2 ring-1 ring-border/60 ring-inset"
        style={{ height }}
      >
        {blocks.map((b, i) =>
          b.width > 0 ? (
            <div
              key={i}
              className={clsx('absolute inset-y-0 transition-opacity', current && current !== b && 'opacity-60')}
              style={{ left: `${b.left}%`, width: `max(${b.width}%, 2px)`, background: segmentBackground(b.state) }}
            />
          ) : null,
        )}
      </div>
      {showTimes && total ? (
        <div className="relative mt-1.5 h-4 text-2xs text-text-3 tabular-nums">
          <span className="absolute left-0">{clock(start)}</span>
          {ticks.map((t) => (
            <span key={t.at} className="absolute -translate-x-1/2" style={{ left: `${t.left}%` }}>
              {clock(t.at)}
            </span>
          ))}
          <span className="absolute right-0">{clock(end)}</span>
        </div>
      ) : null}
      {current && anchor ? (
        <TooltipBubble anchor={anchor} side="top">
          <span className="block text-white/75 tabular-nums">
            {clock(current.from)} – {clock(current.to)} · {minutesText((Date.parse(current.to) - Date.parse(current.from)) / 60_000)}
          </span>
          <span className="mt-0.5 flex items-center gap-1.5 text-[13px] font-semibold">
            <StateDot state={current.state} />
            {STATE_LABEL[current.state]}
          </span>
          {current.app || current.title ? (
            <span className="mt-0.5 block max-w-64 truncate text-white/80">
              {[current.app, current.title].filter(Boolean).join(' — ')}
            </span>
          ) : null}
        </TooltipBubble>
      ) : null}
    </div>
  );
}

const LEGEND_STATES: LiveStatus[] = ['chatting', 'other', 'static', 'idle', 'locked', 'offline', 'break'];

/** What each color means, under a timeline. */
export function TimelineLegend({ states = LEGEND_STATES, className }: { states?: LiveStatus[]; className?: string }) {
  return (
    <ul className={clsx('flex flex-wrap items-center gap-x-4 gap-y-1.5', className)}>
      {states.map((s) => (
        <li key={s} className="flex items-center gap-1.5 text-xs text-text-2" title={STATE_HINT[s]}>
          <span aria-hidden className="inline-block h-2.5 w-4 rounded-[3px]" style={{ background: segmentBackground(s) }} />
          {STATE_LABEL[s]}
        </li>
      ))}
    </ul>
  );
}
