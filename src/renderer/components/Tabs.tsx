import clsx from 'clsx';
import { useRef, type KeyboardEvent } from 'react';

export interface TabItem<T extends string> {
  value: T;
  label: string;
  /** A count after the label (null/undefined = none). */
  count?: number | null;
  /** Color the count (e.g. danger for open violations). */
  countTone?: 'neutral' | 'danger' | 'primary';
}

export interface TabsProps<T extends string> {
  value: T;
  onChange: (value: T) => void;
  items: TabItem<T>[];
  ariaLabel: string;
  className?: string;
}

/** A row of tabs with an underline (Open / Confirmed / Dismissed / All). Arrow keys move between them. */
export function Tabs<T extends string>({ value, onChange, items, ariaLabel, className }: TabsProps<T>) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);

  const onKeyDown = (e: KeyboardEvent) => {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const at = items.findIndex((t) => t.value === value);
    const next = (at + step + items.length) % items.length;
    onChange(items[next].value);
    refs.current[next]?.focus();
  };

  return (
    <div role="tablist" aria-label={ariaLabel} onKeyDown={onKeyDown} className={clsx('flex items-center gap-1 border-b border-border', className)}>
      {items.map((t, i) => {
        const selected = t.value === value;
        return (
          <button
            key={t.value}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="tab"
            aria-selected={selected}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(t.value)}
            className={clsx(
              'relative -mb-px inline-flex h-10 items-center gap-2 px-3 text-[13px] font-medium whitespace-nowrap transition-colors',
              'border-b-2',
              selected ? 'border-primary text-text' : 'border-transparent text-text-2 hover:text-text',
            )}
          >
            {t.label}
            {t.count !== undefined && t.count !== null ? (
              <span
                className={clsx(
                  'inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full px-1.5 text-2xs font-semibold tabular-nums',
                  t.countTone === 'danger' && t.count > 0
                    ? 'bg-danger/12 text-danger-ink'
                    : selected
                      ? 'bg-primary-soft text-primary-ink'
                      : 'bg-surface-2 text-text-2',
                )}
              >
                {t.count}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}
