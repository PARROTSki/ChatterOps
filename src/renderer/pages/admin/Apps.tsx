/*
  Apps & sites (docs/DESIGN.md "Apps & sites"): every app and site chatters used during shifts, how it counts now
  (sorted as chatting, as not chatting, or not sorted: then it follows settings.unlistedCounts) and why; buttons to sort
  each one (a rule with its name), Undo for a rule, a form for ones not seen yet, and the built-in words.
*/
import clsx from 'clsx';
import { BookOpen, ChevronRight, Info, ListChecks, MessageSquareText, Plus, Search, Undo2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import type { AppCategory, AppRule, AppsBoard, AppView } from '../../../shared/api';
import { Badge, Button, EmptyState, Input, Modal, Page, PageError, PageHeader, Segmented, Skeleton, Spinner, Tabs, toast } from '../../components';
import { call, failText } from '../../lib/api';
import { count, dayClock, firstName, minutesText } from '../../lib/format';
import { useApi } from '../../lib/hooks';
import { useStore } from '../../lib/store';
import { appIcon, fold, RefreshProblem, SearchBox } from './parts';
import type { PageProps } from './routes';

type Range = '1' | '7' | '30';
type Show = 'all' | 'unsorted' | 'chat' | 'other';

const RANGES: { value: Range; label: string }[] = [
  { value: '1', label: '24 hours' },
  { value: '7', label: '7 days' },
  { value: '30', label: '30 days' },
];

const IN_RANGE: Record<Range, string> = { '1': 'in the last 24 hours', '7': 'in the last 7 days', '30': 'in the last 30 days' };

const CATEGORY_WORDS: Record<AppCategory, string> = { chat: 'chatting', other: 'not chatting' };

const readRange = (value: unknown): Range => (value === '1' || value === '30' || value === 1 || value === 30 ? (String(value) as Range) : '7');
const readShow = (value: unknown): Show => (value === 'unsorted' || value === 'chat' || value === 'other' ? value : 'all');

/** The text the website looks in (normalized the same way: lowercase, single spaces). */
const norm = (text: string) => text.toLowerCase().replace(/\s+/g, ' ').trim();
const WORD_CHAR = /[\p{L}\p{N}_]/u;
const isWordChar = (ch: string | undefined) => Boolean(ch) && WORD_CHAR.test(ch!);

/** The website's rule (services/chatterops/apps.ts hasPhrase): the pattern as a whole word or phrase. */
function hasPhrase(text: string, pattern: string): boolean {
  if (!pattern) return false;
  const checkBefore = isWordChar([...pattern][0]);
  const checkAfter = isWordChar([...pattern].pop());
  for (let i = text.indexOf(pattern); i >= 0; i = text.indexOf(pattern, i + 1)) {
    if ((!checkBefore || !isWordChar(i > 0 ? text[i - 1] : undefined)) && (!checkAfter || !isWordChar(text[i + pattern.length]))) return true;
  }
  return false;
}

/** The apps seen that a pattern would catch (by their name and the example title: close to what the website does). */
function catches(apps: AppView[], pattern: string): AppView[] {
  const p = norm(pattern);
  return p ? apps.filter((a) => hasPhrase(norm(`${a.label} ${a.exampleTitle ?? ''}`), p)) : [];
}

const NO_APPS: AppView[] = [];

export function Apps({ params }: PageProps) {
  const setParams = useStore((s) => s.setParams);
  const navigate = useStore((s) => s.navigate);
  const refreshBadges = useStore((s) => s.refreshBadges);
  const isHead = useStore((s) => s.session?.me?.role === 'head');
  const requireScreenChange = useStore((s) => s.session?.settings?.requireScreenChange ?? true);

  const [days, setDaysState] = useState<Range>(() => readRange(params.days));
  const [show, setShowState] = useState<Show>(() => readShow(params.show));
  const [search, setSearch] = useState('');
  const [adding, setAdding] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const daysRef = useRef(days);
  daysRef.current = days;

  const { data, error, loading, refreshing, refetch, setData } = useApi<AppsBoard>(`/apps?days=${days}`, { poll: 60_000, keepPrevious: true });

  const setDays = (next: Range) => {
    setDaysState(next);
    setParams({ days: Number(next), show });
  };
  const setShow = (next: Show) => {
    setShowState(next);
    setParams({ days: Number(days), show: next });
  };

  const apps = data?.apps ?? NO_APPS;
  const rules = useMemo(() => [...(data?.rules ?? [])].sort((a, b) => b.at.localeCompare(a.at)), [data?.rules]);
  const ruleById = useMemo(() => new Map(rules.map((r) => [r.id, r])), [rules]);
  const counts = useMemo(
    () => ({
      all: apps.length,
      unsorted: apps.filter((a) => a.category === 'unlisted').length,
      chat: apps.filter((a) => a.category === 'chat').length,
      other: apps.filter((a) => a.category === 'other').length,
    }),
    [apps],
  );
  const words = fold(search.trim());
  const shown = apps.filter(
    (a) =>
      (show === 'all' || (show === 'unsorted' ? a.category === 'unlisted' : a.category === show)) &&
      (!words || fold(a.label).includes(words) || fold(a.exampleTitle).includes(words) || fold(a.matched).includes(words)),
  );
  const unlistedCounts = data?.unlistedCounts ?? 'chatting';

  /** After a change: the website's new board for these days. */
  const took = (board: AppsBoard) => {
    if (String(board.days) === daysRef.current) setData(board);
    else void refetch();
    refreshBadges();
  };

  /** A rule saying `pattern` counts as `category`; Undo puts back what was there (no rule, or the rule as it was). */
  const sort = async (pattern: string, category: AppCategory, what: string, key: string) => {
    const before = data?.rules.find((r) => norm(r.pattern) === norm(pattern)) ?? null;
    setBusy(key);
    const result = await call<AppsBoard>('POST', `/apps/rules?days=${daysRef.current}`, { pattern, category });
    setBusy(null);
    if (!result.ok) {
      toast.error(`Couldn’t sort ${what}`, failText(result));
      return false;
    }
    took(result.data);
    const rule = result.data.rules.find((r) => norm(r.pattern) === norm(pattern)) ?? null;
    toast({
      tone: 'success',
      title: `${what} counts as ${CATEGORY_WORDS[category]} now`,
      body: 'From now on. Time already counted stays as it was.',
      action: { label: 'Undo', onClick: () => void undoSort(before, rule, what) },
    });
    return true;
  };

  const undoSort = async (before: AppRule | null, rule: AppRule | null, what: string) => {
    const result = before
      ? await call<AppsBoard>('POST', `/apps/rules?days=${daysRef.current}`, { pattern: before.pattern, category: before.category })
      : rule
        ? await call<AppsBoard>('DELETE', `/apps/rules/${rule.id}?days=${daysRef.current}`)
        : null;
    if (!result) return;
    if (!result.ok) {
      toast.error('Couldn’t undo it', failText(result));
      return;
    }
    took(result.data);
    toast.info(`${what} is back to how it counted before`);
  };

  /** Undo a rule: the app goes back to the built-in lists, or to not sorted. */
  const removeRule = async (rule: AppRule, what: string, key: string) => {
    setBusy(key);
    const result = await call<AppsBoard>('DELETE', `/apps/rules/${rule.id}?days=${daysRef.current}`);
    setBusy(null);
    if (!result.ok) {
      toast.error('Couldn’t undo the rule', failText(result));
      return;
    }
    took(result.data);
    toast({
      tone: 'info',
      title: `The rule for “${rule.pattern}” is gone`,
      body: `${what} counts as the built-in lists say, or as not sorted.`,
      action: { label: 'Put it back', onClick: () => void sort(rule.pattern, rule.category, `“${rule.pattern}”`, `rule:${rule.id}`) },
    });
  };

  const known = data !== null;
  const tabs = [
    { value: 'all' as const, label: 'All', count: known ? counts.all : null },
    { value: 'unsorted' as const, label: 'Unsorted', count: known ? counts.unsorted : null, countTone: 'primary' as const },
    { value: 'chat' as const, label: 'Chatting', count: known ? counts.chat : null },
    { value: 'other' as const, label: 'Not chatting', count: known ? counts.other : null },
  ];

  return (
    <Page>
      <PageHeader
        title="Apps & sites"
        subtitle="What chatters use during shifts, and whether it counts as chatting. Works with any chat app or site."
        refreshing={refreshing}
        actions={
          <Button icon={Plus} onClick={() => setAdding('')} disabled={!data}>
            Add an app or site
          </Button>
        }
      />

      <HowItDecides
        unlistedCounts={unlistedCounts}
        requireScreenChange={requireScreenChange}
        action={
          isHead ? (
            <Button variant="ghost" size="sm" iconRight={ChevronRight} onClick={() => navigate('settings')}>
              Change in Settings
            </Button>
          ) : null
        }
      />

      <Tabs ariaLabel="Which apps and sites" value={show} onChange={setShow} items={tabs} className="mt-6 mb-4" />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Segmented ariaLabel="Used in the last" value={days} onChange={setDays} options={RANGES} />
        <SearchBox value={search} onChange={setSearch} label="Search apps and sites" placeholder="Search apps and sites" className="w-64" />
        {data ? (
          <p className="ml-auto text-xs text-text-3" role="status">
            {count(apps.length, 'app or site', 'apps and sites')} used {IN_RANGE[days]}
          </p>
        ) : null}
      </div>

      {error && !data ? <PageError title="Apps and sites couldn’t be loaded" error={error.error} onRetry={refetch} /> : null}
      {error && data ? <RefreshProblem error={error.error} /> : null}
      {loading ? <AppsSkeleton /> : null}

      {data && shown.length === 0 ? (
        <div className="card">
          {words ? (
            <EmptyState
              icon={Search}
              title={`Nothing called “${search.trim()}”`}
              body={`No app or site like that was used ${IN_RANGE[days]}${show === 'all' ? '' : ' with this filter'}. You can sort it now, before anyone uses it.`}
              action={
                <Button icon={Plus} onClick={() => setAdding(search.trim())}>
                  Add “{search.trim()}”
                </Button>
              }
            />
          ) : show === 'unsorted' && apps.length ? (
            <EmptyState
              icon={ListChecks}
              title="Everything is sorted"
              body={`Every app and site used ${IN_RANGE[days]} is on a list.`}
              action={<Button onClick={() => setShow('all')}>See them all</Button>}
            />
          ) : show !== 'all' && apps.length ? (
            <EmptyState
              icon={ListChecks}
              title={`Nothing sorted as ${show === 'chat' ? 'chatting' : 'not chatting'}`}
              body={`None of the apps and sites used ${IN_RANGE[days]} counts that way.`}
              action={<Button onClick={() => setShow('all')}>See them all</Button>}
            />
          ) : (
            <EmptyState
              icon={MessageSquareText}
              title={`Nothing used ${IN_RANGE[days]}`}
              body="Apps and sites show up here once chatters clock in and use them. You can sort one ahead of time too."
              action={
                days !== '30' ? (
                  <Button onClick={() => setDays('30')}>Show the last 30 days</Button>
                ) : (
                  <Button icon={Plus} onClick={() => setAdding('')}>
                    Add an app or site
                  </Button>
                )
              }
            />
          )}
        </div>
      ) : null}

      {shown.length ? (
        <ul aria-label="Apps and sites" className="card overflow-hidden">
          {shown.map((app) => (
            <AppRow
              key={app.key}
              app={app}
              rule={app.ruleId === null ? null : (ruleById.get(app.ruleId) ?? null)}
              unlistedCounts={unlistedCounts}
              busy={busy === app.key}
              disabled={busy !== null}
              onSort={(category) =>
                // A rule already decides it: change that rule (the same pattern); else a rule with its name.
                void sort(app.source === 'rule' && app.matched ? app.matched : app.label, category, app.label, app.key)
              }
              onUndo={(rule) => void removeRule(rule, app.label, app.key)}
            />
          ))}
        </ul>
      ) : null}

      {data ? (
        <div className="mt-8 flex flex-col gap-3">
          <RulesSection rules={rules} apps={apps} busy={busy} onUndo={(rule) => void removeRule(rule, `“${rule.pattern}”`, `rule:${rule.id}`)} />
          <BuiltInSection builtIn={data.builtIn} />
        </div>
      ) : null}

      {adding !== null && data ? (
        <AddDialog
          initial={adding}
          board={data}
          days={days}
          onClose={() => setAdding(null)}
          onSave={async (pattern, category) => {
            const ok = await sort(pattern, category, `“${pattern}”`, `add:${pattern}`);
            if (ok) setAdding(null);
            return ok;
          }}
        />
      ) : null}
    </Page>
  );
}

/** How ChatterOps decides, in two lines (they follow the settings). */
function HowItDecides({ unlistedCounts, requireScreenChange, action }: { unlistedCounts: 'chatting' | 'other'; requireScreenChange: boolean; action: ReactNode }) {
  return (
    <section aria-label="How ChatterOps decides" className="card flex items-start gap-3.5 px-5 py-4">
      <span aria-hidden className="mt-0.5 inline-flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary-soft text-primary-ink">
        <Info size={16} />
      </span>
      <div className="min-w-0 flex-1 text-[13px] leading-relaxed text-text-2">
        <p>
          <span className="font-medium text-text">Someone is chatting</span> when they type or click in a chat app or site
          {requireScreenChange ? ' and its window changes.' : '.'}
        </p>
        <p>
          Apps and sites that aren’t sorted{' '}
          <span className="font-medium text-text">{unlistedCounts === 'chatting' ? 'count as chatting' : 'count as not chatting'}</span>
          {unlistedCounts === 'chatting' ? ', so any chat software works without setting it up.' : ': only the ones sorted as Chatting count.'}
        </p>
        {/* Narrow: the link goes under the words, so they keep the whole width. */}
        {action ? <div className="-ml-3 mt-1 @min-[960px]:hidden">{action}</div> : null}
      </div>
      {action ? <div className="-my-1 hidden shrink-0 self-center @min-[960px]:block">{action}</div> : null}
    </section>
  );
}

function AppRow({
  app,
  rule,
  unlistedCounts,
  busy,
  disabled,
  onSort,
  onUndo,
}: {
  app: AppView;
  rule: AppRule | null;
  unlistedCounts: 'chatting' | 'other';
  busy: boolean;
  disabled: boolean;
  onSort: (category: AppCategory) => void;
  onUndo: (rule: AppRule) => void;
}) {
  const Icon = appIcon(app.kind);
  const used = `${minutesText(app.minutes)} · ${count(app.chatters, 'chatter')}`;
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_150px_248px] items-center gap-x-4 border-t border-border px-4 py-3 first:border-t-0 @min-[900px]:grid-cols-[minmax(0,1fr)_120px_170px_248px]">
      <div className="flex min-w-0 items-center gap-3">
        <span aria-hidden className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg bg-surface-2 text-text-2 ring-1 ring-border/70 ring-inset">
          <Icon size={17} />
        </span>
        <div className="min-w-0 leading-tight">
          <p className="flex min-w-0 items-center gap-2">
            <span className="truncate text-sm font-semibold text-text">{app.label}</span>
            <span className="shrink-0 text-2xs text-text-3">{app.kind === 'site' ? 'Website' : 'App'}</span>
          </p>
          <p className="mt-0.5 truncate text-xs text-text-3" title={app.exampleTitle ?? undefined}>
            {/* Narrow: how long it was used goes here. */}
            <span className="@min-[900px]:hidden">{used}</span>
            <span className="@min-[900px]:hidden">{app.exampleTitle ? ' · ' : ''}</span>
            {app.exampleTitle ? <span>{app.exampleTitle}</span> : <span className="hidden @min-[900px]:inline">No window title seen</span>}
          </p>
        </div>
      </div>

      <div className="hidden leading-tight @min-[900px]:block" title={`Last used ${dayClock(app.lastSeen)}`}>
        <p className="text-[13px] font-medium text-text tabular-nums">{minutesText(app.minutes)}</p>
        <p className="mt-0.5 text-xs text-text-3">by {count(app.chatters, 'chatter')}</p>
      </div>

      <HowItCounts app={app} rule={rule} unlistedCounts={unlistedCounts} />

      <div className="flex items-center justify-end gap-2">
        {rule ? (
          <Button variant="ghost" size="sm" icon={Undo2} className="px-2" onClick={() => onUndo(rule)} disabled={disabled} title={`Take away the rule “${rule.pattern}”`}>
            Undo
          </Button>
        ) : null}
        <SortButtons label={app.label} category={app.category} busy={busy} disabled={disabled} onSort={onSort} />
      </div>
    </li>
  );
}

