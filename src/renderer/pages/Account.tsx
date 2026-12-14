import clsx from 'clsx';
import {
  ArrowLeft,
  Bell,
  CircleArrowDown,
  CircleArrowUp,
  CircleCheck,
  KeyRound,
  LogOut,
  Monitor,
  Moon,
  Palette,
  Power,
  RotateCw,
  Server,
  Sun,
  TriangleAlert,
  UserRound,
} from 'lucide-react';
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import type { Me } from '../../shared/api';
import type { Prefs, UpdateState } from '../../shared/bridge';
import { Avatar, Badge, Button, CardHeader, Input, Page, PageHeader, PasswordInput, ProgressBar, Segmented, Spinner, Toggle, toast } from '../components';
import { call, failText } from '../lib/api';
import { bridge } from '../lib/bridge';
import { clock, platformLabel, relativeDay, roleLabel } from '../lib/format';
import { appStore, useStore } from '../lib/store';
import { passwordProblem } from './ChoosePassword';
import { useSignOutFlow } from './chatter/SignOut';

/** Changes this computer's preferences, then shows the theme they lead to. */
export async function setPrefs(patch: Partial<Prefs>): Promise<void> {
  const prefs = await bridge().prefs.set(patch);
  appStore.getState().setPrefs(prefs);
  if (patch.theme) appStore.getState().setTheme(await bridge().theme());
}

/**
 * New versions of ChatterOps (window.chatterops.updates): the state now, kept up to date by the main process's
 * `update` events. null until the first answer.
 */
export function useUpdateState(): UpdateState | null {
  const [state, setState] = useState<UpdateState | null>(null);
  useEffect(() => {
    let alive = true;
    // An event may come before the first answer: it's the newer one then.
    let heard = false;
    const b = bridge();
    const off = b.on('update', (next) => {
      heard = true;
      if (alive) setState(next);
    });
    b.updates.state().then(
      (now) => {
        if (alive && !heard) setState(now);
      },
      () => undefined,
    );
    return () => {
      alive = false;
      off();
    };
  }, []);
  return state;
}

/** Windows: restart now to install the downloaded version (a chatter who is clocked in is asked first). */
export async function restartToUpdate(): Promise<boolean> {
  try {
    return await bridge().updates.install();
  } catch {
    toast.error('ChatterOps couldn’t restart', 'Quit it and open it again to install the new version.');
    return false;
  }
}

/** A Mac: the new version's disk image opens in the browser. */
export async function downloadUpdate(): Promise<void> {
  const opened = await bridge().updates.download().catch(() => false);
  if (!opened) toast.error('The download couldn’t be opened', 'Try again in a moment.');
}

export const THEME_OPTIONS = [
  { value: 'system' as const, label: 'System', icon: Monitor },
  { value: 'light' as const, label: 'Light', icon: Sun },
  { value: 'dark' as const, label: 'Dark', icon: Moon },
];

/**
 * Account (chatters and admins): name, password, the theme, starting with the computer, notifications, the
 * website's address, the version, and signing out. `compact` = inside the chatter's small window.
 */
export function Account({ compact = false }: { compact?: boolean }) {
  const me = useStore((s) => s.session?.me);
  const back = useStore((s) => s.back);
  const { requestSignOut, dialog } = useSignOutFlow();
  if (!me) return null;

  const sections = (
    <>
      <ProfileSection me={me} />
      <PasswordSection />
      <ComputerSection me={me} />
      <AboutSection onSignOut={requestSignOut} />
    </>
  );

  if (compact) {
    return (
      <div className="flex flex-col gap-4 px-4 pt-3 pb-6">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={back}
            className="-ml-1 inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-[13px] font-medium text-text-2 transition-colors hover:bg-surface-2 hover:text-text"
          >
            <ArrowLeft size={15} aria-hidden /> Back
          </button>
        </div>
        <h1 className="-mt-1 text-[20px] font-semibold tracking-tight text-text">Account</h1>
        {sections}
        {dialog}
      </div>
    );
  }

  // Wide: two columns of cards, each stacked on its own (no gaps under a short card). Narrow: one column, in order.
  const column = 'contents @min-[1000px]:flex @min-[1000px]:flex-col @min-[1000px]:gap-5';
  return (
    <Page>
      <PageHeader title="Account" subtitle="Your name and password, and how ChatterOps behaves on this computer." />
      <div className="grid max-w-[640px] grid-cols-1 items-start gap-5 @min-[1000px]:max-w-[1000px] @min-[1000px]:grid-cols-2">
        <div className={column}>
          <div className="order-1">
            <ProfileSection me={me} />
          </div>
          <div className="order-3">
            <ComputerSection me={me} />
          </div>
        </div>
        <div className={column}>
          <div className="order-2">
            <PasswordSection />
          </div>
          <div className="order-4">
            <AboutSection onSignOut={requestSignOut} />
          </div>
        </div>
      </div>
      {dialog}
    </Page>
  );
}

