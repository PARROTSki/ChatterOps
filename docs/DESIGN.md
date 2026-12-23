# ChatterOps: design

A desktop program (Windows and macOS) for an OFM agency: chatters clock in and out and take breaks; while they're clocked
in, ChatterOps watches whether they're actually chatting and, when the Head Admin switches screenshots on, takes a
screenshot every 5 minutes; admins see who's chatting (and the screens), the breaks and the violations, and are notified. All data lives on the ChatterOps server (docs/API.md); the program
is only the client. The server's address is built in and never shown (src/main/server.ts).

The owner is not a developer. Every word on screen is plain, short and friendly. No jargon ("heartbeat", "token",
"sample" never appear on screen).

## Roles

| | Chatter | Admin | Head Admin |
|---|---|---|---|
| Clock in / out, breaks (a long one and short ones) | ✓ | | |
| Live screens, violations, shifts & breaks, alerts | | ✓ | ✓ |
| Chatter accounts, teams, sorting apps & sites | | ✓ | ✓ |
| The breaks (Settings) | | ✓ | ✓ |
| Admin accounts, the rest of Settings | | | ✓ |

The Head Admin is one account (`headadmin`) made by the website itself; it can never be deleted, switched off or demoted.

## The program (Electron)

```
src/shared/     types and helpers used by both sides: api.ts (the API's shapes), bridge.ts (window.chatterops),
                constants.ts, time.ts (Philippine Time)
src/main/       the main process: windows, tray, sign-in, the API client, the monitoring, notifications
src/preload/    exposes window.chatterops (bridge.ts) with contextBridge
src/renderer/   the window: React + Tailwind CSS
test/           unit tests (node:test via tsx) and an end-to-end test (Playwright's Electron support, under Xvfb on Linux)
```

Security: `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`, a strict Content-Security-Policy, no
navigation away from the app's own page, links open in the browser. The window never touches the network: it calls the
main process (`window.chatterops.api(...)`), which adds the token. The token is kept encrypted with Electron's
`safeStorage` (the system's keychain) in the user's app data folder. Screenshots are shown through the `co-img://` scheme,
served by the main process with the token (cached in memory).

### Windows and the tray
- Sign-in: a small window (440 × 600).
- Chatters: a compact window (440 × 640, not resizable below 400 × 560). Closing it hides it to the tray (menu bar on a
  Mac): monitoring keeps going. First time: a notification "ChatterOps is still running…".
- Admins: a large window (1280 × 820, at least 1024 × 680). Closing it also hides to the tray, so alerts keep arriving.
- Tray menu: the status line (chatters: "Clocked in · 2h 14m" / "On break until 3:15 PM" / "Not clocked in"; admins:
  "3 unread alerts"), Open ChatterOps, Clock in / Clock out, a line for each kind of break ("Take a break: 20 min (1
  left)", greyed out when none are left) or End break (chatters), Quit.
- Quitting while clocked in asks: "You're still clocked in. Clock out before quitting?" — Clock out and quit / Quit
  anyway (monitoring stops; the website will count you as inactive) / Cancel.
- One copy at a time (a second start shows the first window).
- "Start ChatterOps when the computer starts": on by default for chatters (set at their first sign-in), off for admins;
  a switch on the Account page. Started that way it opens hidden when a shift is open (monitoring carries on), else shows.

### The monitoring (chatters, while clocked in and not on a break)
- Every 15 s a sample: seconds since the last keyboard/mouse input (`powerMonitor.getSystemIdleTime()`), locked or asleep
  (`powerMonitor` lock / suspend events and `getSystemIdleState`), the app and window title in front, and how much the
  window in front changed (docs/API.md, "The screen-change number"). Chatting is decided on the website and doesn't depend
  on which chat software is used (Fanvue, OnlyFans, CreatorHero, Infloww, anything): typing or clicking + the window in
  front changing + it isn't something marked "Not chatting".
- The app in front:
  - Windows: one long-running hidden PowerShell process (a script written to the app data folder, run with
    `-NoProfile -NonInteractive -ExecutionPolicy Bypass -File`), which uses `GetForegroundWindow`, `GetWindowTextW` and
    `GetWindowThreadProcessId` through `Add-Type` and answers one JSON line per line it reads. Restarted when it stops.
  - macOS: `osascript -l JavaScript` with a script file: `NSWorkspace.frontmostApplication` for the app, and
    `CGWindowListCopyWindowInfo` for its front window's title (needs Screen Recording, which screenshots need anyway).
  - Linux (tests only): `xdotool` when it's installed; `CHATTEROPS_FAKE_FOREGROUND="App|Title"` for tests and demos.
  Each helper answers the app's name (a friendly one: "Google Chrome", not "chrome.exe", when it can), the window title, a
  window id (Windows: the window handle; macOS: the CGWindow number) and the window's bounds in screen pixels (Windows:
  physical pixels with the helper DPI-aware, turned into Electron's DIP with `screen.screenToDipRect`; macOS: points). The
  change is measured on that window's area (cut from its display's thumbnail); without bounds, on whole displays.
  A helper that fails gives `null` (the website then counts the sample as an unlisted app); never crashes the app.