/** The pill for how it counts now, and why ("built-in", "set by Lena", "counts as chatting"). */
function HowItCounts({ app, rule, unlistedCounts }: { app: AppView; rule: AppRule | null; unlistedCounts: 'chatting' | 'other' }) {
  let why: ReactNode;
  let hint: string;
  if (app.source === 'rule') {
    why = rule?.by ? `Set by ${firstName(rule.by)}` : 'Set by an admin';
    hint = `${rule?.by ?? 'An admin'} sorted it${rule ? ` on ${dayClock(rule.at)}` : ''}${app.matched && norm(app.matched) !== norm(app.label) ? ` (the rule “${app.matched}”)` : ''}.`;
  } else if (app.source === 'built-in') {
    why = 'Built-in';
    hint = `On ChatterOps’ own list${app.matched ? `: the word “${app.matched}”` : ''}.`;
  } else {
    why = `Counts as ${unlistedCounts === 'chatting' ? 'chatting' : 'not chatting'}`;
    hint = 'Nobody sorted it: apps and sites that aren’t sorted follow Settings.';
  }
  return (
    <div className="min-w-0 leading-tight" title={hint}>
      {app.category === 'chat' ? (
        <Badge tone="success" size="md">
          Chatting
        </Badge>
      ) : app.category === 'other' ? (
        <Badge tone="warning" size="md">
          Not chatting
        </Badge>
      ) : (
        <Badge tone="neutral" size="md">
          Unsorted
        </Badge>
      )}
      <p className="mt-1 truncate text-xs text-text-3">{why}</p>
    </div>
  );
}

