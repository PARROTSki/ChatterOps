import clsx from 'clsx';
import { useId } from 'react';

/** The ChatterOps mark: a rounded square in the brand gradient holding a white chat bubble with a pulse line. */
export function LogoMark({ size = 28, className }: { size?: number; className?: string }) {
  // React's ids can hold characters that break url(#…) references.
  const id = `co-mark-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden className={clsx('shrink-0', className)}>
      <defs>
        <linearGradient id={`${id}-bg`} x1="0" y1="0" x2="32" y2="32" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#6366F1" />
          <stop offset="1" stopColor="#8B5CF6" />
        </linearGradient>
        <linearGradient id={`${id}-shine`} x1="0" y1="0" x2="0" y2="32" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#FFFFFF" stopOpacity="0.22" />
          <stop offset="0.55" stopColor="#FFFFFF" stopOpacity="0" />
        </linearGradient>
      </defs>
      <rect width="32" height="32" rx="9" fill={`url(#${id}-bg)`} />
      <rect width="32" height="32" rx="9" fill={`url(#${id}-shine)`} />
      <rect x="6.5" y="7.75" width="19" height="14" rx="4.75" fill="#FFFFFF" />
      <path d="M10.25 20.5v4.35c0 .5.58.77.96.45l5.1-4.3z" fill="#FFFFFF" />
      <polyline
        points="10,15 12.9,15 14.6,11.6 17.3,18.4 19.1,15 22,15"
        fill="none"
        stroke="#6A5CF3"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** The mark with the word "ChatterOps". */
export function Logo({ size = 28, wordmark = true, className }: { size?: number; wordmark?: boolean; className?: string }) {
  return (
    <span className={clsx('inline-flex items-center gap-2.5', className)}>
      <LogoMark size={size} />
      {wordmark ? (
        <span className="text-[17px] leading-none font-semibold tracking-tight text-text" style={{ fontSize: Math.round(size * 0.6) }}>
          ChatterOps
        </span>
      ) : null}
      {wordmark ? null : <span className="sr-only">ChatterOps</span>}
    </span>
  );
}
