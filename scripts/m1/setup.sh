#!/bin/bash
# Sets up the M1 server host (task 35.1). Run it from the repo checkout on the M1:
#   bash scripts/m1/setup.sh [--data /Volumes/YourDisk/poltergeist-data] [--push-vercel]
# Safe to run again: it keeps every value already in .env.local and only fills in what is missing.
# It never prints a secret. Secrets you type are read without echo and go straight into .env.local.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT"
DATA_DIR="$HOME/poltergeist-data"
PUSH_VERCEL=0
while [ $# -gt 0 ]; do
  case "$1" in
    --data) DATA_DIR="$2"; shift 2 ;;
    --push-vercel) PUSH_VERCEL=1; shift ;;
    *) echo "Unknown option $1"; exit 64 ;;
  esac
done

STUDIO_HOST="poltergeist.mainichi.digital"
BLOB_HOST="jq9b9dzkzqngmxiq.private.blob.vercel-storage.com"
FUNNEL_PORT=8443   # 443 is used by another service on this machine
BASE_PORT=7801
LABEL_PREFIX="digital.mainichi.poltergeist"
LOG_DIR="$HOME/Library/Logs/poltergeist"
AGENTS_DIR="$HOME/Library/LaunchAgents"
SERVERS=(media social social-studio analytics render)
setenv() { node scripts/m1/env-set.mjs "$@" >/dev/null; }
has() { node scripts/m1/env-set.mjs --has "$1"; }
step() { printf '\n== %s\n' "$1"; }

step "1/8 Tools"
if [ "$(uname -s)" != "Darwin" ]; then echo "This script is for macOS."; exit 1; fi
if ! command -v brew >/dev/null; then
  echo 'Homebrew is missing. Install it first:'
  echo '  /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"'
  exit 1
fi
eval "$(brew shellenv)"
for f in node@24 uv ffmpeg-full git; do
  brew list --formula "$f" >/dev/null 2>&1 || brew install "$f"
done
brew link --overwrite --force node@24 >/dev/null 2>&1 || true
NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
[ "$NODE_MAJOR" -ge 22 ] || { echo "Node $NODE_MAJOR is too old; need 22 or later."; exit 1; }
FFMPEG="$(brew --prefix ffmpeg-full)/bin/ffmpeg"   # keg-only: the plain ffmpeg formula has no libass
# Read the whole list first: with pipefail, grep -q closing the pipe early would count as a failure.
FILTERS="$("$FFMPEG" -hide_banner -filters 2>/dev/null || true)"
grep -q ' subtitles ' <<<"$FILTERS" || { echo "$FFMPEG has no libass (subtitles filter). Run: brew reinstall ffmpeg-full"; exit 1; }
TS=""
for c in tailscale /Applications/Tailscale.app/Contents/MacOS/Tailscale; do
  if command -v "$c" >/dev/null 2>&1 || [ -x "$c" ]; then TS="$c"; break; fi
done
[ -n "$TS" ] || { echo 'Tailscale is missing. Install it (brew install --cask tailscale), open it, sign in, then run this again.'; exit 1; }
"$TS" status >/dev/null 2>&1 || { echo "Tailscale is not connected. Open the Tailscale app and sign in, then run this again."; exit 1; }
echo "ok: node $(node -v), uv $(uv --version | cut -d' ' -f2), ffmpeg with libass, tailscale"

step "2/8 Dependencies"
npm ci --no-audit --no-fund
uv sync --project servers/mcp-media

