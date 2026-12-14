/*
  Violations (docs/DESIGN.md "Violations"): chatters who weren't chatting for `inactiveMinutes` in a row. Tabs by
  status, filters by team and chatter, a card each with what they were doing instead and its screenshots, Confirm /
  Dismiss with a note, and "Load more". params: { status?, teamId?, userId? } (kept when going to a violation and back).
  The list (first page asked again, older pages, nothing lost between them when new ones arrive): lib/newestFirst.ts.
*/
import { ChevronDown, FilterX, ShieldCheck } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { ViolationList, ViolationStatus, ViolationView } from '../../../shared/api';
import { Button, EmptyState, Page, PageError, PageHeader, Skeleton, Tabs, toast, type TabItem } from '../../components';
import { call, failText, query } from '../../lib/api';
import { clock, firstName } from '../../lib/format';
import { useApi } from '../../lib/hooks';
import { listOf, loadingMore, placeItem, withFirstPage, withOlderPage, type Listed, type Page as ListPage } from '../../lib/newestFirst';
import { useStore } from '../../lib/store';
import { ChatterFilter, paramId, RefreshProblem, TeamFilter, useDirectory, useShotViewer } from './parts';
import type { PageProps } from './routes';
import { previewGroups, reviewViolation, STATUS_WORDS, ViolationCard, violationShots } from './violationParts';

type Tab = ViolationStatus | 'all';
const TABS: Tab[] = ['open', 'confirmed', 'dismissed', 'all'];
const PAGE_SIZE = 20;
type Counts = ViolationList['counts'];

function readTab(value: unknown): Tab {
  return TABS.find((t) => t === value) ?? 'open';
}

/** A page of GET /violations, as the list keeps it. */
function pageOf(answer: ViolationList): ListPage<ViolationView> {
  return { items: answer.violations, next: answer.next };
}

/** The counts after one violation moved from one status to another. */
function moveCount(counts: Counts, from: ViolationStatus, to: ViolationStatus): Counts {
  if (from === to) return counts;
  return { ...counts, [from]: Math.max(0, counts[from] - 1), [to]: counts[to] + 1 };
}

