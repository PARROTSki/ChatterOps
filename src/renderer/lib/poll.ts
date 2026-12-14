/*
  Asking again every so often (useApi's polling), as plain code with no React or page in it, so it's unit-tested: one
  round at a time, the next one `every` ms after the last one finished, skipped while the window is hidden.

  Stopping it is for good, even in the middle of a round: that round's request still finishes (useApi ignores an answer
  that's out of date), but no round comes after it. A page that moves on (another filter, another page) while a request
  is on its way would otherwise leave a loop behind, asking for the old address forever.
*/

export interface PollOptions {
  /** How long after a round finished the next one starts (ms). */
  every: number;
  /** One round: asks the website. */
  run(): Promise<unknown>;
  /** The window is hidden: the round is skipped (the next one still comes). */
  hidden?(): boolean;
}

/** Starts polling; the function it gives stops it. */
export function startPolling(o: PollOptions): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const round = async (): Promise<void> => {
    timer = null;
    if (stopped) return;
    if (!o.hidden?.()) {
      try {
        await o.run();
      } catch {
        // The next round asks again.
      }
    }
    // Stopped while that round was on its way: nothing more.
    if (stopped) return;
    timer = setTimeout(() => void round(), o.every);
  };

  timer = setTimeout(() => void round(), o.every);
  return () => {
    stopped = true;
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };
}
