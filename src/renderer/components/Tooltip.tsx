import clsx from 'clsx';
import { useEffect, useLayoutEffect, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { place, type Align, type Side } from '../lib/position';

export interface TooltipProps {
  content: ReactNode;
  /** The element it explains (wrapped in a span that listens for the mouse and keyboard focus). */
  children: ReactElement;
  side?: Side;
  align?: Align;
  /** Wait this long before showing (ms). */
  delay?: number;
  disabled?: boolean;
  /** Classes for the wrapping span (e.g. "flex" to let the child stretch). */
  className?: string;
}

/** A short hint on hover or keyboard focus. Never the only place something important is said. */
export function Tooltip({ content, children, side = 'top', align = 'center', delay = 350, disabled, className }: TooltipProps) {
  const anchor = useRef<HTMLSpanElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [open, setOpen] = useState(false);

  const show = () => {
    if (disabled || content === null || content === undefined || content === '') return;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setOpen(true), delay);
  };
  const hide = () => {
    clearTimeout(timer.current);
    setOpen(false);
  };

  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    if (!open) return;
    // The anchor moves when something scrolls: hide rather than float in the wrong place.
    window.addEventListener('scroll', hide, true);
    window.addEventListener('blur', hide);
    return () => {
      window.removeEventListener('scroll', hide, true);
      window.removeEventListener('blur', hide);
    };
  }, [open]);

  return (
    <span
      ref={anchor}
      className={clsx('inline-flex', className)}
      onPointerEnter={(e) => e.pointerType === 'mouse' && show()}
      onPointerLeave={hide}
      onPointerDown={hide}
      onFocus={(e) => (e.target as HTMLElement).matches(':focus-visible') && show()}
      onBlur={hide}
      onKeyDown={(e) => e.key === 'Escape' && open && hide()}
    >
      {children}
      {open && anchor.current ? (
        <TooltipBubble anchor={anchor.current} side={side} align={align}>
          {content}
        </TooltipBubble>
      ) : null}
    </span>
  );
}

/** The floating bubble itself, next to an element or a point (TimelineBar uses it at the mouse). */
export function TooltipBubble({
  anchor,
  side = 'top',
  align = 'center',
  children,
  className,
}: {
  anchor: HTMLElement | DOMRect;
  side?: Side;
  align?: Align;
  children: ReactNode;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{ top: number; left: number } | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const rect = anchor instanceof HTMLElement ? anchor.getBoundingClientRect() : anchor;
    const { top, left } = place(rect, { width: el.offsetWidth, height: el.offsetHeight }, side, align, 8);
    setPosition({ top, left });
  }, [anchor, side, align, children]);

  return createPortal(
    <div
      ref={ref}
      role="tooltip"
      className={clsx(
        'pointer-events-none fixed z-[100] max-w-72 rounded-lg px-2.5 py-1.5 text-xs leading-snug font-medium shadow-pop',
        'bg-[#141927] text-white dark:bg-[#2a3041] dark:text-[#eef0f6]',
        position ? 'animate-fade-in' : 'invisible',
        className,
      )}
      style={{ top: position?.top ?? 0, left: position?.left ?? 0 }}
    >
      {children}
    </div>,
    document.body,
  );
}
