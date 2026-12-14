import clsx from 'clsx';
import { ChevronsUpDown, CircleUserRound, LogOut } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { AppsBoard, ViolationList } from '../../../shared/api';
import { Avatar, CountBadge, Logo, MenuItem, Popover, Segmented, Toaster } from '../../components';
import { bridge } from '../../lib/bridge';
import { roleLabel } from '../../lib/format';
import { useApi } from '../../lib/hooks';
import { signOut } from '../../lib/session';
import { appStore, useStore, type AdminPage, type Route } from '../../lib/store';
import { setPrefs, THEME_OPTIONS } from '../Account';
import { ADMIN_PAGES, NAV, type NavEntry } from './routes';

/** The admin window: the sidebar on the left, the open page on the right. */
export function AdminApp() {
  const route = useStore((s) => s.route);
  const main = useRef<HTMLElement>(null);
  useBadges();

  // A new page starts at its top.
  useEffect(() => {
    main.current?.scrollTo({ top: 0 });
  }, [route.page, route.params.id]);

  useEffect(() => {
    void bridge()
      .alerts.unread()
      .then((n) => appStore.getState().setUnread(n));
  }, []);

  const page: AdminPage = route.page === 'home' ? 'live' : route.page;
  const PageComponent = ADMIN_PAGES[page] ?? ADMIN_PAGES.live;

  return (
    <div className="flex h-full">
      <Sidebar current={page} />
      <main ref={main} className="@container relative min-w-0 flex-1 overflow-y-auto">
        <PageComponent key={pageKey(route)} params={route.params} />
      </main>
      <Toaster />
    </div>
  );
}

/** A page is drawn fresh when it's another page or another item (shift 12 → shift 13), not when a filter changes. */
function pageKey(route: Route): string {
  return `${route.page}:${route.params.id ?? ''}`;
}

/** Keeps the sidebar's counts fresh: open violations (every minute and when alerts arrive), unsorted apps. */
function useBadges() {
  const alertsVersion = useStore((s) => s.alertsVersion);
  const badgesVersion = useStore((s) => s.badgesVersion);
  const setBadges = useStore((s) => s.setBadges);
  const violations = useApi<ViolationList>('/violations?status=open&limit=1', { poll: 60_000 });
  const apps = useApi<AppsBoard>('/apps?days=7', { poll: 5 * 60_000 });

  useEffect(() => {
    void violations.refetch();
    // On arrivals and when a page asks.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [alertsVersion, badgesVersion]);

  useEffect(() => {
    void apps.refetch();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [badgesVersion]);

  useEffect(() => {
    if (violations.data) setBadges({ openViolations: violations.data.counts.open });
  }, [violations.data, setBadges]);

  useEffect(() => {
    if (apps.data) setBadges({ unsortedApps: apps.data.apps.filter((a) => a.category === 'unlisted').length });
  }, [apps.data, setBadges]);
}

function Sidebar({ current }: { current: AdminPage }) {
  const role = useStore((s) => s.session?.me?.role);
  const badges = useStore((s) => s.badges);
  const navigate = useStore((s) => s.navigate);
  const entries = NAV.filter((e) => !e.headOnly || role === 'head');

  return (
    <aside className="flex w-[236px] shrink-0 flex-col border-r border-border bg-surface">
      <div className="flex h-16 shrink-0 items-center px-5">
        <Logo size={28} />
      </div>
      <nav aria-label="Pages" className="scroll-thin min-h-0 flex-1 overflow-y-auto px-3 pt-1 pb-3">
        <ul className="flex flex-col gap-0.5">
          {entries.map((entry) => (
            <li key={entry.page}>
              <NavItem entry={entry} active={entry.page === current || Boolean(entry.also?.includes(current))} badges={badges} onOpen={() => navigate(entry.page)} />
            </li>
          ))}
        </ul>
      </nav>
      <AccountButton />
    </aside>
  );
}

function NavItem({
  entry,
  active,
  badges,
  onOpen,
}: {
  entry: NavEntry;
  active: boolean;
  badges: { openViolations: number | null; unsortedApps: number | null };
  onOpen: () => void;
}) {
  const Icon = entry.icon;
  const badge =
    entry.page === 'violations' ? (
      <CountBadge value={badges.openViolations} tone="solid-danger" label={`${badges.openViolations} open`} />
    ) : entry.page === 'apps' ? (
      <CountBadge value={badges.unsortedApps} tone={active ? 'primary' : 'neutral'} label={`${badges.unsortedApps} not sorted yet`} />
    ) : null;
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-current={active ? 'page' : undefined}
      className={clsx(
        'flex h-9 w-full items-center gap-3 rounded-[9px] px-3 text-left text-[13.5px] transition-colors',
        active ? 'bg-primary-soft font-semibold text-primary-ink' : 'font-medium text-text-2 hover:bg-surface-2 hover:text-text',
      )}
    >
      <Icon size={17} aria-hidden strokeWidth={active ? 2.25 : 2} className={active ? 'text-primary-ink' : 'text-text-3'} />
      <span className="min-w-0 flex-1 truncate">{entry.label}</span>
      {badge}
    </button>
  );
}

/** The signed-in admin at the bottom of the sidebar, opening Account, the theme and Sign out. */
function AccountButton() {
  const me = useStore((s) => s.session?.me);
  const theme = useStore((s) => s.prefs?.theme ?? 'system');
  const navigate = useStore((s) => s.navigate);
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  if (!me) return null;

  return (
    <div className="shrink-0 border-t border-border p-3">
      <button
        ref={anchor}
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="dialog"
        aria-expanded={open}
        className={clsx('flex w-full items-center gap-3 rounded-control p-2 text-left transition-colors hover:bg-surface-2', open && 'bg-surface-2')}
      >
        <Avatar name={me.name} color="#6366F1" size={34} />
        <span className="min-w-0 flex-1 leading-tight">
          <span className="block truncate text-[13px] font-semibold text-text">{me.name}</span>
          <span className="block truncate text-xs text-text-3">{roleLabel(me.role)}</span>
        </span>
        <ChevronsUpDown size={15} aria-hidden className="shrink-0 text-text-3" />
      </button>
      <Popover open={open} onClose={() => setOpen(false)} anchor={anchor} side="top" align="start" role="dialog" ariaLabel="Your account" className="w-[264px]" focusFirst>
        <div className="px-2.5 pt-2 pb-2.5">
          <p className="truncate text-[13px] font-semibold text-text">{me.name}</p>
          <p className="truncate text-xs text-text-3">@{me.username}</p>
        </div>
        <div className="my-1 h-px bg-border" />
        <MenuItem
          label="Account"
          icon={CircleUserRound}
          inMenu={false}
          onClick={() => {
            setOpen(false);
            navigate('account');
          }}
        />
        <div className="px-2.5 pt-2 pb-2">
          <p className="mb-1.5 text-xs font-medium text-text-2">Theme</p>
          <Segmented ariaLabel="Theme" size="sm" fullWidth value={theme} onChange={(t) => void setPrefs({ theme: t })} options={THEME_OPTIONS} />
        </div>
        <div className="my-1 h-px bg-border" />
        <MenuItem
          label="Sign out"
          icon={LogOut}
          inMenu={false}
          onClick={() => {
            setOpen(false);
            void signOut();
          }}
        />
      </Popover>
    </div>
  );
}
