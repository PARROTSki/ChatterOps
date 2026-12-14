import clsx from 'clsx';
import { initials } from '../lib/format';

/** Relative luminance of "#RRGGBB" (0 = black, 1 = white). */
function luminance(hex: string): number | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  const channel = (c: number) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
}

/** White or dark letters, whichever reads better on the color. */
export function inkOn(color: string): string {
  const l = luminance(color);
  if (l === null) return '#ffffff';
  const onWhite = 1.05 / (l + 0.05);
  const onDark = (l + 0.05) / 0.06;
  return onWhite >= 3 || onWhite >= onDark ? '#ffffff' : '#0f172a';
}

export interface AvatarProps {
  name: string;
  /** The team's color ("#RRGGBB"); none = a neutral gray. */
  color?: string | null;
  size?: number;
  className?: string;
  /** A ring in the page's background color, for avatars that overlap. */
  ring?: boolean;
}

/** A person's initials on their team's color. */
export function Avatar({ name, color, size = 32, className, ring }: AvatarProps) {
  const background = color || '#8a94a8';
  return (
    <span
      aria-hidden
      title={name}
      className={clsx(
        'inline-flex shrink-0 select-none items-center justify-center rounded-full font-semibold tracking-tight',
        ring && 'ring-2 ring-surface',
        className,
      )}
      style={{ width: size, height: size, background, color: inkOn(background), fontSize: Math.max(10, Math.round(size * 0.38)) }}
    >
      {initials(name)}
    </span>
  );
}
