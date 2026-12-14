/*
  Hooks every page uses:
  - useApi(path, { poll }): GET a route, with loading / error / data, refetch, and polling that pauses while the
    window is hidden (and catches up when it's shown again; poll.ts). A page opened again shows its last answer at
    once (kept in memory per account) while it asks again. What it gives always belongs to the path asked for now.
  - useBridgeEvent(event, listener): listen to the main process.
  - useNow(ms) / useServerNow(ms): the time, re-rendering only the component that ticks.
*/
import { useCallback, useEffect, useRef, useState } from 'react';
import type { BridgeEvents } from '../../shared/bridge';
import { bridge } from './bridge';
import { startPolling } from './poll';
import { appStore, useStore } from './store';

/** The latest value in a ref, for callbacks that must not re-run effects. */
export function useLatest<T>(value: T): { readonly current: T } {
  const ref = useRef(value);
  ref.current = value;
  return ref;
}

/** Date.now(), updated every `everyMs`, on the boundary (all clocks tick together). */
export function useNow(everyMs = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const wait = () => everyMs - (Date.now() % everyMs) + 4;
    const tick = () => {
      setNow(Date.now());
      timer = setTimeout(tick, wait());
    };
    timer = setTimeout(tick, wait());
    return () => clearTimeout(timer);
  }, [everyMs]);
  return now;
}

/** The website's time (this computer's clock corrected), updated every `everyMs`. */
export function useServerNow(everyMs = 1000): number {
  const now = useNow(everyMs);
  const skew = useStore((s) => s.clockSkew);
  return now + skew;
}

/** Listens to an event from the main process while the component is shown. */
export function useBridgeEvent<K extends keyof BridgeEvents>(event: K, listener: (payload: BridgeEvents[K]) => void): void {
  const latest = useLatest(listener);
  useEffect(() => bridge().on(event, (payload) => latest.current(payload)), [event, latest]);
}

/** A value that settles `ms` after it stops changing (search boxes). */
export function useDebounced<T>(value: T, ms = 250): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return settled;
}

export interface ApiError {
  status: number;
  /** Words a person can read (the website's, or the main process's when it couldn't reach it). */
  error: string;
  code?: string;
}

export interface ApiState<T> {
  data: T | null;
  error: ApiError | null;
  /** The first answer is on its way (show skeletons). */
  loading: boolean;
  /** Another answer is on its way while data is showing (a quiet spinner at most). */
  refreshing: boolean;
  /** Asks again now; resolves when the answer is in. */
  refetch: () => Promise<void>;
  /** Changes the data in place (after a change the website answered with the new version). */
  setData: (update: T | null | ((previous: T | null) => T | null)) => void;
}

export interface UseApiOptions<T = unknown> {
  /** Ask again every this many ms (paused while the window is hidden). */
  poll?: number;
  /** Keep showing the old data while a new path loads (filters); default: start empty (skeletons). */
  keepPrevious?: boolean;
  /** Show the last answer for this path at once while asking again (default true). */
  remember?: boolean;
  /**
   * Each answer the website gives for the path (never a remembered one, nor a setData change): for a page that keeps
   * more than the last answer (Violations' older pages). Called with the path it answers.
   */
  onAnswer?: (data: T, path: string) => void;
}

/** The last answer of each GET, per account (memory only), so going back to a page doesn't flash skeletons. */
const answers = new Map<string, unknown>();
const MAX_ANSWERS = 80;

function answerKey(path: string): string {
  return `${appStore.getState().session?.me?.id ?? 0} ${path}`;
}

function rememberAnswer(path: string, data: unknown): void {
  const key = answerKey(path);
  answers.delete(key);
  answers.set(key, data);
  // A Map keeps insertion order: the first is the one used longest ago.
  if (answers.size > MAX_ANSWERS) answers.delete(answers.keys().next().value as string);
}

function rememberedAnswer<T>(path: string | null): T | null {
  return path === null ? null : ((answers.get(answerKey(path)) as T | undefined) ?? null);
}

