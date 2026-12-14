/*
  Accounts (docs/DESIGN.md "Chatters" and "Admins"): a row per account with its team, whether it's clocked in, when its
  app was last heard from, and a menu (Edit, New password, Sign out everywhere, Switch off / on, Delete); adding an
  account with a temporary password made here, then "Give these to Mia" with Copy both.
*/
import clsx from 'clsx';
import {
  Check,
  Copy,
  Crown,
  Ellipsis,
  KeyRound,
  LogOut,
  Pencil,
  Power,
  PowerOff,
  RefreshCw,
  Trash2,
  UserRoundCheck,
  UserRoundPlus,
} from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import type { TeamView, UserView } from '../../../shared/api';
import { Avatar, Badge, Button, ConfirmDialog, IconButton, Input, Menu, Modal, Select, StateDot, TimeAgo, toast, type MenuEntry } from '../../components';
import { call, failText } from '../../lib/api';
import { bridge } from '../../lib/bridge';
import { firstName, platformLabel } from '../../lib/format';
import { fold } from './parts';

// ---- Words and checks ------------------------------------------------------------------------------------------

export const USERNAME_RULE = /^[A-Za-z0-9][A-Za-z0-9._-]{2,31}$/;
export const USERNAME_WORDS = 'A username is 3 to 32 letters, digits, dots, dashes or underscores, starting with a letter or digit.';

/** Short, friendly words for temporary passwords people read out or type ("coral-panda-27"). */
const WORDS = [
  'amber', 'apple', 'aqua', 'arrow', 'aspen', 'autumn', 'bamboo', 'basil', 'bay', 'beach', 'berry', 'birch', 'bloom', 'blue',
  'breeze', 'brook', 'butter', 'cactus', 'calm', 'candle', 'canyon', 'cedar', 'cherry', 'cider', 'cloud', 'clover', 'cocoa',
  'comet', 'coral', 'cosmos', 'cotton', 'crane', 'creek', 'crystal', 'daisy', 'dawn', 'delta', 'dune', 'eagle', 'echo',
  'ember', 'falcon', 'fern', 'field', 'flame', 'forest', 'fox', 'frost', 'garden', 'ginger', 'glade', 'glow', 'grape',
  'harbor', 'hazel', 'honey', 'island', 'ivory', 'jade', 'jasmine', 'juniper', 'kiwi', 'koala', 'lagoon', 'lake', 'lemon',
  'lilac', 'lime', 'lotus', 'lunar', 'mango', 'maple', 'marble', 'meadow', 'melon', 'mint', 'mist', 'moon', 'moss',
  'nectar', 'ocean', 'olive', 'orbit', 'orchid', 'otter', 'palm', 'panda', 'peach', 'pearl', 'pebble', 'pepper', 'pine',
  'plum', 'pond', 'poppy', 'prairie', 'quartz', 'rain', 'raven', 'reef', 'ridge', 'river', 'robin', 'rose', 'ruby',
  'sage', 'sand', 'shell', 'sierra', 'silver', 'sky', 'snow', 'solar', 'spark', 'spice', 'spruce', 'star', 'stone',
  'storm', 'sugar', 'summit', 'sun', 'swan', 'tango', 'tiger', 'topaz', 'tulip', 'velvet', 'violet', 'wave', 'willow',
  'wind', 'winter', 'wren', 'zephyr',
];

function randomIndex(n: number): number {
  const values = new Uint32Array(1);
  crypto.getRandomValues(values);
  return values[0] % n;
}

/** A temporary password: two words and two digits, easy to read out ("coral-panda-27"). */
export function makePassword(): string {
  const first = WORDS[randomIndex(WORDS.length)];
  let second = WORDS[randomIndex(WORDS.length)];
  while (second === first) second = WORDS[randomIndex(WORDS.length)];
  return `${first}-${second}-${String(10 + randomIndex(90))}`;
}