- Every 30 s the samples go to `POST /my/activity` (≤ 300 a request). Kept in memory while the website can't be reached
  (6 hours at most). The answer is the chatter's state (status, minutes not chatting, captureNow…).
- Screenshots, only while the Head Admin has them switched on (`settings.screenshots`, off at first; a server from before
  the switch sends none: on): one right after clock-in (and after a break), then every `shotEveryMinutes`, and when an
  admin asks (`captureNow`). Each display separately, at most 1600 px wide, JPEG quality 62, queued on disk (the app data
  folder's `queue/`) and uploaded one at a time with retries (5 s doubling to 5 min). A 409 (`shift_closed`,
  `shots_off`…) drops the item. Switched off, the timer stops and the ones waiting on disk for that server are deleted;
  switched on during a shift, the next one is due as usual. Nothing is captured before the server's settings are known.
- Breaks: sampling and screenshots stop; the break ends by itself at `until` (the app asks the website for its state then).
- Power: sleep stops the timers; waking asks the website for the state (it may have clocked the shift out) and restarts.
- Warnings to the chatter (when `warnChatters`): a notification at `inactiveMinutes − 5` minutes not chatting, and when a
  break has 1 minute left and when it ends.
- macOS: the first capture asks for Screen Recording; until it's allowed the chatter sees a setup card (Open System
  Settings, then Quit & reopen) and can't clock in.
- Another computer: when the shift belongs to another device, the chatter sees "Your shift is running on <device>.
  Continue here?" → `POST /my/take-over`.
- Environment for tests: `CHATTEROPS_SERVER` (the server's address), `CHATTEROPS_PROFILE` (another app data folder, for
  running two copies), `CHATTEROPS_TEST=1` (no single-copy lock, no tray hiding on close, no start-at-login changes, no
  quit dialog), `CHATTEROPS_SAMPLE_MS`, `CHATTEROPS_SEND_MS`, `CHATTEROPS_SHOT_MS` (faster rounds),
  `CHATTEROPS_FAKE_FOREGROUND`. Only a development copy reads them (Electron running the project's files, not an
  installed program, which runs from app.asar: `src/main/env.ts`), and only it opens the developer tools. An installed
  program ignores them, refuses Chromium's remote debugging, and has its Electron fuses set when packaged
  (`scripts/after-pack.cjs`: no `ELECTRON_RUN_AS_NODE`, `NODE_OPTIONS` or `--inspect`; the app only from app.asar, checked
  against its hash on Windows and macOS).

### Alerts (admins)
The main process asks `GET /alerts?after=<last id it told about>` every 15 s while an admin is signed in (the window open
or not). New ones: a system notification each (more than 3 at once: one "5 new alerts"); clicking one opens the window on
the violation (or Teams for coverage). The unread count goes to the window (`alerts` event), the tray line and the dock /
taskbar badge. The first poll after sign-in only remembers the latest id (no old alerts as notifications).

## Look and feel

Calm, modern, roomy; easy on the eyes all day. Light and dark themes (following the system by default; a choice on the
Account page). Font: Inter (bundled, works offline). Icons: lucide-react. Numbers that tick use tabular figures.

### Colors (CSS variables; Tailwind v4 theme tokens map to them)

| Token | Light | Dark | Use |
|---|---|---|---|
| --bg | #F5F6FA | #0B0D12 | Window background |
| --surface | #FFFFFF | #12151C | Cards, panels |
| --surface-2 | #F0F2F7 | #181C25 | Inputs, hovers, table stripes |
| --border | #E3E6EE | #242A37 | Lines |
| --text | #0F172A | #E9ECF3 | Main text |
| --text-2 | #475569 | #A6AEC0 | Secondary text |
| --text-3 | #8A94A8 | #6C7589 | Hints |
| --primary | #5B5BD6 | #7B7BF0 | Brand, primary buttons, focus ring |
| --primary-soft | #ECECFC | #23234A | Selected nav item, soft badges |
| --danger | #DC2626 | #F87171 | Violations, destructive |
| --warning | #D97706 | #FBBF24 | Warnings |
| --success | #16A34A | #4ADE80 | Good |

