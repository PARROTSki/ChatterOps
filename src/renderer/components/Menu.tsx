import clsx from 'clsx';
import type { LucideIcon } from 'lucide-react';
import {
  cloneElement,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type ReactElement,
  type ReactNode,
  type Ref,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import { useLayer } from '../lib/layers';
import { place, type Align, type Side } from '../lib/position';

export interface PopoverProps {
  open: boolean;
  onClose: () => void;
  /** The element it hangs from. */
  anchor: RefObject<HTMLElement | null>;
  side?: Side;
  align?: Align;
  children: ReactNode;
  className?: string;
  /** Accessible role of the panel (menu, dialog…). */
  role?: string;
  ariaLabel?: string;
  /** Move the focus to its first button when it opens (keyboard users land inside it). */
  focusFirst?: boolean;
}

/**
 * A panel floating next to an element (menus, the alerts list). Closes on Escape, a click outside, or when the
 * window loses focus. Keeps inside the window, flipping above when there's no room below.
 */
export function Popover({ open, onClose, anchor, side = 'bottom', align = 'start', children, className, role, ariaLabel, focusFirst }: PopoverProps) {
  const panel = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{ top: number; left: number } | null>(null);
  useLayer(open, () => {
    // Closed from the keyboard: the focus goes back to the button that opened it.
    if (panel.current?.contains(document.activeElement)) anchor.current?.focus({ preventScroll: true });
    onClose();
  });

  useLayoutEffect(() => {
    if (!open) {
      setPosition(null);
      return;
    }
    const update = () => {
      const a = anchor.current;
      const p = panel.current;
      if (!a || !p) return;
      const { top, left } = place(a.getBoundingClientRect(), { width: p.offsetWidth, height: p.offsetHeight }, side, align, 6);
      setPosition((old) => (old && old.top === top && old.left === left ? old : { top, left }));
    };
    update();
    const observer = new ResizeObserver(update);
    if (panel.current) observer.observe(panel.current);
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
    };
  }, [open, anchor, side, align]);

  // Once it's in place (never on re-renders).
  const placed = position !== null;
  useEffect(() => {
    if (open && placed && focusFirst) panel.current?.querySelector<HTMLElement>('button:not([disabled]), [href], input, [tabindex="0"]')?.focus({ preventScroll: true });
  }, [open, placed, focusFirst]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (panel.current?.contains(target) || anchor.current?.contains(target)) return;
      onClose();
    };
    const onBlur = () => onClose();
    document.addEventListener('pointerdown', onDown, true);
    window.addEventListener('blur', onBlur);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('blur', onBlur);
    };
  }, [open, onClose, anchor]);

  if (!open) return null;
  return createPortal(
    <div
      ref={panel}
      role={role}
      aria-label={ariaLabel}
      className={clsx(
        'fixed z-[60] min-w-48 rounded-xl border border-[var(--card-border)] bg-surface p-1 shadow-pop outline-none',
        position ? 'animate-pop-in' : 'invisible',
        className,
      )}
      style={{ top: position?.top ?? 0, left: position?.left ?? 0 }}
    >
      {children}
    </div>,
    document.body,
  );
}

export type MenuEntry =
  | {
      label: string;
      icon?: LucideIcon;
      onSelect: () => void;
      danger?: boolean;
      disabled?: boolean;
      /** A short line under the label. */
      hint?: string;
    }
  | { separator: true }
  | { heading: string };

export interface MenuProps {
  /** The button that opens it (gets aria-expanded and the click). */
  trigger: ReactElement<{ onClick?: (e: MouseEvent<HTMLElement>) => void; ref?: Ref<HTMLElement> }>;
  items: MenuEntry[];
  side?: Side;
  align?: Align;
  /** What the menu is, for screen readers ("Mia's actions"). */
  label: string;
  className?: string;
}

/** A button that opens a short list of actions. Arrow keys move, Enter picks, Escape closes. */
export function Menu({ trigger, items, side = 'bottom', align = 'end', label, className }: MenuProps) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLElement | null>(null);
  const close = () => setOpen(false);

  const triggerElement = cloneElement(trigger, {
    ref: (el: HTMLElement | null) => {
      anchor.current = el;
    },
    onClick: (e: MouseEvent<HTMLElement>) => {
      trigger.props.onClick?.(e);
      setOpen((o) => !o);
    },
    'aria-haspopup': 'menu',
    'aria-expanded': open,
  } as Record<string, unknown>);

  return (
    <>
      {triggerElement}
      <Popover open={open} onClose={close} anchor={anchor} side={side} align={align} role="menu" ariaLabel={label} className={className}>
        <MenuList
          items={items}
          onDone={() => {
            close();
            anchor.current?.focus({ preventScroll: true });
          }}
        />
      </Popover>
    </>
  );
}

/** The rows of a menu; also used inside other popovers (the account menu). */
export function MenuList({ items, onDone }: { items: MenuEntry[]; onDone: () => void }) {
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // Opened from the keyboard: start on the first row. (Mouse users get no ring: :focus-visible.)
    const first = list.current?.querySelector<HTMLElement>('[role="menuitem"]:not([disabled])');
    first?.focus({ preventScroll: true });
  }, []);

  const onKeyDown = (e: KeyboardEvent) => {
    const rows = [...(list.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled])') ?? [])];
    const at = rows.indexOf(document.activeElement as HTMLElement);
    let next = -1;
    if (e.key === 'ArrowDown') next = (at + 1) % rows.length;
    else if (e.key === 'ArrowUp') next = (at - 1 + rows.length) % rows.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = rows.length - 1;
    else if (e.key === 'Tab') onDone();
    if (next >= 0) {
      e.preventDefault();
      rows[next]?.focus();
    }
  };

  return (
    <div ref={list} onKeyDown={onKeyDown} className="flex flex-col">
      {items.map((item, i) => {
        if ('separator' in item) return <div key={i} role="separator" className="my-1 h-px bg-border" />;
        if ('heading' in item)
          return (
            <div key={i} className="px-2.5 pt-2 pb-1 text-2xs font-semibold tracking-wide text-text-3 uppercase">
              {item.heading}
            </div>
          );
        return <MenuItem key={i} {...item} onClick={() => (onDone(), item.onSelect())} />;
      })}
    </div>
  );
}

export function MenuItem({
  label,
  icon: Icon,
  hint,
  danger,
  disabled,
  onClick,
  trailing,
  selected,
  inMenu = true,
}: {
  label: string;
  icon?: LucideIcon;
  hint?: string;
  danger?: boolean;
  disabled?: boolean;
  onClick: () => void;
  trailing?: ReactNode;
  selected?: boolean;
  /** A row of a role="menu" list (default); false for the same look in another popover (a plain button). */
  inMenu?: boolean;
}) {
  return (
    <button
      type="button"
      role={inMenu ? 'menuitem' : undefined}
      disabled={disabled}
      onClick={onClick}
      className={clsx(
        'flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13px] font-medium outline-none transition-colors',
        'focus-visible:bg-surface-2 focus-visible:outline-none disabled:opacity-45',
        danger ? 'text-danger-ink hover:bg-danger/8' : 'text-text hover:bg-surface-2',
        selected && 'bg-primary-soft text-primary-ink',
      )}
    >
      {Icon ? <Icon size={16} aria-hidden className={clsx('shrink-0', danger ? '' : 'text-text-2', selected && 'text-primary-ink')} /> : null}
      <span className="min-w-0 flex-1">
        <span className="block truncate">{label}</span>
        {hint ? <span className="block truncate text-xs font-normal text-text-3">{hint}</span> : null}
      </span>
      {trailing}
    </button>
  );
}
