# ChatterOps HTTP API

ChatterOps keeps all of its data on its server. Everything lives under:

    <server>/api/chatterops/...        e.g. https://chatterops.example.com/api/chatterops/login

The server's address is built into the program (README, "The server's address"). The TypeScript shapes of every request
and answer are in `src/shared/api.ts` (the desktop app) and are mirrored by the server's own code. Change both together.

## Conventions

- JSON in and out (`Content-Type: application/json`), except screenshot uploads (raw `image/jpeg`) and screenshot files.
- Times are ISO 8601 UTC strings (`2026-12-11T06:30:00.000Z`). The app shows them in Philippine Time (Asia/Manila).
  "Days" (today, date filters) are Philippine calendar days, `YYYY-MM-DD`.
- Every request from the app carries:
  - `Authorization: Bearer <token>` (all but `POST /login` and `GET /ping`)
  - `X-ChatterOps-Device: <device id>` (a random UUID the app keeps for the computer)
  - `X-ChatterOps-Version: <app version>` and `X-ChatterOps-Platform: win32 | darwin | linux`
- The app makes every request from Electron's main process (Node's fetch), so there is no `Origin` header and no CORS.
- Errors: an HTTP status and `{"error": "<words a person can read>", "code"?: "<machine code>"}`.

| Status | code | Meaning |
|---|---|---|
| 400 | `invalid` (or none) | Something sent is wrong; `error` says what. |
| 401 | `signed_out` | No token, an unknown or expired token, or the account was switched off or deleted. The app goes back to sign-in. |
| 403 | `password_change` | The account must choose its own password first (`POST /me/password`). |
| 403 | `forbidden` | This role can't do that. |
| 404 | `not_found` | |
| 409 | `clocked_in`, `not_clocked_in`, `on_break`, `not_on_break`, `break_limit`, `other_device`, `shift_closed`, `taken`, `shots_off` | State conflicts (details in `error`). |
| 413 | `too_big` | Upload (or a JSON body) too big. |
| 415 | `not_jpeg` | A screenshot that isn't a JPEG. |
| 429 | `too_many` | Too many sign-in tries or wrong passwords (wait), or too much activity or too many screenshots at once. |
| 507 | `disk_full` | The server is nearly out of disk space; the app keeps the screenshot and tries later. |

## Roles

- `head` — the Head Admin. Exactly one, made by the server (username `headadmin`), can never be deleted, switched off
  or demoted. Everything an admin can do, plus admin accounts and all of Settings.
- `admin` — makes chatter accounts, teams, sees Live, violations, shifts, screenshots, alerts; in Settings changes the
  breaks.
- `chatter` — clocks in and out and takes breaks. Monitored while clocked in.

A chatter's token on an admin route answers 403 `forbidden`; an admin's token on a chatter route too.

## Sign-in and account

### `GET /ping`  (no token)
`{ "ok": true, "now": iso, "name": "ChatterOps" }` — the app's "is this the right server?" check.

### `POST /login`
Body `{ username, password, deviceName? }` (deviceName e.g. "DESKTOP-4KQ2 (Windows)", ≤ 80 chars).
- 200 `{ token, expiresAt, me: Me, settings: PublicSettings, now }`
- 401 `{error: "Wrong username or password."}`; 403 switched off (`"This account is switched off. Ask an admin."`);
  429 `too_many` after 10 failures for a username or 30 for an address within 15 minutes, while the whole server has had
  30 wrong passwords in the last minute, or while 8 password checks are already running (try again in a moment).
Tokens: 32 random bytes (base64url); only their SHA-256 is stored; valid 30 days, renewed while used.

### `POST /logout` → `{ ok: true }` (the token stops working)

### `GET /me` → `{ me: Me, settings: PublicSettings, now }`
Works while `mustChangePassword` is true (the only routes that do: `GET /me`, `POST /me/password`, `POST /logout`).

### `POST /me/password`
Body `{ current, next }` (next: 8–200 characters, not the same as current) → `{ me }`.
Clears `mustChangePassword`; every other token of the account stops working. A wrong `current` is 400 and counts as a
failed sign-in for the account and the address (429 `too_many` as at `POST /login`).

### `PATCH /me`
Body `{ name }` (1–60 characters) → `{ me }`.

