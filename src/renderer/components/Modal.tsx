import clsx from 'clsx';
import { X } from 'lucide-react';
import { useId, useRef, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { trapTab, useFocusOnOpen, useLayer } from '../lib/layers';
import { IconButton } from './Button';

const WIDTH = { sm: 'max-w-[420px]', md: 'max-w-[520px]', lg: 'max-w-[680px]', xl: 'max-w-[880px]' } as const;

export interface ModalProps {
  open: boolean;
  onClose: () => void;
  title?: ReactNode;
  /** A line under the title. */
  description?: ReactNode;
  children?: ReactNode;
  /** Buttons at the bottom (right-aligned). */
  footer?: ReactNode;
  size?: keyof typeof WIDTH;
  /** What gets the focus when it opens (else an element marked data-autofocus, else the first field or button). */
  initialFocus?: RefObject<HTMLElement | null>;
  /** Clicking outside closes it (default true; turn off while a form has unsaved words). */
  closeOnBackdrop?: boolean;
  hideClose?: boolean;
  className?: string;
  /** The id of what names the dialog when its own content draws the title (ConfirmDialog); `title` does it otherwise. */
  labelledBy?: string;
  /** The id of what says what it's about, when the content draws it; `description` does it otherwise. */
  describedBy?: string;
}

/**
 * A dialog over the page. Escape and the backdrop close it, Tab stays inside, and the focus moves in only when it
 * opens (never on re-renders) and goes back where it was when it closes.
 */
export function Modal(props: ModalProps) {
  if (!props.open) return null;
  return createPortal(<ModalPanel {...props} />, document.body);
}

function ModalPanel({
  onClose,
  title,
  description,
  children,
  footer,
  size = 'md',
  initialFocus,
  closeOnBackdrop = true,
  hideClose,
  className,
  labelledBy,
  describedBy,
}: ModalProps) {
  const panel = useRef<HTMLDivElement>(null);
  const downOnBackdrop = useRef(false);
  const titleId = useId();
  const descriptionId = useId();
  const isTop = useLayer(true, onClose);
  useFocusOnOpen(panel, initialFocus);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto p-4 sm:p-6"
      onKeyDown={(e) => isTop() && trapTab(e, panel.current)}
    >
      <div
        aria-hidden
        className="fixed inset-0 animate-fade-in bg-[var(--overlay)] backdrop-blur-[2px]"
        onMouseDown={(e) => {
          downOnBackdrop.current = e.target === e.currentTarget;
        }}
        onClick={(e) => {
          if (closeOnBackdrop && downOnBackdrop.current && e.target === e.currentTarget) onClose();
        }}
      />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={title ? titleId : labelledBy}
        aria-describedby={description ? descriptionId : describedBy}
        tabIndex={-1}
        className={clsx(
          'relative my-auto flex max-h-[calc(100vh-2rem)] w-full animate-pop-in flex-col rounded-2xl border border-[var(--card-border)] bg-surface shadow-pop outline-none',
          WIDTH[size],
          className,
        )}
      >
        {title || !hideClose ? (
          <div className="flex items-start justify-between gap-4 px-6 pt-5 pb-1">
            <div className="min-w-0 pt-0.5">
              {title ? (
                <h2 id={titleId} className="text-[17px] font-semibold tracking-tight text-text">
                  {title}
                </h2>
              ) : null}
              {description ? (
                <p id={descriptionId} className="mt-1 text-[13px] leading-relaxed text-text-2">
                  {description}
                </p>
              ) : null}
            </div>
            {!hideClose ? <IconButton icon={X} label="Close" size="sm" onClick={onClose} className="-mt-0.5 -mr-2" tooltip={false} /> : null}
          </div>
        ) : null}
        {children ? <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4">{children}</div> : null}
        {footer ? (
          <div className="flex flex-wrap items-center justify-end gap-2 rounded-b-2xl border-t border-border bg-surface-2/50 px-6 py-3.5">{footer}</div>
        ) : null}
      </div>
    </div>
  );
}

const DRAWER_WIDTH = { md: 'w-[480px]', lg: 'w-[720px]', xl: 'w-[960px]' } as const;

export interface DrawerProps {
  open: boolean;
  onClose: () => void;
  title?: ReactNode;
  description?: ReactNode;
  /** Buttons or links next to the close button. */
  actions?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  width?: keyof typeof DRAWER_WIDTH;
  initialFocus?: RefObject<HTMLElement | null>;
}

/** A panel sliding in from the right (details without leaving the page). Same keyboard rules as Modal. */
export function Drawer(props: DrawerProps) {
  if (!props.open) return null;
  return createPortal(<DrawerPanel {...props} />, document.body);
}

function DrawerPanel({ onClose, title, description, actions, children, footer, width = 'lg', initialFocus }: DrawerProps) {
  const panel = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  const isTop = useLayer(true, onClose);
  useFocusOnOpen(panel, initialFocus);

  return (
    <div className="fixed inset-0 z-50" onKeyDown={(e) => isTop() && trapTab(e, panel.current)}>
      <div aria-hidden className="absolute inset-0 animate-fade-in bg-[var(--overlay)]" onClick={onClose} />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={title ? titleId : undefined}
        aria-describedby={description ? descriptionId : undefined}
        tabIndex={-1}
        className={clsx(
          'absolute inset-y-0 right-0 flex max-w-[calc(100vw-48px)] animate-slide-in flex-col border-l border-border bg-bg shadow-pop outline-none',
          DRAWER_WIDTH[width],
        )}
      >
        <div className="flex items-start justify-between gap-4 border-b border-border bg-surface px-6 py-4">
          <div className="min-w-0">
            {title ? (
              <h2 id={titleId} className="truncate text-[17px] font-semibold tracking-tight text-text">
                {title}
              </h2>
            ) : null}
            {description ? (
              <p id={descriptionId} className="mt-0.5 text-[13px] text-text-2">
                {description}
              </p>
            ) : null}
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {actions}
            <IconButton icon={X} label="Close" onClick={onClose} tooltip={false} />
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">{children}</div>
        {footer ? <div className="flex items-center justify-end gap-2 border-t border-border bg-surface px-6 py-3.5">{footer}</div> : null}
      </div>
    </div>
  );
}