export function Violations({ params }: PageProps) {
  const setParams = useStore((s) => s.setParams);
  const navigate = useStore((s) => s.navigate);
  const refreshBadges = useStore((s) => s.refreshBadges);
  const alertsVersion = useStore((s) => s.alertsVersion);
  const inactiveMinutes = useStore((s) => s.session?.settings?.inactiveMinutes ?? 30);
  const directory = useDirectory();

  const [tab, setTab] = useState<Tab>(() => readTab(params.status));
  const [teamId, setTeamId] = useState<number | null>(() => paramId(params.teamId));
  const [userId, setUserId] = useState<number | null>(() => paramId(params.userId));

  // The filters live in the route too, so coming back from a violation finds them as they were.
  useEffect(() => {
    setParams({ status: tab, teamId, userId });
  }, [tab, teamId, userId, setParams]);

  const filterKey = query({ teamId, userId });
  const path = `/violations${query({ status: tab, teamId, userId, limit: PAGE_SIZE })}`;
  // What's listed for a path, from the website's answers (the first page each time it comes, older pages, reviews).
  const [listed, setListed] = useState<{ path: string; list: Listed<ViolationView> } | null>(null);
  const first = useApi<ViolationList>(path, {
    poll: 30_000,
    onAnswer: (answer, answered) =>
      setListed((l) => ({ path: answered, list: withFirstPage(l?.path === answered ? l.list : null, pageOf(answer)) })),
  });

  // New violations arrive as alerts: show them now rather than at the next refresh.
  const seenAlerts = useRef(alertsVersion);
  useEffect(() => {
    if (seenAlerts.current === alertsVersion) return;
    seenAlerts.current = alertsVersion;
    void first.refetch();
    // On arrivals only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [alertsVersion]);

  // The counts belong to the filters (not the tab): keep showing them while another tab loads.
  const countsFor = useRef<{ key: string; counts: Counts } | null>(null);
  if (first.data) countsFor.current = { key: filterKey, counts: first.data.counts };
  const counts = countsFor.current?.key === filterKey ? countsFor.current.counts : null;

  // Until the website answers for this path, its remembered first page (shown at once) is the list.
  const live = listed?.path === path ? listed.list : null;
  const shown = live ?? (first.data ? listOf(pageOf(first.data)) : null);
  const list = shown?.items ?? [];
  const next = shown?.next ?? null;
  const [loadingMoreNow, setLoadingMoreNow] = useState(false);

  const loadMore = async () => {
    // Only from a list the website just gave (never from a remembered page).
    if (!live || live.next === null) return;
    const at = path;
    const before = live.next;
    setListed((l) => (l?.path === at ? { path: at, list: loadingMore(l.list) } : l));
    setLoadingMoreNow(true);
    const result = await call<ViolationList>('GET', `/violations${query({ status: tab, teamId, userId, limit: PAGE_SIZE, before })}`);
    setLoadingMoreNow(false);
    if (!result.ok) {
      toast.error('Couldn’t load more', failText(result));
      return;
    }
    // Added to that same list only (not after a change of tab or filter, nor once its first page became the whole list).
    setListed((l) => (l?.path === at && l.list.more ? { path: at, list: withOlderPage(l.list, pageOf(result.data)) } : l));
  };

  /** A violation was confirmed, dismissed or opened again: show it where it belongs now, then ask the website. */
  const reviewed = (nextV: ViolationView, before: ViolationView) => {
    const belongs = tab === 'all' || nextV.status === tab;
    first.setData((d) => (d ? { ...d, violations: placeItem(d.violations, nextV, belongs), counts: moveCount(d.counts, before.status, nextV.status) } : d));
    setListed((l) => (l?.path === path ? { path, list: { ...l.list, items: placeItem(l.list.items, nextV, belongs) } } : l));
    void first.refetch();
    refreshBadges();
    if (before.status === 'open' && nextV.status !== 'open') {
      toast({
        tone: 'success',
        title: nextV.status === 'confirmed' ? 'Violation confirmed' : 'Violation dismissed',
        body: `${firstName(nextV.userName)} · ${clock(nextV.from)} – ${clock(nextV.to)}`,
        action: {
          label: 'Undo',
          onClick: () =>
            void reviewViolation(nextV, 'open', before.note).then((back) => {
              if (back) reviewed(back, nextV);
            }),
        },
      });
    }
  };

  const viewer = useShotViewer();
  const teamOf = (v: ViolationView) => (v.teamId !== null ? directory.teamById.get(v.teamId) : undefined);

  const tabs: TabItem<Tab>[] = TABS.map((t) => ({
    value: t,
    label: t === 'all' ? 'All' : STATUS_WORDS[t],
    count: counts ? (t === 'all' ? counts.open + counts.confirmed + counts.dismissed : counts[t]) : null,
    countTone: t === 'open' ? 'danger' : 'neutral',
  }));

  const filtered = teamId !== null || userId !== null;
  const clearFilters = () => {
    setTeamId(null);
    setUserId(null);
  };

  return (
    <Page>
      <PageHeader
        title="Violations"
        subtitle={`Chatters who weren’t chatting for ${inactiveMinutes} minutes in a row. Confirm the real ones, dismiss the rest.`}
        refreshing={first.refreshing && !loadingMoreNow}
      />

      <Tabs ariaLabel="Which violations" value={tab} onChange={setTab} items={tabs} className="mb-4" />

      <div className="mb-5 flex flex-wrap items-center gap-2">
        <TeamFilter
          teams={directory.teams}
          value={teamId}
          onChange={(value) => {
            const id = typeof value === 'number' ? value : null;
            setTeamId(id);
            // A chatter from another team no longer fits.
            if (id !== null && userId !== null && directory.chatters.find((c) => c.id === userId)?.teamId !== id) setUserId(null);
          }}
        />
        <ChatterFilter chatters={directory.chatters} value={userId} teamId={teamId} onChange={setUserId} />
        {filtered ? (
          <Button variant="ghost" size="sm" icon={FilterX} onClick={clearFilters}>
            Show everyone
          </Button>
        ) : null}
      </div>

      {first.error && !first.data ? <PageError title="Violations couldn’t be loaded" error={first.error.error} onRetry={first.refetch} /> : null}
      {first.error && first.data ? <RefreshProblem error={first.error.error} /> : null}

      {first.loading ? <ListSkeleton /> : null}

      {first.data && list.length === 0 ? (
        <div className="card">
          <EmptyState
            icon={ShieldCheck}
            title={emptyTitle(tab, filtered)}
            body={emptyBody(tab, filtered, inactiveMinutes)}
            action={
              filtered ? (
                <Button icon={FilterX} onClick={clearFilters}>
                  Show everyone
                </Button>
              ) : tab !== 'all' && counts && counts.open + counts.confirmed + counts.dismissed > 0 ? (
                <Button onClick={() => setTab('all')}>See all violations</Button>
              ) : null
            }
          />
        </div>
      ) : null}

      {list.length ? (
        <section aria-label={`${tab === 'all' ? 'All' : STATUS_WORDS[tab]} violations`} className="flex flex-col gap-4">
          {list.map((v) => (
            <ViolationCard
              key={v.id}
              v={v}
              team={teamOf(v)}
              onOpen={() => navigate('violation', { id: v.id })}
              onShots={(shot) =>
                void viewer.open(previewGroups(v), {
                  title: [v.userName, v.teamName].filter(Boolean).join(' · '),
                  start: shot.id,
                  more: () => violationShots(v.id),
                })
              }
              onReviewed={reviewed}
            />
          ))}
          {next !== null ? (
            <div className="flex justify-center pt-1">
              <Button icon={ChevronDown} loading={loadingMoreNow} disabled={!live} onClick={() => void loadMore()}>
                Load more
              </Button>
            </div>
          ) : list.length > PAGE_SIZE / 2 ? (
            <p className="pt-1 text-center text-xs text-text-3">That’s all of them.</p>
          ) : null}
        </section>
      ) : null}

      {viewer.lightbox}
    </Page>
  );
}

function emptyTitle(tab: Tab, filtered: boolean): string {
  const words = tab === 'all' ? 'No violations' : `No ${STATUS_WORDS[tab].toLowerCase()} violations`;
  return filtered ? `${words} for this choice` : words;
}

function emptyBody(tab: Tab, filtered: boolean, minutes: number): string {
  const how = `A violation shows up here (and as an alert) when someone isn’t chatting for ${minutes} minutes in a row.`;
  if (tab === 'open') return filtered ? `Nothing to review here. ${how}` : `Everyone has been chatting. ${how}`;
  if (filtered) return 'Try another team or chatter, or show everyone.';
  if (tab === 'all') return `Nobody has had one yet. ${how}`;
  return 'Open violations move here once an admin decides on them.';
}

function ListSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading" className="flex flex-col gap-4">
      {[0, 1, 2].map((i) => (
        <div key={i} className="card overflow-hidden">
          <div className="flex gap-5 p-5">
            <Skeleton className="size-9 shrink-0" rounded="rounded-full" />
            <div className="flex flex-1 flex-col gap-2.5">
              <Skeleton className="h-4 w-56" />
              <Skeleton className="h-3 w-72" />
              <Skeleton className="mt-1 h-3 w-full" />
              <Skeleton className="h-2 w-full" rounded="rounded-full" />
              <div className="flex gap-1.5">
                <Skeleton className="h-7 w-28" />
                <Skeleton className="h-7 w-24" />
              </div>
            </div>
            <div className="grid w-[40%] max-w-[340px] shrink-0 grid-cols-2 gap-2">
              {[0, 1, 2, 3].map((j) => (
                <Skeleton key={j} className="aspect-video w-full" rounded="rounded-lg" />
              ))}
            </div>
          </div>
          <div className="flex gap-2 border-t border-border px-5 py-3">
            <Skeleton className="h-8 w-24" />
            <Skeleton className="h-8 w-24" />
          </div>
        </div>
      ))}
    </div>
  );
}
