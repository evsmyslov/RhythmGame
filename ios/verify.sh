#!/usr/bin/env bash
# Use an isolated simulator. Never install into a developer's personal simulator.
set -euo pipefail
cd "$(dirname "$0")/.."
out=$(mktemp -d)
echo "Build products in $out"
python3 -B -m unittest discover -s tests/ios -v
plutil -lint ios/Info.plist ios/Pulsewake.xcodeproj/project.pbxproj
build=(xcodebuild -quiet -project ios/Pulsewake.xcodeproj -scheme Pulsewake -derivedDataPath "$out" SWIFT_TREAT_WARNINGS_AS_ERRORS=YES)
# Keep the actual device build and matching crash symbols without using a
# developer account in CI. Only the Simulator app below contains smoke code.
archive="$out/Pulsewake.xcarchive"
"${build[@]}" -configuration Release -destination 'generic/platform=iOS' \
  -archivePath "$archive" CODE_SIGNING_ALLOWED=NO DEBUG_INFORMATION_FORMAT=dwarf-with-dsym archive
release="$archive/Products/Applications/Pulsewake.app"
diff -qr dist "$release/dist"
[[ $(plutil -extract ApplicationProperties.ApplicationPath raw -o - "$archive/Info.plist") == Applications/Pulsewake.app ]] || { echo "Wrong archive product" >&2; exit 1; }
[[ $(plutil -extract DTPlatformName raw -o - "$release/Info.plist") == iphoneos ]] || { echo "Wrong archive platform" >&2; exit 1; }
[[ ! -e "$release/embedded.mobileprovision" && ! -e "$release/_CodeSignature" ]] || { echo "Unexpected signing data" >&2; exit 1; }
xcrun lipo "$release/Pulsewake" -verify_arch arm64
uuid=$(xcrun dwarfdump --uuid "$release/Pulsewake" | awk '{print $2}')
symbols=$(xcrun dwarfdump --uuid "$archive/dSYMs/Pulsewake.app.dSYM" | awk '{print $2}')
[[ -n "$uuid" && "$uuid" == "$symbols" ]] || { echo "dSYM mismatch: $uuid / $symbols" >&2; exit 1; }
echo "Unsigned iPhone archive with matching dSYM: $uuid"
python3 ios/package_ipa.py "$release" "${RUNNER_TEMP:-$out}/Pulsewake-iPhone-unsigned.ipa"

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
failed=0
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
  # Run independent checks even if a previous report failed. Never publish
  # any artifact unless every launch passed.
  grep -q '^PASS ' "$report" || failed=1
  xcrun simctl terminate "$device" "$bundle"
done
[[ "$failed" == 0 ]] || exit 1
ditto -c -k --keepParent "$app" "${RUNNER_TEMP:-$out}/Pulsewake-simulator.zip"
ditto -c -k --keepParent "$archive" "${RUNNER_TEMP:-$out}/Pulsewake-iPhone-unsigned.xcarchive.zip"
