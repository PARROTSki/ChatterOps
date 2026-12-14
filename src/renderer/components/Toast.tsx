import clsx from 'clsx';
import { CircleCheck, CircleX, Info, TriangleAlert, X } from 'lucide-react';
import { useEffect, useRef, type ReactNode } from 'react';
import { create } from 'zustand';

export type ToastTone = 'success' | 'error' | 'info' | 'warning';

export interface ToastItem {
  id: number;
  tone: ToastTone;
  title: string;
  body?: ReactNode;
  action?: { label: string; onClick: () => void };
  /** How long it stays (ms); errors stay longer. */
  duration: number;
}

interface ToastState {
  items: ToastItem[];
  add(item: Omit<ToastItem, 'id' | 'duration'> & { duration?: number }): number;
  remove(id: number): void;
}

let nextId = 1;

export const useToasts = create<ToastState>()((set) => ({
  items: [],
  add: (item) => {
    const id = nextId++;
    const duration = item.duration ?? (item.tone === 'error' ? 8000 : 4500);
    // At most 4 at a time: the oldest goes.
    set((s) => ({ items: [...s.items, { ...item, id, duration }].slice(-4) }));
    return id;
  },
  remove: (id) => set((s) => ({ items: s.items.filter((t) => t.id !== id) })),
}));

type ToastInput = Omit<ToastItem, 'id' | 'duration'> & { duration?: number };

/** A short message at the corner of the window. toast.success('Saved'), toast.error('Couldn't save', words). */
export function toast(item: ToastInput): number {
  return useToasts.getState().add(item);
}
toast.success = (title: string, body?: ReactNode) => toast({ tone: 'success', title, body });
toast.error = (title: string, body?: ReactNode) => toast({ tone: 'error', title, body });
toast.info = (title: string, body?: ReactNode) => toast({ tone: 'info', title, body });
toast.warning = (title: string, body?: ReactNode) => toast({ tone: 'warning', title, body });
toast.dismiss = (id: number) => useToasts.getState().remove(id);

const ICONS = { success: CircleCheck, error: CircleX, info: Info, warning: TriangleAlert };
const ICON_COLOR = { success: 'text-success', error: 'text-danger', info: 'text-primary', warning: 'text-warning' };

/** Where toasts show. Put one in each window layout. */
export function Toaster({ position = 'bottom-right' }: { position?: 'bottom-right' | 'bottom-center' }) {
  const items = useToasts((s) => s.items);
  return (
    <div
      aria-live="polite"
      className={clsx(
        'pointer-events-none fixed z-[90] flex flex-col gap-2',
        position === 'bottom-right' ? 'right-5 bottom-5 w-[360px] max-w-[calc(100vw-40px)]' : 'right-4 bottom-16 left-4 items-center',
      )}
    >
      {items.map((t) => (
        <ToastCard key={t.id} item={t} />
      ))}
    </div>
  );
}

function ToastCard({ item }: { item: ToastItem }) {
  const remove = useToasts((s) => s.remove);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const start = () => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => remove(item.id), item.duration);
  };
  useEffect(() => {
    start();
    return () => clearTimeout(timer.current);
    // Once per toast.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const Icon = ICONS[item.tone];
  return (
    <div
      role={item.tone === 'error' ? 'alert' : 'status'}
      onPointerEnter={() => clearTimeout(timer.current)}
      onPointerLeave={start}
      className="pointer-events-auto flex w-full max-w-[380px] animate-toast-in items-start gap-3 rounded-xl border border-[var(--card-border)] bg-surface p-3.5 pr-2.5 shadow-pop"
    >
      <Icon size={18} aria-hidden className={clsx('mt-px shrink-0', ICON_COLOR[item.tone])} />
      <div className="min-w-0 flex-1">
        <p className="text-[13px] font-semibold text-text">{item.title}</p>
        {item.body ? <div className="mt-0.5 text-[13px] leading-snug text-text-2">{item.body}</div> : null}
        {item.action ? (
          <button
            type="button"
            onClick={() => {
              item.action?.onClick();
              remove(item.id);
            }}
            className="mt-1.5 text-[13px] font-semibold text-primary hover:underline"
          >
            {item.action.label}
          </button>
        ) : null}
      </div>
      <button
        type="button"
        aria-label="Dismiss"
        onClick={() => remove(item.id)}
        className="inline-flex size-6 shrink-0 items-center justify-center rounded-md text-text-3 transition-colors hover:bg-surface-2 hover:text-text"
      >
        <X size={14} aria-hidden />
      </button>
    </div>
  );
}
