import clsx from 'clsx';
import type { ReactNode } from 'react';
import { Toaster } from '../components';

/** The sign-in screens' frame: a centered card on a soft brand-colored background. */
export function AuthFrame({ children, below, className }: { children: ReactNode; below?: ReactNode; className?: string }) {
  return (
    <div className="relative flex h-full flex-col overflow-y-auto">
      <div
        aria-hidden
        className="pointer-events-none fixed inset-0"
        style={{
          background:
            'radial-gradient(640px 420px at 8% -8%, color-mix(in srgb, var(--brand-from) 20%, transparent), transparent 70%),' +
            'radial-gradient(560px 420px at 104% 108%, color-mix(in srgb, var(--brand-to) 18%, transparent), transparent 70%),' +
            'var(--bg)',
        }}
      />
      <main className="relative m-auto flex w-full max-w-[372px] flex-col items-stretch px-5 py-8">
        <div className={clsx('card px-7 pt-8 pb-7 shadow-pop', className)}>{children}</div>
        {below ? <div className="mt-4 text-center">{below}</div> : null}
      </main>
      <Toaster position="bottom-center" />
    </div>
  );
}
