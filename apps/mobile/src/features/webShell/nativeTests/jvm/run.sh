#!/usr/bin/env bash
# 200 rounds of Pause and Continue on the real RecorderService.kt, without a phone.
# Needs kotlinc (2.x) and the org.json jar:  KOTLINC=/path/kotlinc JSON_JAR=/path/json.jar ./run.sh [two-commands]
# two-commands: an older page, that sends the ticket and Continue separately.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"; native="${NATIVE:-$here/../../native}"; out="$(mktemp -d)"
log=(); [ -f "$native/RecorderLog.kt" ] && log=("$native/RecorderLog.kt")
"${KOTLINC:-kotlinc}" -nowarn -cp "$JSON_JAR" -d "$out/rounds.jar" -include-runtime "$here"/*.kt "$native/RecorderService.kt" "${log[@]}"
java -cp "$out/rounds.jar:$JSON_JAR" com.jewelos.mobile.recorder.RecorderRoundsKt "$@"
