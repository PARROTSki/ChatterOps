/*
  Signing in and out, and loading what each role needs when the window starts.
*/
import type { SessionInfo } from '../../shared/bridge';
import { bridge } from './bridge';
import { forgetAnswers } from './hooks';
import { appStore } from './store';

/**
 * The password typed at sign-in, kept in memory only (never saved) until "Choose your own password" uses it as the
 * current one. Gone when the window reloads: that screen then asks for the temporary password.
 */
let signInPassword: string | null = null;

export function rememberSignInPassword(password: string | null): void {
  signInPassword = password;
}

export function signInPasswordFor(): string | null {
  return signInPassword;
}

/** What the window needs to start: the session, the theme and this computer's preferences, then the role's state. */
export async function loadInitialState(): Promise<void> {
  const b = bridge();
  const [session, theme, prefs] = await Promise.all([b.getSession(), b.theme(), b.prefs.get()]);
  const store = appStore.getState();
  store.setTheme(theme);
  store.setPrefs(prefs);
  store.setSession(session);
  await loadRoleState(session);
  store.setReady();
}

/** Chatters: what the monitoring is doing; admins: the unread alerts. */
export async function loadRoleState(session: SessionInfo): Promise<void> {
  if (!session.signedIn || !session.me || session.me.mustChangePassword) return;
  const b = bridge();
  if (session.me.role === 'chatter') appStore.getState().setMonitor(await b.monitor.state());
  else appStore.getState().setUnread(await b.alerts.unread());
}

/** Signs out of this computer and goes back to the sign-in screen. */
export async function signOut(): Promise<void> {
  rememberSignInPassword(null);
  forgetAnswers();
  const session = await bridge().signOut();
  appStore.getState().setMonitor(null);
  appStore.getState().setSession(session);
}