function Section({ title, subtitle, icon, children, className }: { title: string; subtitle?: string; icon: typeof UserRound; children: ReactNode; className?: string }) {
  return (
    <section className={clsx('card p-5', className)}>
      <CardHeader title={title} subtitle={subtitle} icon={icon} />
      <div className="mt-5">{children}</div>
    </section>
  );
}

function ProfileSection({ me }: { me: Me }) {
  const [name, setName] = useState(me.name);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => setName(me.name), [me.name]);
  const changed = name.trim() !== me.name;

  const save = async (e: FormEvent) => {
    e.preventDefault();
    const value = name.trim();
    if (!value || value.length > 60) {
      setError(!value ? 'Type your name.' : 'Use at most 60 characters.');
      return;
    }
    setBusy(true);
    setError(null);
    const result = await call<{ me: Me }>('PATCH', '/me', { name: value });
    setBusy(false);
    if (!result.ok) {
      setError(failText(result));
      return;
    }
    appStore.getState().setSession(await bridge().refreshSession());
    toast.success('Your name is saved');
  };

  return (
    <Section title="You" icon={UserRound}>
      <div className="mb-5 flex items-center gap-3">
        <Avatar name={me.name} color="#6366F1" size={44} />
        <div className="min-w-0">
          <p className="truncate text-[15px] font-semibold text-text">{me.name}</p>
          <p className="flex flex-wrap items-center gap-1.5 text-[13px] text-text-2">
            @{me.username}
            <Badge tone="primary">{roleLabel(me.role)}</Badge>
            {me.teamName ? <Badge>{me.teamName}</Badge> : null}
          </p>
        </div>
      </div>
      <form onSubmit={save} className="flex items-end gap-2" noValidate>
        <Input
          label="Your name"
          hint="How admins and teammates see you."
          error={error}
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={60}
          fieldClassName="flex-1"
        />
        {/* Lined up with the field, above its hint. */}
        <Button type="submit" variant={changed ? 'primary' : 'secondary'} disabled={!changed} loading={busy} className="mb-[22px]">
          Save
        </Button>
      </form>
    </Section>
  );
}

function PasswordSection() {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!current) {
      setError('Type your current password.');
      return;
    }
    const problem = passwordProblem(next, again, current);
    if (problem) {
      setError(problem === 'Choose a password that’s different from the temporary one.' ? 'Choose a new password, not the one you have now.' : problem);
      return;
    }
    setBusy(true);
    setError(null);
    const result = await call<{ me: Me }>('POST', '/me/password', { current, next });
    setBusy(false);
    if (!result.ok) {
      setError(failText(result));
      return;
    }
    setCurrent('');
    setNext('');
    setAgain('');
    appStore.getState().setSession(await bridge().refreshSession());
    toast.success('Password changed', 'Any other computer signed in as you was signed out.');
  };

  return (
    <Section title="Password" subtitle="Changing it signs you out on your other computers." icon={KeyRound}>
      <form onSubmit={save} className="flex flex-col gap-3.5" noValidate>
        <PasswordInput label="Current password" value={current} onChange={(e) => setCurrent(e.target.value)} />
        <PasswordInput label="New password" hint="At least 8 characters." autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} />
        <PasswordInput label="Type it again" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} />
        {error ? (
          <p role="alert" className="text-[13px] text-danger-ink">
            {error}
          </p>
        ) : null}
        <div>
          <Button type="submit" variant="primary" loading={busy} disabled={!current && !next && !again}>
            Change password
          </Button>
        </div>
      </form>
    </Section>
  );
}