/** A username from a name: "Mia Santos" → "mia.santos"; a number added when it's taken ("mia.santos2"). */
export function usernameFrom(name: string, taken: Set<string>): string {
  let base = fold(name)
    .replace(/[^a-z0-9]+/g, '.')
    .replace(/^\.+|\.+$/g, '')
    .slice(0, 28)
    .replace(/\.+$/, '');
  if (!base) return '';
  while (base.length < 3) base += '1';
  let candidate = base;
  for (let n = 2; taken.has(candidate) && n < 1000; n++) candidate = `${base}${n}`;
  return candidate;
}

/** What's wrong with a username, in words (the website checks the same). */
export function usernameProblem(username: string, taken: Set<string>, own?: string): string | null {
  const value = username.trim();
  if (!value) return 'Type a username.';
  if (!USERNAME_RULE.test(value)) return USERNAME_WORDS;
  if (value.toLowerCase() !== own?.toLowerCase() && taken.has(value.toLowerCase())) return `Someone already has the username “${value}”.`;
  return null;
}

/** The sign-in to hand over, as one text (Copy both). */
function credentialsText(username: string, password: string): string {
  return `Your ChatterOps sign-in\nUsername: ${username}\nTemporary password: ${password}\n(You’ll choose your own password when you sign in.)`;
}

async function copyText(text: string, what: string): Promise<void> {
  try {
    await bridge().copy(text);
    toast.success(`${what} copied`);
  } catch {
    toast.error('Couldn’t copy', 'Select the text and copy it yourself.');
  }
}

// ---- Rows ------------------------------------------------------------------------------------------------------

/** Clocked in / Not clocked in / Switched off. */
export function AccountStatus({ user }: { user: UserView }) {
  if (user.disabled) {
    return (
      <Badge icon={PowerOff} size="md">
        Switched off
      </Badge>
    );
  }
  if (user.role !== 'chatter') {
    return (
      <span className="inline-flex items-center gap-1.5 text-[13px] text-text-2">
        <span aria-hidden className="size-2 rounded-full bg-success" /> Active
      </span>
    );
  }
  return user.clockedIn ? (
    <span className="inline-flex items-center gap-1.5 text-[13px] font-medium text-success-ink">
      <StateDot state="chatting" live /> Clocked in
    </span>
  ) : (
    <span className="inline-flex items-center gap-1.5 text-[13px] text-text-2">
      <StateDot state="out" /> Not clocked in
    </span>
  );
}

/** When the app was last heard from, and its version ("Seen 4 min ago", "v1.0.0 · Windows"). */
export function LastSeen({ user, className }: { user: UserView; className?: string }) {
  const app = [user.appVersion ? `v${user.appVersion}` : null, platformLabel(user.platform)].filter(Boolean).join(' · ');
  return (
    <span className={clsx('min-w-0 leading-tight', className)}>
      <span className="block truncate text-[13px] text-text-2">
        {user.lastSeenAt ? <TimeAgo at={user.lastSeenAt} prefix="Seen " /> : user.lastLoginAt ? 'Signed in, not seen since' : 'Never signed in'}
      </span>
      {app ? <span className="mt-0.5 block truncate text-xs text-text-3">{app}</span> : null}
    </span>
  );
}

/** A note under the username: a new account, or one given a new password. */
function PasswordNote({ user }: { user: UserView }) {
  if (!user.mustChangePassword) return null;
  return (
    <Badge tone="info" title="They choose their own password the next time they sign in.">
      {user.lastLoginAt ? 'Has a new password' : 'Hasn’t signed in yet'}
    </Badge>
  );
}

export interface AccountRowProps {
  user: UserView;
  /** Chatters: the teams for the select (and the avatar's color). */
  teams?: TeamView[];
  team?: TeamView;
  /** The signed-in admin (marked "You"). */
  me?: boolean;
  onTeam?: (user: UserView, teamId: number | null) => Promise<void>;
  menu: MenuEntry[] | null;
}