State colors (`--state-<name>`): chatting #16A34A / #22C55E, other #D97706 / #F59E0B, idle #64748B / #94A3B8,
static #EA580C / #FB923C, locked #6B7280 / #9CA3AF, offline #9CA3AF / #6B7280 (with a dashed look where it's a bar),
break #0284C7 / #38BDF8, out #A1A9B8 / #4B5263. A state is never shown by color alone: a label or icon goes with it.

Brand: the ChatterOps mark is a rounded square with a gradient (#6366F1 → #8B5CF6) holding a white chat bubble with a
small pulse line; the wordmark "ChatterOps" in Inter Semibold. Radius 12 px for cards, 10 px for buttons and inputs.
Soft shadows in light mode (`0 1px 2px rgb(15 23 42 / .06), 0 4px 16px rgb(15 23 42 / .04)`), borders in dark mode.

### Components
Button (primary, secondary, ghost, danger; sm / md / lg; with an icon; loading state), Input, Select, Textarea, Toggle,
Segmented control, Badge / Pill, StatusPill (dot + label, colored by state), Avatar (initials on the team's color),
Card, Modal (Escape and the backdrop close it; focus kept inside; never steals focus on re-render), ConfirmDialog,
Drawer, Tabs, Tooltip, EmptyState (icon, one line, an action), Spinner / Skeleton, Toast, KPI tile, Timeline bar (one
colored stretch per segment, a tooltip with the time, state and app), Lightbox (a screenshot big: arrows / ← → move through
the set, the time and display, Escape closes), Alerts bell (a dropdown of the latest alerts, unread marked).

### Sign-in
A centered card on a soft gradient background: the mark, "Sign in to ChatterOps", Username, Password (show/hide),
"Sign in". Errors in words under the button (no server address anywhere: it's built in). After sign-in with `mustChangePassword`: "Choose your own password" (new, again), then the app.

### Chatter window
Header: the mark, their name, a menu (Account, Sign out).
- Not clocked in: a greeting ("Good afternoon, Mia"), a big round "Clock in" button (gradient, 168 px), under it:
  "While you're clocked in, ChatterOps checks that you're chatting and takes a screenshot of your screen every 5 minutes."
  (screenshots off: "…checks that you're chatting. No screenshots are taken.")
  Today: worked time, breaks. A notice when the last shift was closed for them ("You were clocked out at 2:15 PM because
  ChatterOps couldn't reach your computer for an hour").
- Clocked in: the shift timer big (02:14:33), a status pill ("Chatting" green / "Not chatting · 12 min" amber with a thin
  progress bar toward 30), a button for each kind of break the shift has ("20-minute break" with "1 left" under it, or
  "None left" and disabled; secondary, coffee icon; a kind with none a shift has no button) and under them "Clock out"
  (danger outline, after "Clock out now?" confirm). Rows: Last screenshot (3:41 PM; only while screenshots are on),
  Chatting this shift. A warning card when `notChattingMinutes ≥ inactiveMinutes − 5` ("You haven't been chatting for
  26 minutes. At 30, the admins are notified."). In small text: "Chatting counts in any chat app or site, while you're
  typing or clicking and the chat is moving."
- On a break: a big countdown ring (sky blue) "12:45 left", "Enjoy your break", "Back at 4:40 PM · 5-minute break 2 of 2"
  (only its name when a shift has one of them), "I'm back" button. At 0 it switches back by itself.
- Footer line: an eye icon "Monitoring on · next screenshot in 2 min" (screenshots off: "Monitoring on"; or "Offline: your activity is saved and sent when
  you're back online", or a problem in words).
- macOS without Screen Recording: a setup card instead of the clock button (Allow screen recording → steps → Quit &
  reopen).

### Admin window
Sidebar (236 px): the mark and wordmark; Live, Violations (a red count of open ones), Shifts, Chatters, Teams, Apps &
sites (a count of unsorted ones), Admins (Head Admin only), Settings; at the bottom the account (initials, name, role) opening a menu: Account, Theme, Sign out.
Top of each page: title, a one-line subtitle, actions on the right, the alerts bell.

- **Live**: KPI tiles (Clocked in, Chatting now, Not chatting 10+ min, On break, Violations today). Team filter (All
  teams, then each team as a colored chip with its count). A red banner per team with coverage on and nobody clocked in
  ("Night team: nobody has been clocked in since 2:10 PM (25 min)"). A responsive grid of chatter cards (2–4 columns):
  the latest screenshot 16:9 (several displays: the main one, with "+1 screen"; none yet: a placeholder "Waiting for the
  first screenshot"), the status pill over its top-left corner, "4 min ago" over its bottom-right; under it the avatar,
  name, team dot; the app and title in front (truncated); a thin bar "Not chatting 12 of 30 min" (amber past half, red
  past 25), or on a break "20-minute break: nothing is captured"; chips: shift time, breaks (count), violations this
  shift. Card menu: Open shift, Take a screenshot now,
  Clock out (confirm). Clicking the picture opens the Lightbox on this shift's screenshots. Screenshots off: no picture
  and no Take a screenshot now; the status pill sits in a strip at the top of the card, and the page's subtitle says
  "Screenshots are off (Settings)". Below the grid: "Not clocked
  in" (compact rows: avatar, name, team, last clock-out). Refreshes every 10 s.
- **Shift** (page or wide drawer, from Live, Shifts or a violation): name, team, clock-in → out, worked, breaks, chatting
  %, violations; the timeline bar of the whole shift with a legend; Breaks (each: start → end, minutes, which kind by its
  length and how it ended: "20-minute break · ended by itself");
  Violations (cards); Screenshots grid by time (newest first), each opening the Lightbox.
- **Violations**: tabs Open (count) / Confirmed / Dismissed / All; filters team and chatter; cards: a red icon, "Not
  chatting for 30 min", the chatter and team, the time range, the summary, a stacked bar by state, the top apps, up to 4
  screenshot thumbnails; buttons Confirm, Dismiss, a note; "Load more". Clicking opens the detail (minute timeline,
  screenshots big).
- **Shifts**: range (Today, Yesterday, Last 7 days, Last 30 days), team, chatter; a table: Chatter, Team, Day, Clock in
  → out, Worked, Breaks (count · minutes), Chatting %, Violations; a running shift marked "Now". A row opens the Shift.
- **Chatters**: "Add chatter"; a search; rows: avatar, name, @username, team (a select right there), Clocked in /
  Not clocked in / Switched off, last seen and app version; a menu: Edit, New password, Sign out everywhere, Switch
  off / on, Delete (confirm, says what's deleted). Add chatter: Name, Username (filled from the name), Team, a temporary
  password (made for them, Copy, New one) → then "Give these to Mia: username … password …" with "Copy both".
- **Teams**: cards: color, name, members (avatars), "2 of 5 clocked in", coverage line ("Alert when nobody's clocked in
  for 15 min · All day" or "· 8:00 AM – 4:00 PM"). Add / edit: name, color (10 swatches), coverage switch, hours (All
  day / Set hours with two time fields). "Members" opens a checklist of chatters.
- **Apps & sites**: how ChatterOps decides, in two lines ("Someone is chatting when they type or click in a chat app or
  site and its window changes. Apps and sites that aren't sorted count as chatting." — or "as not chatting" per
  `unlistedCounts`). Range (Today, 7 days, 30 days), a search, filters All / Unsorted / Chatting / Not chatting. Rows: an
  icon (globe for sites, app window for apps), the name, an example title (muted, one line), time used and by how many
  chatters, how it counts now (a pill: Chatting / Not chatting / Unsorted → counts as …, with "built-in" or "set by
  Mia" in small text), and two buttons "Chatting" / "Not chatting" (the current one pressed; "Undo" for a rule). "Add an
  app or site" (a word or name + Chatting / Not chatting) for ones not seen yet. The built-in words in a folded section.
- **Admins** (Head Admin): the Head Admin first (a crown, "Can't be removed"), then admins with the same actions as
  chatters; Add admin.
- **Settings**: cards Monitoring (inactive after, keyboard/mouse counts for, the window must change, apps and sites
  that aren't sorted count as: Chatting / Not chatting, with a link to Apps & sites), Breaks (how long a long one lasts and
  how many a shift, the same for the short ones; 0 a shift = none), Team coverage, Automatic
  clock-out, Screenshots (Take screenshots on / off, the interval while on, keep days, evidence days, max MB with the space
  used and free; a server from before the switch: no switch shown), Chatter
  warnings; a sticky save
  bar when something changed; an admin can change the breaks only, and a notice at the top says so.
- **Account**: name, username, role; change password; theme (System / Light / Dark); start at login; notifications; the
  server address; the app's version; Sign out.

Empty states say what to do ("No chatters yet. Add your first chatter."). Errors say what happened and what to try, in
words. Loading shows skeletons, never a blank page. Everything works at the minimum window size.
