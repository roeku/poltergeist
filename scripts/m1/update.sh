#!/bin/bash
# Pulls the latest code on the M1 and restarts the servers (task 35.1). Run from the repo checkout:
#   bash scripts/m1/update.sh
set -euo pipefail
cd "$(dirname "$0")/../.."
eval "$(brew shellenv)"
git pull --ff-only
npm ci --no-audit --no-fund
uv sync --project servers/mcp-media
dom="gui/$(id -u)"
for s in media social social-studio analytics render; do
  label="digital.mainichi.poltergeist.$s"
  plist="$HOME/Library/LaunchAgents/$label.plist"
  if launchctl kickstart -k "$dom/$label" 2>/dev/null; then
    echo "restarted $s"
  elif [ -f "$plist" ] && launchctl bootstrap "$dom" "$plist" 2>/dev/null; then
    echo "started $s (it was not loaded)"
  else
    echo "NOT INSTALLED: $s. Run  bash scripts/m1/setup.sh  once to add it (and its Funnel path)."
  fi
done
sleep 5
for i in 0 1 2 3 4; do
  port=$((7801 + i))
  curl -fsS "http://127.0.0.1:$port/healthz" >/dev/null && echo "ok: 127.0.0.1:$port" || echo "NOT ANSWERING: 127.0.0.1:$port (see ~/Library/Logs/poltergeist/)"
done