/** Chatting / Not chatting side by side: the current one pressed. Pressing the other one sorts it. */
function SortButtons({
  label,
  category,
  busy,
  disabled,
  onSort,
}: {
  label: string;
  category: AppView['category'];
  busy: boolean;
  disabled: boolean;
  onSort: (category: AppCategory) => void;
}) {
  const option = (value: AppCategory, text: string) => {
    const pressed = category === value;
    return (
      <button
        type="button"
        aria-pressed={pressed}
        disabled={disabled}
        onClick={() => !pressed && onSort(value)}
        className={clsx(
          'inline-flex h-7 items-center gap-1.5 rounded-[7px] px-2.5 text-xs font-medium whitespace-nowrap transition-colors',
          'focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary disabled:cursor-not-allowed',
          pressed
            ? value === 'chat'
              ? 'bg-success/14 text-success-ink'
              : 'bg-warning/16 text-warning-ink'
            : 'text-text-2 hover:bg-surface-2 hover:text-text disabled:opacity-60 disabled:hover:bg-transparent',
          pressed && 'cursor-default',
        )}
      >
        {text}
      </button>
    );
  };
  return (
    <div role="group" aria-label={`How ${label} counts`} className="relative inline-flex shrink-0 items-center gap-0.5 rounded-control border border-border bg-surface p-0.5">
      {option('chat', 'Chatting')}
      {option('other', 'Not chatting')}
      {busy ? (
        <span className="absolute inset-0 flex items-center justify-center rounded-control bg-surface/70">
          <Spinner size={14} label="Saving" />
        </span>
      ) : null}
    </div>
  );
}

