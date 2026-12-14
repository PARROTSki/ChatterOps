import clsx from 'clsx';
import { Bell, BellOff, CheckCheck, ChevronRight, ShieldAlert, UsersRound } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { AlertList, AlertView } from '../../shared/api';
import { bridge } from '../lib/bridge';
import { ago } from '../lib/format';
import { useApi } from '../lib/hooks';
import { useStore } from '../lib/store';
import { Badge } from './Badge';
import { Popover } from './Menu';
import { Skeleton } from './Skeleton';
import { Tooltip } from './Tooltip';

/** Admins: the bell at the top of each page, with the latest alerts. Opening it marks them as seen. */
export function AlertsBell() {
  const unread = useStore((s) => s.unread);
  const version = useStore((s) => s.alertsVersion);
  const setUnread = useStore((s) => s.setUnread);
  const navigate = useStore((s) => s.navigate);
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  const { data, loading, error, refetch } = useApi<AlertList>(open ? '/alerts?limit=20' : null);

  // New alerts arrived while the list is open: show them.
  useEffect(() => {
    if (open) void refetch();
    // Only on arrivals.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version]);

  const markSeen = async () => {
    if (!data?.latestId) return;
    setUnread(await bridge().alerts.markSeen(data.latestId));
  };

  const close = () => {
    setOpen(false);
    if (unread > 0) void markSeen();
  };

  const openAlert = (alert: AlertView) => {
    close();
    if (alert.kind === 'violation' && alert.violationId) navigate('violation', { id: alert.violationId });
    else navigate('teams');
  };

  return (
    <>
      <Tooltip content={unread ? `${unread} unread ${unread === 1 ? 'alert' : 'alerts'}` : 'Alerts'} disabled={open}>
        <button
          ref={anchor}
          type="button"
          aria-label={unread ? `Alerts, ${unread} unread` : 'Alerts'}
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => (open ? close() : setOpen(true))}
          className={clsx(
            'relative inline-flex size-9 items-center justify-center rounded-control border border-border bg-surface text-text-2 transition-colors hover:bg-surface-2 hover:text-text',
            open && 'bg-surface-2 text-text',
          )}
        >
          <Bell size={18} aria-hidden />
          {unread > 0 ? (
            <span className="absolute -top-1.5 -right-1.5 inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-danger-strong px-1 text-2xs font-semibold text-white tabular-nums ring-2 ring-bg">
              {unread > 99 ? '99+' : unread}
            </span>
          ) : null}
        </button>
      </Tooltip>
      <Popover open={open} onClose={close} anchor={anchor} align="end" role="dialog" ariaLabel="Alerts" className="w-[380px] p-0">
        <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
          <p className="text-sm font-semibold text-text">Alerts</p>
          {unread > 0 ? (
            <button
              type="button"
              onClick={() => void markSeen()}
              className="inline-flex items-center gap-1.5 rounded-md px-1.5 py-1 text-xs font-medium text-primary hover:bg-primary-soft"
            >
              <CheckCheck size={14} aria-hidden /> Mark all as seen
            </button>
          ) : null}
        </div>
        <div className="max-h-[420px] overflow-y-auto p-1.5">
          {loading ? (
            <div className="flex flex-col gap-3 p-2.5">
              {[0, 1, 2].map((i) => (
                <div key={i} className="flex gap-3">
                  <Skeleton className="size-8" rounded="rounded-full" />
                  <div className="flex flex-1 flex-col gap-2">
                    <Skeleton className="h-3 w-3/4" />
                    <Skeleton className="h-3 w-1/2" />
                  </div>
                </div>
              ))}
            </div>
          ) : error && !data ? (
            <p className="p-4 text-[13px] text-danger-ink">{error.error}</p>
          ) : data && data.alerts.length === 0 ? (
            <div className="flex flex-col items-center px-6 py-10 text-center">
              <BellOff size={22} aria-hidden className="mb-2 text-text-3" />
              <p className="text-[13px] font-medium text-text">No alerts yet</p>
              <p className="mt-0.5 text-xs text-text-2">Violations and teams with nobody clocked in show up here.</p>
            </div>
          ) : (
            data?.alerts.map((alert) => <AlertRow key={alert.id} alert={alert} onOpen={() => openAlert(alert)} />)
          )}
        </div>
        <div className="border-t border-border p-1.5">
          <button
            type="button"
            onClick={() => {
              close();
              navigate('violations');
            }}
            className="flex w-full items-center justify-center gap-1 rounded-lg py-2 text-[13px] font-medium text-text-2 transition-colors hover:bg-surface-2 hover:text-text"
          >
            See all violations <ChevronRight size={14} aria-hidden />
          </button>
        </div>
      </Popover>
    </>
  );
}

function AlertRow({ alert, onOpen }: { alert: AlertView; onOpen: () => void }) {
  const isViolation = alert.kind === 'violation';
  const Icon = isViolation ? ShieldAlert : UsersRound;
  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex w-full gap-3 rounded-lg px-2.5 py-2.5 text-left transition-colors hover:bg-surface-2 focus-visible:bg-surface-2"
    >
      <span
        className={clsx(
          'mt-0.5 inline-flex size-8 shrink-0 items-center justify-center rounded-full',
          isViolation ? 'bg-danger/12 text-danger-ink' : 'bg-warning/15 text-warning-ink',
        )}
      >
        <Icon size={16} aria-hidden />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-start gap-2">
          <span className={clsx('min-w-0 flex-1 text-[13px] leading-snug text-text', alert.unread ? 'font-semibold' : 'font-medium')}>
            {alert.title}
          </span>
          {alert.unread ? <span aria-label="Unread" className="mt-1.5 size-2 shrink-0 rounded-full bg-primary" /> : null}
        </span>
        {alert.body ? <span className="mt-0.5 line-clamp-2 block text-xs leading-snug text-text-2">{alert.body}</span> : null}
        <span className="mt-1 flex items-center gap-2 text-2xs text-text-3">
          {ago(alert.createdAt)}
          {alert.resolvedAt ? (
            <Badge tone="success" title={alert.resolvedNote ?? undefined}>
              Resolved
            </Badge>
          ) : null}
        </span>
      </span>
    </button>
  );
}
