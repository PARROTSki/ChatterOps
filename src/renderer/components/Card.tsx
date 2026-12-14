import clsx from 'clsx';
import type { LucideIcon } from 'lucide-react';
import type { ComponentProps, ReactNode } from 'react';

const PADDING = { none: '', sm: 'p-4', md: 'p-5', lg: 'p-6' } as const;

export interface CardProps extends ComponentProps<'div'> {
  padding?: keyof typeof PADDING;
}

/** The surface panels sit on (a shadow in the light theme, a border in the dark one). */
export function Card({ padding = 'md', className, children, ...rest }: CardProps) {
  return (
    <div className={clsx('card', PADDING[padding], className)} {...rest}>
      {children}
    </div>
  );
}

/** A card's title row: an optional icon, the title, a line under it, and actions on the right. */
export function CardHeader({
  title,
  subtitle,
  icon: Icon,
  actions,
  className,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  icon?: LucideIcon;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <div className={clsx('flex items-start justify-between gap-4', className)}>
      <div className="flex min-w-0 items-start gap-3">
        {Icon ? (
          <span className="mt-0.5 inline-flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary-soft text-primary-ink">
            <Icon size={16} aria-hidden />
          </span>
        ) : null}
        <div className="min-w-0">
          <h2 className="text-[15px] font-semibold tracking-tight text-text">{title}</h2>
          {subtitle ? <p className="mt-0.5 text-[13px] text-text-2">{subtitle}</p> : null}
        </div>
      </div>
      {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
    </div>
  );
}