/** The admins' rules (also ones for apps not seen in these days), each with Undo. */
function RulesSection({ rules, apps, busy, onUndo }: { rules: AppRule[]; apps: AppView[]; busy: string | null; onUndo: (rule: AppRule) => void }) {
  return (
    <details className="card group overflow-hidden">
      <summary className="flex cursor-pointer list-none items-center gap-3 px-5 py-3.5 select-none hover:bg-surface-2/60 [&::-webkit-details-marker]:hidden">
        <ChevronRight size={16} aria-hidden className="shrink-0 text-text-3 transition-transform group-open:rotate-90" />
        <span className="text-sm font-semibold text-text">Your rules</span>
        <span className="text-sm text-text-3">· {rules.length}</span>
        <span className="ml-auto hidden text-xs text-text-3 @min-[700px]:block">What the admins sorted, newest first. These come before the built-in words.</span>
      </summary>
      {rules.length === 0 ? (
        <p className="border-t border-border px-5 py-4 text-[13px] text-text-2">No rules yet: sort an app or site above and it shows here.</p>
      ) : (
        <ul className="border-t border-border">
          {rules.map((rule) => {
            const decides = apps.filter((a) => a.ruleId === rule.id);
            return (
              <li key={rule.id} className="grid grid-cols-[minmax(0,1fr)_120px_auto] items-center gap-x-4 border-t border-border px-5 py-2.5 first:border-t-0">
                <div className="min-w-0 leading-tight">
                  <p className="truncate text-[13px] font-medium text-text">“{rule.pattern}”</p>
                  <p className="mt-0.5 truncate text-xs text-text-3">
                    {rule.by ? `${rule.by}, ` : ''}
                    {dayClock(rule.at)}
                    {' · '}
                    {decides.length ? `decides ${decides.map((a) => a.label).join(', ')}` : 'not used lately'}
                  </p>
                </div>
                <Badge tone={rule.category === 'chat' ? 'success' : 'warning'} className="justify-self-start">
                  {rule.category === 'chat' ? 'Chatting' : 'Not chatting'}
                </Badge>
                <Button variant="ghost" size="sm" icon={Undo2} disabled={busy !== null} onClick={() => onUndo(rule)} aria-label={`Undo the rule “${rule.pattern}”`}>
                  Undo
                </Button>
              </li>
            );
          })}
        </ul>
      )}
    </details>
  );
}

