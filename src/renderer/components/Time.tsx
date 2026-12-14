/*
  Text that changes with time. Each one re-renders only itself (useServerNow), never the page around it.
*/
import { ago, countdown, stopwatch } from '../lib/format';
import { useServerNow } from '../lib/hooks';

/** "02:14:33" since a time (a running shift). */
export function Stopwatch({ since, className }: { since: string; className?: string }) {
  const now = useServerNow(1000);
  return (
    <span className={className} role="timer">
      {stopwatch(now - Date.parse(since))}
    </span>
  );
}

/** "12:45" left until a time (a break). */
export function Countdown({ until, className }: { until: string; className?: string }) {
  const now = useServerNow(1000);
  return (
    <span className={className} role="timer">
      {countdown(Date.parse(until) - now)}
    </span>
  );
}

/** "4 min ago", refreshed every 15 seconds. */
export function TimeAgo({ at, className, prefix }: { at: string; className?: string; prefix?: string }) {
  const now = useServerNow(15_000);
  return (
    <time dateTime={at} className={className}>
      {prefix}
      {ago(at, now)}
    </time>
  );
}

/** Minutes since a time, as a number (for "nobody since 2:10 PM (25 min)"). */
export function MinutesSince({ at, className }: { at: string; className?: string }) {
  const now = useServerNow(15_000);
  const minutes = Math.max(0, Math.floor((now - Date.parse(at)) / 60_000));
  return <span className={className}>{minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`}</span>;
}
