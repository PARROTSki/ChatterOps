/*
  Pieces the admin pages share: the people and teams behind filters and avatars (GET /users), team tags, notices, the
  "couldn't refresh" line, filter selects, the screenshot viewer, and a few words.
*/
import clsx from 'clsx';
import { AppWindow, CircleAlert, Globe, Info, Lock, Search, TriangleAlert, X, type LucideIcon } from 'lucide-react';
import { useCallback, useMemo, useRef, useState, type ReactNode } from 'react';
import type { ShotGroup, ShotView, TeamView, UserView } from '../../../shared/api';
import { IconButton, Input, Lightbox, Select, groupShots, toast, type SelectOption } from '../../components';
import { clock, relativeDay } from '../../lib/format';
import { useApi, type UseApiOptions } from '../../lib/hooks';

/** GET /users: every account (chatters and admins) and the teams. */
export interface Directory {
  users: UserView[];
  teams: TeamView[];
}

const NO_USERS: UserView[] = [];
const NO_TEAMS: TeamView[] = [];

/** The accounts and teams, with lookups. Shared by every page (the answer is remembered, so it shows at once). */
export function useDirectory(options: UseApiOptions = {}) {
  const state = useApi<Directory>('/users', options);
  const users = state.data?.users ?? NO_USERS;
  const teams = state.data?.teams ?? NO_TEAMS;
  const teamById = useMemo(() => new Map(teams.map((t) => [t.id, t])), [teams]);
  const chatters = useMemo(() => users.filter((u) => u.role === 'chatter').sort((a, b) => a.name.localeCompare(b.name)), [users]);
  return { ...state, users, teams, teamById, chatters };
}

/** Text compared without case or accents (searches): "José" finds "jose". */
export function fold(text: string | null | undefined): string {
  return (text ?? '')
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();
}

/** "Today, 2:10 PM – 2:40 PM". */
export function dayAndTimes(from: string, to: string | null): string {
  return `${relativeDay(from)}, ${clock(from)} – ${to ? clock(to) : 'now'}`;
}

/** A team as a colored dot and its name ("No team" when there's none). */
export function TeamTag({
  team,
  name,
  className,
}: {
  team?: Pick<TeamView, 'name' | 'color'> | null;
  /** The name when the team itself isn't known (deleted since): a gray dot. */
  name?: string | null;
  className?: string;
}) {
  const label = team?.name ?? name ?? 'No team';
  return (
    <span className={clsx('inline-flex min-w-0 items-center gap-1.5', className)}>
      <span
        aria-hidden
        className={clsx('size-2 shrink-0 rounded-full', !team && 'ring-1 ring-text-3/60 ring-inset')}
        style={{ background: team?.color ?? 'transparent' }}
      />
      <span className="truncate">{label}</span>
    </span>
  );
}

type NoticeTone = 'info' | 'warning' | 'danger' | 'neutral';

const NOTICE: Record<NoticeTone, { box: string; icon: string; Icon: LucideIcon }> = {
  info: { box: 'border-info/25 bg-info/7', icon: 'bg-info/14 text-info-ink', Icon: Info },
  warning: { box: 'border-warning/30 bg-warning/8', icon: 'bg-warning/16 text-warning-ink', Icon: TriangleAlert },
  danger: { box: 'border-danger/30 bg-danger/8', icon: 'bg-danger/15 text-danger-ink', Icon: CircleAlert },
  neutral: { box: 'border-border bg-surface-2/60', icon: 'bg-surface-3 text-text-2', Icon: Lock },
};

/** A boxed message on a page: a note, a warning, a problem. Never the only place something is decided. */
export function Notice({
  tone = 'info',
  icon,
  title,
  children,
  action,
  className,
  alert,
}: {
  tone?: NoticeTone;
  icon?: LucideIcon;
  title?: ReactNode;
  children?: ReactNode;
  action?: ReactNode;
  className?: string;
  /** Read out by screen readers when it appears (problems). */
  alert?: boolean;
}) {
  const look = NOTICE[tone];
  const Icon = icon ?? look.Icon;
  return (
    <div role={alert ? 'alert' : undefined} className={clsx('flex items-center gap-3 rounded-card border px-4 py-3', look.box, className)}>
      <span className={clsx('inline-flex size-8 shrink-0 items-center justify-center rounded-full', look.icon)}>
        <Icon size={16} aria-hidden />
      </span>
      <div className="min-w-0 flex-1 text-[13px] leading-snug text-text">
        {title ? <p className="font-semibold">{title}</p> : null}
        {children ? <div className={clsx(title && 'mt-0.5 text-text-2')}>{children}</div> : null}
      </div>
      {action ? <div className="flex shrink-0 items-center gap-2">{action}</div> : null}
    </div>
  );
}

/** Data is showing, but the latest refresh failed: say so without hiding what's there. */
export function RefreshProblem({ error, className }: { error: string; className?: string }) {
  return (
    <p role="status" className={clsx('mb-4 flex items-center gap-2 rounded-control bg-warning/10 px-3.5 py-2.5 text-[13px] text-warning-ink', className)}>
      <TriangleAlert size={15} aria-hidden className="shrink-0" />
      <span>Couldn’t refresh: {error} Showing what was there before.</span>
    </p>
  );
}

