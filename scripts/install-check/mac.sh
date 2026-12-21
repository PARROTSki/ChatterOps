#!/bin/bash
# Installs ChatterOps on this Mac the way a person does (a disk image that came from the internet) and takes a picture
# of every step: bash scripts/install-check/mac.sh <the .dmg> <folder for the pictures>. For GitHub's machines only
# (.github/workflows/install-check.yml): it changes this Mac's settings. Every step is tried whatever happened before;
# it fails at the end when ChatterOps didn't open.
dmg="$1"
out="$2"
here="$(cd "$(dirname "$0")" && pwd)"
mkdir -p "$out"
n=0

shot() {
  n=$((n + 1))
  screencapture -x "$out/$(printf %02d "$n")-$1.png" && echo "== picture $n: $1"
}
# At most 40 seconds: reading System Settings' window can be slow.
ui() {
  perl -e 'alarm 40; exec @ARGV' osascript -l JavaScript "$here/ui.js" "$@" 2>&1
}
words() { ui texts "$@"; }

sw_vers
echo "Chip: $(uname -m) · SIP: $(csrutil status) · Gatekeeper: $(spctl --status 2>&1)"
sudo spctl --global-enable 2>&1 || sudo spctl --master-enable 2>&1
echo "Gatekeeper now: $(spctl --status 2>&1)"
osascript -e 'tell application "System Events" to set visible of (every process whose visible is true and name is not "Finder") to false' 2>&1

# 1. The disk image, marked as Safari marks a download.
xattr -w com.apple.quarantine "0083;$(printf '%x' "$(date +%s)");Safari;$(uuidgen)" "$dmg"
open "$dmg"
for _ in $(seq 20); do [ -d /Volumes/ChatterOps ] && break; sleep 1; done
sleep 3
shot disk-image
words Finder | head -30

# 2. Into Applications, as dragging it does.
osascript -e 'tell application "Finder" to duplicate (POSIX file "/Volumes/ChatterOps/ChatterOps.app" as alias) to (POSIX file "/Applications" as alias) with replacing' 2>&1 | head -3
[ -d /Applications/ChatterOps.app ] || ditto /Volumes/ChatterOps/ChatterOps.app /Applications/ChatterOps.app
echo "Mark on the copy: $(xattr -p com.apple.quarantine /Applications/ChatterOps.app 2>&1)"
xattr -p com.apple.quarantine /Applications/ChatterOps.app > /dev/null 2>&1 || xattr -r -w com.apple.quarantine "0083;$(printf '%x' "$(date +%s)");Safari;$(uuidgen)" /Applications/ChatterOps.app
echo "Oldest macOS it runs on: $(/usr/libexec/PlistBuddy -c 'Print LSMinimumSystemVersion' /Applications/ChatterOps.app/Contents/Info.plist)"
osascript -e 'tell application "Finder" to close every window' 2>&1

# 3. The first time it's opened: macOS stops it.
(open /Applications/ChatterOps.app 2>&1 &)
sleep 7
shot first-open
words CoreServicesUIAgent
ui press CoreServicesUIAgent Done OK Cancel
sleep 2

# 4. System Settings → Privacy & Security → Open Anyway.
open 'x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?Security'
sleep 6
shot privacy-security
words "System Settings" | grep -v '^  Image' | tail -60
echo "Open Anyway: $(ui press 'System Settings' 'Open Anyway')"
sleep 4
shot open-anyway
words CoreServicesUIAgent "System Settings" SecurityAgent | grep -v '^  Image' | head -40
echo "Confirming: $(ui press CoreServicesUIAgent 'Open Anyway' Open)"
sleep 4
shot password
words SecurityAgent "System Settings" LocalAuthenticationRemoteService coreautha | grep -v '^  Image' | head -40

# The password can't be typed here: what "Open Anyway" does is done by hand, then the rest goes on.
osascript -e 'tell application "System Events" to key code 53' 2>&1
if ! pgrep -x ChatterOps > /dev/null; then
  sudo xattr -r -d com.apple.quarantine /Applications/ChatterOps.app 2>&1 | head -3
  osascript -e 'tell application "System Settings" to quit' 2>&1
  open /Applications/ChatterOps.app 2>&1
fi
for _ in $(seq 25); do pgrep -x ChatterOps > /dev/null && break; sleep 1; done
sleep 6
shot opened
words ChatterOps SecurityAgent UserNotificationCenter | head -40
opened=no
pgrep -x ChatterOps > /dev/null && opened=yes
osascript -e 'tell application "ChatterOps" to quit' 2>&1
sleep 3

# 5. Screen Recording: the program's own check takes a picture of the screen, so macOS asks for it as it asks a chatter.
(open -n /Applications/ChatterOps.app --args --self-test "--self-test-out=$out/self-test.json" 2>&1 &)
sleep 7
shot screen-recording-asks
words UserNotificationCenter CoreServicesUIAgent SecurityAgent universalAccessAuthWarn NotificationCenter | head -40
open 'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture'
sleep 6
shot screen-recording-settings
words "System Settings" | grep -v '^  Image' | tail -40
echo "Switching it on: $(ui press 'System Settings' ChatterOps ChatterOps.app)"
sleep 4
shot screen-recording-switch
words "System Settings" SecurityAgent CoreServicesUIAgent | grep -v '^  Image' | tail -40
osascript -e 'tell application "System Settings" to quit' 2>&1

# 6. What Safari asks when a download starts.
if [ -n "${DOWNLOAD_URL:-}" ]; then
  open -a Safari "$DOWNLOAD_URL" 2>&1
  sleep 9
  shot safari-download
  words Safari | head -30
fi

echo "ChatterOps opened: $opened"
[ "$opened" = yes ]
