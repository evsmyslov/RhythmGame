#!/usr/bin/env bash
# Exercise the shipping Mp3Export through its port with controlled Android queues.
set -euo pipefail
cd "$(dirname "$0")/../.."
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
jar=${ANDROID_JSON_JAR:-"$tmp/android-json.jar"}
if [[ ! -f "$jar" ]]; then
  curl -fsSL --retry 2 --max-time 30 -o "$jar" https://repo.maven.apache.org/maven2/com/vaadin/external/google/android-json/0.0.20131108.vaadin1/android-json-0.0.20131108.vaadin1.jar
fi
echo "dfb7bae2f404cfe0b72b4d23944698cb716b7665171812a0a4d0f5926c0fac79  $jar" | sha256sum -c -
compiler=(javac --release 17)
if [[ -n ${ECJ_JAR:-} ]]; then compiler=(java -jar "$ECJ_JAR" -17 -proc:none -nowarn); fi
mkdir -p "$tmp"/{classes,cache}
"${compiler[@]}" -classpath "$jar" -d "$tmp/classes" tests/android/*.java android/src/app/pulsewake/mobile/Mp3Export.java
for phase in interrupted resume; do
  java -ea -cp "$tmp/classes:$jar" app.pulsewake.mobile.ExportTest "$tmp/cache" "$phase"
done