## Chatters (role `chatter` only)

### `GET /my/state` → `ChatterState`
### `POST /my/clock-in` → `ChatterState`   (409 `clocked_in`)
The shift belongs to the device that clocked in (`X-ChatterOps-Device`).
### `POST /my/clock-out` → `ChatterState`  (409 `not_clocked_in`; an open break ends at the clock-out)
### `POST /my/break` → `ChatterState`
Body `{ kind: 'long' | 'short' }`. How long each kind lasts and how many a shift has are in Settings;
`shift.breakChoices` says what the shift has now and how many are left. A break ends by itself at `until`. It counts as
taken once it starts (coming back early gives nothing back), and keeps its length when the settings change.
400 another `kind`; 409 `not_clocked_in`, `on_break`, `break_limit` (none of that kind left, or switched off).
### `POST /my/break/end` → `ChatterState`  (409 `not_on_break`)
### `POST /my/take-over` → `ChatterState`
The shift was started on another computer: this device takes it over (the other one gets 409 `other_device` from then on).

### `POST /my/activity`
Body `{ shiftId: number, samples: ActivitySample[] }` (1–300 samples; the app sends every 30 s and splits a backlog).
- 200 `{ state: ChatterState, stored: number }`.
- Samples are placed in time by the server: `at = time received − sample.ago` (so the computer's clock doesn't matter).
  Samples older than 12 hours, or outside the shift (before its clock-in, after its clock-out, inside a break) are dropped.
- A shift already closed still takes the samples that fall inside it (an upload that waited while offline), and the
  answer's `state.shift` is null (or the new shift): the app then stops monitoring.
- 404 when `shiftId` isn't one of the chatter's shifts; 409 `other_device` when the shift belongs to another device;
  429 `too_many` past 20 requests a minute for a shift (send the rest a moment later).

### `PUT /my/shots?shiftId=&capture=&ago=&screen=&screens=&width=&height=`
Raw body: one display's screenshot as `image/jpeg` (≤ 6 MB, checked by its first bytes FF D8 FF).
`capture` = an id the app gives one capture (the same for all its displays; letters, digits, `-`, ≤ 40), `ago` = ms since
it was taken (≤ 12 hours), `screen` = 0-based display index (0 = main display), `screens` = how many displays were
captured at that moment, `width`/`height` = its size in pixels. The same `capture` + `screen` sent twice (a retry after a
lost answer) is stored once (201 with the first id).
- 201 `{ id }`. 409 `shots_off` while screenshots are switched off (Settings: the app drops it, and an app that knows
  the setting takes none); 409 `shift_closed` when the time isn't inside the shift (the app drops it); 409
  `other_device`; 413 `too_big`; 415 `not_jpeg`; 429 `too_many` (over 60 images for a shift in 10 minutes); 507
  `disk_full`.

## Admins (roles `admin` and `head`)

### `GET /live` → `LiveBoard`
Every active chatter (clocked in first), each team with its coverage state, unread alerts. Polled every 10 s by the app.

### Accounts
- `GET /users` → `{ users: UserView[], teams: TeamView[] }` — chatters and admins (an admin sees admins read-only).
- `POST /users` body `{ role: 'chatter' | 'admin', username, name, password, teamId? }` → 201 `{ user }`.
  Admins make chatters only; the Head Admin makes both. Username: 3–32 of letters, digits, `.`, `_`, `-`, starting
  with a letter or digit; unique in any letter case. The new account must choose its own password at first sign-in.
- `PATCH /users/:id` body any of `{ name, username, teamId (null = no team), disabled }` → `{ user }`.
  Admins change chatters; the Head Admin changes chatters and admins. The Head Admin can't be switched off. Switching an
  account off signs it out everywhere and clocks it out.
- `POST /users/:id/password` body `{ password }` → `{ user }` — a new temporary password: they must choose their own
  at the next sign-in; signed out everywhere.
- `POST /users/:id/sign-out` → `{ ok: true }`.
- `DELETE /users/:id` → `{ ok: true }` — deletes the account with its shifts, activity, screenshots and violations.
  Never the Head Admin (403); an admin only by the Head Admin.