function ComputerSection({ me }: { me: Me }) {
  const prefs = useStore((s) => s.prefs);
  const [saving, setSaving] = useState<keyof Prefs | null>(null);

  const change = async (patch: Partial<Prefs>) => {
    setSaving(Object.keys(patch)[0] as keyof Prefs);
    try {
      await setPrefs(patch);
    } catch {
      toast.error('That couldn’t be changed', 'Try again in a moment.');
    } finally {
      setSaving(null);
    }
  };

  const chatter = me.role === 'chatter';
  return (
    <Section title="This computer" subtitle="These settings stay on this computer only." icon={Palette}>
      <div className="flex flex-col gap-5">
        <div>
          <p className="mb-2 text-[13px] font-medium text-text">Theme</p>
          <Segmented
            ariaLabel="Theme"
            value={prefs?.theme ?? 'system'}
            onChange={(theme) => void change({ theme })}
            options={THEME_OPTIONS}
          />
          <p className="mt-1.5 text-xs text-text-3">System follows your computer’s light or dark setting.</p>
        </div>
        <Toggle
          label={
            <span className="inline-flex items-center gap-2">
              <Power size={15} aria-hidden className="text-text-3" /> Start ChatterOps when the computer starts
            </span>
          }
          description={chatter ? 'So you never forget to open it before your shift.' : 'Off by default for admins.'}
          checked={prefs?.openAtLogin ?? false}
          busy={saving === 'openAtLogin'}
          onChange={(openAtLogin) => void change({ openAtLogin })}
        />
        <Toggle
          label={
            <span className="inline-flex items-center gap-2">
              <Bell size={15} aria-hidden className="text-text-3" /> Notifications
            </span>
          }
          description={
            chatter
              ? 'A heads-up before you’d count as not chatting, and when a break is ending.'
              : 'A notification for each new alert, even while the window is closed.'
          }
          checked={prefs?.notifications ?? true}
          busy={saving === 'notifications'}
          onChange={(notifications) => void change({ notifications })}
        />
      </div>
    </Section>
  );
}

function AboutSection({ onSignOut }: { onSignOut: () => void }) {
  const { version, platform } = bridge().app;
  const update = useUpdateState();
  return (
    <Section title="ChatterOps" icon={Server}>
      <dl className="flex flex-col gap-3 text-[13px]">
        <div className="flex items-start justify-between gap-4">
          <dt className="shrink-0 text-text-2">Version</dt>
          <dd className="flex min-w-0 flex-col items-end gap-1 text-right">
            <span className="font-medium text-text tabular-nums">
              {version} · {platformLabel(platform)}
            </span>
            {update ? <UpdateStatus update={update} /> : null}
          </dd>
        </div>
      </dl>
      {update ? <UpdatePanel update={update} /> : null}
      <Button variant="danger-outline" icon={LogOut} className="mt-5" onClick={onSignOut}>
        Sign out
      </Button>
    </Section>
  );
}

/** A small text button (Check again, Try again). */
function TextButton({ onClick, busy, children }: { onClick: () => void; busy?: boolean; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={busy}
      className="inline-flex items-center gap-1 rounded-sm text-[13px] font-medium text-primary-ink hover:underline disabled:cursor-default disabled:opacity-60 disabled:hover:no-underline"
    >
      {busy ? <Spinner size={12} /> : null}
      {children}
    </button>
  );
}

/** "Checked 3:42 PM" / "Checked yesterday, 3:42 PM". */
function checkedWhen(iso: string | null): string | undefined {
  if (!iso) return undefined;
  const day = relativeDay(iso);
  return `Checked ${day === 'Today' ? '' : `${day}, `}${clock(iso)}`;
}

