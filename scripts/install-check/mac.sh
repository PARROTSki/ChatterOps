#!/bin/bash
# Installs ChatterOps on this Mac the way a person does (a disk image that came from the internet) and takes a picture
# of every step: bash scripts/install-check/mac.sh <the .dmg> <folder for the pictures>. For GitHub's machines only
# (.github/workflows/install-check.yml): it changes this Mac's settings. Their password isn't known, so a password box is
# only looked at and closed: what comes after it is done by hand, or read from macOS' own files (words.py). Every step is
# tried whatever happened before; it fails at the end when ChatterOps didn't open.
dmg="$1"
out="$2"
here="$(cd "$(dirname "$0")" && pwd)"
mkdir -p "$out"
n=0
app=/Applications/ChatterOps.app

shot() {
  n=$((n + 1))
  screencapture -x "$out/$(printf %02d "$n")-$1.png" && echo "== picture $n: $1 ($(date +%T))"
}
# At most 45 seconds: reading System Settings' window can be slow.
ui() { perl -e 'alarm 45; exec @ARGV' osascript -l JavaScript "$here/ui.js" "$@" 2>&1; }
words() { ui texts "$@" | grep -v '^  Image'; }
# Waits (a minute at most) until a program shows a window with these words.
wait_for() { for _ in $(seq 25); do ui texts "$1" | grep -q "$2" && return 0; sleep 2; done; return 1; }
has_window() { for _ in $(seq "$1"); do ui windows | grep -q 'ChatterOps (' && return 0; sleep 2; done; return 1; }
hide_everything() { osascript -e 'tell application "System Events" to set visible of (every process whose visible is true and name is not "Finder") to false' > /dev/null 2>&1; }

sw_vers
echo "Chip: $(uname -m) · $(csrutil status) · Gatekeeper: $(spctl --status 2>&1)"
sudo spctl --global-enable 2>&1 || sudo spctl --master-enable 2>&1
hide_everything

# 1. The disk image, marked as Safari marks a download.
xattr -w com.apple.quarantine "0083;$(printf '%x' "$(date +%s)");Safari;$(uuidgen)" "$dmg"
open "$dmg"
for _ in $(seq 20); do [ -d /Volumes/ChatterOps ] && break; sleep 1; done
sleep 3
shot disk-image

# 2. Into Applications, as dragging it does (the copy keeps the mark).
osascript -e 'tell application "Finder" to duplicate (POSIX file "/Volumes/ChatterOps/ChatterOps.app" as alias) to (POSIX file "/Applications" as alias) with replacing' 2>&1 | head -3
[ -d "$app" ] || ditto /Volumes/ChatterOps/ChatterOps.app "$app"
echo "Mark on the copy: $(xattr -p com.apple.quarantine "$app" 2>&1)"
echo "Oldest macOS it runs on: $(/usr/libexec/PlistBuddy -c 'Print LSMinimumSystemVersion' "$app/Contents/Info.plist")"
osascript -e 'tell application "Finder" to close every window' 2>&1

# 3. The first time it's opened: macOS stops it.
(open "$app" 2>&1 &)
sleep 3
shot verifying
wait_for CoreServicesUIAgent 'verify\|check it'
shot first-open
words CoreServicesUIAgent
ui press CoreServicesUIAgent Done OK Cancel
sleep 1

# 4. System Settings → Privacy & Security → Open Anyway, the question again, and this Mac's password.
open 'x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?Security'
sleep 6
shot privacy-security
echo "Open Anyway: $(ui press 'System Settings' '*was blocked' 'Open Anyway')"
wait_for CoreServicesUIAgent trustworthy
shot open-anyway
words CoreServicesUIAgent
echo "Confirming: $(ui press CoreServicesUIAgent 'Open Anyway' Open)"
wait_for coreautha password
sleep 1
shot password
echo "Windows up: $(ui windows)"
words SecurityAgent coreautha LocalAuthenticationRemoteService
# The password isn't known here: the box is closed, and the mark that makes macOS ask is taken off instead.
echo "Closing the box: $(ui press coreautha Cancel)"
pkill -9 -x ChatterOps
sudo xattr -r -d com.apple.quarantine "$app" 2>&1 | head -3
open "$app" 2>&1
opened=no
has_window 12 && opened=yes
osascript -e 'tell application "System Settings" to quit' > /dev/null 2>&1
sleep 4
shot opened
echo "Windows up: $(ui windows)"
pkill -x ChatterOps
sleep 2

# 5. What macOS asks a chatter: the installed program with another start script (asks.cjs), since signing in isn't
#    possible here. Same name, icon, bundle id and Electron; signed ad hoc again, as the real one is.
hide_everything
work="$(mktemp -d)"
version=$(node -p "require('$here/../../package.json').version" 2> /dev/null || echo 0.0.0)
mkdir "$work/app" && cp "$here/asks.cjs" "$work/app/index.js"
echo "{\"name\":\"chatterops\",\"productName\":\"ChatterOps\",\"version\":\"$version\",\"main\":\"index.js\"}" > "$work/app/package.json"
(cd "$work" && npm init -y > /dev/null && npm install --no-audit --no-fund --silent @electron/asar 2>&1 | tail -2
  cat > pack.mjs <<'JS'
import { createPackage, getRawHeader } from '@electron/asar';
import { createHash } from 'node:crypto';
const [from, to] = process.argv.slice(2);
await createPackage(from, to);
console.log(createHash('sha256').update(getRawHeader(to).headerString).digest('hex'));
JS
  hash=$(node pack.mjs app "$app/Contents/Resources/app.asar") && echo "New start script: $hash"
  /usr/libexec/PlistBuddy -c "Set :ElectronAsarIntegrity:Resources/app.asar:hash $hash" "$app/Contents/Info.plist")
codesign --force --deep --sign - "$app" 2>&1 | tail -1
sudo xattr -r -d com.apple.quarantine "$app" 2>&1 | head -3
(open -n "$app" --args --notify 2>&1 &)
sleep 7
shot notifications
echo "Windows up: $(ui windows)"
words NotificationCenter UserNotificationCenter | head -20
pkill -x ChatterOps
sleep 2
(open -n "$app" 2>&1 &)
sleep 8
shot screen-recording-asks
echo "Windows up: $(ui windows)"
words UserNotificationCenter universalAccessAuthWarn CoreServicesUIAgent SecurityAgent | head -30
ui press UserNotificationCenter 'Open System Settings'
ui press universalAccessAuthWarn 'Open System Settings'
sleep 4
shot screen-recording-settings
words 'System Settings' | tail -40
echo "Switching it on: $(ui switch 'System Settings' ChatterOps)"
sleep 4
shot screen-recording-password
echo "Windows up: $(ui windows)"
words 'System Settings' SecurityAgent coreautha | grep -i 'password\|modify\|cancel\|quit'
python3 "$here/words.py" 'until it is quit' 'Quit & Reopen' 'private window picker' 'For One Month' 'send you notifications' 'Notifications may include'
pkill -x ChatterOps
osascript -e 'tell application "System Settings" to quit' > /dev/null 2>&1

# 6. What Safari asks when a download starts, and where the file shows.
if [ -n "${DOWNLOAD_URL:-}" ]; then
  open -a Safari "$DOWNLOAD_URL" 2>&1
  sleep 8
  shot safari-asks
  echo "Allowing it: $(ui press Safari Allow)"
  sleep 8
  shot safari-downloads
fi

echo "ChatterOps opened: $opened"
[ "$opened" = yes ]
