import { CircleAlert, KeyRound } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import type { Me } from '../../shared/api';
import { Button, PasswordInput } from '../components';
import { bridge } from '../lib/bridge';
import { call, failText } from '../lib/api';
import { loadRoleState, rememberSignInPassword, signInPasswordFor, signOut } from '../lib/session';
import { appStore, useStore } from '../lib/store';
import { AuthFrame } from './AuthFrame';

/** Checks a new password the way the website does (8–200 characters, not the old one), in words. */
export function passwordProblem(next: string, again: string, current?: string | null): string | null {
  if (next.length < 8) return 'Use at least 8 characters.';
  if (next.length > 200) return 'That’s too long: use at most 200 characters.';
  if (current && next === current) return 'Choose a password that’s different from the temporary one.';
  if (next !== again) return 'The two passwords aren’t the same yet.';
  return null;
}

/** Right after the first sign-in with a password an admin made: the account picks its own. */
export function ChoosePassword() {
  const me = useStore((s) => s.session?.me);
  // The temporary password typed a moment ago; asked for again only if the window was reopened since.
  const [remembered] = useState(signInPasswordFor);
  const [current, setCurrent] = useState(remembered ?? '');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (!current) {
      setError('Type the temporary password you signed in with.');
      return;
    }
    const problem = passwordProblem(next, again, current);
    if (problem) {
      setError(problem);
      return;
    }
    setBusy(true);
    setError(null);
    const result = await call<{ me: Me }>('POST', '/me/password', { current, next });
    if (!result.ok) {
      setBusy(false);
      setError(failText(result));
      return;
    }
    rememberSignInPassword(null);
    const session = await bridge().refreshSession();
    appStore.getState().setSession(session);
    await loadRoleState(session);
  };

  const mismatch = again.length > 0 && next.length > 0 && !next.startsWith(again) && again !== next;

  return (
    <AuthFrame
      below={
        <p className="text-xs text-text-3">
          Signed in as <span className="font-medium text-text-2">@{me?.username}</span> ·{' '}
          <button type="button" onClick={() => void signOut()} className="font-medium text-primary hover:underline">
            Sign out
          </button>
        </p>
      }
    >
      <div className="flex flex-col items-center text-center">
        <span className="inline-flex size-12 items-center justify-center rounded-2xl bg-primary-soft text-primary-ink">
          <KeyRound size={22} aria-hidden />
        </span>
        <h1 className="mt-5 text-[21px] font-semibold tracking-tight text-text">Choose your own password</h1>
        <p className="mt-1.5 text-[13px] leading-relaxed text-balance text-text-2">
          You signed in with a temporary password. Pick a new one that only you know.
        </p>
      </div>

      <form onSubmit={submit} className="mt-6 flex flex-col gap-4" noValidate>
        {remembered ? null : (
          <PasswordInput
            label="Temporary password"
            hint="The one your admin gave you."
            value={current}
            onChange={(e) => setCurrent(e.target.value)}
            autoFocus
            size="lg"
          />
        )}
        <PasswordInput
          label="New password"
          hint="At least 8 characters."
          autoComplete="new-password"
          value={next}
          onChange={(e) => setNext(e.target.value)}
          autoFocus={Boolean(remembered)}
          size="lg"
        />
        <PasswordInput
          label="Type it again"
          autoComplete="new-password"
          value={again}
          onChange={(e) => setAgain(e.target.value)}
          error={mismatch ? 'This doesn’t match the new password.' : undefined}
          size="lg"
        />
        <Button type="submit" variant="primary" size="lg" fullWidth loading={busy} className="mt-1">
          {busy ? 'Saving…' : 'Save and continue'}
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
