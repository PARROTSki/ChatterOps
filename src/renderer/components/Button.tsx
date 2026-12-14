import clsx from 'clsx';
import type { LucideIcon } from 'lucide-react';
import type { ComponentProps } from 'react';
import { Spinner } from './Spinner';
import { Tooltip } from './Tooltip';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'danger-outline';
export type ButtonSize = 'sm' | 'md' | 'lg';

export interface ButtonProps extends ComponentProps<'button'> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** An icon before the words (lucide-react). */
  icon?: LucideIcon;
  iconRight?: LucideIcon;
  /** Shows a spinner instead of the icon and blocks clicks. */
  loading?: boolean;
  fullWidth?: boolean;
}

const VARIANTS: Record<ButtonVariant, string> = {
  primary: 'bg-primary-strong text-on-primary shadow-sm hover:brightness-110 active:brightness-95',
  secondary: 'border border-border bg-surface text-text shadow-[0_1px_1px_rgb(15_23_42/0.04)] hover:border-border-strong hover:bg-surface-2',
  ghost: 'text-text-2 hover:bg-surface-2 hover:text-text',
  danger: 'bg-danger-strong text-white shadow-sm hover:brightness-110 active:brightness-95',
  'danger-outline': 'border border-danger/35 bg-surface text-danger-ink hover:border-danger/60 hover:bg-danger/8',
};

const SIZES: Record<ButtonSize, string> = {
  sm: 'h-8 gap-1.5 px-3 text-[13px]',
  md: 'h-9 gap-2 px-3.5 text-sm',
  lg: 'h-11 gap-2 px-5 text-[15px]',
};

export const ICON_SIZE: Record<ButtonSize, number> = { sm: 15, md: 16, lg: 18 };

export function Button({
  variant = 'secondary',
  size = 'md',
  icon: Icon,
  iconRight: IconRight,
  loading = false,
  fullWidth = false,
  disabled,
  className,
  children,
  type = 'button',
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={clsx(
        'inline-flex shrink-0 select-none items-center justify-center whitespace-nowrap rounded-control font-medium',
        'transition-[background-color,border-color,color,filter,box-shadow] duration-150',
        'disabled:pointer-events-none disabled:opacity-50',
        VARIANTS[variant],
        SIZES[size],
        fullWidth && 'w-full',
        className,
      )}
      {...rest}
    >
      {loading ? <Spinner size={ICON_SIZE[size]} /> : Icon ? <Icon size={ICON_SIZE[size]} strokeWidth={2} aria-hidden /> : null}
      {children}
      {IconRight && !loading ? <IconRight size={ICON_SIZE[size]} strokeWidth={2} aria-hidden /> : null}
    </button>
  );
}

export interface IconButtonProps extends Omit<ComponentProps<'button'>, 'children'> {
  icon: LucideIcon;
  /** What it does, for screen readers and the tooltip. */
  label: string;
  size?: 'sm' | 'md' | 'lg';
  variant?: 'ghost' | 'secondary' | 'solid';
  /** Show the label as a tooltip on hover (default true). */
  tooltip?: boolean;
  loading?: boolean;
}

const ICON_BUTTON_SIZE = { sm: 'size-7 rounded-lg', md: 'size-8 rounded-[9px]', lg: 'size-9 rounded-control' };
const ICON_BUTTON_ICON = { sm: 15, md: 17, lg: 18 };
const ICON_BUTTON_VARIANT = {
  ghost: 'text-text-2 hover:bg-surface-2 hover:text-text',
  secondary: 'border border-border bg-surface text-text-2 hover:bg-surface-2 hover:text-text',
  solid: 'bg-surface/90 text-text shadow-pop backdrop-blur hover:bg-surface',
};

export function IconButton({
  icon: Icon,
  label,
  size = 'md',
  variant = 'ghost',
  tooltip = true,
  loading = false,
  className,
  type = 'button',
  disabled,
  ...rest
}: IconButtonProps) {
  const button = (
    <button
      type={type}
      aria-label={label}
      disabled={disabled || loading}
      className={clsx(
        'inline-flex shrink-0 items-center justify-center transition-colors duration-150 disabled:pointer-events-none disabled:opacity-50',
        ICON_BUTTON_SIZE[size],
        ICON_BUTTON_VARIANT[variant],
        className,
      )}
      {...rest}
    >
      {loading ? <Spinner size={ICON_BUTTON_ICON[size] - 2} /> : <Icon size={ICON_BUTTON_ICON[size]} strokeWidth={2} aria-hidden />}
    </button>
  );
  return tooltip ? <Tooltip content={label}>{button}</Tooltip> : button;
}