- `POST /users/:id/capture` → `{ ok: true, askedAt }` — "take a screenshot now": the chatter's app gets
  `shift.captureNow = true` with its next activity answer (within ~30 s). 409 `not_clocked_in`, `on_break`, `shots_off`
  (screenshots are switched off; `captureNow` is never true then).
- `POST /users/:id/clock-out` → `{ ok: true }` — an admin clocks a chatter out (closedBy `admin`).

### Teams
- `GET /teams` → `{ teams: TeamView[] }`
- `POST /teams` body `{ name, color, coverage, coverFrom, coverTo }` → 201 `{ team }`
  `color` `#RRGGBB`; `coverage` true = alert the admins when nobody of the team is clocked in for
  `settings.coverMinutes`; `coverFrom`/`coverTo` `HH:MM` Philippine Time (both or neither; neither = all day;
  from later than to = overnight, e.g. 22:00–06:00).
- `PATCH /teams/:id` body any of the same → `{ team }`
- `DELETE /teams/:id` → `{ ok: true }` (its chatters are left without a team)
- Members are set with `PATCH /users/:id { teamId }`.

### Violations
- `GET /violations?status=open|confirmed|dismissed|all&userId=&teamId=&from=YYYY-MM-DD&to=YYYY-MM-DD&before=<id>&limit=50`
  → `{ violations: ViolationView[], counts: { open, confirmed, dismissed }, next: number | null }` (newest first;
  `next` = the `before` for the next page).
- `GET /violations/:id` → `{ violation: ViolationView, minutes: MinuteView[], shots: ShotView[] }`
  (`minutes` = every minute of the violation; `shots` = the screenshots taken in it, 5 minutes either side included).
- `PATCH /violations/:id` body `{ status: 'open' | 'confirmed' | 'dismissed', note? }` → `{ violation }`.

### Shifts
- `GET /shifts?userId=&teamId=&from=YYYY-MM-DD&to=YYYY-MM-DD` (default: the last 7 Philippine days)
  → `{ shifts: ShiftSummary[] }` (newest first, at most 500).