step "3/8 Secrets and settings in .env.local"
node scripts/setup-env.mjs
mkdir -p "$DATA_DIR"
TS_NAME="$("$TS" status --json | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>process.stdout.write(JSON.parse(s).Self.DNSName.replace(/\.$/,"")))')"
[ -n "$TS_NAME" ] || { echo "Could not read this machine's Tailscale name."; exit 1; }
ORIGIN="https://$TS_NAME:$FUNNEL_PORT"
setenv POLTERGEIST_DATA_DIR "$DATA_DIR"
setenv POLTERGEIST_ALLOWED_HOSTS "$TS_NAME"
setenv FFMPEG_BIN "$FFMPEG"
setenv POLTERGEIST_SERVER_ORIGIN "$ORIGIN"
setenv POLTERGEIST_CALLBACK_HOSTS "$STUDIO_HOST"
setenv POLTERGEIST_OAUTH_REDIRECT_BASE "https://$STUDIO_HOST"
setenv POLTERGEIST_PUBLIC_ORIGIN "https://$STUDIO_HOST"
setenv POLTERGEIST_BLOB_HOST "$BLOB_HOST"
setenv POLTERGEIST_DEV_PORT_BASE "$BASE_PORT"
# The hosted servers post for real once a platform is connected and switched to live; demo mode would block that.
setenv POLTERGEIST_DEMO 0
ask_secret() {
  local key="$1" what="$2"
  if has "$key"; then echo "kept $key"; return; fi
  local v=""
  read -r -s -p "$what (Enter to skip): " v; echo
  if [ -n "$v" ]; then printf '%s' "$v" | node scripts/m1/env-set.mjs "$key" - >/dev/null; echo "set $key"; else echo "skipped $key"; fi
  v=""
}
echo "Paste each value from the platform's developer console. Nothing you type is shown."
ask_secret TIKTOK_SANDBOX_CLIENT_KEY "TikTok sandbox client key"
ask_secret TIKTOK_SANDBOX_CLIENT_SECRET "TikTok sandbox client secret"
ask_secret GOOGLE_CLIENT_ID "Google OAuth client ID (YouTube)"
ask_secret GOOGLE_CLIENT_SECRET "Google OAuth client secret"
ask_secret META_APP_ID "Meta App ID (Instagram and Facebook; developers.facebook.com → your app → App settings → Basic)"
ask_secret META_APP_SECRET "Meta App secret (same page, press Show)"
ask_secret META_CONFIG_ID "Meta Facebook Login for Business configuration ID (optional)"
# The upload store is private, so the media server needs the store's token to download what people upload.
if ! has BLOB_READ_WRITE_TOKEN; then
  # Vercel does not hand out secret values, so this is pasted by hand. env-set.mjs refuses anything that is not a Blob token.
  ask_secret BLOB_READ_WRITE_TOKEN "Vercel Blob read-write token, starts with vercel_blob_rw_ (Vercel → Storage → poltergeist-uploads → .env.local tab)"
fi

# bootout returns before launchd has removed the job; bootstrapping too early fails with "5: Input/output error".
# Wait until the job is gone, then bootstrap, retrying a few times.
load_job() {
  local label="$1" plist="$2" dom
  dom="gui/$(id -u)"
  launchctl bootout "$dom/$label" 2>/dev/null || true
  for _ in $(seq 1 30); do launchctl print "$dom/$label" >/dev/null 2>&1 || break; sleep 0.5; done
  for attempt in 1 2 3 4 5; do
    if launchctl bootstrap "$dom" "$plist" 2>/dev/null; then return 0; fi
    sleep "$attempt"
  done
  echo "Could not start $label. Details: launchctl bootstrap $dom $plist"; launchctl bootstrap "$dom" "$plist"
}
step "4/8 launchd services"
mkdir -p "$LOG_DIR" "$AGENTS_DIR"
NODE_BIN="$(command -v node)"
PATH_FOR_JOBS="$(dirname "$NODE_BIN"):$(dirname "$(command -v uv)"):$(dirname "$FFMPEG"):/usr/bin:/bin:/usr/sbin:/sbin"
for s in "${SERVERS[@]}"; do
  label="$LABEL_PREFIX.$s"
  plist="$AGENTS_DIR/$label.plist"
  cat > "$plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$label</string>
  <key>ProgramArguments</key>
  <array><string>$NODE_BIN</string><string>$ROOT/scripts/m1/serve.mjs</string><string>$s</string></array>
  <key>WorkingDirectory</key><string>$ROOT</string>
  <key>EnvironmentVariables</key><dict><key>PATH</key><string>$PATH_FOR_JOBS</string></dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>ProcessType</key><string>Interactive</string>
  <key>StandardOutPath</key><string>$LOG_DIR/$s.log</string>
  <key>StandardErrorPath</key><string>$LOG_DIR/$s.log</string>
</dict>
</plist>
PLIST
  load_job "$label" "$plist"
  echo "started $label"
