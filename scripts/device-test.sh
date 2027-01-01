#!/usr/bin/env bash
# Runs the journeys of .maestro/ on the one started emulator or simulator and keeps a picture of each step.
# Usage: scripts/device-test.sh android|ios
set -uo pipefail
platform="$1"
app=com.braavolabs.mobile
root="$PWD"
out="$root/device-results/$platform"
mkdir -p "$out"
cd "$out" || exit 1
failed=0
summary() { echo "$1" | tee -a "${GITHUB_STEP_SUMMARY:-/dev/null}"; }
run() {
  if maestro test --env "SHOT=$platform-$1" --debug-output "$out/log-$1" "$root/.maestro/$1.yaml"; then
    summary "- $platform $1: passed"
  else
    summary "- $platform $1: FAILED"
    failed=1
    # The words on the screen at the moment of the failure, for the log (sample data only).
    maestro hierarchy 2>/dev/null | grep -E '"(accessibilityText|text|hintText)" : ".+"' | sed 's/^ */    screen: /' | sort -u | head -80
    if [ "$platform" = android ]; then adb exec-out screencap -p > "$platform-$1-failed.png" || true; else xcrun simctl io booted screenshot "$platform-$1-failed.png" || true; fi
  fi
}
# What the system itself says about the permission, beside what the screen shows.
granted() {
  if adb shell dumpsys package "$app" | grep -q "$1: granted=$2"; then
    summary "- android system says $1 granted=$2: passed"
  else
    summary "- android system says $1 granted=$2: FAILED"
    failed=1
  fi
}
run start
run mic-refused
[ "$platform" = android ] && granted android.permission.RECORD_AUDIO false
run mic-allowed
if [ "$platform" = android ]; then
  granted android.permission.RECORD_AUDIO true
  run notifications-off
  granted android.permission.POST_NOTIFICATIONS false
  run notifications-on
  granted android.permission.POST_NOTIFICATIONS true
fi
exit "$failed"