- `GET /shifts/:id` → `ShiftDetail` (`segments` = the shift as stretches of one state; `shots` = all its screenshots).
- Screenshots: `GET /shots/:id` (the JPEG) and `GET /shots/:id/thumb` (a WebP at most 480 px wide; the JPEG when it
  can't be made). Cached by the app for good (a screenshot never changes).

### Alerts (the bell and the computer's notifications)
- `GET /alerts?after=<id>&limit=50` → `{ alerts: AlertView[], unread: number, latestId: number }` (newest first;
  `after` = only alerts with a bigger id).
- `POST /alerts/seen` body `{ upTo: number }` → `{ unread }`.
Kinds: `violation` (a chatter wasn't chatting for `inactiveMinutes`), `coverage` (a team with coverage on had nobody
clocked in for `coverMinutes` during its hours; resolved when someone clocks in).

### Apps & sites (how each counts)
Admins (and the Head Admin) sort the apps and sites chatters use into "chatting" and "not chatting". ChatterOps works with
any chat software: a tool nobody listed still counts as chatting by default (`settings.unlistedCounts`).
- `GET /apps?days=7` (1–90) → `AppsBoard`: every app and site seen during shifts in the last `days` × 24 hours (most
  minutes first, at most 300) with how it counts now and why (as its samples count: by its name, else a title seen with
  it), the admins' rules, the built-in word lists, and `unlistedCounts`. A shift adds at most 200 new apps and sites to
  the list (its minutes still count).
- `POST /apps/rules` body `{ pattern, category: 'chat' | 'other' }` → 201 `AppsBoard`. `pattern`: 2–60 characters, a word
  or name matched as a whole word (any case) in the app's or site's name, and in its window title when the name matches
  nothing (see Category below) ("creatorhero", "messenger", "app.infloww.com"); the same pattern again replaces its
  category. At most 300 rules.
- `DELETE /apps/rules/:id` → `AppsBoard` (that app or site goes back to the built-in lists / the default).
Sorting an app from the list = a rule with its `label` as the pattern.

### Settings
- `GET /settings` → `SettingsBoard`: `{ settings: Settings, storage: { shots: number, bytes: number, freeBytes: number |
  null }, canEdit, canEditBreaks }` (`canEdit` = everything, the Head Admin; `canEditBreaks` = the breaks, every admin).
- `PUT /settings` body: any fields of `Settings` → the same answer. An admin changes only the breaks (the four settings
  below; 403 `forbidden` with any other in the body), the Head Admin all of them. Each field is checked (ranges below); a
  refused one saves nothing and says why.

| Setting | Default | Range | What it does |
|---|---|---|---|
| inactiveMinutes | 30 | 10–240 | A violation after this long without chatting (break time doesn't count: a break pauses it). |
| screenshots | false | | Screenshots are taken (off until the Head Admin switches them on). Off: none are taken or kept, and "take a screenshot now" is refused. A server from before this setting sends none, which the app reads as on. |
| shotEveryMinutes | 5 | 1–60 | Screenshot interval while clocked in (while `screenshots` is on). |
| longBreakMinutes | 20 | 1–60 | How long a long break lasts. |
| longBreaksPerShift | 1 | 0–10 | How many long breaks a shift has (0 = none). |
| shortBreakMinutes | 5 | 1–60 | How long a short break lasts. |
| shortBreaksPerShift | 2 | 0–10 | How many short breaks a shift has (0 = none). |
| idleSeconds | 180 | 60–900 | Keyboard or mouse use within this counts as active. |
| unlistedCounts | `chatting` | `chatting` / `other` | How an app or site on no list counts (`other` = only listed chat apps count). |
| requireScreenChange | true | | Chatting also needs the window in front to change (catches mouse jigglers on a still page). |
| warnChatters | true | | Chatters get a warning 5 minutes before a violation. |
| coverMinutes | 15 | 5–240 | Team coverage alert after this long with nobody clocked in. |
| offlineClockOutMinutes | 60 | 15–720 | A shift whose app stopped reporting for this long is clocked out by itself (break time doesn't count). |
| keepShotsDays | 7 | 1–90 | Screenshots are deleted after this many days… |
| keepEvidenceDays | 30 | 7–365 | …except those in a violation, kept this long. |
| maxShotsMb | 1000 | 100–50000 | Oldest screenshots (not evidence) go first past this total. |

**ChatterOps before 1.1.0** knows one kind of break, and a Mac doesn't update by itself, so the server keeps those copies
working (none of this is in `src/shared/api.ts`): `POST /my/break` without a `kind` gives the long break while one is
left, then a short one; the settings also carry `breakMinutes` (the length of the one a chatter gets next) and
`breaksPerShift` (both kinds together), and a chatter's shift `breaksLeft` (both kinds together). `PUT /settings` refuses
`breakMinutes` and `breaksPerShift` in words.

## How "chatting" is decided (server side)

Chatting doesn't depend on which chat software is used. It's: **typing or clicking + the window in front changing + it
isn't something that's not chatting**. Each sample is classified with the rules at the time it arrives:

1. `locked` — the screen was locked or the computer asleep (`sample.locked`).
2. `idle` — no keyboard or mouse for `idleSeconds` or more (`sample.idle`).
3. The app or site in front gets a **category** (below): `chat`, `other`, or `unlisted` (which counts as
   `settings.unlistedCounts`).
4. `chatting` — category `chat` (or `unlisted` counting as chatting), and, when `requireScreenChange` is on, the window in
   front changed in the last 3 minutes (a sample with `change ≥ 0.003`; `change` null = unknown counts as a change).
5. `static` — the same, but nothing changed for 3 minutes (a likely mouse jiggler on a still page).
6. `other` — category `other` (or `unlisted` counting as other) with keyboard or mouse in use.

**Category** of what's in front: by its app or site **name** first (the key's label below: "YouTube", "Infloww"), and only
when the name matches nothing, by its window **title**. A pattern matches as a whole word or phrase, any case, not
inside a longer word ("line" doesn't match "online").
1. The name: the admins' rules (`/apps/rules`), the longest matching pattern first; then the built-in chat words →
   `chat`; then the built-in not-chatting words → `other` (and the sites `x` and `kick`, only as the whole name).
2. The title, in a web browser (or when the app couldn't be read): the admins' rules, then the not-chatting words, then
   the chat words. In any other app (its name and title together): the admins' rules, then the chat words only (what a
   chat tool's window shows, a fan's name or a message, never makes it not chatting).
3. Anything else → `unlisted`.

So "How to get more OnlyFans subscribers - YouTube" is YouTube (`other`), and an unlisted chat tool whose title shows
"Instagram" stays `unlisted`.

- The built-in chat words: fanvue, onlyfans, fansly, infloww, creatorhero, creator hero, supercreator,
   onlymonster, only monster, loyalfans, manyvids, justfor.fans, justforfans, fancentro, mym.fans, fanfix, 4based,
   fanhouse, admireme, unfiltrd, fanplace, slushy, fanspicy, chatpersona.
- The built-in not-chatting words: youtube, netflix, tiktok, facebook, instagram, twitter, reddit, twitch,
   kick.com, spotify, disney+, hbo max, prime video, hulu, crunchyroll, bilibili, 9gag, shopee, lazada, temu,
   aliexpress, amazon, ebay, steam, epic games, roblox, minecraft, valorant, league of legends, dota, mobile legends,
   genshin, fortnite, chess.com, messenger, whatsapp, telegram, viber, discord, snapchat, wechat, viu,
   iwanttfc, pinterest, tinder, bumble, chatterops, x.com.

**App or site key** (for the Apps & sites list and violation breakdowns): for a web browser in front (Chrome, Edge,
Firefox, Safari, Brave, Opera, Vivaldi, Arc, Chromium… by its app name), the site's name from the window title: the
browser's own suffix (" - Google Chrome", " — Mozilla Firefox", "Microsoft Edge"…), what it adds about the tab
(" - Audio playing", Edge's profile " - Personal", "and N more pages", in any order) and a leading "(3) " counter
removed; a title ending in " / X" (or " / Twitter") is X (or Twitter); else the last part after " | ", " - ", " — ",
" – ", " · " or " • " when it's ≤ 40 characters ("Messages | Fanvue" → Fanvue, "Video - YouTube" → YouTube), else the
whole rest cut to 40 — kind `site`.
Anything else: the app's name — kind `app`.

A minute is `chatting` when any of its samples is; otherwise its most common state. A minute of a shift with no sample at
all (the app closed, no internet, the computer asleep) is `offline`; break time is `break`.

**Violation**: `inactiveMinutes` of a shift (break time not counted) with no chatting sample. It starts at the latest of
the clock-in, the last chatting sample and the end of the last violation. A break pauses the count and it carries on
after the break (a break never starts it again), so a violation may hold a break: its `break` minutes in the breakdown,
and the summary says so ("Not chatting for 30 minutes, not counting a 20-minute break: …"). The server checks every 30 s
and allows 2 minutes for samples on their way, so a violation is made about 2 minutes after the 30 are up. The next one
needs another full `inactiveMinutes`. Each violation marks the screenshots taken in it as evidence. Samples that arrive
later (kept while the app was offline) and fall inside an open violation say again what was in front (its breakdown,
summary and alert), or dismiss it by themselves when they show chatting.

**Automatic clock-out**: an open shift whose app sent no activity for `offlineClockOutMinutes` (break time not counted:
the app sends nothing during a break) (closedBy `offline`), or longer than 16 hours (closedBy `limit`).

**Team coverage**: for each team with coverage on, at least one active chatter, and inside its hours: nobody of it
clocked in for `coverMinutes` (counted from the latest of: its last clock-out, the start of its hours today, when
coverage was switched on) → one `coverage` alert per gap, resolved when someone of the team clocks in.

## The screen-change number (`sample.change`)

Measured on the computer, on **the window in front** (so a video playing on another monitor or in another window doesn't
count as the chat changing). The app keeps a grayscale fingerprint: the window's area (its bounds from the foreground
helper, on the display that holds it) cut from that display's thumbnail and resized to 64×36, luminance
`0.299 R + 0.587 G + 0.114 B`; when the window's bounds aren't known, every display's whole thumbnail (side by side).
`change` = the share of fingerprint pixels whose luminance moved by more than 18 (of 255) between this sample and the
oldest fingerprint kept from the last 75 seconds of the same window (a different window, a moved or resized one, or a
change in the displays = a fresh start: `change` null).
