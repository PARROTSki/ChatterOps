import { CircleAlert, CircleArrowUp, Clock3, Coffee, Info, Play, X } from 'lucide-react';
import { useState } from 'react';
import type { ChatterState } from '../../../shared/api';
import type { UpdateState } from '../../../shared/bridge';
import { shotsOn } from '../../../shared/settings';
import { Spinner } from '../../components';
import { clockedOutNotice, duration, firstName, greeting, weekdayDay } from '../../lib/format';
import { useServerNow } from '../../lib/hooks';
import { useStore } from '../../lib/store';
import { downloadUpdate, restartToUpdate, useUpdateState } from '../Account';
import { clockIn } from './actions';

const SEEN_NOTICE = 'chatterops.seenClockOutNotice';

/** Not clocked in: a greeting, the big Clock in button, what clocking in means, and today so far. */
export function NotClockedIn({ state }: { state: ChatterState }) {
  const me = useStore((s) => s.session?.me);
  const now = useServerNow(60_000);
  const update = useUpdateState();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const last = state.lastShift;
  const [hiddenNotice, setHiddenNotice] = useState(() => localStorage.getItem(SEEN_NOTICE));
  const showNotice = last && last.closedBy !== 'chatter' && hiddenNotice !== String(last.id);

  const onClockIn = async () => {
    setBusy(true);
    setError(null);
    const problem = await clockIn();
    setBusy(false);
    setError(problem);
  };

  return (
    <div className="flex min-h-full flex-col px-6 pt-6 pb-5">
      <div>
        <h1 className="text-[22px] leading-tight font-semibold tracking-tight text-text">
          {greeting(now)}, {firstName(me?.name)}
        </h1>
        <p className="mt-1 text-[13px] text-text-2">{weekdayDay(now)}</p>
      </div>

      {showNotice && last ? (
        <div className="mt-4 flex items-start gap-2.5 rounded-card border border-warning/30 bg-warning/10 py-3 pr-2 pl-3.5">
          <Info size={16} aria-hidden className="mt-0.5 shrink-0 text-warning-ink" />
          <p className="flex-1 text-[13px] leading-snug text-text">{clockedOutNotice(last.closedBy, last.clockOut, last.note)}</p>
          <button
            type="button"
            aria-label="Hide this notice"
            onClick={() => {
              localStorage.setItem(SEEN_NOTICE, String(last.id));
              setHiddenNotice(String(last.id));
            }}
            className="inline-flex size-6 shrink-0 items-center justify-center rounded-md text-text-3 hover:bg-warning/15 hover:text-text"
          >
            <X size={14} aria-hidden />
          </button>
        </div>
      ) : null}

      <div className="flex flex-1 flex-col items-center justify-center py-6">
        <ClockInButton busy={busy} onClick={onClockIn} />
        <p className="mt-6 max-w-[310px] text-center text-[13px] leading-relaxed text-text-2">
          {shotsOn(state.settings) ? (
            <>
              While you’re clocked in, ChatterOps checks that you’re chatting and takes a screenshot of your screen every{' '}
              {state.settings.shotEveryMinutes === 1 ? 'minute' : `${state.settings.shotEveryMinutes} minutes`}.
            </>
          ) : (
            'While you’re clocked in, ChatterOps checks that you’re chatting. No screenshots are taken.'
          )}
        </p>
        {error ? (
          <p role="alert" className="mt-3 flex max-w-[310px] items-start gap-2 text-[13px] leading-snug text-danger-ink">
            <CircleAlert size={16} aria-hidden className="mt-px shrink-0" />
            {error}
          </p>
        ) : null}
      </div>

      {update && (update.state === 'ready' || update.state === 'available') ? <UpdateLine update={update} /> : null}

      <section aria-label="Today" className="grid grid-cols-2 gap-3">
        <TodayTile icon={Clock3} label="Worked today" value={duration(state.today.minutes)} />
        <TodayTile icon={Coffee} label="Breaks today" value={String(state.today.breaks)} />
      </section>
    </div>
  );
}

function TodayTile({ icon: Icon, label, value }: { icon: typeof Clock3; label: string; value: string }) {
  return (
    <div className="card flex items-center gap-3 px-3.5 py-3">
      <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg bg-surface-2 text-text-2">
        <Icon size={16} aria-hidden />
      </span>
      <div className="min-w-0">
        <p className="text-xs text-text-2">{label}</p>
        <p className="text-[15px] font-semibold text-text tabular-nums">{value}</p>
      </div>
    </div>
  );
}

/** The big round gradient button, with a soft halo breathing around it. */
function ClockInButton({ busy, onClick }: { busy: boolean; onClick: () => void }) {
  return (
    <div className="relative flex size-[168px] items-center justify-center">
      {busy ? null : (
        <>
          <span aria-hidden className="absolute inset-0 animate-soft-pulse rounded-full bg-brand" />
          <span aria-hidden className="absolute inset-0 animate-soft-pulse rounded-full bg-brand [animation-delay:1.4s]" />
        </>
      )}
      <button
        type="button"
        onClick={onClick}
        disabled={busy}
        aria-busy={busy || undefined}
        className="relative flex size-[168px] flex-col items-center justify-center gap-2 rounded-full bg-brand text-white shadow-[0_18px_40px_-12px_rgb(99_102_241/0.65),inset_0_1px_0_rgb(255_255_255/0.25)] transition-transform duration-200 hover:scale-[1.03] active:scale-[0.98] focus-visible:outline-offset-4 disabled:cursor-default disabled:hover:scale-100"
      >
        {busy ? <Spinner size={28} /> : <Play size={30} fill="currentColor" strokeWidth={0} aria-hidden className="ml-1" />}
        <span className="text-[17px] font-semibold tracking-tight">{busy ? 'Clocking in…' : 'Clock in'}</span>
      </button>
    </div>
  );
}

/**
 * A calm line when a new version is ready (Windows: it installs by itself in a moment, since they aren't clocked in)
 * or out (a Mac: a download).
 */
function UpdateLine({ update }: { update: UpdateState }) {
  const [busy, setBusy] = useState(false);
  const ready = update.state === 'ready';
  const act = async () => {
    setBusy(true);
    if (ready) {
      // True: ChatterOps is quitting to install it.
      if (!(await restartToUpdate())) setBusy(false);
    } else {
      await downloadUpdate();
      setBusy(false);
    }
  };
  return (
    <p className="mb-3 px-2 text-center text-xs leading-relaxed text-text-2" role="status">
      {/* Inline, so it stays next to the words when they're centred or wrap. */}
      <CircleArrowUp size={14} aria-hidden className="mr-1 inline-block align-[-3px] text-primary-ink" />
      {ready ? `ChatterOps updates itself to version ${update.version} in a moment. ` : `Version ${update.version} of ChatterOps is out. `}
      <button
        type="button"
        onClick={() => void act()}
        disabled={busy}
        className="font-medium whitespace-nowrap text-primary-ink hover:underline disabled:opacity-60 disabled:hover:no-underline"
      >
        {busy ? (ready ? 'Restarting…' : 'Opening…') : ready ? 'Restart now' : 'Download'}
      </button>
    </p>
  );
}