/** A team filter: All teams, each team, and "No team". Value: a team id, 'none', or null for all. */
export function TeamFilter({
  teams,
  value,
  onChange,
  className,
  withNone = false,
}: {
  teams: TeamView[];
  value: number | 'none' | null;
  onChange: (value: number | 'none' | null) => void;
  className?: string;
  withNone?: boolean;
}) {
  const options: SelectOption[] = [
    { value: '', label: 'All teams' },
    ...teams.map((t) => ({ value: String(t.id), label: t.name })),
    ...(withNone ? [{ value: 'none', label: 'No team' }] : []),
  ];
  return (
    <Select
      aria-label="Team"
      className={clsx('w-40', className)}
      options={options}
      value={value === null ? '' : String(value)}
      onChange={(v) => onChange(v === '' ? null : v === 'none' ? 'none' : Number(v))}
    />
  );
}

/** A chatter filter: All chatters, then each (the team's only, when a team is picked). */
export function ChatterFilter({
  chatters,
  value,
  onChange,
  teamId,
  className,
}: {
  chatters: UserView[];
  value: number | null;
  onChange: (value: number | null) => void;
  /** Only this team's chatters in the list (the picked one stays listed either way). */
  teamId?: number | null;
  className?: string;
}) {
  const listed = chatters.filter((c) => teamId === null || teamId === undefined || c.teamId === teamId || c.id === value);
  const options: SelectOption[] = [
    { value: '', label: 'All chatters' },
    ...listed.map((c) => ({ value: String(c.id), label: c.disabled ? `${c.name} (switched off)` : c.name })),
  ];
  // A chatter picked from a link who isn't in the directory (yet): still say who.
  if (value !== null && !listed.some((c) => c.id === value)) options.push({ value: String(value), label: 'This chatter' });
  return (
    <Select
      aria-label="Chatter"
      className={clsx('w-44', className)}
      options={options}
      value={value === null ? '' : String(value)}
      onChange={(v) => onChange(v === '' ? null : Number(v))}
    />
  );
}

/** A number from the page's params (the route), or null. */
export function paramId(value: unknown): number | null {
  const n = Number(value);
  return typeof value !== 'boolean' && value !== null && value !== '' && Number.isInteger(n) && n > 0 ? n : null;
}

/** The icon of an app or a site (a web page in a browser). */
export function appIcon(kind: 'app' | 'site'): LucideIcon {
  return kind === 'site' ? Globe : AppWindow;
}

interface Viewing {
  token: number;
  title?: string;
  groups: ShotGroup[];
  start?: number;
  loading: boolean;
}

/**
 * Screenshots big (the Lightbox): open(groups, { title, start, more }) shows what's at hand at once, and `more` can
 * fetch the rest of the set (shown when it arrives). Render `lightbox` somewhere in the page.
 */
export function useShotViewer() {
  const [viewing, setViewing] = useState<Viewing | null>(null);
  const tokens = useRef(0);

  const open = useCallback(
    async (groups: ShotGroup[], options: { title?: string; start?: number; more?: () => Promise<ShotView[] | null> } = {}) => {
      const token = ++tokens.current;
      setViewing({ token, title: options.title, groups, start: options.start, loading: Boolean(options.more) });
      if (!options.more) return;
      const shots = await options.more();
      setViewing((v) => {
        if (!v || v.token !== token) return v;
        return shots && shots.length ? { ...v, groups: groupShots(shots), loading: false } : { ...v, loading: false };
      });
      if (!shots) toast.error('Couldn’t load the other screenshots', 'Showing the ones that were already here.');
    },
    [],
  );

  const lightbox = viewing ? (
    <Lightbox
      key={viewing.token}
      groups={viewing.groups}
      startShotId={viewing.start}
      title={viewing.title}
      loading={viewing.loading}
      onClose={() => setViewing(null)}
    />
  ) : null;

  return { open, lightbox };
}

/** A search field with a clear button (filters what's on the page; Escape clears it). */
export function SearchBox({
  value,
  onChange,
  label,
  placeholder,
  className = 'w-72',
}: {
  value: string;
  onChange: (value: string) => void;
  label: string;
  placeholder: string;
  className?: string;
}) {
  return (
    <div className={className}>
      <Input
        icon={Search}
        aria-label={label}
        placeholder={placeholder}
        value={value}
        autoComplete="off"
        spellCheck={false}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && value) {
            e.preventDefault();
            e.stopPropagation();
            onChange('');
          }
        }}
        trailing={value ? <IconButton icon={X} size="sm" label="Clear the search" tooltip={false} onClick={() => onChange('')} /> : undefined}
      />
    </div>
  );
}

/** A section's heading inside a page (not a card): a title, a count, and something on the right. */
export function SectionTitle({ title, count, aside, className }: { title: ReactNode; count?: number | null; aside?: ReactNode; className?: string }) {
  return (
    <div className={clsx('mb-3 flex items-end justify-between gap-4', className)}>
      <h2 className="text-[15px] font-semibold tracking-tight text-text">
        {title}
        {count !== undefined && count !== null ? <span className="font-normal text-text-3"> · {count.toLocaleString('en-US')}</span> : null}
      </h2>
      {aside}
    </div>
  );
}
