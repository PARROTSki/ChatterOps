import clsx from 'clsx';
import { ChevronLeft, ChevronRight, Monitor, ShieldAlert, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { ShotGroup, ShotView } from '../../shared/api';
import { ago, weekdayDay, clock } from '../lib/format';
import { trapTab, useFocusOnOpen, useLayer } from '../lib/layers';
import { ShotImage } from './ShotImage';
import { Spinner } from './Spinner';

/** Puts screenshots taken at the same moment together (a capture's displays), main display first. */
export function groupShots(shots: ShotView[]): ShotGroup[] {
  const groups = new Map<string, ShotGroup>();
  for (const shot of shots) {
    const key = shot.capture ?? shot.takenAt;
    const group = groups.get(key);
    if (group) group.shots.push(shot);
    else groups.set(key, { takenAt: shot.takenAt, shots: [shot] });
  }
  for (const group of groups.values()) group.shots.sort((a, b) => a.screen - b.screen);
  return [...groups.values()];
}

function keyOf(group: ShotGroup): string {
  return group.shots[0]?.capture ?? group.takenAt;
}

export interface LightboxProps {
  /** The captures to look through (any order: shown oldest to newest, ← older, → newer). */
  groups: ShotGroup[];
  /** Open on the capture holding this screenshot (default: the newest). */
  startShotId?: number;
  /** Whose screenshots, e.g. "Mia Santos · Aurora team". */
  title?: string;
  /** More captures are still loading. */
  loading?: boolean;
  onClose: () => void;
}

/** Screenshots big: ← → move through them, the capture's displays side by side as tabs, Escape closes. */
export function Lightbox(props: LightboxProps) {
  return createPortal(<LightboxPanel {...props} />, document.body);
}

function LightboxPanel({ groups, startShotId, title, loading, onClose }: LightboxProps) {
  const root = useRef<HTMLDivElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const sorted = useMemo(() => [...groups].sort((a, b) => Date.parse(a.takenAt) - Date.parse(b.takenAt)), [groups]);

  const startKey = useMemo(() => {
    const found = startShotId !== undefined ? sorted.find((g) => g.shots.some((s) => s.id === startShotId)) : undefined;
    return found ? keyOf(found) : sorted.length ? keyOf(sorted[sorted.length - 1]) : null;
    // Only where it opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [currentKey, setCurrentKey] = useState<string | null>(startKey);
  const [screen, setScreen] = useState(0);

  let index = sorted.findIndex((g) => keyOf(g) === currentKey);
  if (index < 0) index = sorted.length - 1;
  const group = sorted[index];
  const shot = group?.shots[Math.min(screen, group.shots.length - 1)];

  const go = (to: number) => {
    const next = sorted[Math.min(sorted.length - 1, Math.max(0, to))];
    if (!next) return;
    setCurrentKey(keyOf(next));
    setScreen(0);
  };

  const isTop = useLayer(true, onClose);
  useFocusOnOpen(root);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!isTop()) return;
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        go(index - 1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        go(index + 1);
      } else if (/^[1-9]$/.test(e.key) && group && Number(e.key) <= group.shots.length) {
        setScreen(Number(e.key) - 1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  useEffect(() => {
    strip.current?.querySelector<HTMLElement>('[aria-current="true"]')?.scrollIntoView({ inline: 'center', block: 'nearest' });
  }, [index]);

  return (
    <div
      ref={root}
      role="dialog"
      aria-modal="true"
      aria-label={title ? `Screenshots: ${title}` : 'Screenshots'}
      tabIndex={-1}
      onKeyDown={(e) => isTop() && trapTab(e, root.current)}
      className="fixed inset-0 z-[70] flex animate-fade-in flex-col bg-[#05070c]/95 text-white outline-none"
    >
      <div className="flex items-center gap-4 px-5 pt-4 pb-3">
        <div className="min-w-0 flex-1">
          {title ? <p className="truncate text-sm font-semibold">{title}</p> : null}
          {group ? (
            <p className="mt-0.5 flex items-center gap-2 text-xs text-white/65 tabular-nums">
              <span>
                {weekdayDay(group.takenAt)} · {clock(group.takenAt)} · {ago(group.takenAt)}
              </span>
              {shot?.evidence ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-red-500/20 px-2 py-0.5 text-2xs font-semibold text-red-200">
                  <ShieldAlert size={11} aria-hidden /> Kept as evidence
                </span>
              ) : null}
            </p>
          ) : null}
        </div>
        {group && group.shots.length > 1 ? (
          <div role="tablist" aria-label="Screens" className="flex items-center gap-1 rounded-lg bg-white/8 p-0.5">
            {group.shots.map((s, i) => (
              <button
                key={s.id}
                type="button"
                role="tab"
                aria-selected={i === screen}
                onClick={() => setScreen(i)}
                className={clsx(
                  'inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition-colors',
                  i === screen ? 'bg-white/90 text-[#0b0d12]' : 'text-white/75 hover:bg-white/10 hover:text-white',
                )}
              >
                <Monitor size={13} aria-hidden /> Screen {i + 1}
                {i === 0 ? <span className="sr-only"> (main)</span> : null}
              </button>
            ))}
          </div>
        ) : null}
        <p className="text-xs text-white/60 tabular-nums">
          {sorted.length ? `${index + 1} of ${sorted.length}` : ''}
          {loading ? <Spinner size={12} className="ml-2 inline text-white/70" label="Loading more screenshots" /> : null}
        </p>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="inline-flex size-9 items-center justify-center rounded-lg text-white/80 transition-colors hover:bg-white/10 hover:text-white"
        >
          <X size={20} aria-hidden />
        </button>
      </div>

      <div className="relative min-h-0 flex-1 px-16">
        {shot ? (
          <ShotImage
            key={shot.id}
            id={shot.id}
            size="full"
            fit="contain"
            alt={`Screenshot${group.shots.length > 1 ? ` of screen ${screen + 1}` : ''}, ${clock(group.takenAt)}`}
            className="absolute inset-y-0 right-16 left-16 bg-transparent"
          />
        ) : (
          <div className="flex h-full items-center justify-center text-sm text-white/60">
            {loading ? <Spinner size={22} label="Loading screenshots" /> : 'No screenshots yet.'}
          </div>
        )}
        <NavButton side="left" disabled={index <= 0} onClick={() => go(index - 1)} />
        <NavButton side="right" disabled={index >= sorted.length - 1} onClick={() => go(index + 1)} />
      </div>

      <div ref={strip} className="scroll-thin flex gap-2 overflow-x-auto px-5 py-3" aria-label="All screenshots">
        {sorted.map((g, i) => (
          <button
            key={keyOf(g)}
            type="button"
            aria-current={i === index}
            aria-label={`${clock(g.takenAt)}${g.shots.length > 1 ? `, ${g.shots.length} screens` : ''}`}
            onClick={() => go(i)}
            className={clsx(
              'relative h-[54px] w-24 shrink-0 overflow-hidden rounded-md ring-2 transition-[opacity,box-shadow]',
              i === index ? 'opacity-100 ring-white' : 'opacity-55 ring-transparent hover:opacity-90',
            )}
          >
            <ShotImage id={g.shots[0].id} alt="" className="size-full bg-white/5" />
            {g.shots.some((s) => s.evidence) ? <span aria-hidden className="absolute top-1 right-1 size-2 rounded-full bg-red-400 ring-2 ring-black/40" /> : null}
          </button>
        ))}
      </div>
    </div>
  );
}

function NavButton({ side, disabled, onClick }: { side: 'left' | 'right'; disabled: boolean; onClick: () => void }) {
  const Icon = side === 'left' ? ChevronLeft : ChevronRight;
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={side === 'left' ? 'Earlier screenshot' : 'Later screenshot'}
      className={clsx(
        'absolute top-1/2 inline-flex size-11 -translate-y-1/2 items-center justify-center rounded-full bg-white/10 text-white transition-colors hover:bg-white/20 disabled:opacity-25',
        side === 'left' ? 'left-3' : 'right-3',
      )}
    >
      <Icon size={22} aria-hidden />
    </button>
  );
}
