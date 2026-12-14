import clsx from 'clsx';
import { useId, type ReactNode } from 'react';

export interface ToggleProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  /** Words next to the switch (the whole row is clickable). */
  label?: ReactNode;
  description?: ReactNode;
  disabled?: boolean;
  /** Shows a spinner-like dim while a change is being saved. */
  busy?: boolean;
  size?: 'sm' | 'md';
  className?: string;
  /** For a switch without visible words. */
  ariaLabel?: string;
}

/** An on / off switch. */
export function Toggle({ checked, onChange, label, description, disabled, busy, size = 'md', className, ariaLabel }: ToggleProps) {
  const id = useId();
  const track = size === 'sm' ? 'h-5 w-9' : 'h-6 w-11';
  const knob = size === 'sm' ? 'size-4' : 'size-5';
  const shift = size === 'sm' ? 'translate-x-4' : 'translate-x-5';
  const button = (
    <button
      type="button"
      role="switch"
      id={id}
      aria-checked={checked}
      aria-label={label ? undefined : ariaLabel}
      aria-labelledby={label ? `${id}-label` : undefined}
      aria-describedby={description ? `${id}-description` : undefined}
      aria-busy={busy || undefined}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={clsx(
        'relative inline-flex shrink-0 items-center rounded-full p-0.5 transition-colors duration-200',
        track,
        checked ? 'bg-primary-strong' : 'bg-surface-3 ring-1 ring-border-strong/60 ring-inset',
        disabled && 'opacity-50',
        busy && 'opacity-70',
      )}
    >
      <span
        aria-hidden
        className={clsx(
          'inline-block rounded-full bg-white shadow-[0_1px_3px_rgb(15_23_42/0.25)] transition-transform duration-200',
          knob,
          checked ? shift : 'translate-x-0',
        )}
      />
    </button>
  );
  if (!label) return <span className={className}>{button}</span>;
  return (
    <div className={clsx('flex items-start justify-between gap-4', className)}>
      <div className="min-w-0">
        <label id={`${id}-label`} htmlFor={id} className={clsx('block text-sm font-medium text-text', !disabled && 'cursor-pointer')}>
          {label}
        </label>
        {description ? (
          <p id={`${id}-description`} className="mt-0.5 text-[13px] leading-snug text-text-2">
            {description}
          </p>
        ) : null}
      </div>
      <div className="pt-0.5">{button}</div>
    </div>
  );
}
