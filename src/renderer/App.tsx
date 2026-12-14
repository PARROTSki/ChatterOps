/*
  Which screen the window shows: sign-in, "choose your own password", the chatter's window or the admin's, by the
  session. Also where the main process's events come in (they update the store; pages read the store).
*/
import { useEffect, useState } from 'react';
import { LogoMark, Spinner } from './components';
import { useBridgeEvent } from './lib/hooks';
import { loadInitialState, loadRoleState } from './lib/session';
import { appStore, useStore } from './lib/store';
import { AdminApp } from './pages/admin/AdminApp';
import { ChatterApp } from './pages/chatter/ChatterApp';
import { ChoosePassword } from './pages/ChoosePassword';
import { SignIn } from './pages/SignIn';

export function App() {
  const ready = useStore((s) => s.ready);
  const session = useStore((s) => s.session);
  const [failed, setFailed] = useState<string | null>(null);

  // The main process tells the window what changed. Listening starts before the first state is read (below).
  useBridgeEvent('session', (next) => {
    const before = appStore.getState().session;
    appStore.getState().setSession(next);
    // Someone signed in (or chose their password) from elsewhere, e.g. the tray: load what their role needs.
    if (next.signedIn && (!before?.signedIn || before.me?.id !== next.me?.id || before.me?.mustChangePassword)) void loadRoleState(next);
  });
  useBridgeEvent('monitor', (monitor) => appStore.getState().setMonitor(monitor));
  useBridgeEvent('alerts', (event) => appStore.getState().alertsArrived(event));
  useBridgeEvent('navigate', (event) => appStore.getState().navigate(event.page, event.id !== undefined ? { id: event.id } : {}));
  useBridgeEvent('theme', (theme) => appStore.getState().setTheme(theme));

  useEffect(() => {
    loadInitialState().catch((err: unknown) => setFailed(err instanceof Error ? err.message : String(err)));
  }, []);

  if (failed) return <Splash message={`ChatterOps couldn’t start: ${failed}`} />;
  if (!ready || !session) return <Splash />;
  if (!session.signedIn || !session.me) return <SignIn />;
  if (session.me.mustChangePassword) return <ChoosePassword />;
  return session.me.role === 'chatter' ? <ChatterApp /> : <AdminApp />;
}

/** The moment before anything is known (usually too short to see). */
function Splash({ message }: { message?: string }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-4 px-8 text-center">
      <LogoMark size={44} />
      {message ? <p className="max-w-sm text-[13px] text-text-2">{message}</p> : <Spinner size={18} className="text-text-3" label="Starting" />}
    </div>
  );
}