export function AccountRow({ user, teams, team, me, onTeam, menu }: AccountRowProps) {
  const [saving, setSaving] = useState(false);
  const chatter = user.role === 'chatter';
  const head = user.role === 'head';
  return (
    <li
      className={clsx(
        'grid items-center gap-x-4 gap-y-2 border-t border-border px-4 py-3 first:border-t-0',
        chatter
          ? 'grid-cols-[minmax(0,1fr)_150px_116px_32px] @min-[880px]:grid-cols-[minmax(0,1.3fr)_170px_128px_minmax(0,1fr)_32px]'
          : 'grid-cols-[minmax(0,1fr)_120px_32px] @min-[880px]:grid-cols-[minmax(0,1.3fr)_128px_minmax(0,1fr)_32px]',
        user.disabled && 'bg-surface-2/40',
      )}
    >
      <div className="flex min-w-0 items-center gap-3">
        <Avatar name={user.name} color={chatter ? team?.color : '#6366F1'} size={36} className={clsx(user.disabled && 'opacity-50 grayscale')} />
        <div className="min-w-0 leading-tight">
          <p className="flex min-w-0 items-center gap-2">
            <span className={clsx('truncate text-sm font-semibold', user.disabled ? 'text-text-2' : 'text-text')}>{user.name}</span>
            {head ? (
              <Badge tone="warning" icon={Crown}>
                Head Admin
              </Badge>
            ) : null}
            {me ? <Badge tone="primary">You</Badge> : null}
          </p>
          <p className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-text-3">
            <span className="truncate">@{user.username}</span>
            <PasswordNote user={user} />
            {/* Narrow: when it was last seen goes here. */}
            <span className="truncate @min-[880px]:hidden">
              {user.lastSeenAt ? <TimeAgo at={user.lastSeenAt} prefix="· seen " /> : user.lastLoginAt ? null : '· never signed in'}
            </span>
          </p>
        </div>
      </div>

      {chatter ? (
        <Select
          size="sm"
          aria-label={`${user.name}’s team`}
          disabled={saving || !user.editable || !onTeam}
          value={user.teamId === null ? '' : String(user.teamId)}
          options={[{ value: '', label: 'No team' }, ...(teams ?? []).map((t) => ({ value: String(t.id), label: t.name }))]}
          onChange={async (value) => {
            if (!onTeam) return;
            setSaving(true);
            await onTeam(user, value === '' ? null : Number(value));
            setSaving(false);
          }}
        />
      ) : null}

      <div className="min-w-0">{head ? <span className="text-xs text-text-3">Can’t be removed</span> : <AccountStatus user={user} />}</div>

      <LastSeen user={user} className="hidden @min-[880px]:block" />

      <div className="flex justify-end">
        {menu ? (
          <Menu
            label={`Actions for ${user.name}`}
            trigger={<IconButton icon={Ellipsis} label={`Actions for ${firstName(user.name)}`} tooltip={false} />}
            items={menu}
          />
        ) : null}
      </div>
    </li>
  );
}

// ---- Actions ---------------------------------------------------------------------------------------------------

type Dialog =
  | { kind: 'edit'; user: UserView }
  | { kind: 'password'; user: UserView }
  | { kind: 'sign-out'; user: UserView }
  | { kind: 'switch-off'; user: UserView }
  | { kind: 'delete'; user: UserView };

export interface AccountActionsOptions {
  /** The website answered with the account as it is now. */
  onChanged: (user: UserView) => void;
  onDeleted: (id: number) => void;
  /** Every username (lowercase), to check new ones against. */
  taken: Set<string>;
}

