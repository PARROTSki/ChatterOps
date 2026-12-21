import { ChevronDown, CircleUserRound, CloudOff, Coffee, Eye, EyeOff, LogOut, TriangleAlert } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { MonitorState } from '../../../shared/bridge';
import { shotsOn } from '../../../shared/settings';
import { Avatar, Button, LogoMark, Menu, Skeleton, Toaster, toast } from '../../components';
import { failText } from '../../lib/api';
import { bridge } from '../../lib/bridge';
import { firstName, minutesText } from '../../lib/format';
import { useServerNow } from '../../lib/hooks';
import { appStore, useStore } from '../../lib/store';
import { Account } from '../Account';
import { ClockedIn } from './ClockedIn';
import { NotClockedIn } from './NotClockedIn';
import { OnBreak } from './OnBreak';
import { OtherDevice, ScreenAccessSetup } from './Setup';
import { useSignOutFlow } from './SignOut';

/** The chatter's compact window: a header with their name, what to do now, and a line about the monitoring. */
export function ChatterApp() {
  const page = useStore((s) => s.route.page);
  const monitor = useStore((s) => s.monitor);

  // Signed in a moment ago (or the window reloaded): make sure the monitoring state is here.
  useEffect(() => {
    if (!appStore.getState().monitor) void bridge().monitor.state().then((m) => appStore.getState().setMonitor(m));
  }, []);

  return (
    <div className="flex h-full flex-col">
      <ChatterHeader />
      <main className="min-h-0 flex-1 overflow-y-auto">{page === 'account' ? <Account compact /> : <ChatterHome monitor={monitor} />}</main>
      {page === 'account' ? null : <MonitorFooter monitor={monitor} />}
      <Toaster position="bottom-center" />
    </div>
  );
}

function ChatterHome({ monitor }: { monitor: MonitorState | null }) {
  const state = monitor?.chatter;
  if (!monitor || !state) return monitor && !monitor.online ? <Unreachable /> : <HomeSkeleton />;
  const shift = state.shift;
  if (shift && monitor.otherDevice) return <OtherDevice device={monitor.otherDevice} shift={shift} />;
  if (!shift) {
    // macOS: seeing the app in front (and screenshots) needs Screen Recording; without it there's no clocking in.
    if (bridge().app.platform === 'darwin' && monitor.screenAccess !== 'granted') {
      return <ScreenAccessSetup access={monitor.screenAccess} screenshots={shotsOn(state.settings)} />;
    }
    return <NotClockedIn state={state} />;
  }
  if (shift.onBreak) return <OnBreak state={state} />;
  return <ClockedIn state={state} monitor={monitor} />;
}

function ChatterHeader() {
  const me = useStore((s) => s.session?.me);
  const navigate = useStore((s) => s.navigate);
  const { requestSignOut, dialog } = useSignOutFlow();

  if (!me) return null;
  return (
    <header className="flex h-14 shrink-0 items-center gap-3 border-b border-border bg-surface px-4">
      <LogoMark size={26} />
      <div className="min-w-0 flex-1 leading-tight">
        <p className="truncate text-sm font-semibold text-text">{me.name}</p>
        <p className="truncate text-xs text-text-3">{me.teamName ?? 'Chatter'}</p>
      </div>
      <Menu
        label="Your account"
        trigger={
          <button
            type="button"
            className="inline-flex items-center gap-1 rounded-full p-0.5 pr-1.5 text-text-3 transition-colors hover:bg-surface-2 hover:text-text"
            aria-label="Your account"
          >
            <Avatar name={me.name} color="#6366F1" size={30} />
            <ChevronDown size={14} aria-hidden />
          </button>
        }
        items={[
          { label: 'Account', icon: CircleUserRound, onSelect: () => navigate('account') },
          { separator: true },
          { label: 'Sign out', icon: LogOut, onSelect: requestSignOut },
        ]}
      />
      {dialog}
    </header>
  );
}

