import clsx from 'clsx';
import type { LucideIcon } from 'lucide-react';
import { useId, useRef, useState, type ReactNode } from 'react';
import { Button, type ButtonVariant } from './Button';
import { Modal } from './Modal';

export interface ConfirmDialogProps {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  body?: ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  /** danger: red confirm button, and the focus starts on Cancel. */
  tone?: 'primary' | 'danger';
  icon?: LucideIcon;
  /**
   * Runs on confirm (a spinner shows while it runs). The dialog closes when it's done, unless it gives false
   * (e.g. it failed and said why in a toast, and the person may try again).
   */
  onConfirm: () => unknown | Promise<unknown>;
  /** A third choice between Cancel and confirm, e.g. "Sign out anyway". Closes the same way. */
  extra?: { label: string; onClick: () => unknown | Promise<unknown>; variant?: ButtonVariant };
}

/** "Are you sure?" with what will happen, in words. */
export function ConfirmDialog({
  open,
  onClose,
  title,
  body,
  confirmLabel,
  cancelLabel = 'Cancel',
  tone = 'primary',
  icon: Icon,
  onConfirm,
  extra,
}: ConfirmDialogProps) {
  const [busy, setBusy] = useState<'confirm' | 'extra' | null>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  // The dialog is named by its own heading and described by its words (screen readers say both when it opens).
  const titleId = useId();
  const bodyId = useId();

  const run = async (which: 'confirm' | 'extra', action: () => unknown | Promise<unknown>) => {
    setBusy(which);
    try {
      const outcome = await action();
      if (outcome !== false) onClose();
    } finally {
      setBusy(null);
    }
  };

  return (
    <Modal
      open={open}
      onClose={() => !busy && onClose()}
      size="sm"
      hideClose
      labelledBy={titleId}
      describedBy={body ? bodyId : undefined}
      initialFocus={tone === 'danger' ? cancelRef : confirmRef}
      footer={
        <>
          <Button ref={cancelRef} variant="ghost" onClick={onClose} disabled={busy !== null}>
            {cancelLabel}
          </Button>
          {extra ? (
            <Button variant={extra.variant ?? 'secondary'} loading={busy === 'extra'} disabled={busy === 'confirm'} onClick={() => run('extra', extra.onClick)}>
              {extra.label}
            </Button>
          ) : null}
          <Button
            ref={confirmRef}
            variant={tone === 'danger' ? 'danger' : 'primary'}
            loading={busy === 'confirm'}
            disabled={busy === 'extra'}
            onClick={() => run('confirm', onConfirm)}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div className="flex gap-4 pt-2">
        {Icon ? (
          <span
            className={clsx(
              'inline-flex size-10 shrink-0 items-center justify-center rounded-full',
              tone === 'danger' ? 'bg-danger/12 text-danger-ink' : 'bg-primary-soft text-primary-ink',
            )}
          >
            <Icon size={19} aria-hidden />
          </span>
        ) : null}
        <div className="min-w-0 pt-0.5">
          <h2 id={titleId} className="text-[16px] font-semibold tracking-tight text-text">
            {title}
          </h2>
          {body ? (
            <div id={bodyId} className="mt-1.5 text-[13px] leading-relaxed text-text-2">
              {body}
            </div>
          ) : null}
        </div>
      </div>
    </Modal>
  );
}
