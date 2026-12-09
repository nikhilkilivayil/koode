#!/bin/bash
# Boots Koode the way a copy installed on another Mac runs: the program inside
# the app's own folder, started by the copy's loader, with a preset to take in
# and no Koode folder or earlier data around.
cd "$(dirname "$0")/../.."
STAGE="$(mktemp -d)"
DATA="$(mktemp -d)"
node test/smoke/standalone-build.js "$STAGE/app" || exit 1
export KOODE_DATA_DIR="$DATA" KOODE_TEST_HOOK="$PWD/test/smoke/standalone-hook.js" KOODE_NO_TRAY=1
export KOODE_SMOKE_OUT="${1:-/tmp/koode-smoke-out}"
RUNNER=""
if [ "$(uname)" = "Linux" ]; then RUNNER="xvfb-run -a"; fi
$RUNNER node_modules/.bin/electron --no-sandbox --disable-gpu "$STAGE/app" 2>&1 \
  | grep -E "^(PASS|FAIL|INFO|SMOKE)|Error|error:"
STATUS=${PIPESTATUS[0]}
rm -rf "$STAGE" "$DATA"
exit $STATUS
