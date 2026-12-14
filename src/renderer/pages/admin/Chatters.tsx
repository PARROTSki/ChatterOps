/*
  Chatters (docs/DESIGN.md "Chatters"): every chatter account, its team (changed right there), whether it's clocked in,
  when its app was last heard from, and a menu (Edit, New password, Sign out everywhere, Switch off / on, Delete).
  "Add chatter" makes an account with a temporary password to hand over.
*/
import { Search, UserRoundPlus, Users } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { UserView } from '../../../shared/api';
import { Button, EmptyState, Page, PageError, PageHeader, Skeleton, toast } from '../../components';
import { call, failText } from '../../lib/api';
import { count, firstName } from '../../lib/format';
import { AccountRow, AddAccountDialog, useAccountActions } from './accounts';
import { fold, RefreshProblem, SearchBox, SectionTitle, useDirectory } from './parts';
import type { PageProps } from './routes';

export function Chatters(_: PageProps) {
  const directory = useDirectory({ poll: 30_000 });
  const { data, error, loading, refreshing, refetch, setData, chatters, teams, teamById } = directory;
  const [search, setSearch] = useState('');
  const [adding, setAdding] = useState(false);

  const taken = useMemo(() => new Set((data?.users ?? []).map((u) => u.username.toLowerCase())), [data?.users]);

  const replace = (user: UserView) => setData((d) => (d ? { ...d, users: d.users.some((u) => u.id === user.id) ? d.users.map((u) => (u.id === user.id ? user : u)) : [...d.users, user] } : d));
  const remove = (id: number) => setData((d) => (d ? { ...d, users: d.users.filter((u) => u.id !== id) } : d));
  const changed = (user: UserView) => {
    replace(user);
    void refetch();
  };

  const actions = useAccountActions({ onChanged: changed, onDeleted: (id) => (remove(id), void refetch()), taken });

  const moveTeam = async (user: UserView, teamId: number | null) => {
    const result = await call<{ user: UserView }>('PATCH', `/users/${user.id}`, { teamId });
    if (!result.ok) {
      toast.error('Couldn’t change the team', failText(result));
      return;
    }
    changed(result.data.user);
    const team = teamId !== null ? teamById.get(teamId)?.name : null;
    toast.success(team ? `${firstName(user.name)} is in ${team} now` : `${firstName(user.name)} has no team now`);
  };

  const words = fold(search.trim());
  const matches = (u: UserView) => !words || fold(u.name).includes(words) || u.username.toLowerCase().includes(words);
  const active = chatters.filter((u) => !u.disabled && matches(u));
  const off = chatters.filter((u) => u.disabled && matches(u));
  const clockedIn = chatters.filter((u) => u.clockedIn).length;
  const allActive = chatters.filter((u) => !u.disabled).length;

  const rows = (list: UserView[]) => (
    <ul className="card @container overflow-hidden">
      {list.map((u) => (
        <AccountRow
          key={u.id}
          user={u}
          teams={teams}
          team={u.teamId !== null ? teamById.get(u.teamId) : undefined}
          onTeam={moveTeam}
          menu={actions.menuFor(u)}
        />
      ))}
    </ul>
  );

  return (
    <Page>
      <PageHeader
        title="Chatters"
        subtitle={
          data
            ? allActive
              ? `${count(allActive, 'chatter')} · ${clockedIn} clocked in now. Add people, set their team, give a new password.`
              : 'No chatters yet. Add people, set their team, give a new password.'
            : 'Chatter accounts: add people, set their team, give a new password.'
        }
        refreshing={refreshing}
        actions={
          <Button variant="primary" icon={UserRoundPlus} onClick={() => setAdding(true)} disabled={!data}>
            Add chatter
          </Button>
        }
      />

      {error && !data ? <PageError title="Chatters couldn’t be loaded" error={error.error} onRetry={refetch} /> : null}
      {error && data ? <RefreshProblem error={error.error} /> : null}
      {loading ? <RowsSkeleton /> : null}

      {data && chatters.length === 0 ? (
        <div className="card">
          <EmptyState
            icon={Users}
            title="No chatters yet"
            body="Add your first chatter: they sign in to ChatterOps on their computer with the username and password you give them."
            action={
              <Button variant="primary" icon={UserRoundPlus} onClick={() => setAdding(true)}>
                Add chatter
              </Button>
            }
          />
        </div>
      ) : null}

      {data && chatters.length > 0 ? (
        <>
          <div className="mb-4 flex flex-wrap items-center gap-3">
            <SearchBox value={search} onChange={setSearch} label="Search chatters" placeholder="Search by name or username" />
            {words ? (
              <p className="text-[13px] text-text-2" role="status">
                {count(active.length + off.length, 'chatter')} found
              </p>
            ) : null}
          </div>

          {active.length === 0 && off.length === 0 ? (
            <div className="card">
              <EmptyState
                compact
                icon={Search}
                title={`Nobody called “${search.trim()}”`}
                body="Check the spelling, or search by their username."
                action={<Button onClick={() => setSearch('')}>Clear the search</Button>}
              />
            </div>
          ) : null}

          {active.length ? rows(active) : null}

          {off.length ? (
            <section aria-label="Switched off" className="mt-8">
              <SectionTitle title="Switched off" count={off.length} aside={<span className="text-xs text-text-3">They can’t sign in. Their history stays.</span>} />
              {rows(off)}
            </section>
          ) : null}
        </>
      ) : null}

      <AddAccountDialog role="chatter" open={adding} onClose={() => setAdding(false)} teams={teams} taken={taken} onCreated={changed} />
      {actions.dialogs}
    </Page>
  );
}

export function RowsSkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <div aria-busy="true" aria-label="Loading">
      <Skeleton className="mb-4 h-9 w-72" rounded="rounded-control" />
      <div className="card overflow-hidden">
        {Array.from({ length: rows }, (_, i) => (
          <div key={i} className="flex items-center gap-4 border-t border-border px-4 py-3.5 first:border-t-0">
            <Skeleton className="size-9" rounded="rounded-full" />
            <div className="flex flex-1 flex-col gap-1.5">
              <Skeleton className="h-3.5 w-36" />
              <Skeleton className="h-3 w-24" />
            </div>
            <Skeleton className="h-8 w-36" rounded="rounded-control" />
            <Skeleton className="h-3.5 w-24" />
            <Skeleton className="size-8" rounded="rounded-lg" />
          </div>
        ))}
      </div>
    </div>
  );
}
