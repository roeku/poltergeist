#!/bin/bash
# Nightly encrypted backup of the server data folder to the owner's Google Drive, through rclone's `crypt` remote.
#   bash scripts/m1/backup.sh            run one backup now
# Set up by scripts/m1/backup-setup.sh (launchd runs this at 03:15). Guide: docs/platform-setup/backup.md.
#
# What goes up (encrypted on this Mac before it leaves, so Google sees only random names and bytes):
#   state/   every SQLite database in the data folder (a consistent copy made with sqlite3 .backup) and this repo's .env.local,
#            which holds POLTERGEIST_SECRET_KEY: without it the saved platform tokens cannot be read after a restore.
#   files/   each workspace's clips/. With BACKUP_INCLUDE_UPLOADS=1 also uploads/. Never imports/ (your own files) or cache/ (made again on demand).
# Layout in the remote: latest/{state,files}, and archive/<date>/... holding what a night's run replaced or deleted.
# Archives older than BACKUP_KEEP_DAYS (default 30) are deleted.
# Nothing is printed that could hold a secret: only file counts and sizes.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT"
RCLONE="${RCLONE_BIN:-$(command -v rclone || true)}"
REMOTE="${POLTERGEIST_BACKUP_REMOTE:-poltergeist-crypt:}"
KEEP_DAYS="${BACKUP_KEEP_DAYS:-30}"
LOG_DIR="${POLTERGEIST_LOG_DIR:-$HOME/Library/Logs/poltergeist}"
ENV_FILE="${POLTERGEIST_ENV_FILE:-$ROOT/.env.local}"
DATE="$(date +%Y-%m-%d)"
log() { printf '%s %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$*"; }
fail() { log "BACKUP FAILED: $*"; mkdir -p "$LOG_DIR"; printf 'failed %s %s\n' "$(date -u +%FT%TZ)" "$*" > "$LOG_DIR/backup-last.txt"; exit 1; }

[ -n "$RCLONE" ] && [ -x "$RCLONE" ] || fail "rclone is not installed (brew install rclone)"
case "$KEEP_DAYS" in ''|*[!0-9]*) fail "BACKUP_KEEP_DAYS must be a whole number of days" ;; esac
DATA_DIR="${POLTERGEIST_DATA_DIR:-}"
if [ -z "$DATA_DIR" ] && [ -f "$ENV_FILE" ]; then
  DATA_DIR="$(node -e 'const {parseEnv}=require("node:util");process.stdout.write(parseEnv(require("node:fs").readFileSync(process.argv[1],"utf8")).POLTERGEIST_DATA_DIR??"")' "$ENV_FILE")"
fi
DATA_DIR="${DATA_DIR:-$HOME/poltergeist-data}"
[ -d "$DATA_DIR" ] || fail "the data folder $DATA_DIR does not exist"
# The remote must exist and be a crypt remote, so nothing readable is ever uploaded by mistake.
if ! "$RCLONE" listremotes | grep -qx "${REMOTE%%:*}:"; then fail "rclone has no remote called ${REMOTE%%:*}. Follow docs/platform-setup/backup.md step 3"; fi
if [ "${BACKUP_SKIP_CRYPT_CHECK:-0}" != 1 ]; then
  "$RCLONE" config show "${REMOTE%%:*}" 2>/dev/null | grep -qx 'type = crypt' || fail "${REMOTE%%:*} is not a crypt remote, so the backup would not be encrypted"
fi

STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT
mkdir -p "$STAGE/state/data" "$STAGE/state/env"
chmod 700 "$STAGE"

log "copying databases"
count=0
while IFS= read -r -d '' f; do
  rel="${f#"$DATA_DIR"/}"
  case "$rel" in *\'*|*\"*) log "skipped a database with a quote in its name"; continue ;; esac
  mkdir -p "$STAGE/state/data/$(dirname "$rel")"
  sqlite3 "$f" ".backup '$STAGE/state/data/$rel'" || fail "sqlite3 could not copy $rel"
  count=$((count + 1))
done < <(find "$DATA_DIR" \( -path '*/cache' -o -path '*/imports' -o -path '*/uploads' \) -prune -o -type f -name '*.db' -print0)
[ -f "$ENV_FILE" ] && cp "$ENV_FILE" "$STAGE/state/env/.env.local" && chmod 600 "$STAGE/state/env/.env.local"
log "$count databases staged"

log "uploading state"
"$RCLONE" sync "$STAGE/state" "${REMOTE}latest/state" --backup-dir "${REMOTE}archive/$DATE/state" --quiet || fail "uploading state"

FILTERS=(--include "workspaces/*/clips/**")
[ "${BACKUP_INCLUDE_UPLOADS:-0}" = 1 ] && FILTERS+=(--include "workspaces/*/uploads/**")
log "uploading files"
"$RCLONE" sync "$DATA_DIR" "${REMOTE}latest/files" "${FILTERS[@]}" --exclude '*.tmp.mp4' --exclude '.*.partial' --backup-dir "${REMOTE}archive/$DATE/files" --quiet || fail "uploading files"

log "removing archives older than $KEEP_DAYS days"
"$RCLONE" delete "${REMOTE}archive" --min-age "${KEEP_DAYS}d" --quiet || log "could not prune old archives (not fatal)"
"$RCLONE" rmdirs "${REMOTE}archive" --leave-root --quiet || true

mkdir -p "$LOG_DIR"
printf 'ok %s databases=%s\n' "$(date -u +%FT%TZ)" "$count" > "$LOG_DIR/backup-last.txt"
log "backup done"