done

step "5/8 Local health"
for i in 0 1 2 3 4; do
  s="${SERVERS[$i]}"; port=$((BASE_PORT + i)); ok=0
  for _ in $(seq 1 60); do
    if curl -fsS "http://127.0.0.1:$port/healthz" >/dev/null 2>&1; then ok=1; break; fi
    sleep 2
  done
  if [ "$ok" = 1 ]; then echo "ok: $s on 127.0.0.1:$port"; else echo "FAILED: $s did not answer. Last log lines:"; tail -20 "$LOG_DIR/$s.log"; exit 1; fi
done

step "6/8 Tailscale Funnel on port $FUNNEL_PORT"
for i in 0 1 2 3 4; do
  s="${SERVERS[$i]}"; port=$((BASE_PORT + i))
  "$TS" funnel --bg --yes --https="$FUNNEL_PORT" --set-path="/$s" "http://127.0.0.1:$port"
done
"$TS" funnel status
for s in "${SERVERS[@]}"; do
  ok=0
  for _ in $(seq 1 30); do
    if curl -fsS "$ORIGIN/$s/healthz" >/dev/null 2>&1; then ok=1; break; fi
    sleep 2
  done
  if [ "$ok" = 1 ]; then echo "ok: $ORIGIN/$s/healthz"; else echo "FAILED: $ORIGIN/$s/healthz does not answer from the internet. Is Funnel allowed for this machine in the Tailscale admin console (Access controls → funnel)?"; exit 1; fi
done

step "7/8 Keep the M1 awake"
PMSET="$(pmset -g || true)"
if grep -qE '^ *sleep +0' <<<"$PMSET"; then echo "ok: system sleep is off"; else
  echo "System sleep is on, so the servers stop when the M1 sleeps. Turn it off with:"
  echo "  sudo pmset -a sleep 0 disksleep 0 && sudo pmset -a autorestart 1"
fi
echo "launchd user services run while you are logged in. Turn on automatic login (System Settings → Users & Groups) so they come back after a restart."

step "8/8 Vercel"
VERCEL_KEYS=(POLTERGEIST_AGENT_TOKEN POLTERGEIST_STUDIO_TOKEN POLTERGEIST_APPROVAL_KEY POLTERGEIST_CALLBACK_KEY)
push_one() {
  # The value goes from .env.local to Vercel through a pipe: never printed, never in shell history.
  node -e 'const {parseEnv}=require("node:util");process.stdout.write(parseEnv(require("node:fs").readFileSync(".env.local","utf8"))[process.argv[1]]??"")' "$1" \
    | npx --yes vercel@latest env add "$1" production --force --sensitive --scope mainichi >/dev/null
  echo "pushed $1"
}
if [ "$PUSH_VERCEL" = 1 ]; then
  npx --yes vercel@latest whoami >/dev/null 2>&1 || npx --yes vercel@latest login
  # env add needs this checkout linked to the project (writes the git-ignored .vercel/ folder).
  [ -f .vercel/project.json ] || npx --yes vercel@latest link --yes --project poltergeist --scope mainichi
  for k in "${VERCEL_KEYS[@]}"; do push_one "$k"; done
  printf '%s' "$ORIGIN" | npx --yes vercel@latest env add POLTERGEIST_SERVER_ORIGIN production --force --scope mainichi >/dev/null
  echo "pushed POLTERGEIST_SERVER_ORIGIN=$ORIGIN"
  echo "Now redeploy the Studio so it picks these up (from any machine with the repo):"
  echo "  vercel deploy --prod --scope mainichi --yes"
else
  echo "The Studio on Vercel needs the same tokens and this server origin. Run this again with --push-vercel to send them"
  echo "straight from .env.local (you sign in to Vercel once), or set them yourself:"
  for k in "${VERCEL_KEYS[@]}"; do echo "  $k (secret, from .env.local)"; done
  echo "  POLTERGEIST_SERVER_ORIGIN=$ORIGIN"
fi

printf '\nDone. Server origin: %s\nLogs: %s\nRestart one server: launchctl kickstart -k gui/%s/%s.<name>\n' "$ORIGIN" "$LOG_DIR" "$(id -u)" "$LABEL_PREFIX"
