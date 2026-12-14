import clsx from 'clsx';
import { ArrowLeft, CloudOff, RotateCw } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useStore } from '../lib/store';
import { AlertsBell } from './AlertsBell';
import { Button } from './Button';
import { Spinner } from './Spinner';

export interface PageHeaderProps {
  title: ReactNode;
  /** One line under the title saying what the page is for. */
  subtitle?: ReactNode;
  /** Buttons on the right, before the bell. */
  actions?: ReactNode;
  /** Shows "Back" (to the page before) over the title: detail pages. */
  back?: boolean | string;
  /** Where Back goes instead of the page before (e.g. the list, when the page was opened from a notification). */
  onBack?: () => void;
  /** A quiet spinner by the title while fresh data loads. */
  refreshing?: boolean;
  /** The alerts bell (admin pages; default true). */
  bell?: boolean;
  className?: string;
}

/** The top of an admin page: title, a line about it, actions, and the alerts bell. Stays put while the page scrolls. */
export function PageHeader({ title, subtitle, actions, back, onBack, refreshing, bell = true, className }: PageHeaderProps) {
  const storeBack = useStore((s) => s.back);
  const goBack = onBack ?? storeBack;
  return (
    <header className={clsx('sticky top-0 z-20 -mx-8 mb-6 bg-bg/88 px-8 pt-6 pb-4 backdrop-blur-md', className)}>
      {back ? (
        <button
          type="button"
          onClick={goBack}
          className="-ml-1.5 mb-1.5 inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[13px] font-medium text-text-2 transition-colors hover:bg-surface-2 hover:text-text"
        >
          <ArrowLeft size={15} aria-hidden />
          {typeof back === 'string' ? back : 'Back'}
        </button>
      ) : null}
      <div className="flex items-start justify-between gap-6">
        <div className="min-w-0">
          <h1 className="flex items-center gap-2.5 text-[22px] leading-tight font-semibold tracking-tight text-text">
            <span className="truncate">{title}</span>
            {refreshing ? <Spinner size={14} className="text-text-3" label="Updating" /> : null}
          </h1>
          {subtitle ? <p className="mt-1 text-[13px] text-text-2">{subtitle}</p> : null}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {actions}
          {bell ? <AlertsBell /> : null}
        </div>
      </div>
    </header>
  );
}

/** The frame of an admin page: the same side spacing everywhere, and room at the bottom. */
export function Page({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={clsx('mx-auto w-full max-w-[1480px] px-8 pb-12', className)}>{children}</div>;
}

/** A page-level problem (the website couldn't be reached…), with a way to try again. */
export function PageError({
  error,
  onRetry,
  title = 'This couldn’t be loaded',
  className,
}: {
  error: string;
  onRetry?: () => void | Promise<void>;
  title?: string;
  className?: string;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <div role="alert" className={clsx('card flex items-center gap-4 p-4 pr-5', className)}>
      <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-danger/12 text-danger-ink">
        <CloudOff size={18} aria-hidden />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-text">{title}</p>
        <p className="mt-0.5 text-[13px] leading-snug text-text-2">{error}</p>
      </div>
      {onRetry ? (
        <Button
          icon={RotateCw}
          size="sm"
          loading={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await onRetry();
            } finally {
              setBusy(false);
            }
          }}
        >
          Try again
        </Button>
      ) : null}
    </div>
  );
}
