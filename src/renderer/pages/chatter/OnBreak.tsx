import { CircleAlert, Coffee } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { ChatterState } from '../../../shared/api';
import { Button } from '../../components';
import { bridge } from '../../lib/bridge';
import { breakName, clock, countdown } from '../../lib/format';
import { useServerNow } from '../../lib/hooks';
import { appStore } from '../../lib/store';
import { endBreak } from './actions';

/** On a break: the time left as a ring, and "I'm back" to end it early. It ends by itself at 0. */
export function OnBreak({ state }: { state: ChatterState }) {
  const shift = state.shift!;
  const onBreak = shift.onBreak!;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // "5-minute break 1 of 2" (just its name when a shift has one of them).
  const kind = shift.breaks.find((b) => b.id === onBreak.id)?.kind;
  const number = shift.breaks.filter((b) => b.kind === kind).length;
  const perShift = shift.breakChoices.find((c) => c.kind === kind)?.perShift ?? 0;

  const back = async () => {
    setBusy(true);
    setError(null);
    setError(await endBreak());
    setBusy(false);
  };

  return (
    <div className="flex min-h-full flex-col items-center justify-center gap-6 px-6 py-8 text-center">
      <BreakRing since={onBreak.since} until={onBreak.until} />
      <div>
        <h1 className="flex items-center justify-center gap-2 text-[20px] font-semibold tracking-tight text-text">
          <Coffee size={20} aria-hidden className="text-state-break" />
          Enjoy your break
        </h1>
        <p className="mt-1.5 text-[13px] text-text-2">
          Back at {clock(onBreak.until)} · {breakName(onBreak.since, onBreak.until)}
          {perShift > 1 && number <= perShift ? ` ${number} of ${perShift}` : ''}
        </p>
      </div>
      <Button variant="primary" size="lg" onClick={back} loading={busy} className="min-w-44">
        I’m back
      </Button>
      {error ? (
        <p role="alert" className="flex max-w-xs items-start gap-2 text-left text-[13px] leading-snug text-danger-ink">
          <CircleAlert size={16} aria-hidden className="mt-px shrink-0" />
          {error}
        </p>
      ) : (
        <p className="max-w-[280px] text-xs leading-relaxed text-text-3">Nothing is captured during your break. It ends by itself when the time is up.</p>
      )}
    </div>
  );
}

const SIZE = 208;
const STROKE = 10;

/** A ring that empties as the break runs out, with the minutes and seconds left in the middle. */
function BreakRing({ since, until }: { since: string; until: string }) {
  const now = useServerNow(1000);
  const start = Date.parse(since);
  const end = Date.parse(until);
  const left = Math.max(0, end - now);
  const share = end > start ? left / (end - start) : 0;
  const radius = (SIZE - STROKE) / 2;
  const length = 2 * Math.PI * radius;

  // The main process ends the break at 0 and tells the window; if that's slow, ask for the state again.
  const over = left === 0;
  useEffect(() => {
    if (!over) return;
    const timer = setInterval(() => void bridge().monitor.state().then((m) => appStore.getState().setMonitor(m)), 5000);
    return () => clearInterval(timer);
  }, [over]);

  return (
    <div className="relative" style={{ width: SIZE, height: SIZE }}>
      <svg width={SIZE} height={SIZE} viewBox={`0 0 ${SIZE} ${SIZE}`} aria-hidden className="-rotate-90">
        <circle cx={SIZE / 2} cy={SIZE / 2} r={radius} fill="none" stroke="var(--surface-3)" strokeWidth={STROKE} />
        <circle
          cx={SIZE / 2}
          cy={SIZE / 2}
          r={radius}
          fill="none"
          stroke="var(--state-break)"
          strokeWidth={STROKE}
          strokeLinecap="round"
          strokeDasharray={length}
          strokeDashoffset={length * (1 - share)}
          className="transition-[stroke-dashoffset] duration-1000 ease-linear"
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center" role="timer" aria-label={`${countdown(left)} left of your break`}>
        <span className="text-[44px] leading-none font-semibold tracking-tight text-text tabular-nums">{countdown(left)}</span>
        <span className="mt-1.5 text-[13px] text-text-2">{over ? 'Ending your break…' : 'left'}</span>
      </div>
    </div>
  );
}
