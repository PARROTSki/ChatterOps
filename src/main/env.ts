/*
  Environment variables for tests, demos and development. Only a development copy reads them (`npm start`, `npm run
  dev`, the end-to-end test: Electron running this project's dist/ folder). An installed program ignores every one of
  them: on a chatter's computer they would fake the app in front, slow the screenshots down, or let the window load
  another page.

  CHATTEROPS_SERVER            the server's address (instead of the one built in: src/main/server.ts)
  CHATTEROPS_PROFILE           another app data folder (to run two copies side by side)
  CHATTEROPS_TEST=1            tests: no single-copy lock, no hiding to the tray on close, no start-at-login changes,
                               no quit dialog
  CHATTEROPS_SAMPLE_MS         how often activity is sampled (instead of the website's sampleEverySeconds)
  CHATTEROPS_SEND_MS           how often it's sent (instead of sendEverySeconds)
  CHATTEROPS_SHOT_MS           the screenshot interval (instead of shotEveryMinutes)
  CHATTEROPS_ALERTS_MS         how often an admin's alerts are checked (instead of every 15 s)
  CHATTEROPS_FAKE_FOREGROUND   "App|Title" (or "App|Title|x,y,w,h"): the app in front, instead of asking the system;
                               "@<file>" reads that from a file at each sample (a test can change it while running)
  CHATTEROPS_UPDATE_FEED       tests only (with CHATTEROPS_TEST=1): a stand-in for GitHub's API; updates are then
                               checked the Mac way against it, 1 s after the start (src/main/updates/)
  VITE_DEV_SERVER_URL          development: the window's page comes from Vite's dev server (scripts/dev.mjs)

  Not here, and read by an installed program too (it only checks the computer and quits, faking nothing):
  CHATTEROPS_SELF_TEST=1       the same as --self-test (src/main/selfTest.ts)
*/

export interface Env {
  test: boolean;
  server: string | null;
  profile: string | null;
  sampleMs: number | null;
  sendMs: number | null;
  shotMs: number | null;
  alertsMs: number | null;
  fakeForeground: string | null;
  /** Tests: where the Mac way asks for the latest release (a stand-in for https://api.github.com). */
  updateFeed: string | null;
  devServer: string | null;
}

/** What an installed program uses: none of them. */
export const NO_ENV: Env = {
  test: false,
  server: null,
  profile: null,
  sampleMs: null,
  sendMs: null,
  shotMs: null,
  alertsMs: null,
  fakeForeground: null,
  updateFeed: null,
  devServer: null,
};

/**
 * A development copy: Electron running this project's files, not an installed program. `packaged` is Electron's
 * app.isPackaged, which only looks at the executable's name (an installed ChatterOps.exe renamed to electron.exe says
 * false), so where the code runs from decides too: an installed program's is inside app.asar (`dir`: the main process's
 * __dirname). With the OnlyLoadAppFromAsar fuse (scripts/after-pack.cjs) the installed program can't run code from
 * anywhere else.
 */
export function isDevelopmentCopy(o: { packaged: boolean; dir: string }): boolean {
  return !o.packaged && !/\.asar([\\/]|$)/i.test(o.dir);
}

/** A number of milliseconds from the environment; anything odd (or under 100 ms) is ignored. */
export function msFrom(value: string | undefined): number | null {
  if (!value || !/^\d{1,9}$/.test(value.trim())) return null;
  const ms = Number(value.trim());
  return ms >= 100 ? ms : null;
}

function text(value: string | undefined): string | null {
  const v = value?.trim();
  return v ? v : null;
}

/** The variables above, read only by a development copy (`developmentCopy` false: none of them, NO_ENV). */
export function readEnv(source: NodeJS.ProcessEnv, developmentCopy: boolean): Env {
  if (!developmentCopy) return NO_ENV;
  return {
    test: source.CHATTEROPS_TEST === '1',
    server: text(source.CHATTEROPS_SERVER),
    profile: text(source.CHATTEROPS_PROFILE),
    sampleMs: msFrom(source.CHATTEROPS_SAMPLE_MS),
    sendMs: msFrom(source.CHATTEROPS_SEND_MS),
    shotMs: msFrom(source.CHATTEROPS_SHOT_MS),
    alertsMs: msFrom(source.CHATTEROPS_ALERTS_MS),
    // Kept as written: "App|Title" can have spaces that matter.
    fakeForeground: source.CHATTEROPS_FAKE_FOREGROUND ? source.CHATTEROPS_FAKE_FOREGROUND : null,
    // Only ever for tests: a real copy never asks anything but GitHub itself.
    updateFeed: source.CHATTEROPS_TEST === '1' ? text(source.CHATTEROPS_UPDATE_FEED) : null,
    devServer: text(source.VITE_DEV_SERVER_URL),
  };
}
