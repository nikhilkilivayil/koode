#!/bin/bash
# Runs Koode three times against a stand-in Google.
# First a Mac in use: sign-in is set up there, the person signs in, and what is
# on the Mac is backed up to their Drive. Then a second, empty Mac of the same
# person: Koode opens on the sign-in window, and after signing in everything is
# brought back. Last a copy installed from an installer that carries the
# sign-in setup, on the Mac of someone else: they sign in and get a Drive
# folder of their own, with nothing of the first person's.
cd "$(dirname "$0")/../.."
WORK="$(mktemp -d)"
node test/smoke/fake-google-server.js "$WORK/google.url" &
GOOGLE=$!
for _ in $(seq 1 100); do [ -s "$WORK/google.url" ] && break; sleep 0.1; done
export KOODE_GOOGLE="$(cat "$WORK/google.url")"
export KOODE_TEST_HOOK="$PWD/test/smoke/account-hook.js" KOODE_NO_TRAY=1
export KOODE_SMOKE_OUT="${1:-/tmp/koode-smoke-out}" KOODE_SMOKE_WORK="$WORK"
RUNNER=""
if [ "$(uname)" = "Linux" ]; then RUNNER="xvfb-run -a"; fi

run() {
  KOODE_SMOKE_STAGE="$1" KOODE_DATA_DIR="$WORK/$1" $RUNNER node_modules/.bin/electron --no-sandbox --disable-gpu "${2:-.}" 2>&1 \
    | grep -E "^(PASS|FAIL|INFO|SMOKE)|Error|error:"
  return ${PIPESTATUS[0]}
}

run first
STATUS=$?
if [ $STATUS -eq 0 ]; then
  # The second Mac: nothing on it but the sign-in setup its copy of Koode came with.
  node -e "const { Device } = require('./src/main/device'); new Device(process.argv[1]).setClient({ id: 'koode-test.apps.googleusercontent.com', secret: 'test-client-secret' });" "$WORK/second/data"
  run second
  STATUS=$?
fi
if [ $STATUS -eq 0 ]; then
  KOODE_SMOKE_SIGNIN=1 node test/smoke/standalone-build.js "$WORK/installed/app" | grep -E "Error|error:"
  run copy "$WORK/installed/app"
  STATUS=$?
fi
kill $GOOGLE 2>/dev/null
rm -rf "$WORK"
exit $STATUS