/** The account menu's entries for a user, and the dialogs they open. */
export function useAccountActions({ onChanged, onDeleted, taken }: AccountActionsOptions) {
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const close = () => setDialog(null);

  const switchOn = async (user: UserView) => {
    const result = await call<{ user: UserView }>('PATCH', `/users/${user.id}`, { disabled: false });
    if (!result.ok) {
      toast.error('Couldn’t switch it on', failText(result));
      return;
    }
    onChanged(result.data.user);
    toast.success(`${firstName(user.name)}’s account is on again`, 'They can sign in with their password.');
  };

  const switchOff = async (user: UserView): Promise<boolean> => {
    const result = await call<{ user: UserView }>('PATCH', `/users/${user.id}`, { disabled: true });
    if (!result.ok) {
      toast.error('Couldn’t switch it off', failText(result));
      return false;
    }
    onChanged(result.data.user);
    toast.success(`${firstName(user.name)}’s account is switched off`, 'They were signed out everywhere.');
    return true;
  };

  const menuFor = (user: UserView): MenuEntry[] | null => {
    if (!user.editable && !user.deletable) return null;
    const entries: MenuEntry[] = [];
    if (user.editable) {
      entries.push(
        { label: 'Edit name or username', icon: Pencil, onSelect: () => setDialog({ kind: 'edit', user }) },
        { label: 'New password', icon: KeyRound, hint: 'A temporary one for them', onSelect: () => setDialog({ kind: 'password', user }) },
        { label: 'Sign out everywhere', icon: LogOut, onSelect: () => setDialog({ kind: 'sign-out', user }) },
        { separator: true },
        user.disabled
          ? { label: 'Switch on', icon: Power, onSelect: () => void switchOn(user) }
          : { label: 'Switch off', icon: PowerOff, onSelect: () => setDialog({ kind: 'switch-off', user }) },
      );
    }
    if (user.deletable) entries.push({ label: 'Delete', icon: Trash2, danger: true, onSelect: () => setDialog({ kind: 'delete', user }) });
    return entries;
  };

  const user = dialog?.user;
  const name = user ? firstName(user.name) : '';
  const isChatter = user?.role === 'chatter';
  const dialogs = (
    <>
      {dialog?.kind === 'edit' ? <EditAccountDialog user={dialog.user} taken={taken} onClose={close} onSaved={onChanged} /> : null}
      {dialog?.kind === 'password' ? <NewPasswordDialog user={dialog.user} onClose={close} onSaved={onChanged} /> : null}
      <ConfirmDialog
        open={dialog?.kind === 'sign-out'}
        onClose={close}
        icon={LogOut}
        title={`Sign ${name} out everywhere?`}
        body={
          isChatter
            ? `ChatterOps signs out on all of ${name}’s computers; they sign in again with their password. A shift that’s running carries on, and is clocked out by itself if they don’t come back.`
            : `ChatterOps signs out on all of ${name}’s computers; they sign in again with their password.`
        }
        confirmLabel="Sign out everywhere"
        onConfirm={async () => {
          if (!user) return;
          const result = await call('POST', `/users/${user.id}/sign-out`);
          if (!result.ok) {
            toast.error('Couldn’t sign them out', failText(result));
            return false;
          }
          toast.success(`${name} is signed out everywhere`);
        }}
      />
      <ConfirmDialog
        open={dialog?.kind === 'switch-off'}
        onClose={close}
        tone="danger"
        icon={PowerOff}
        title={`Switch off ${name}’s account?`}
        body={
          isChatter
            ? `${name} is signed out everywhere and clocked out (if clocked in), and can’t sign in until the account is switched back on. Their shifts and screenshots stay.`
            : `${name} is signed out everywhere and can’t sign in until the account is switched back on.`
        }
        confirmLabel="Switch off"
        onConfirm={async () => {
          if (!user) return;
          return (await switchOff(user)) ? undefined : false;
        }}
      />
      <ConfirmDialog
        open={dialog?.kind === 'delete'}
        onClose={close}
        tone="danger"
        icon={Trash2}
        title={`Delete ${name}’s account?`}
        body={
          isChatter ? (
            <>
              This deletes the account <span className="font-medium text-text">with all of its shifts, activity, screenshots and violations</span>. It can’t be
              undone. To keep their history, switch the account off instead.
            </>
          ) : (
            `This deletes ${name}’s admin account. It can’t be undone. To keep it for later, switch it off instead.`
          )
        }
        confirmLabel="Delete account"
        extra={
          user && !user.disabled && user.editable
            ? {
                label: 'Switch off',
                onClick: async () => ((await switchOff(user)) ? undefined : false),
              }
            : undefined
        }
        onConfirm={async () => {
          if (!user) return;
          const result = await call('DELETE', `/users/${user.id}`);
          if (!result.ok) {
            toast.error('Couldn’t delete it', failText(result));
            return false;
          }
          onDeleted(user.id);
          toast.success(`${user.name}’s account was deleted`);
        }}
      />
    </>
  );

  return { menuFor, dialogs };
}