/** One line under the version: up to date, checking, downloading, ready or out, or a problem. Nothing where nothing updates. */
function UpdateStatus({ update }: { update: UpdateState }) {
  const [checking, setChecking] = useState(false);
  if (update.support === 'none' || update.state === 'unsupported') return null;

  const check = async () => {
    setChecking(true);
    try {
      await bridge().updates.check();
    } catch {
      // The state the main process sends says what happened.
    } finally {
      setChecking(false);
    }
  };

  switch (update.state) {
    case 'checking':
      return (
        <span className="inline-flex items-center gap-1.5 text-text-2" role="status">
          <Spinner size={13} /> Checking for updates…
        </span>
      );
    case 'downloading':
      return (
        <span className="text-text-2 tabular-nums" role="status">
          Downloading version {update.version} · {update.percent ?? 0}%
        </span>
      );
    case 'ready':
      return <span className="font-medium text-primary-ink">Update ready</span>;
    case 'available':
      return <span className="font-medium text-primary-ink">Version {update.version} is out</span>;
    case 'error':
      return (
        <span className="inline-flex flex-wrap items-center justify-end gap-x-2 gap-y-0.5">
          <span className="inline-flex items-center gap-1.5 text-warning-ink">
            <TriangleAlert size={13} aria-hidden /> Couldn’t check for updates
          </span>
          <TextButton onClick={check} busy={checking}>
            Try again
          </TextButton>
        </span>
      );
    default:
      return update.checkedAt ? (
        <span className="inline-flex flex-wrap items-center justify-end gap-x-2 gap-y-0.5">
          <span className="inline-flex items-center gap-1.5 text-text-2" title={checkedWhen(update.checkedAt)}>
            <CircleCheck size={13} aria-hidden className="text-success" /> Up to date
          </span>
          <TextButton onClick={check} busy={checking}>
            Check again
          </TextButton>
        </span>
      ) : (
        <TextButton onClick={check} busy={checking}>
          Check for updates
        </TextButton>
      );
  }
}

/** Under the rows: the download's progress, a ready version's restart, a Mac's download, or what went wrong. */
function UpdatePanel({ update }: { update: UpdateState }) {
  const [busy, setBusy] = useState(false);
  const chatter = useStore((s) => s.session?.me?.role === 'chatter');
  if (update.support === 'none') return null;

  if (update.state === 'downloading') {
    return (
      <ProgressBar
        value={update.percent ?? 0}
        max={100}
        height={4}
        className="mt-3"
        label={`Downloading version ${update.version ?? ''}: ${update.percent ?? 0}%`}
      />
    );
  }
  if (update.state === 'error' && update.error) {
    return <p className="mt-2 text-xs leading-relaxed text-text-3">{update.error}</p>;
  }
  if (update.state !== 'ready' && update.state !== 'available') return null;

  const ready = update.state === 'ready';
  const act = async () => {
    setBusy(true);
    if (ready) {
      // True: ChatterOps is quitting to install (the spinner stays until it does).
      if (!(await restartToUpdate())) setBusy(false);
    } else {
      await downloadUpdate();
      setBusy(false);
    }
  };
  const Icon = ready ? CircleArrowUp : CircleArrowDown;
  return (
    <div className="mt-4 rounded-card border border-primary/25 bg-primary-soft/60 p-3.5">
      <div className="flex items-start gap-3">
        <Icon size={18} aria-hidden className="mt-0.5 shrink-0 text-primary-ink" />
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-semibold text-text">
            {ready ? `Version ${update.version} is ready to install` : `Version ${update.version} is out`}
          </p>
          <p className="mt-0.5 text-xs leading-relaxed text-text-2">
            {ready
              ? `ChatterOps restarts to install it and is back in a few seconds. ${
                  chatter ? 'It also installs by itself while you’re not clocked in.' : 'It also installs by itself the next time ChatterOps quits.'
                }`
              : 'Download it, open the file and drag ChatterOps into Applications (choose Replace), then open ChatterOps again.'}
          </p>
          <Button variant="primary" size="sm" icon={ready ? RotateCw : CircleArrowDown} loading={busy} onClick={() => void act()} className="mt-3">
            {ready ? 'Restart to update' : 'Download'}
          </Button>
        </div>
      </div>
    </div>
  );
}
