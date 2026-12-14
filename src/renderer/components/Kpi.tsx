import clsx from 'clsx';
import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import type { Tone } from './Badge';
import { Skeleton } from './Skeleton';

const ICON_TONE: Record<Tone, string> = {
  neutral: 'bg-surface-2 text-text-2',
  primary: 'bg-primary-soft text-primary-ink',
  success: 'bg-success/12 text-success-ink',
  warning: 'bg-warning/15 text-warning-ink',
  danger: 'bg-danger/12 text-danger-ink',
  info: 'bg-info/12 text-info-ink',
};

export interface KpiProps {
  label: string;
  value: ReactNode;
  /** A short line under the label ("of 9 chatters"). */
  hint?: ReactNode;
  icon?: LucideIcon;
  tone?: Tone;
  /** Makes the tile a button (e.g. open the list behind the number). */
  onClick?: () => void;
  loading?: boolean;
  className?: string;
}

/**
 * A number tile at the top of a page. The number comes first on screen (so the numbers of a row line up even when a
 * label wraps on a narrow window), the label first for screen readers.
 */
export function Kpi({ label, value, hint, icon: Icon, tone = 'neutral', onClick, loading, className }: KpiProps) {
  const body = (
    <>
      <p className="order-2 mt-2 text-[13px] leading-snug font-medium text-pretty text-text-2">{label}</p>
      <div className="order-1 flex items-start justify-between gap-3">
        {loading ? (
          <Skeleton className="h-8 w-14" />
        ) : (
          <p className="text-[28px] leading-8 font-semibold tracking-tight text-text tabular-nums">{value}</p>
        )}
        {Icon ? (
          <span className={clsx('inline-flex size-8 shrink-0 items-center justify-center rounded-lg', ICON_TONE[tone])}>
            <Icon size={16} aria-hidden />
          </span>
        ) : null}
      </div>
      {hint ? <p className="order-3 mt-0.5 text-xs leading-snug text-pretty text-text-3">{hint}</p> : null}
    </>
  );
  const classes = clsx('card flex min-w-0 flex-col p-4 text-left', className);
  if (onClick) {
    return (
      <button type="button" onClick={onClick} className={clsx(classes, 'transition-[transform,box-shadow] hover:-translate-y-px hover:shadow-pop')}>
        {body}
      </button>
    );
  }
  return <div className={classes}>{body}</div>;
}