/** A temporary password shown big, with Copy and New one. */
function PasswordBox({ password, onNew, label = 'Temporary password' }: { password: string; onNew?: () => void; label?: string }) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <span id={id} className="text-[13px] font-medium text-text">
        {label}
      </span>
      <div className="flex items-center gap-2 rounded-control border border-border bg-surface-2/70 py-1 pr-1 pl-3" aria-labelledby={id}>
        <code className="min-w-0 flex-1 truncate font-mono text-[15px] font-semibold tracking-wide text-text select-all">{password}</code>
        <Button size="sm" variant="ghost" icon={Copy} onClick={() => void copyText(password, 'Password')}>
          Copy
        </Button>
        {onNew ? (
          <Button size="sm" variant="ghost" icon={RefreshCw} onClick={onNew}>
            New one
          </Button>
        ) : null}
      </div>
    </div>
  );
}

/** "Give these to Mia": the username and password to hand over, with Copy both. */
function Credentials({ user, password, intro }: { user: UserView; password: string; intro: ReactNode }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-start gap-3">
        <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-success/12 text-success-ink">
          <UserRoundCheck size={19} aria-hidden />
        </span>
        <div className="min-w-0 pt-0.5">
          <p className="text-[15px] font-semibold text-text">{`Give these to ${firstName(user.name)}`}</p>
          <p className="mt-0.5 text-[13px] leading-relaxed text-text-2">{intro}</p>
        </div>
      </div>
      <dl className="divide-y divide-border overflow-hidden rounded-xl border border-border">
        {[
          ['Username', user.username],
          ['Password', password],
        ].map(([label, value]) => (
          <div key={label} className="flex items-center gap-3 bg-surface-2/50 py-2 pr-2 pl-4">
            <dt className="w-20 shrink-0 text-[13px] text-text-2">{label}</dt>
            <dd className="min-w-0 flex-1 truncate font-mono text-[15px] font-semibold text-text select-all">{value}</dd>
            <IconButton icon={Copy} size="sm" label={`Copy the ${label.toLowerCase()}`} onClick={() => void copyText(value, label)} />
          </div>
        ))}
      </dl>
      <Button
        variant="primary"
        icon={copied ? Check : Copy}
        onClick={async () => {
          await copyText(credentialsText(user.username, password), 'Username and password');
          setCopied(true);
        }}
      >
        {copied ? 'Copied both' : 'Copy both'}
      </Button>
      <p className="text-xs leading-relaxed text-text-3">This password isn’t shown again. If it’s lost, give them a new one from the account’s menu.</p>
    </div>
  );
}

// ---- Add -------------------------------------------------------------------------------------------------------

export interface AddAccountDialogProps {
  role: 'chatter' | 'admin';
  open: boolean;
  onClose: () => void;
  teams: TeamView[];
  taken: Set<string>;
  /** Pick this team at first (adding from a team's page). */
  teamId?: number | null;
  onCreated: (user: UserView) => void;
}

/** Add chatter / Add admin: name, username (from the name), team, a temporary password; then the sign-in to hand over. */
export function AddAccountDialog(props: AddAccountDialogProps) {
  if (!props.open) return null;
  return <AddAccountPanel {...props} />;
}

