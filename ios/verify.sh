#!/usr/bin/env bash
# Use an isolated simulator. Never install into a developer's personal simulator.
set -euo pipefail
cd "$(dirname "$0")/.."
out=$(mktemp -d)
echo "Build products in $out"
plutil -lint ios/Info.plist ios/Pulsewake.xcodeproj/project.pbxproj
build=(xcodebuild -quiet -project ios/Pulsewake.xcodeproj -scheme Pulsewake -derivedDataPath "$out")
"${build[@]}" -configuration Release -destination 'generic/platform=iOS' CODE_SIGNING_ALLOWED=NO build
diff -qr dist "$out/Build/Products/Release-iphoneos/Pulsewake.app/dist"

runtime=$(xcrun simctl list runtimes available -j | python3 -c 'import json,sys
ios = [r for r in json.load(sys.stdin)["runtimes"] if r["isAvailable"] and ".iOS-" in r["identifier"]]
print(max(ios,key=lambda r: tuple(map(int,r["version"].split("."))))["identifier"])')
device=$(xcrun simctl create "Pulsewake QA" com.apple.CoreSimulator.SimDeviceType.iPhone-15 "$runtime")
trap 'xcrun simctl delete "$device"' EXIT
xcrun simctl boot "$device"
"${build[@]}" -configuration Debug -destination "platform=iOS Simulator,id=$device" build
app="$out/Build/Products/Debug-iphonesimulator/Pulsewake.app"
diff -qr dist "$app/dist"
xcrun simctl bootstatus "$device" -b
xcrun simctl install "$device" "$app"
bundle=app.pulsewake.mobile
home=$(xcrun simctl get_app_container "$device" "$bundle" data)
# Separate report names prevent stale successes. Keep the same app container
# between import and replay so the last launch must read the saved audio.
for mode in --smoke --smoke-guards --smoke-import --smoke-reopen; do
  report="$home/Documents/$mode.txt"
  xcrun simctl launch "$device" "$bundle" "$mode"
  for _ in {1..90}; do
    [[ -f "$report" ]] && break
    sleep 1
  done
  if [[ ! -f "$report" ]]; then
    echo "Timed out waiting for $mode" >&2
    xcrun simctl spawn "$device" log show --last 1m --predicate 'process == "Pulsewake"' | tail -50
    exit 1
  fi
  echo "$mode $(cat "$report")"
  grep -q '^PASS ' "$report"
  xcrun simctl terminate "$device" "$bundle"
done
ditto -c -k --keepParent "$app" "${RUNNER_TEMP:-$out}/Pulsewake-simulator.zip"
