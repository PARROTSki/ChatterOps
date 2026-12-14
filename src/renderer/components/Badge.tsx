import clsx from 'clsx';
import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { STATE_HINT, STATE_LABEL, stateColorVar } from '../../shared/constants';
import type { LiveStatus } from '../../shared/api';

export type Tone = 'neutral' | 'primary' | 'success' | 'warning' | 'danger' | 'info';

const TONES: Record<Tone, string> = {
  neutral: 'bg-surface-2 text-text-2 ring-1 ring-border/80 ring-inset',
  primary: 'bg-primary-soft text-primary-ink',
  success: 'bg-success/12 text-success-ink',
  warning: 'bg-warning/15 text-warning-ink',
  danger: 'bg-danger/12 text-danger-ink',
  info: 'bg-info/12 text-info-ink',
};

export interface BadgeProps {
  tone?: Tone;
  size?: 'sm' | 'md';
  icon?: LucideIcon;
  children: ReactNode;
  className?: string;
  title?: string;
}

/** A small label: "Evidence", "Built-in", "Now". */
export function Badge({ tone = 'neutral', size = 'sm', icon: Icon, children, className, title }: BadgeProps) {
  return (
    <span
      title={title}
      className={clsx(
        'inline-flex items-center gap-1 rounded-full font-medium whitespace-nowrap',
        size === 'sm' ? 'h-5 px-2 text-2xs' : 'h-6 px-2.5 text-xs',
        TONES[tone],
        className,
      )}
    >
      {Icon ? <Icon size={size === 'sm' ? 11 : 13} strokeWidth={2.25} aria-hidden /> : null}
      {children}
    </span>
  );
}

/** A count in a pill (sidebar badges, tab counts). Hidden at 0 unless showZero. */
export function CountBadge({
  value,
  tone = 'neutral',
  showZero = false,
  className,
  label,
}: {
  value: number | null | undefined;
  tone?: Tone | 'solid-danger';
  showZero?: boolean;
  className?: string;
  /** Spoken by screen readers, e.g. "3 open". */
  label?: string;
}) {
  if (value === null || value === undefined || (!showZero && value <= 0)) return null;
  return (
    <span
      aria-label={label}
      className={clsx(
        'inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-2xs font-semibold tabular-nums',
        tone === 'solid-danger' ? 'bg-danger-strong text-white' : TONES[tone],
        className,
      )}
    >
      {value > 999 ? '999+' : value}
    </span>
  );
}

/** The colored dot of a state. Offline is a dashed ring (never color alone: a label goes with it). */
export function StateDot({ state, size = 8, live = false, className }: { state: LiveStatus; size?: number; live?: boolean; className?: string }) {
  const color = stateColorVar(state);
  if (state === 'offline') {
    return (
      <span
        aria-hidden
        className={clsx('inline-block shrink-0 rounded-full border-[1.5px] border-dashed', className)}
        style={{ width: size, height: size, borderColor: color }}
      />
    );
  }
  return (
    <span
      aria-hidden
      className={clsx('inline-block shrink-0 rounded-full', live && 'animate-live-dot', className)}
      style={{ width: size, height: size, background: color, ['--dot-color' as string]: color }}
    />
  );
}

export interface StatusPillProps {
  state: LiveStatus;
  /** Instead of the state's own word, e.g. "Not chatting · 12 min". */
  label?: ReactNode;
  /** soft: tinted (on a surface); solid: on a picture (opaque, with a shadow). */
  variant?: 'soft' | 'solid';
  size?: 'sm' | 'md' | 'lg';
  className?: string;
  /** Hover text; the state's explanation by default. */
  title?: string | null;
}

/** A state as a dot + words, colored by the state ("Chatting", "Idle", "On break"…). */
export function StatusPill({ state, label, variant = 'soft', size = 'sm', className, title }: StatusPillProps) {
  const color = stateColorVar(state);
  const style =
    variant === 'soft'
      ? {
          backgroundColor: `color-mix(in srgb, ${color} 13%, transparent)`,
          color: `color-mix(in srgb, ${color} 70%, var(--text))`,
        }
      : undefined;
  return (
    <span
      title={title === null ? undefined : (title ?? STATE_HINT[state])}
      style={style}
      className={clsx(
        'inline-flex max-w-full items-center gap-1.5 rounded-full font-medium whitespace-nowrap',
        size === 'sm' && 'h-6 px-2.5 text-xs',
        size === 'md' && 'h-7 px-3 text-[13px]',
        size === 'lg' && 'h-9 gap-2 px-4 text-sm',
        variant === 'solid' && 'bg-surface/95 text-text shadow-pop ring-1 ring-black/5 backdrop-blur dark:ring-white/8',
        className,
      )}
    >
      <StateDot state={state} size={size === 'lg' ? 9 : 8} live={state === 'chatting'} />
      <span className="truncate">{label ?? STATE_LABEL[state]}</span>
    </span>
  );
}