/** Forgets every remembered answer (signing out). */
export function forgetAnswers(): void {
  answers.clear();
}

/**
 * GET a route of docs/API.md, e.g. useApi<LiveBoard>('/live', { poll: 10_000 }). `path` null = don't ask (yet).
 * Answers arriving for an older path or after a newer request are ignored, and what it gives always belongs to the path
 * asked for now: a new path never shows the old path's answer, not even for one frame (unless keepPrevious).
 */
export function useApi<T>(path: string | null, options: UseApiOptions<T> = {}): ApiState<T> {
  const { poll, keepPrevious = false, remember = true } = options;
  const onAnswer = useLatest(options.onAnswer);
  const [dataState, setDataState] = useState<T | null>(() => (remember ? rememberedAnswer<T>(path) : null));
  const [errorState, setError] = useState<ApiError | null>(null);
  const [inFlightState, setInFlight] = useState(path !== null);
  // The path the three above belong to.
  const [statePath, setStatePath] = useState(path);
  let data = dataState;
  let error = errorState;
  let inFlight = inFlightState;
  if (statePath !== path) {
    // A new path: its own answer from this render on (the remembered one until the website's comes); the old path's
    // only with keepPrevious. Set while rendering, as React allows, and given at once: the page never sees the old
    // path's answer under the new one. The effect below asks for it.
    setStatePath(path);
    inFlight = path !== null;
    setInFlight(inFlight);
    if (!keepPrevious) {
      data = remember ? rememberedAnswer<T>(path) : null;
      error = null;
      setDataState(data);
      setError(null);
    }
  }
  const sequence = useRef(0);
  const lastAnswerAt = useRef(0);
  const currentPath = useLatest(path);

  const load = useCallback(async () => {
    // Called for a path the page has left (an old closure: a toast's Undo, say): nothing to ask, nothing to disturb.
    if (path === null || currentPath.current !== path) return;
    const mine = ++sequence.current;
    setInFlight(true);
    const result = await bridge().api<T>('GET', path);
    // A newer request was made since, or the page asks for another path now: this answer is out of date.
    if (mine !== sequence.current || currentPath.current !== path) return;
    lastAnswerAt.current = Date.now();
    setInFlight(false);
    if (result.ok) {
      setDataState(result.data);
      if (remember) rememberAnswer(path, result.data);
      setError(null);
      const now = (result.data as { now?: unknown } | null)?.now;
      if (typeof now === 'string') appStore.getState().noteServerTime(now);
      onAnswer.current?.(result.data, path);
    } else {
      setError({ status: result.status, error: result.error, code: result.code });
    }
  }, [path, remember, currentPath, onAnswer]);

  // Ask for the path (a new one: what's on its way for the old one is out of date).
  useEffect(() => {
    if (path === null) return;
    void load();
    return () => {
      sequence.current++;
    };
    // load changes exactly when the path (or remember) does.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load]);

  // Ask again every `poll` ms. Stopped for good when the path or the poll changes, even while a request is on its way
  // (poll.ts): no loop is ever left behind asking for an old path.
  useEffect(() => {
    if (!poll || path === null) return;
    const stop = startPolling({ every: poll, run: load, hidden: () => document.hidden });
    const onVisible = () => {
      if (!document.hidden && Date.now() - lastAnswerAt.current > poll) void load();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      stop();
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [poll, path, load]);

  const setData = useCallback(
    (update: T | null | ((previous: T | null) => T | null)) => {
      // A change for a path the page has left would land on another path's answer: dropped.
      if (currentPath.current !== path) return;
      setDataState((previous) => {
        const next = typeof update === 'function' ? (update as (p: T | null) => T | null)(previous) : update;
        if (remember && path !== null) rememberAnswer(path, next);
        return next;
      });
    },
    [path, remember, currentPath],
  );

  return {
    data,
    error,
    loading: inFlight && data === null,
    refreshing: inFlight && data !== null,
    refetch: load,
    setData,
  };
}