function BuiltInSection({ builtIn }: { builtIn: AppsBoard['builtIn'] }) {
  return (
    <details className="card group overflow-hidden">
      <summary className="flex cursor-pointer list-none items-center gap-3 px-5 py-3.5 select-none hover:bg-surface-2/60 [&::-webkit-details-marker]:hidden">
        <ChevronRight size={16} aria-hidden className="shrink-0 text-text-3 transition-transform group-open:rotate-90" />
        <BookOpen size={15} aria-hidden className="shrink-0 text-text-3" />
        <span className="text-sm font-semibold text-text">Built-in words</span>
        <span className="text-sm text-text-3">· {builtIn.chat.length + builtIn.other.length}</span>
        <span className="ml-auto hidden text-xs text-text-3 @min-[700px]:block">What ChatterOps knows by itself. A rule of yours changes any of them.</span>
      </summary>
      <div className="grid gap-5 border-t border-border px-5 py-4 @min-[800px]:grid-cols-2">
        <WordList title="Count as chatting" tone="success" words={builtIn.chat} />
        <WordList title="Count as not chatting" tone="warning" words={builtIn.other} />
      </div>
    </details>
  );
}

function WordList({ title, tone, words }: { title: string; tone: 'success' | 'warning'; words: string[] }) {
  return (
    <div>
      <p className="mb-2 flex items-center gap-2 text-xs font-medium text-text-2">
        <span aria-hidden className={clsx('size-2 rounded-full', tone === 'success' ? 'bg-success' : 'bg-warning')} />
        {title} · {words.length}
      </p>
      <ul className="flex flex-wrap gap-1.5">
        {words.map((w) => (
          <li key={w} className="rounded-md bg-surface-2 px-2 py-0.5 text-xs text-text-2 ring-1 ring-border/70 ring-inset">
            {w}
          </li>
        ))}
      </ul>
    </div>
  );
}