function AddAccountPanel({ role, onClose, teams, taken, teamId: startTeam = null, onCreated }: AddAccountDialogProps) {
  const [name, setName] = useState('');
  const [username, setUsername] = useState('');
  const [usernameTouched, setUsernameTouched] = useState(false);
  const [teamId, setTeamId] = useState<number | null>(startTeam);
  const [password, setPassword] = useState(makePassword);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<{ name?: string; username?: string; form?: string }>({});
  const [created, setCreated] = useState<UserView | null>(null);
  const [formKey, setFormKey] = useState(0);
  const nameRef = useRef<HTMLInputElement>(null);
  const what = role === 'chatter' ? 'chatter' : 'admin';

  // The username follows the name until it's typed by hand.
  const suggested = useMemo(() => usernameFrom(name, taken), [name, taken]);
  const shownUsername = usernameTouched ? username : suggested;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const cleanName = name.trim();
    const next: typeof errors = {};
    if (!cleanName) next.name = 'Type their name.';
    else if (cleanName.length > 60) next.name = 'Use at most 60 characters.';
    const problem = usernameProblem(shownUsername, taken);
    if (problem) next.username = problem;
    setErrors(next);
    if (next.name || next.username) return;
    setBusy(true);
    const result = await call<{ user: UserView }>('POST', '/users', {
      role,
      name: cleanName,
      username: shownUsername.trim(),
      password,
      ...(role === 'chatter' ? { teamId } : {}),
    });
    setBusy(false);
    if (!result.ok) {
      if (result.code === 'taken' || /username/i.test(result.error)) setErrors({ username: failText(result) });
      else setErrors({ form: failText(result) });
      return;
    }
    onCreated(result.data.user);
    setCreated(result.data.user);
  };

  const another = () => {
    setCreated(null);
    setName('');
    setUsername('');
    setUsernameTouched(false);
    setPassword(makePassword());
    setErrors({});
    setFormKey((k) => k + 1);
  };

  useEffect(() => {
    if (!created) nameRef.current?.focus({ preventScroll: true });
  }, [created, formKey]);

  if (created) {
    return (
      <Modal
        open
        onClose={onClose}
        size="sm"
        title={`${created.name} can sign in now`}
        footer={
          <>
            <Button variant="ghost" icon={UserRoundPlus} onClick={another}>
              Add another
            </Button>
            <Button onClick={onClose}>Done</Button>
          </>
        }
      >
        <Credentials
          user={created}
          password={password}
          intro={`They sign in to ChatterOps on their computer with these, then choose their own password.`}
        />
      </Modal>
    );
  }

  return (
    <Modal
      open
      onClose={onClose}
      size="sm"
      closeOnBackdrop={!name && !usernameTouched}
      title={role === 'chatter' ? 'Add a chatter' : 'Add an admin'}
      description={
        role === 'chatter'
          ? 'They sign in to ChatterOps with these and clock in from their computer.'
          : 'Admins see the screens, review violations, and manage chatters and teams.'
      }
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form={`add-${what}`} variant="primary" icon={UserRoundPlus} loading={busy}>
            {role === 'chatter' ? 'Add chatter' : 'Add admin'}
          </Button>
        </>
      }
    >
      <form id={`add-${what}`} key={formKey} onSubmit={submit} noValidate className="flex flex-col gap-4">
        <Input
          ref={nameRef}
          label="Name"
          placeholder={role === 'chatter' ? 'e.g. Mia Santos' : 'e.g. Lena Park'}
          value={name}
          maxLength={60}
          error={errors.name}
          autoComplete="off"
          data-autofocus
          onChange={(e) => {
            setName(e.target.value);
            if (errors.name) setErrors((x) => ({ ...x, name: undefined }));
          }}
        />
        <Input
          label="Username"
          hint={USERNAME_WORDS.replace('A username is', 'They sign in with it:')}
          value={shownUsername}
          maxLength={32}
          error={errors.username}
          autoComplete="off"
          spellCheck={false}
          onChange={(e) => {
            setUsernameTouched(true);
            setUsername(e.target.value.replace(/\s+/g, ''));
            if (errors.username) setErrors((x) => ({ ...x, username: undefined }));
          }}
        />
        {role === 'chatter' ? (
          <Select
            label="Team"
            hint={teams.length ? undefined : 'No teams yet: make them on Teams, then pick one here.'}
            value={teamId === null ? '' : String(teamId)}
            options={[{ value: '', label: 'No team' }, ...teams.map((t) => ({ value: String(t.id), label: t.name }))]}
            onChange={(value) => setTeamId(value === '' ? null : Number(value))}
          />
        ) : null}
        <div className="flex flex-col gap-1.5">
          <PasswordBox password={password} onNew={() => setPassword(makePassword())} />
          <p className="text-xs text-text-3">Made for them. They choose their own the first time they sign in.</p>
        </div>
        {errors.form ? (
          <p role="alert" className="text-[13px] text-danger-ink">
            {errors.form}
          </p>
        ) : null}
      </form>
    </Modal>
  );
}

