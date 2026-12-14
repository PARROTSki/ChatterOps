import clsx from 'clsx';
import type { LucideIcon } from 'lucide-react';
import { useRef, type KeyboardEvent } from 'react';

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  icon?: LucideIcon;
  disabled?: boolean;
}

export interface SegmentedProps<T extends string> {
  value: T;
  onChange: (value: T) => void;
  options: SegmentedOption<T>[];
  /** What the choice is about, for screen readers. */
  ariaLabel: string;
  size?: 'sm' | 'md';
  /** Stretch to the full width, each option the same size. */
  fullWidth?: boolean;
  className?: string;
}

/** A few options side by side, one chosen (Today / 7 days / 30 days). Arrow keys move the choice. */
export function Segmented<T extends string>({ value, onChange, options, ariaLabel, size = 'md', fullWidth, className }: SegmentedProps<T>) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const enabled = options.filter((o) => !o.disabled);

  const onKeyDown = (e: KeyboardEvent) => {
    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const at = enabled.findIndex((o) => o.value === value);
    const next = enabled[(at + step + enabled.length) % enabled.length];
    if (!next) return;
    onChange(next.value);
    refs.current[options.indexOf(next)]?.focus();
  };

  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      onKeyDown={onKeyDown}
      className={clsx(
        'items-center gap-0.5 rounded-[11px] bg-surface-2 p-[3px] ring-1 ring-border/70 ring-inset',
        fullWidth ? 'flex w-full' : 'inline-flex',
        className,
      )}
    >
      {options.map((o, i) => {
        const selected = o.value === value;
        const Icon = o.icon;
        return (
          <button
            key={o.value}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="radio"
            aria-checked={selected}
            tabIndex={selected ? 0 : -1}
            disabled={o.disabled}
            onClick={() => onChange(o.value)}
            className={clsx(
              'inline-flex items-center justify-center gap-1.5 rounded-lg font-medium whitespace-nowrap transition-[background-color,color,box-shadow] duration-150',
              size === 'sm' ? 'h-7 px-2 text-xs' : 'h-8 px-3 text-[13px]',
              fullWidth && 'min-w-0 flex-1',
              selected
                ? 'bg-surface text-text shadow-[0_1px_2px_rgb(15_23_42/0.1)] dark:bg-surface-3 dark:shadow-none'
                : 'text-text-2 hover:text-text',
              o.disabled && 'opacity-50',
            )}
          >
            {Icon ? <Icon size={size === 'sm' ? 13 : 14} aria-hidden /> : null}
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
