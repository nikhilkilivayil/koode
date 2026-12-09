#!/bin/bash
# Boots Koode on a Mac where an earlier version has been in use: there is a
# diagnostics log, long enough for this start to put it aside, and no count of
# what was used yet.
cd "$(dirname "$0")/../.."
DATA="$(mktemp -d)"
node test/smoke/earlier-seed.js "$DATA/logs" || exit 1
export KOODE_DATA_DIR="$DATA" KOODE_TEST_HOOK="$PWD/test/smoke/earlier-hook.js" KOODE_NO_TRAY=1
export KOODE_SMOKE_OUT="${1:-/tmp/koode-smoke-out}"
RUNNER=""
if [ "$(uname)" = "Linux" ]; then RUNNER="xvfb-run -a"; fi
$RUNNER node_modules/.bin/electron --no-sandbox --disable-gpu . 2>&1 \
  | grep -E "^(PASS|FAIL|INFO|SMOKE)|Error|error:"
STATUS=${PIPESTATUS[0]}
rm -rf "$DATA"
exit $STATUS