/** The line at the bottom: is ChatterOps watching right now, and what's next. */
function MonitorFooter({ monitor }: { monitor: MonitorState | null }) {
  const now = useServerNow(15_000);
  const shift = monitor?.chatter?.shift;

  let icon = <EyeOff size={15} aria-hidden className="shrink-0 text-text-3" />;
  let text: string = 'Monitoring is off while you’re not clocked in';
  let tone = 'text-text-3';

  if (!monitor) {
    text = 'Connecting…';
  } else if (!monitor.online) {
    icon = <CloudOff size={15} aria-hidden className="shrink-0 text-warning" />;
    text = 'Offline: your activity is saved and sent when you’re back online';
    tone = 'text-warning-ink';
  } else if (monitor.problem) {
    icon = <TriangleAlert size={15} aria-hidden className="shrink-0 text-danger" />;
    text = monitor.problem;
    tone = 'text-danger-ink';
  } else if (shift && monitor.otherDevice) {
    text = 'Monitoring is running on your other computer';
  } else if (shift?.onBreak) {
    icon = <Coffee size={15} aria-hidden className="shrink-0 text-state-break" />;
    text = 'Paused for your break: nothing is captured';
    tone = 'text-text-2';
  } else if (shift && monitor.active) {
    icon = <Eye size={15} aria-hidden className="shrink-0 text-success" />;
    const next = monitor.nextShotAt ? Date.parse(monitor.nextShotAt) - now : null;
    text =
      next === null
        ? 'Monitoring on'
        : next < 60_000
          ? 'Monitoring on · next screenshot in less than a minute'
          : `Monitoring on · next screenshot in ${minutesText(Math.round(next / 60_000))}`;
    tone = 'text-text-2';
  } else if (shift) {
    text = 'Monitoring paused';
  }

  return (
    <footer className="flex min-h-11 shrink-0 items-center gap-2 border-t border-border bg-surface px-4 py-2" aria-live="polite">
      {icon}
      <p className={`text-xs leading-snug ${tone}`}>{text}</p>
    </footer>
  );
}

function HomeSkeleton() {
  return (
    <div className="flex flex-col items-center gap-6 px-6 py-10" aria-busy="true" aria-label="Loading">
      <Skeleton className="h-6 w-48" />
      <Skeleton className="size-[168px]" rounded="rounded-full" />
      <Skeleton className="h-4 w-64" />
      <div className="grid w-full grid-cols-2 gap-3">
        <Skeleton className="h-16" rounded="rounded-card" />
        <Skeleton className="h-16" rounded="rounded-card" />
      </div>
    </div>
  );
}

function Unreachable() {
  const me = useStore((s) => s.session?.me);
  const [busy, setBusy] = useState(false);
  return (
    <div className="flex flex-col items-center px-8 py-16 text-center">
      <span className="mb-4 inline-flex size-12 items-center justify-center rounded-2xl bg-warning/15 text-warning-ink">
        <CloudOff size={22} aria-hidden />
      </span>
      <p className="text-[15px] font-semibold text-text">Can’t reach the server right now</p>
      <p className="mt-1 max-w-xs text-[13px] leading-relaxed text-text-2">
        {me ? `${firstName(me.name)}, check` : 'Check'} your internet connection. ChatterOps keeps trying by itself.
      </p>
      <Button
        className="mt-5"
        loading={busy}
        onClick={async () => {
          setBusy(true);
          // Asks the website now (the monitoring takes its answer: src/main/ipc.ts afterApi), then reads the monitoring.
          const result = await bridge().api('GET', '/my/state');
          appStore.getState().setMonitor(await bridge().monitor.state());
          setBusy(false);
          // Signed out meanwhile: the sign-in screen says why.
          if (!result.ok && result.status !== 401) {
            toast.error(result.status === 0 ? 'Still can’t reach the server' : 'That didn’t work', failText(result));
          }
        }}
      >
        Try again now
      </Button>
    </div>
  );
}
