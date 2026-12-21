import { CircleAlert, Laptop, MonitorUp, RotateCw, Settings } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import type { ChatterShift } from '../../../shared/api';
import type { ScreenAccess } from '../../../shared/bridge';
import { Button, Stopwatch } from '../../components';
import { bridge } from '../../lib/bridge';
import { clock } from '../../lib/format';
import { appStore } from '../../lib/store';
import { takeOver } from './actions';

/**
 * macOS: seeing which app and window are in front (and screenshots, when they're on) needs Screen Recording permission.
 * Until it's allowed there's no clocking in.
 */
export function ScreenAccessSetup({ access, screenshots }: { access: ScreenAccess; screenshots: boolean }) {
  const [asked, setAsked] = useState(false);
  const [busy, setBusy] = useState(false);

  const open = async () => {
    setBusy(true);
    const now = await bridge().monitor.requestScreenAccess();
    setBusy(false);
    setAsked(true);
    if (now === 'granted') appStore.getState().setMonitor(await bridge().monitor.state());
  };

  return (
    <div className="flex min-h-full flex-col justify-center px-6 py-8">
      <div className="card p-6">
        <span className="inline-flex size-12 items-center justify-center rounded-2xl bg-primary-soft text-primary-ink">
          <MonitorUp size={22} aria-hidden />
        </span>
        <h1 className="mt-4 text-[19px] font-semibold tracking-tight text-text">Allow screen recording</h1>
        <p className="mt-1.5 text-[13px] leading-relaxed text-text-2">
          {screenshots
            ? 'ChatterOps sees which app is in front and takes screenshots while you’re clocked in, so your Mac has to allow it once. Nothing is recorded when you’re not clocked in.'
            : 'ChatterOps sees which app and window are in front while you’re clocked in, and your Mac asks for this permission for that. Screenshots are off: no picture of your screen is taken.'}
        </p>
        {access === 'denied' || access === 'restricted' ? (
          <p className="mt-3 flex items-start gap-2 rounded-control bg-warning/10 px-3 py-2 text-[13px] leading-snug text-warning-ink">
            <CircleAlert size={15} aria-hidden className="mt-px shrink-0" />
            It’s switched off for ChatterOps right now.
          </p>
        ) : null}
        <ol className="mt-5 flex flex-col gap-3">
          <Step n={1}>Click “Open System Settings”.</Step>
          <Step n={2}>
            Under <span className="font-medium text-text">Privacy &amp; Security → Screen Recording</span>, switch on ChatterOps.
          </Step>
          <Step n={3}>Come back here and click “Quit &amp; reopen”.</Step>
        </ol>
        <div className="mt-6 flex flex-col gap-2.5">
          <Button variant="primary" size="lg" icon={Settings} onClick={open} loading={busy} fullWidth>
            Open System Settings
          </Button>
          <Button size="lg" icon={RotateCw} onClick={() => void bridge().monitor.relaunch()} fullWidth variant={asked ? 'primary' : 'secondary'}>
            Quit &amp; reopen
          </Button>
        </div>
      </div>
    </div>
  );
}

function Step({ n, children }: { n: number; children: ReactNode }) {
  return (
    <li className="flex items-start gap-3 text-[13px] leading-snug text-text-2">
      <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-surface-2 text-xs font-semibold text-text tabular-nums">
        {n}
      </span>
      <span className="pt-0.5">{children}</span>
    </li>
  );
}

/** The shift belongs to another computer: continue it here? */
export function OtherDevice({ device, shift }: { device: string; shift: ChatterShift }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const go = async () => {
    setBusy(true);
    setError(null);
    setError(await takeOver());
    setBusy(false);
  };

  return (
    <div className="flex min-h-full flex-col justify-center px-6 py-8">
      <div className="card p-6 text-center">
        <span className="mx-auto inline-flex size-12 items-center justify-center rounded-2xl bg-primary-soft text-primary-ink">
          <Laptop size={22} aria-hidden />
        </span>
        <h1 className="mt-4 text-[18px] leading-snug font-semibold tracking-tight text-text">
          Your shift is running on <span className="whitespace-nowrap">{device}</span>.
        </h1>
        <p className="mt-1.5 text-[13px] text-text-2">Continue here?</p>
        <div className="mx-auto mt-5 inline-flex flex-col items-center rounded-card bg-surface-2 px-6 py-3">
          <Stopwatch since={shift.clockIn} className="text-[28px] leading-none font-semibold tracking-tight text-text tabular-nums" />
          <span className="mt-1.5 text-xs text-text-2">Clocked in at {clock(shift.clockIn)}</span>
        </div>
        <p className="mx-auto mt-5 max-w-[300px] text-xs leading-relaxed text-text-3">
          This computer takes over your shift, and the other one stops checking your activity.
        </p>
        <Button variant="primary" size="lg" className="mt-4" fullWidth onClick={go} loading={busy}>
          Continue here
        </Button>
        {error ? (
          <p role="alert" className="mt-3 flex items-start justify-center gap-2 text-[13px] leading-snug text-danger-ink">
            <CircleAlert size={16} aria-hidden className="mt-px shrink-0" />
            {error}
          </p>
        ) : null}
      </div>
    </div>
  );
}
