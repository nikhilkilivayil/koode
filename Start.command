#!/bin/bash
# Koode: double-click this file. The first run installs what is needed and
# builds Koode.app (a few minutes); after that it just opens the app, and
# restarts it when the program in this folder has changed.

cd "$(dirname "$0")" || exit 1

export NVM_DIR="$HOME/.nvm"
[ -s "$NVM_DIR/nvm.sh" ] && . "$NVM_DIR/nvm.sh" >/dev/null 2>&1
export PATH="$PATH:/opt/homebrew/bin:/usr/local/bin"

say_line() { printf '\n%s\n' "$1"; }
stop_here() {
  say_line "$1"
  read -r -p "Press Return to close this window. " _
  exit 1
}

command -v node >/dev/null 2>&1 || stop_here "Node.js is not installed. Install the LTS version from nodejs.org, then open Start.command again."
NODE_MAJOR=$(node -p "process.versions.node.split('.')[0]")
[ "$NODE_MAJOR" -ge 20 ] || stop_here "Koode needs Node.js 20 or newer. This Mac has $(node -v)."

ARCH=$(node -p "process.arch")
APP="dist/Koode-darwin-$ARCH/Koode.app"
LAUNCHED="dist/.launched"

if [ ! -f node_modules/.koode-installed ] || [ package.json -nt node_modules/.koode-installed ]; then
  say_line "Installing what Koode needs. This happens once and takes a few minutes…"
  npm install --no-fund --no-audit || stop_here "The install did not finish. Check the internet connection and open Start.command again."
  touch node_modules/.koode-installed
fi

# Builds the app the first time; later runs only check that it is still current.
node scripts/package.mjs || stop_here "The build did not finish. The lines above say why."

# The app runs the program from this folder, so a change to it needs a restart.
if pgrep -x Koode >/dev/null 2>&1 && [ -f "$LAUNCHED" ] \
  && [ -n "$(find src package.json -type f -newer "$LAUNCHED" 2>/dev/null | head -1)" ]; then
  say_line "Koode was updated. Restarting it…"
  pkill -x Koode >/dev/null 2>&1
  for _ in 1 2 3 4 5 6 7 8 9 10 11 12; do
    pgrep -x Koode >/dev/null 2>&1 || break
    sleep 0.5
  done
fi

mkdir -p dist && touch "$LAUNCHED"
say_line "Opening Koode. Look for the bar at the top of the screen."
open "$APP"
