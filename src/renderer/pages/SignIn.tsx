import { CircleAlert, Info, LogIn } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Button, Input, LogoMark, PasswordInput } from '../components';
import { bridge } from '../lib/bridge';
import { loadRoleState, rememberSignInPassword } from '../lib/session';
import { appStore, useStore } from '../lib/store';
import { AuthFrame } from './AuthFrame';

const LAST_USERNAME = 'chatterops.lastUsername';

/** The first screen: username and password. */
export function SignIn() {
  const session = useStore((s) => s.session);
  const [username, setUsername] = useState(() => localStorage.getItem(LAST_USERNAME) ?? '');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const userRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    // Start where there's typing to do.
    (username ? passwordRef : userRef).current?.focus();
    // Once, when the screen opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const name = username.trim();
    if (!name || !password) {
      setError(!name ? 'Type your username.' : 'Type your password.');
      (!name ? userRef : passwordRef).current?.focus();
      return;
    }
    setBusy(true);
    setError(null);
    // Remembered before signing in: the main process tells the window about the new session before it answers, and
    // "Choose your own password" (shown at once for a temporary password) reads it as it opens.
    rememberSignInPassword(password);
    const result = await bridge().signIn({ username: name, password });
    if (!result.ok) {
      rememberSignInPassword(null);
      setBusy(false);
      setError(result.error || 'Signing in didn’t work. Try again.');
      passwordRef.current?.select();
      return;
    }
    localStorage.setItem(LAST_USERNAME, name);
    appStore.getState().setSession(result.data);
    await loadRoleState(result.data);
  };

  return (
    <AuthFrame>
      <div className="flex flex-col items-center text-center">
        <LogoMark size={48} />
        <h1 className="mt-5 text-[21px] font-semibold tracking-tight text-text">Sign in to ChatterOps</h1>
        <p className="mt-1.5 text-[13px] leading-relaxed text-balance text-text-2">Use the username and password your admin gave you.</p>
      </div>

      {session?.notice ? (
        <div className="mt-5 flex gap-2.5 rounded-control bg-primary-soft px-3.5 py-3 text-[13px] leading-snug text-primary-ink">
          <Info size={16} aria-hidden className="mt-px shrink-0" />
          <p>{session.notice}</p>
        </div>
      ) : null}

      <form onSubmit={submit} className="mt-6 flex flex-col gap-4" noValidate>
        <Input
          ref={userRef}
          label="Username"
          name="username"
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          size="lg"
        />
        <PasswordInput
          ref={passwordRef}
          label="Password"
          name="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          size="lg"
        />
        <Button type="submit" variant="primary" size="lg" fullWidth loading={busy} icon={LogIn} className="mt-1">
          {busy ? 'Signing in…' : 'Sign in'}
        </Button>
        {error ? (
          <p role="alert" className="flex items-start gap-2 text-[13px] leading-snug text-danger-ink">
            <CircleAlert size={16} aria-hidden className="mt-px shrink-0" />
            {error}
          </p>
        ) : null}
      </form>
    </AuthFrame>
  );
}
