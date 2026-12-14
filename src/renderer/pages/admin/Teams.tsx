/*
  Teams (docs/DESIGN.md "Teams"): a card per team with its color, members, how many are clocked in, and its coverage
  alert (nobody clocked in for `coverMinutes` during its hours); a red note while that's happening. Add / edit a team
  (name, color, coverage, hours), pick its members, delete it.
*/
import clsx from 'clsx';
import { Bell, BellOff, Check, Ellipsis, Layers, Moon, Pencil, Plus, Trash2, Users, UserRoundPlus } from 'lucide-react';
import { useId, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import type { TeamView, UserView } from '../../../shared/api';
import { TEAM_COLORS } from '../../../shared/constants';
import {
  Avatar,
  Button,
  ConfirmDialog,
  EmptyState,
  Field,
  IconButton,
  Input,
  Menu,
  MinutesSince,
  Modal,
  Page,
  PageError,
  PageHeader,
  Segmented,
  Skeleton,
  Toggle,
  controlClass,
  inkOn,
  toast,
} from '../../components';
import { call, failText } from '../../lib/api';
import { clock, count, hhmmLabel } from '../../lib/format';
import { useStore } from '../../lib/store';
import { fold, RefreshProblem, SearchBox, SectionTitle, useDirectory } from './parts';
import type { PageProps } from './routes';

const COLOR_NAMES: Record<string, string> = {
  '#6366F1': 'Indigo',
  '#8B5CF6': 'Violet',
  '#EC4899': 'Pink',
  '#F43F5E': 'Rose',
  '#F97316': 'Orange',
  '#EAB308': 'Yellow',
  '#22C55E': 'Green',
  '#14B8A6': 'Teal',
  '#0EA5E9': 'Sky blue',
  '#64748B': 'Slate',
};

/** "All day", "8:00 AM – 4:00 PM", "10:00 PM – 6:00 AM (overnight)". */
export function hoursText(from: string | null, to: string | null): string {
  if (!from || !to) return 'All day';
  return `${hhmmLabel(from)} – ${hhmmLabel(to)}${from > to ? ' (overnight)' : ''}`;
}

export function Teams(_: PageProps) {
  const { data, error, loading, refreshing, refetch, setData, teams, chatters } = useDirectory({ poll: 30_000 });
  const coverMinutes = useStore((s) => s.session?.settings?.coverMinutes ?? 15);
  const [editing, setEditing] = useState<TeamView | 'new' | null>(null);
  const [picking, setPicking] = useState<TeamView | null>(null);
  const [deleting, setDeleting] = useState<TeamView | null>(null);

  const active = useMemo(() => chatters.filter((c) => !c.disabled), [chatters]);
  const membersOf = (team: TeamView) => active.filter((c) => c.teamId === team.id);
  const withoutTeam = active.filter((c) => c.teamId === null);
  const sorted = useMemo(() => [...teams].sort((a, b) => a.name.localeCompare(b.name)), [teams]);

  const saved = (team: TeamView) => {
    setData((d) => (d ? { ...d, teams: d.teams.some((t) => t.id === team.id) ? d.teams.map((t) => (t.id === team.id ? team : t)) : [...d.teams, team] } : d));
    void refetch();
  };

  return (
    <Page>
      <PageHeader
        title="Teams"
        subtitle="Groups of chatters, and an alert when nobody of a team is clocked in during its hours."
        refreshing={refreshing}
        actions={
          <Button variant="primary" icon={Plus} onClick={() => setEditing('new')} disabled={!data}>
            Add a team
          </Button>
        }
      />

      {error && !data ? <PageError title="Teams couldn’t be loaded" error={error.error} onRetry={refetch} /> : null}
      {error && data ? <RefreshProblem error={error.error} /> : null}
      {loading ? <TeamsSkeleton /> : null}

      {data && teams.length === 0 ? (
        <div className="card">
          <EmptyState
            icon={Layers}
            title="No teams yet"
            body="Teams group chatters (by shift or by model), and can alert you when nobody of a team is clocked in."
            action={
              <Button variant="primary" icon={Plus} onClick={() => setEditing('new')}>
                Add a team
              </Button>
            }
          />
        </div>
      ) : null}

      {data && teams.length ? (
        <section aria-label="Teams" className="grid grid-cols-1 gap-4 @min-[700px]:grid-cols-2 @min-[1000px]:grid-cols-3">
          {sorted.map((team) => (
            <TeamCard
              key={team.id}
              team={team}
              members={membersOf(team)}
              coverMinutes={coverMinutes}
              onEdit={() => setEditing(team)}
              onMembers={() => setPicking(team)}
              onDelete={() => setDeleting(team)}
            />
          ))}
        </section>
      ) : null}

      {data && teams.length && withoutTeam.length ? (
        <section aria-label="Not in a team" className="mt-8">
          <SectionTitle title="Not in a team" count={withoutTeam.length} aside={<span className="text-xs text-text-3">Add them with a team’s Members button.</span>} />
          <ul className="card flex flex-wrap gap-2 p-3">
            {withoutTeam.map((c) => (
              <li key={c.id} className="inline-flex h-9 items-center gap-2 rounded-full bg-surface-2 pr-3.5 pl-1 text-[13px] font-medium text-text ring-1 ring-border/70 ring-inset">
                <Avatar name={c.name} size={28} />
                {c.name}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {editing ? (
        <TeamDialog team={editing === 'new' ? null : editing} teams={teams} coverMinutes={coverMinutes} onClose={() => setEditing(null)} onSaved={saved} />
      ) : null}
      {picking ? (
        <MembersDialog
          team={picking}
          chatters={chatters}
          teams={teams}
          onClose={() => setPicking(null)}
          onSaved={(users) => {
            setData((d) => (d ? { ...d, users: d.users.map((u) => users.find((x) => x.id === u.id) ?? u) } : d));
            void refetch();
          }}
        />
      ) : null}
      <ConfirmDialog
        open={deleting !== null}
        onClose={() => setDeleting(null)}
        tone="danger"
        icon={Trash2}
        title={`Delete ${deleting?.name ?? 'this team'}?`}
        body={
          deleting && deleting.members
            ? `Its ${count(deleting.members, 'chatter')} ${deleting.members === 1 ? 'is' : 'are'} left without a team and keep working as usual. Their shifts and violations stay.`
            : 'Nobody is in it. Shifts and violations stay as they are.'
        }
        confirmLabel="Delete team"
        onConfirm={async () => {
          if (!deleting) return;
          const result = await call('DELETE', `/teams/${deleting.id}`);
          if (!result.ok) {
            toast.error('Couldn’t delete the team', failText(result));
            return false;
          }
          toast.success(`${deleting.name} was deleted`);
          setData((d) => (d ? { ...d, teams: d.teams.filter((t) => t.id !== deleting.id), users: d.users.map((u) => (u.teamId === deleting.id ? { ...u, teamId: null, teamName: null } : u)) } : d));
          void refetch();
        }}
      />
    </Page>
  );
}

/** The team's color as a square with a people icon. */
function TeamMark({ color, size = 40 }: { color: string; size?: number }) {
  return (
    <span aria-hidden className="inline-flex shrink-0 items-center justify-center rounded-xl" style={{ width: size, height: size, background: color, color: inkOn(color) }}>
      <Users size={Math.round(size * 0.45)} />
    </span>
  );
}

function TeamCard({
  team,
  members,
  coverMinutes,
  onEdit,
  onMembers,
  onDelete,
}: {
  team: TeamView;
  members: UserView[];
  coverMinutes: number;
  onEdit: () => void;
  onMembers: () => void;
  onDelete: () => void;
}) {
  const shown = [...members].sort((a, b) => Number(b.clockedIn) - Number(a.clockedIn) || a.name.localeCompare(b.name));
  const max = 6;
  const rest = shown.length - max;
  return (
    <article aria-label={team.name} className={clsx('card flex min-w-0 flex-col p-5', team.gapSince && 'ring-1 ring-danger/35')}>
      <div className="flex items-start gap-3">
        <TeamMark color={team.color} />
        <div className="min-w-0 flex-1 leading-tight">
          <h2 className="truncate text-[15px] font-semibold tracking-tight text-text">{team.name}</h2>
          <p className="mt-1 flex items-center gap-1.5 text-[13px] text-text-2">
            {team.members ? (
              <>
                <span aria-hidden className={clsx('size-2 rounded-full', team.clockedIn ? 'bg-success' : 'bg-text-3/50')} />
                {team.clockedIn} of {team.members} clocked in
              </>
            ) : (
              'Nobody in it yet'
            )}
          </p>
        </div>
        <Menu
          label={`Actions for ${team.name}`}
          trigger={<IconButton icon={Ellipsis} label={`Actions for ${team.name}`} tooltip={false} className="-mt-1 -mr-2" />}
          items={[
            { label: 'Edit', icon: Pencil, onSelect: onEdit },
            { label: 'Members', icon: Users, onSelect: onMembers },
            { separator: true },
            { label: 'Delete team', icon: Trash2, danger: true, onSelect: onDelete },
          ]}
        />
      </div>

      <div className="mt-4 min-h-9">
        {shown.length ? (
          <button
            type="button"
            onClick={onMembers}
            className="flex items-center gap-1.5 rounded-full"
            aria-label={`Members: ${shown.map((m) => `${m.name}${m.clockedIn ? ' (clocked in)' : ''}`).join(', ')}`}
          >
            {shown.slice(0, max).map((m) => (
              <span key={m.id} className="relative" title={`${m.name}${m.clockedIn ? ' · clocked in' : ''}`}>
                <Avatar name={m.name} color={team.color} size={32} />
                {m.clockedIn ? <span aria-hidden className="absolute -right-px -bottom-px size-2.5 rounded-full bg-success ring-2 ring-surface" /> : null}
              </span>
            ))}
            {rest > 0 ? (
              <span className="inline-flex size-8 items-center justify-center rounded-full bg-surface-2 text-xs font-semibold text-text-2">+{rest}</span>
            ) : null}
          </button>
        ) : (
          <button
            type="button"
            onClick={onMembers}
            className="inline-flex h-8 items-center gap-1.5 rounded-full border border-dashed border-border-strong px-3 text-[13px] text-text-2 transition-colors hover:border-primary/60 hover:text-primary-ink"
          >
            <Plus size={14} aria-hidden />
            Add chatters
          </button>
        )}
      </div>

      <div className="mt-4 flex items-start gap-2 text-[13px] leading-snug">
        {team.coverage ? <Bell size={15} aria-hidden className="mt-px shrink-0 text-text-3" /> : <BellOff size={15} aria-hidden className="mt-px shrink-0 text-text-3" />}
        {team.coverage ? (
          <p className="min-w-0 text-text-2">
            Alert when nobody’s clocked in
            <span className="mt-0.5 flex flex-wrap gap-x-1.5">
              <span className="font-medium whitespace-nowrap text-text">{hoursText(team.coverFrom, team.coverTo)}</span>
              <span className="whitespace-nowrap text-text-3">· for {coverMinutes} min</span>
            </span>
          </p>
        ) : (
          <p className="text-text-3">No alert when nobody’s clocked in</p>
        )}
      </div>

      {team.gapSince ? (
        <p role="status" className="mt-3 rounded-lg bg-danger/9 px-3 py-2 text-[13px] leading-snug text-danger-ink">
          Nobody has been clocked in since{' '}
          <span className="whitespace-nowrap">
            {clock(team.gapSince)} (<MinutesSince at={team.gapSince} />
            ).
          </span>
        </p>
      ) : null}

      <div className="mt-auto flex flex-wrap gap-2 pt-5">
        <Button size="sm" icon={UserRoundPlus} onClick={onMembers}>
          Members
        </Button>
        <Button size="sm" variant="ghost" icon={Pencil} onClick={onEdit}>
          Edit
        </Button>
      </div>
    </article>
  );
}

// ---- Add / edit ------------------------------------------------------------------------------------------------

function TeamDialog({
  team,
  teams,
  coverMinutes,
  onClose,
  onSaved,
}: {
  team: TeamView | null;
  teams: TeamView[];
  coverMinutes: number;
  onClose: () => void;
  onSaved: (team: TeamView) => void;
}) {
  const firstFree = TEAM_COLORS.find((c) => !teams.some((t) => t.color.toUpperCase() === c)) ?? TEAM_COLORS[0];
  const [name, setName] = useState(team?.name ?? '');
  const [color, setColor] = useState(team?.color.toUpperCase() ?? firstFree);
  const [coverage, setCoverage] = useState(team?.coverage ?? true);
  const [allDay, setAllDay] = useState(!team?.coverFrom);
  const [from, setFrom] = useState(team?.coverFrom ?? '08:00');
  const [to, setTo] = useState(team?.coverTo ?? '16:00');
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<{ name?: string; hours?: string; form?: string }>({});
  const fromId = useId();
  const toId = useId();

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const cleanName = name.trim();
    const next: typeof errors = {};
    if (!cleanName) next.name = 'Type the team’s name.';
    else if (cleanName.length > 40) next.name = 'Use at most 40 characters.';
    else if (teams.some((t) => t.id !== team?.id && t.name.toLowerCase() === cleanName.toLowerCase())) next.name = `There’s already a team called “${cleanName}”.`;
    if (coverage && !allDay) {
      if (!from || !to) next.hours = 'Set both times, or pick All day.';
      else if (from === to) next.hours = 'The start and end can’t be the same: pick All day instead.';
    }
    setErrors(next);
    if (next.name || next.hours) return;
    const body = {
      name: cleanName,
      color,
      coverage,
      coverFrom: coverage && !allDay ? from : null,
      coverTo: coverage && !allDay ? to : null,
    };
    // Coverage off: keep the hours it had (they come back when it's switched on again).
    if (!coverage && team) {
      body.coverFrom = team.coverFrom;
      body.coverTo = team.coverTo;
    }
    setBusy(true);
    const result = team ? await call<{ team: TeamView }>('PATCH', `/teams/${team.id}`, body) : await call<{ team: TeamView }>('POST', '/teams', body);
    setBusy(false);
    if (!result.ok) {
      if (result.code === 'taken') setErrors({ name: failText(result) });
      else setErrors({ form: failText(result) });
      return;
    }
    onSaved(result.data.team);
    toast.success(team ? `${result.data.team.name} is saved` : `${result.data.team.name} is ready`, team ? undefined : 'Add its chatters with its Members button.');
    onClose();
  };

  const overnight = coverage && !allDay && from && to && from > to;
  const changed =
    !team ||
    name.trim() !== team.name ||
    color !== team.color.toUpperCase() ||
    coverage !== team.coverage ||
    (coverage && (allDay ? Boolean(team.coverFrom) : from !== team.coverFrom || to !== team.coverTo));

  return (
    <Modal
      open
      onClose={onClose}
      size="md"
      closeOnBackdrop={!team ? !name : !changed}
      title={team ? `Edit ${team.name}` : 'Add a team'}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="team-form" variant="primary" loading={busy} disabled={!changed}>
            {team ? 'Save' : 'Add team'}
          </Button>
        </>
      }
    >
      <form id="team-form" onSubmit={submit} noValidate className="flex flex-col gap-5">
        <Input
          label="Name"
          placeholder="e.g. Night team"
          value={name}
          maxLength={40}
          error={errors.name}
          autoComplete="off"
          data-autofocus
          onChange={(e) => setName(e.target.value)}
        />
        <Field label="Color">
          <ColorPicker value={color} onChange={setColor} />
        </Field>

        <div className="flex flex-col gap-3 rounded-xl border border-border p-4">
          <Toggle
            label="Alert when nobody’s clocked in"
            description={`If nobody of this team is clocked in for ${coverMinutes} minutes during its hours, every admin gets an alert.`}
            checked={coverage}
            onChange={setCoverage}
          />
          {coverage ? (
            <div className="flex flex-col gap-3 border-t border-border pt-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span className="text-[13px] font-medium text-text">Its hours (Philippine time)</span>
                <Segmented
                  ariaLabel="Its hours"
                  size="sm"
                  value={allDay ? 'all' : 'set'}
                  onChange={(v) => setAllDay(v === 'all')}
                  options={[
                    { value: 'all', label: 'All day' },
                    { value: 'set', label: 'Set hours' },
                  ]}
                />
              </div>
              {allDay ? null : (
                <>
                  <div className="flex flex-wrap items-end gap-3">
                    <Field label="From" htmlFor={fromId} className="w-40">
                      <input id={fromId} type="time" required value={from} onChange={(e) => setFrom(e.target.value)} className={clsx(controlClass, 'h-9 px-3 text-sm')} />
                    </Field>
                    <Field label="To" htmlFor={toId} className="w-40">
                      <input id={toId} type="time" required value={to} onChange={(e) => setTo(e.target.value)} className={clsx(controlClass, 'h-9 px-3 text-sm')} />
                    </Field>
                  </div>
                  {errors.hours ? (
                    <p role="alert" className="text-xs text-danger-ink">
                      {errors.hours}
                    </p>
                  ) : (
                    <p className="flex items-center gap-1.5 text-xs text-text-3">
                      {overnight ? <Moon size={13} aria-hidden /> : null}
                      {overnight
                        ? `Overnight: from ${hhmmLabel(from)} to ${hhmmLabel(to)} the next morning.`
                        : 'A start later than the end runs overnight (e.g. 10:00 PM to 6:00 AM).'}
                    </p>
                  )}
                </>
              )}
            </div>
          ) : null}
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

/** The team colors as round swatches; arrow keys move the choice. */
function ColorPicker({ value, onChange }: { value: string; onChange: (color: string) => void }) {
  const colors: string[] = TEAM_COLORS.includes(value as (typeof TEAM_COLORS)[number]) ? [...TEAM_COLORS] : [...TEAM_COLORS, value];
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const onKeyDown = (e: KeyboardEvent) => {
    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = (colors.indexOf(value) + step + colors.length) % colors.length;
    onChange(colors[next]);
    refs.current[next]?.focus();
  };
  return (
    <div role="radiogroup" aria-label="Color" onKeyDown={onKeyDown} className="flex flex-wrap gap-2.5">
      {colors.map((c, i) => {
        const selected = c === value;
        return (
          <button
            key={c}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="radio"
            aria-checked={selected}
            aria-label={COLOR_NAMES[c] ?? c}
            title={COLOR_NAMES[c] ?? c}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(c)}
            className={clsx(
              'inline-flex size-8 items-center justify-center rounded-full transition-[box-shadow,transform] hover:scale-105',
              selected ? 'shadow-[0_0_0_2px_var(--surface),0_0_0_4px_var(--text-2)]' : '',
            )}
            style={{ background: c, color: inkOn(c) }}
          >
            {selected ? <Check size={16} strokeWidth={3} aria-hidden /> : null}
          </button>
        );
      })}
    </div>
  );
}

// ---- Members ---------------------------------------------------------------------------------------------------

function MembersDialog({
  team,
  chatters,
  teams,
  onClose,
  onSaved,
}: {
  team: TeamView;
  chatters: UserView[];
  teams: TeamView[];
  onClose: () => void;
  onSaved: (users: UserView[]) => void;
}) {
  const before = useMemo(() => new Set(chatters.filter((c) => c.teamId === team.id).map((c) => c.id)), [chatters, team.id]);
  const [checked, setChecked] = useState<Set<number>>(() => new Set(before));
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState<{ done: number; of: number } | null>(null);
  const teamName = (id: number | null) => teams.find((t) => t.id === id)?.name ?? null;

  // This team's chatters first, then the others; switched-off ones last.
  const list = useMemo(
    () =>
      [...chatters].sort(
        (a, b) => Number(a.disabled) - Number(b.disabled) || Number(b.teamId === team.id) - Number(a.teamId === team.id) || a.name.localeCompare(b.name),
      ),
    [chatters, team.id],
  );
  const words = fold(search.trim());
  const shown = words ? list.filter((c) => fold(c.name).includes(words) || c.username.toLowerCase().includes(words)) : list;

  const added = [...checked].filter((id) => !before.has(id));
  const removed = [...before].filter((id) => !checked.has(id));
  const changes = added.length + removed.length;

  const toggle = (id: number) =>
    setChecked((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const save = async () => {
    const work = [...added.map((id) => ({ id, teamId: team.id as number | null })), ...removed.map((id) => ({ id, teamId: null }))];
    setBusy({ done: 0, of: work.length });
    const saved: UserView[] = [];
    const failed: string[] = [];
    let firstProblem = '';
    for (const item of work) {
      const result = await call<{ user: UserView }>('PATCH', `/users/${item.id}`, { teamId: item.teamId });
      if (result.ok) saved.push(result.data.user);
      else {
        failed.push(chatters.find((c) => c.id === item.id)?.name ?? `#${item.id}`);
        firstProblem ||= failText(result);
      }
      setBusy((b) => (b ? { ...b, done: b.done + 1 } : b));
    }
    setBusy(null);
    if (saved.length) onSaved(saved);
    if (failed.length) {
      toast.error(`${count(failed.length, 'chatter')} couldn’t be moved`, `${failed.join(', ')}: ${firstProblem}`);
      return;
    }
    const parts = [added.length ? `${added.length} added` : '', removed.length ? `${removed.length} taken out` : ''].filter(Boolean).join(', ');
    toast.success(`${team.name}: ${parts}`);
    onClose();
  };

  return (
    <Modal
      open
      onClose={() => !busy && onClose()}
      size="md"
      closeOnBackdrop={changes === 0}
      title={`${team.name}: members`}
      description="Tick the chatters in this team. A chatter is in one team at a time: ticking someone from another team moves them here."
      footer={
        <>
          <p className="mr-auto text-[13px] text-text-2" role="status">
            {changes ? [added.length ? `${added.length} to add` : '', removed.length ? `${removed.length} to take out` : ''].filter(Boolean).join(' · ') : `${checked.size} in the team`}
          </p>
          <Button variant="ghost" onClick={onClose} disabled={busy !== null}>
            Cancel
          </Button>
          <Button variant="primary" onClick={() => void save()} disabled={!changes} loading={busy !== null}>
            {busy ? `Saving ${busy.done + 1} of ${busy.of}` : 'Save'}
          </Button>
        </>
      }
    >
      {chatters.length > 8 ? <SearchBox value={search} onChange={setSearch} label="Search chatters" placeholder="Search by name" className="mb-3 w-full" /> : null}
      {chatters.length === 0 ? (
        <p className="py-6 text-center text-[13px] text-text-2">No chatters yet: add them on the Chatters page first.</p>
      ) : shown.length === 0 ? (
        <p className="py-6 text-center text-[13px] text-text-2">Nobody called “{search.trim()}”.</p>
      ) : (
        <ul className="-mx-2 flex max-h-[380px] flex-col overflow-y-auto">
          {shown.map((c) => {
            const isChecked = checked.has(c.id);
            const elsewhere = c.teamId !== null && c.teamId !== team.id ? teamName(c.teamId) : null;
            return (
              <li key={c.id}>
                <label
                  className={clsx(
                    'flex cursor-pointer items-center gap-3 rounded-lg px-2 py-2 transition-colors hover:bg-surface-2',
                    isChecked && 'bg-primary-soft/45 hover:bg-primary-soft/70',
                  )}
                >
                  <input type="checkbox" checked={isChecked} onChange={() => toggle(c.id)} className="size-4 shrink-0 accent-[var(--primary-strong)]" />
                  <Avatar name={c.name} color={isChecked ? team.color : (teams.find((t) => t.id === c.teamId)?.color ?? null)} size={30} />
                  <span className="min-w-0 flex-1 leading-tight">
                    <span className={clsx('block truncate text-[13px] font-medium', c.disabled ? 'text-text-2' : 'text-text')}>{c.name}</span>
                    <span className="block truncate text-xs text-text-3">
                      @{c.username}
                      {c.disabled ? ' · switched off' : ''}
                    </span>
                  </span>
                  <span className="shrink-0 text-right text-xs">
                    {isChecked && elsewhere ? (
                      <span className="font-medium text-primary-ink">Moves from {elsewhere}</span>
                    ) : !isChecked && before.has(c.id) ? (
                      <span className="font-medium text-warning-ink">Taken out</span>
                    ) : elsewhere ? (
                      <span className="text-text-3">In {elsewhere}</span>
                    ) : c.teamId === null && !isChecked ? (
                      <span className="text-text-3">No team</span>
                    ) : null}
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
      )}
    </Modal>
  );
}

function TeamsSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading" className="grid grid-cols-1 gap-4 @min-[700px]:grid-cols-2 @min-[1000px]:grid-cols-3">
      {[0, 1, 2].map((i) => (
        <div key={i} className="card flex flex-col gap-4 p-5">
          <div className="flex items-center gap-3">
            <Skeleton className="size-10" rounded="rounded-xl" />
            <div className="flex flex-1 flex-col gap-1.5">
              <Skeleton className="h-4 w-32" />
              <Skeleton className="h-3 w-24" />
            </div>
          </div>
          <div className="flex gap-1">
            {[0, 1, 2, 3].map((j) => (
              <Skeleton key={j} className="size-[34px]" rounded="rounded-full" />
            ))}
          </div>
          <Skeleton className="h-3 w-3/4" />
          <div className="flex gap-2 pt-2">
            <Skeleton className="h-8 w-24" />
            <Skeleton className="h-8 w-16" />
          </div>
        </div>
      ))}
    </div>
  );
}