// ---- Add an app or site ----------------------------------------------------------------------------------------

function AddDialog({
  initial,
  board,
  days,
  onClose,
  onSave,
}: {
  initial: string;
  board: AppsBoard;
  days: Range;
  onClose: () => void;
  onSave: (pattern: string, category: AppCategory) => Promise<boolean>;
}) {
  const [pattern, setPattern] = useState(initial);
  const [category, setCategory] = useState<AppCategory>('chat');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const clean = pattern.trim();
  const p = norm(clean);

  const existing = board.rules.find((r) => norm(r.pattern) === p) ?? null;
  const builtInChat = board.builtIn.chat.some((w) => norm(w) === p);
  const builtInOther = board.builtIn.other.some((w) => norm(w) === p);
  const matches = useMemo(() => (p.length >= 2 ? catches(board.apps, clean) : []), [board.apps, clean, p.length]);

  useEffect(() => setError(null), [pattern]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (clean.length < 2) return setError('Type at least 2 letters: an app’s name, a site’s name or address, or a word in its window title.');
    if (clean.length > 60) return setError('Use at most 60 characters.');
    setSaving(true);
    const ok = await onSave(clean, category);
    setSaving(false);
    if (!ok) setError('It wasn’t saved: see the message in the corner, then try again.');
  };

  let note: ReactNode = null;
  if (existing) {
    note =
      existing.category === category
        ? `There’s already a rule for “${existing.pattern}” that counts it as ${CATEGORY_WORDS[existing.category]}.`
        : `There’s already a rule for “${existing.pattern}” (${CATEGORY_WORDS[existing.category]}): saving changes it to ${CATEGORY_WORDS[category]}.`;
  } else if (builtInChat || builtInOther) {
    note = `“${clean}” is a built-in word for ${builtInChat ? 'chatting' : 'not chatting'}. Your rule comes first.`;
  }

  return (
    <Modal
      open
      onClose={onClose}
      size="md"
      closeOnBackdrop={!clean}
      title="Add an app or site"
      description="For one nobody used yet, or to sort by a word. It counts the next time a chatter uses it."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="add-app" variant="primary" loading={saving} disabled={clean.length < 2 || (existing !== null && existing.category === category)}>
            Save
          </Button>
        </>
      }
    >
      <form id="add-app" onSubmit={submit} noValidate className="flex flex-col gap-5">
        <Input
          label="App, site or word"
          placeholder="e.g. creatorhero, app.infloww.com"
          value={pattern}
          maxLength={60}
          autoComplete="off"
          spellCheck={false}
          data-autofocus
          error={error ?? undefined}
          hint="Matched as a whole word in the app’s name and its window title, in any case."
          onChange={(e) => setPattern(e.target.value)}
        />
        <div className="flex flex-col gap-1.5">
          <span id="add-app-counts" className="text-[13px] font-medium text-text">
            It counts as
          </span>
          <Segmented
            ariaLabel="It counts as"
            fullWidth
            value={category}
            onChange={setCategory}
            options={[
              { value: 'chat', label: 'Chatting' },
              { value: 'other', label: 'Not chatting' },
            ]}
          />
        </div>
        {clean.length >= 2 ? (
          <div className="rounded-lg bg-surface-2/70 px-3.5 py-3 text-[13px] leading-snug text-text-2 ring-1 ring-border/70 ring-inset" role="status">
            {matches.length ? (
              <>
                Matches {count(matches.length, 'app or site', 'apps and sites')} used {IN_RANGE[days]}:{' '}
                <span className="font-medium text-text">
                  {matches
                    .slice(0, 6)
                    .map((a) => a.label)
                    .join(', ')}
                  {matches.length > 6 ? ` and ${matches.length - 6} more` : ''}
                </span>
                .
              </>
            ) : (
              <>Nothing used {IN_RANGE[days]} matches it yet. It counts as soon as a chatter uses it.</>
            )}
            {note ? <p className="mt-1.5 text-text-2">{note}</p> : null}
          </div>
        ) : null}
      </form>
    </Modal>
  );
}

function AppsSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading" className="card overflow-hidden">
      {[0, 1, 2, 3, 4, 5].map((i) => (
        <div key={i} className="flex items-center gap-4 border-t border-border px-4 py-3.5 first:border-t-0">
          <Skeleton className="size-9 shrink-0" rounded="rounded-lg" />
          <div className="flex flex-1 flex-col gap-1.5">
            <Skeleton className="h-3.5 w-40" />
            <Skeleton className="h-3 w-64" />
          </div>
          <Skeleton className="h-6 w-24" rounded="rounded-full" />
          <Skeleton className="h-8 w-[170px]" />
        </div>
      ))}
    </div>
  );
}
