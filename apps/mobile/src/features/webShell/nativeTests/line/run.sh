#!/usr/bin/env bash
# The open line for live sale alerts (LiveLine.kt), without a phone.  KOTLINC=/path/kotlinc JSON_JAR=/path/json.jar ./run.sh
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"; out="$(mktemp -d)"
"${KOTLINC:-kotlinc}" -nowarn -cp "$JSON_JAR" -d "$out/line.jar" -include-runtime "$here"/*.kt "$here/../../calls/LiveLine.kt"
java -cp "$out/line.jar:$JSON_JAR" com.jewelos.mobile.calls.LineTestKt