// ---- Edit and new password ---------------------------------------------------------------------------------------

function EditAccountDialog({ user, taken, onClose, onSaved }: { user: UserView; taken: Set<string>; onClose: () => void; onSaved: (user: UserView) => void }) {
  const [name, setName] = useState(user.name);
  const [username, setUsername] = useState(user.username);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<{ name?: string; username?: string; form?: string }>({});
  const changed = name.trim() !== user.name || username.trim() !== user.username;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const next: typeof errors = {};
    const cleanName = name.trim();
    if (!cleanName) next.name = 'Type their name.';
    else if (cleanName.length > 60) next.name = 'Use at most 60 characters.';
    const problem = usernameProblem(username, taken, user.username);
    if (problem) next.username = problem;
    setErrors(next);
    if (next.name || next.username) return;
    const body: { name?: string; username?: string } = {};
    if (cleanName !== user.name) body.name = cleanName;
    if (username.trim() !== user.username) body.username = username.trim();
    setBusy(true);
    const result = await call<{ user: UserView }>('PATCH', `/users/${user.id}`, body);
    setBusy(false);
    if (!result.ok) {
      if (result.code === 'taken' || /username/i.test(result.error)) setErrors({ username: failText(result) });
      else setErrors({ form: failText(result) });
      return;
    }
    onSaved(result.data.user);
    toast.success('Saved', body.username ? `${firstName(cleanName)} signs in as ${body.username} from now on.` : undefined);
    onClose();
  };

  return (
    <Modal
      open
      onClose={onClose}
      size="sm"
      closeOnBackdrop={!changed}
      title={`Edit ${firstName(user.name)}’s account`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="edit-account" variant="primary" loading={busy} disabled={!changed}>
            Save
          </Button>
        </>
      }
    >
      <form id="edit-account" onSubmit={submit} noValidate className="flex flex-col gap-4">
        <Input label="Name" value={name} maxLength={60} error={errors.name} autoComplete="off" onChange={(e) => setName(e.target.value)} data-autofocus />
        <Input
          label="Username"
          hint={username.trim() !== user.username ? 'They sign in with the new one from now on. Tell them.' : 'What they sign in with.'}
          value={username}
          maxLength={32}
          spellCheck={false}
          autoComplete="off"
          error={errors.username}
          onChange={(e) => setUsername(e.target.value.replace(/\s+/g, ''))}
        />
        {errors.form ? (
          <p role="alert" className="text-[13px] text-danger-ink">
            {errors.form}
          </p>
        ) : null}
      </form>
    </Modal>
  );
}

function NewPasswordDialog({ user, onClose, onSaved }: { user: UserView; onClose: () => void; onSaved: (user: UserView) => void }) {
  const [password, setPassword] = useState(makePassword);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<UserView | null>(null);
  const name = firstName(user.name);

  const give = async () => {
    setBusy(true);
    setError(null);
    const result = await call<{ user: UserView }>('POST', `/users/${user.id}/password`, { password });
    setBusy(false);
    if (!result.ok) {
      setError(failText(result));
      return;
    }
    onSaved(result.data.user);
    setDone(result.data.user);
  };

  if (done) {
    return (
      <Modal open onClose={onClose} size="sm" title={`A new password for ${name}`} footer={<Button onClick={onClose}>Done</Button>}>
        <Credentials user={done} password={password} intro={`${name} was signed out everywhere, signs in with these, then chooses their own password.`} />
      </Modal>
    );
  }

  return (
    <Modal
      open
      onClose={onClose}
      size="sm"
      title={`Give ${name} a new password?`}
      description={`For when they forgot theirs. ${name} is signed out on every computer and chooses their own password the next time they sign in.`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" icon={KeyRound} loading={busy} onClick={() => void give()}>
            Give this password
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <PasswordBox password={password} onNew={() => setPassword(makePassword())} />
        {error ? (
          <p role="alert" className="text-[13px] text-danger-ink">
            {error}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}
