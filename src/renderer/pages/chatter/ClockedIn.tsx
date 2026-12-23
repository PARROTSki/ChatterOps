import { Camera, CircleAlert, Coffee, LogOut, MessagesSquare, TriangleAlert } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import type { ActivityState, BreakKind, ChatterState } from '../../../shared/api';
import type { MonitorState } from '../../../shared/bridge';
import { shotsOn } from '../../../shared/settings';
import { Button, ConfirmDialog, ProgressBar, StatusPill, Stopwatch, notChattingTone } from '../../components';
import { clock, count, duration, minutesText } from '../../lib/format';
import { clockOut, startBreak } from './actions';

/** Why it isn't counting as chatting, said to the chatter (so they can fix it). */
function notChattingReason(status: ActivityState, app: string | null): string | null {
  switch (status) {
    case 'other':
      return app ? `${app} doesn’t count as chatting.` : 'The app in front doesn’t count as chatting.';
    case 'idle':
      return 'No typing or clicking for a few minutes.';
    case 'static':
      return 'Your chat window hasn’t changed for a few minutes.';
    case 'locked':
      return 'Your screen is locked.';
    case 'offline':
      return 'Your activity isn’t reaching the server.';
    default:
      return null;
  }
}

/** Clocked in: the shift's timer, whether it counts as chatting, breaks and clocking out. */
export function ClockedIn({ state, monitor }: { state: ChatterState; monitor: MonitorState }) {
  const shift = state.shift!;
  const { settings } = state;
  const [busy, setBusy] = useState<BreakKind | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmOut, setConfirmOut] = useState(false);

  const limit = settings.inactiveMinutes;
  const notChatting = shift.notChattingMinutes;
  const chatting = shift.status === 'chatting';
  const warn = settings.warnChatters && notChatting >= limit - 5;
  const lastShot = monitor.lastShotAt ?? shift.lastShotAt;
  const reason = chatting ? null : notChattingReason(shift.status, shift.app);

  const takeBreak = async (kind: BreakKind) => {
    setBusy(kind);
    setError(null);
    setError(await startBreak(kind));
    setBusy(null);
  };

  return (
    <div className="flex min-h-full flex-col px-6 pt-5 pb-4">
      {/* Centered when there's room; scrolls when the warning makes it taller than the window. */}
      <div className="my-auto flex flex-col gap-3">
        <section className="text-center" aria-label="Your shift">
          <p className="text-[13px] text-text-2">Clocked in at {clock(shift.clockIn)}</p>
          <Stopwatch since={shift.clockIn} className="mt-1 block text-[44px] leading-none font-semibold tracking-tight text-text tabular-nums" />
        </section>

        <section className="flex flex-col items-center gap-2" aria-label="Chatting right now">
          <StatusPill
            state={chatting ? 'chatting' : shift.status === 'static' ? 'static' : 'other'}
            label={chatting ? 'Chatting' : `Not chatting · ${minutesText(notChatting)}`}
            size="lg"
            title={null}
          />
          {reason ? <p className="text-center text-[13px] text-text-2">{reason}</p> : null}
          {!chatting || notChatting > 0 ? (
            <div className="mt-0.5 w-full max-w-[300px]">
              <ProgressBar
                value={notChatting}
                max={limit}
                tone={notChattingTone(notChatting, limit)}
                height={5}
                label={`Not chatting: ${notChatting} of ${limit} minutes`}
              />
              <p className="mt-1.5 flex justify-between text-2xs text-text-3 tabular-nums">
                <span>Not chatting</span>
                <span>
                  {notChatting} of {limit} min
                </span>
              </p>
            </div>
          ) : null}
        </section>

        {warn ? (
          <div role="alert" className="flex items-start gap-3 rounded-card border border-danger/30 bg-danger/8 px-4 py-3">
            <TriangleAlert size={18} aria-hidden className="mt-0.5 shrink-0 text-danger" />
            <p className="text-[13px] leading-snug text-pretty text-text">
              <span className="font-semibold">You haven’t been chatting for {count(notChatting, 'minute')}.</span> At {limit}, the admins are
              notified.
            </p>
          </div>
        ) : null}

        <section aria-label="Actions">
          <div className="flex flex-wrap gap-2.5">
            {shift.breakChoices.map((c) => (
              <Button
                key={c.kind}
                icon={Coffee}
                onClick={() => void takeBreak(c.kind)}
                loading={busy === c.kind}
                disabled={!c.left || busy !== null}
                className="h-12 flex-1"
              >
                <span className="flex flex-col items-start leading-tight">
                  {c.minutes}-minute break
                  <span className="text-xs font-normal text-text-2">{c.left ? `${c.left} left` : 'None left'}</span>
                </span>
              </Button>
            ))}
            <Button variant="danger-outline" icon={LogOut} onClick={() => setConfirmOut(true)} className="h-10 basis-full">
              Clock out
            </Button>
          </div>
          {error ? (
            <p role="alert" className="mt-2 flex items-start gap-2 text-[13px] leading-snug text-danger-ink">
              <CircleAlert size={16} aria-hidden className="mt-px shrink-0" />
              {error}
            </p>
          ) : null}
        </section>

        <dl className="card divide-y divide-border px-4">
          {shotsOn(settings) ? (
            <Row icon={<Camera size={15} aria-hidden />} label="Last screenshot">
              {lastShot ? clock(lastShot) : 'Not yet'}
            </Row>
          ) : null}
          <Row icon={<MessagesSquare size={15} aria-hidden />} label="Chatting this shift">
            {duration(shift.chattingMinutes)}
          </Row>
        </dl>
      </div>

      <p className="pt-4 text-center text-xs leading-relaxed text-balance text-text-3">
        Chatting counts in any chat app or site, while you’re typing or clicking and the chat is moving.
      </p>

      <ConfirmDialog
        open={confirmOut}
        onClose={() => setConfirmOut(false)}
        icon={LogOut}
        tone="danger"
        title="Clock out now?"
        body={`Your shift ends and ChatterOps stops checking. You’ve been clocked in for ${duration(shift.minutes)}.`}
        confirmLabel="Clock out"
        cancelLabel="Keep working"
        onConfirm={async () => {
          const problem = await clockOut();
          if (problem) {
            setError(problem);
          }
        }}
      />
    </div>
  );
}

function Row({ icon, label, children }: { icon: ReactNode; label: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4 py-2">
      <dt className="flex items-center gap-2 text-[13px] text-text-2">
        <span className="text-text-3">{icon}</span>
        {label}
      </dt>
      <dd className="text-[13px] font-medium text-text tabular-nums">{children}</dd>
    </div>
  );
}
