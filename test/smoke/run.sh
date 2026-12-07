#!/bin/bash
# Runs the real app under a virtual display with stand-in services.
cd "$(dirname "$0")/../.."
DATA="$(mktemp -d)"
export KOODE_DATA_DIR="$DATA" KOODE_TEST_HOOK="$PWD/test/smoke/hook.js" KOODE_NO_TRAY=1
export KOODE_SMOKE_OUT="${1:-/tmp/koode-smoke-out}"
RUNNER=""
if [ "$(uname)" = "Linux" ]; then RUNNER="xvfb-run -a"; fi
$RUNNER node_modules/.bin/electron --no-sandbox --disable-gpu \
  --use-fake-device-for-media-stream --use-fake-ui-for-media-stream . 2>&1 \
  | grep -E "^(PASS|FAIL|INFO|SMOKE)|Error|error:" 
STATUS=${PIPESTATUS[0]}
rm -rf "$DATA"
exit $STATUS
