import clsx from 'clsx';

export type ProgressTone = 'primary' | 'success' | 'warning' | 'danger' | 'info' | 'neutral';

const FILL: Record<ProgressTone, string> = {
  primary: 'bg-primary',
  success: 'bg-success',
  warning: 'bg-warning',
  danger: 'bg-danger',
  info: 'bg-info',
  neutral: 'bg-text-3',
};

export interface ProgressBarProps {
  value: number;
  max: number;
  tone?: ProgressTone;
  /** Thickness in px. */
  height?: number;
  /** For screen readers, e.g. "Not chatting: 12 of 30 minutes". */
  label?: string;
  className?: string;
}

/** A thin bar filling toward a limit. */
export function ProgressBar({ value, max, tone = 'primary', height = 6, label, className }: ProgressBarProps) {
  const share = max > 0 ? Math.min(1, Math.max(0, value / max)) : 0;
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={Math.min(value, max)}
      className={clsx('w-full overflow-hidden rounded-full bg-surface-3', className)}
      style={{ height }}
    >
      <div
        className={clsx('h-full rounded-full transition-[width] duration-500 ease-out', FILL[tone])}
        style={{ width: `${share * 100}%` }}
      />
    </div>
  );
}

/**
 * The color of "not chatting" progress toward a violation: calm at first, amber past half, red in the last 5 minutes
 * (DESIGN.md: amber past half, red past 25 of 30).
 */
export function notChattingTone(minutes: number, limit: number): ProgressTone {
  if (minutes >= limit - 5) return 'danger';
  if (minutes >= limit / 2) return 'warning';
  return 'neutral';
}
