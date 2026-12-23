# ChatterOps

A desktop program for Windows and Mac that keeps an OFM chatting team on track.

- **Chatters** clock in and out and take their breaks: one of **20 minutes** and two of **5 minutes** a shift, unless the
  admins set them differently in Settings.
- While a chatter is clocked in, ChatterOps checks that they're **actually chatting**. **Screenshots** of their screens
  (every 5 minutes) are **off** until the Head Admin switches them on in Settings.
- **Admins** see live who's chatting (and their screens, when screenshots are on), their breaks and their violations,
  and are notified:
  - when a chatter hasn't been chatting for **30 minutes** (a violation), and
  - when a chatting team has had **nobody clocked in for 15 minutes**.
- The **Head Admin** can do everything an admin can, and also makes admin accounts and changes the settings (the breaks
  are the ones every admin can change).

All the data lives on the ChatterOps server, whose address is built into the program: nobody ever types it.

## Install it

Download the installer for your computer from the latest release (the **Releases** section of this page on GitHub):

- **Windows**: `ChatterOps-Setup-<version>.exe`. Windows may say "Windows protected your PC" because the program isn't
  signed with a paid certificate: click **More info**, then **Run anyway**. It installs for you only and opens by itself.
- **Mac**: `ChatterOps-<version>-mac-arm64.dmg` for Apple Silicon Macs (M1, M2, M3, M4…) or `…-mac-x64.dmg` for older Intel
  Macs (Apple menu → About This Mac → Chip / Processor). Open the file and drag ChatterOps into Applications. The first
  time, macOS says it can't check the program: open **System Settings → Privacy & Security**, scroll down and press
  **Open Anyway**. Chatters' Macs also need **Screen Recording** allowed for ChatterOps (the program shows how).

After that, ChatterOps keeps itself up to date (below): nobody needs to come back here for a new version.

## Updates

**What people see.** ChatterOps looks for a new version 30 seconds after it starts and every 6 hours after that.

- **Windows** downloads it in the background and installs it by itself, silently, the next time ChatterOps quits. On a
  chatter's computer it doesn't wait that long: a minute after they clock out (and only if they haven't clocked in
  again) a notification says "ChatterOps is updating to version X. It'll be back in a few seconds.", and it restarts
  into the new version. It never updates while someone is clocked in or on a break. Anyone can also press **Restart to
  update** (in the tray menu, or on the **Account** page).
- **Mac** can't update itself (that needs a paid Apple developer certificate), so it says **Version X is out:
  Download** (on the Account page, in the menu bar menu, and quietly on a chatter's screen). Download opens the right
  disk image for that Mac; open it and drag ChatterOps into Applications, choosing **Replace**.
- The **Account** page shows the version and whether it's up to date (with **Check again**).

**Putting out a new version** (the owner):

1. Change `"version"` in `package.json` (for example from `1.0.1` to `1.0.2`), commit it and push it to the repository's default branch.
2. GitHub Actions sees a version that has no release yet: it builds the Windows installer and both Mac disk images,
   checks each one, and makes the GitHub release `v1.0.2` (the **Actions** tab shows how it's going; usually under 20
   minutes). Once the release is there, every computer finds it at its next check: within 6 hours, or 30 seconds after
   ChatterOps next starts.

Pushing a tag `v<version>` does the same (a tag that doesn't match `package.json`'s version stops the build and says
so). A push that doesn't change the version to a new one builds nothing here. Only full releases count: a draft or a
pre-release is never offered.

A copy installed from a build made before updates were added doesn't look for new versions: install the newest version
by hand once on those computers; from then on every version arrives by itself.

## First sign-in

- The Head Admin signs in with the username and password they were given, then chooses their own password.
- Admins and chatters get their username and a temporary password from an admin, and choose their own the first time.
- If the Head Admin forgets their password, whoever set ChatterOps up for you can reset it.

## How ChatterOps knows someone is chatting

It doesn't matter which chat software a chatter uses (Fanvue, OnlyFans, CreatorHero, Infloww, or anything else).
Someone counts as **chatting** while they're **typing or clicking**, the **window they're in keeps changing** (messages
coming and going), and it isn't something marked "Not chatting" (YouTube, Netflix, games, Facebook, Messenger… are marked
already). The admins can mark any app or site as chatting or not on the **Apps & sites** page, where everything chatters
used shows up with the time spent on it.

