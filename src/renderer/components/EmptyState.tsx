import clsx from 'clsx';
import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

export interface EmptyStateProps {
  icon: LucideIcon;
  /** One line saying what's (not) here. */
  title: ReactNode;
  /** What to do about it. */
  body?: ReactNode;
  action?: ReactNode;
  /** Less space around it (inside a card). */
  compact?: boolean;
  tone?: 'neutral' | 'danger';
  className?: string;
}

/** Nothing to show yet, said kindly, with what to do next. */
export function EmptyState({ icon: Icon, title, body, action, compact, tone = 'neutral', className }: EmptyStateProps) {
  return (
    <div className={clsx('flex flex-col items-center text-center', compact ? 'px-4 py-8' : 'px-6 py-16', className)}>
      <span
        className={clsx(
          'mb-4 inline-flex size-12 items-center justify-center rounded-2xl',
          tone === 'danger' ? 'bg-danger/10 text-danger-ink' : 'bg-primary-soft text-primary-ink',
        )}
      >
        <Icon size={22} aria-hidden />
      </span>
      <p className="text-[15px] font-semibold text-text">{title}</p>
      {body ? <p className="mt-1 max-w-sm text-[13px] leading-relaxed text-text-2">{body}</p> : null}
      {action ? <div className="mt-5 flex flex-wrap justify-center gap-2">{action}</div> : null}
    </div>
  );
}
