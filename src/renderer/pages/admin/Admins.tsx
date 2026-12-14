/*
  Admins (docs/DESIGN.md "Admins"; the Head Admin only): the Head Admin first (it can't be removed), then the admins,
  with the same actions as chatters. "Add admin" makes an account with a temporary password to hand over.
*/
import { ShieldCheck, UserRoundPlus } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { UserView } from '../../../shared/api';
import { Button, EmptyState, Page, PageError, PageHeader } from '../../components';
import { count } from '../../lib/format';
import { useStore } from '../../lib/store';
import { AccountRow, AddAccountDialog, useAccountActions } from './accounts';
import { RowsSkeleton } from './Chatters';
import { Notice, RefreshProblem, SectionTitle, useDirectory } from './parts';
import type { PageProps } from './routes';

export function Admins(_: PageProps) {
  const me = useStore((s) => s.session?.me);
  const { data, error, loading, refreshing, refetch, setData, users, teams } = useDirectory({ poll: 30_000 });
  const [adding, setAdding] = useState(false);

  const taken = useMemo(() => new Set(users.map((u) => u.username.toLowerCase())), [users]);
  const head = users.find((u) => u.role === 'head');
  const admins = users.filter((u) => u.role === 'admin').sort((a, b) => Number(a.disabled) - Number(b.disabled) || a.name.localeCompare(b.name));

  const changed = (user: UserView) => {
    setData((d) => (d ? { ...d, users: d.users.some((u) => u.id === user.id) ? d.users.map((u) => (u.id === user.id ? user : u)) : [...d.users, user] } : d));
    void refetch();
  };
  const actions = useAccountActions({
    onChanged: changed,
    onDeleted: (id) => {
      setData((d) => (d ? { ...d, users: d.users.filter((u) => u.id !== id) } : d));
      void refetch();
    },
    taken,
  });

  // Only the Head Admin opens this page (the menu hides it from admins); just in case, say so.
  if (me && me.role !== 'head') {
    return (
      <Page>
        <PageHeader title="Admins" subtitle="Who can see the screens and review violations." />
        <Notice tone="neutral" title="Only the Head Admin manages admin accounts." />
      </Page>
    );
  }

  return (
    <Page>
      <PageHeader
        title="Admins"
        subtitle="Who can see the screens, review violations and manage chatters. Only you add and remove them."
        refreshing={refreshing}
        actions={
          <Button variant="primary" icon={UserRoundPlus} onClick={() => setAdding(true)} disabled={!data}>
            Add admin
          </Button>
        }
      />

      {error && !data ? <PageError title="Admins couldn’t be loaded" error={error.error} onRetry={refetch} /> : null}
      {error && data ? <RefreshProblem error={error.error} /> : null}
      {loading ? <RowsSkeleton rows={3} /> : null}

      {data ? (
        <div className="flex flex-col gap-8">
          {head ? (
            <section aria-label="Head Admin">
              <ul className="card @container overflow-hidden">
                <AccountRow user={head} me={head.id === me?.id} menu={null} />
              </ul>
              <p className="mt-2 text-xs text-text-3">
                Everything an admin can do, plus admin accounts and Settings. It can’t be switched off or deleted; change your own password on the
                Account page.
              </p>
            </section>
          ) : null}

          <section aria-label="Admins">
            <SectionTitle title="Admins" count={admins.length} />
            {admins.length ? (
              <ul className="card @container overflow-hidden">
                {admins.map((u) => (
                  <AccountRow key={u.id} user={u} me={u.id === me?.id} menu={actions.menuFor(u)} />
                ))}
              </ul>
            ) : (
              <div className="card">
                <EmptyState
                  compact
                  icon={ShieldCheck}
                  title="No other admins yet"
                  body="Add someone to help review violations and look after the chatters. They can’t change Settings or other admins."
                  action={
                    <Button variant="primary" icon={UserRoundPlus} onClick={() => setAdding(true)}>
                      Add admin
                    </Button>
                  }
                />
              </div>
            )}
            {admins.length ? (
              <p className="mt-2 text-xs text-text-3">
                {count(admins.filter((a) => !a.disabled).length, 'admin')} can sign in. They see every chatter and team; only you change Settings and admin accounts.
              </p>
            ) : null}
          </section>
        </div>
      ) : null}

      <AddAccountDialog role="admin" open={adding} onClose={() => setAdding(false)} teams={teams} taken={taken} onCreated={changed} />
      {actions.dialogs}
    </Page>
  );
}