Not chatting for 30 minutes in a row (breaks don't count) is a violation: the admins are notified, and the violation shows
what the chatter was doing instead (with the screenshots from that time, when screenshots are on).

## For developers

Requires Node.js 22.13 or newer.

```bash
npm install
npm run dev          # the program with hot reload (CHATTEROPS_SERVER=http://localhost:5190 for a server on this computer)
npm run typecheck
npm test             # unit tests
npm run build        # into dist/
npm run dist:win     # Windows installer (on Windows)
npm run dist:mac     # Mac disk images (on a Mac)
npm run dist:dir     # an unpacked copy for this computer, in release/
npm run self-test    # that copy's self-test (below)
npm run test:e2e     # the main process end to end (builds first; Playwright, a devDependency, drives Electron itself)
```

Playwright needs no browsers of its own here (1.63 downloads none; CI sets `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1` all the
same).

**The server's address.** `npm run build` builds it into the program scrambled (`scripts/build.mjs`), so it's never plain
text here or in the program, and the program never shows it or keeps it on the computer (only a short fingerprint of
it: `src/main/server.ts`). `CHATTEROPS_SERVER=<address>` at build time builds another one in (a server on this computer,
to test a build), `CHATTEROPS_SERVER=none` none; a development copy can also be pointed elsewhere with
`CHATTEROPS_SERVER` when it runs.
`npm run check-names` (in CI too) looks through the repository and the built program for names that must never appear in
them.

**Development copies and installed programs.** The test and development switches (`CHATTEROPS_SERVER`,
`CHATTEROPS_FAKE_FOREGROUND`, `CHATTEROPS_SHOT_MS`… listed in `src/main/env.ts`) and the developer tools (F12) only work in
a development copy: Electron running this project's files (`npm start`, `npm run dev`, the end-to-end test). An
installed program ignores them all, whatever its executable is called, and refuses to start with Chromium's remote
debugging. Its Electron fuses are set when it's packaged (`scripts/after-pack.cjs`): no `ELECTRON_RUN_AS_NODE`,
`NODE_OPTIONS` or `--inspect`, the app only from its `app.asar`, which Windows and macOS check against the hash in the
program. So Playwright can drive only a development copy, never the packaged one (the self-test checks that instead).

**Self-test.** `ChatterOps --self-test` (or `CHATTEROPS_SELF_TEST=1`) checks the program on this computer instead of
starting it: with a temporary profile, never touching the network, the login items or a copy already running, it loads
the window's page hidden, runs the foreground helper, counts the displays, takes a screenshot, loads the updater, prints
one line of JSON and quits (0 when everything worked, 1 when not), within a minute. `--self-test-out=<file>` also writes
that line to a file (a Windows program has no console of its own). `npm run self-test` runs it on the copy in release/
and explains what it found.

**GitHub Actions.** `.github/workflows/checks.yml` checks every push and pull request on Windows, macOS and Linux (type
check, unit tests, build, the unpacked program and its self-test; Linux also runs the main process end to end).
`.github/workflows/build.yml` builds the installers and makes the release for each version tag (Updates, above).
`.github/workflows/install-check.yml` (Actions → Install check → Run workflow) installs the newest release on real
Windows PCs and Macs the way a person does and takes a picture of every step: run it after a new Windows or macOS comes
out, and put right the install instructions whose words changed.

See `docs/DESIGN.md` for how the program works and `docs/API.md` for the server's API it uses.
