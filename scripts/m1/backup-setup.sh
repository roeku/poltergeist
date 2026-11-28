#!/bin/bash
# Installs the nightly backup as a launchd job (03:15 every night) on the M1. Run it after you did steps 1 to 3 of
# docs/platform-setup/backup.md (rclone installed, Google Drive and the crypt remote created).
#   bash scripts/m1/backup-setup.sh [--now]     --now also runs one backup right away
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT"
NOW=0
[ "${1:-}" = "--now" ] && NOW=1
LABEL="digital.mainichi.poltergeist.backup"
LOG_DIR="$HOME/Library/Logs/poltergeist"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
REMOTE="${POLTERGEIST_BACKUP_REMOTE:-poltergeist-crypt:}"
command -v rclone >/dev/null || { echo "rclone is not installed. Run: brew install rclone"; exit 1; }
rclone listremotes | grep -qx "${REMOTE%%:*}:" || { echo "rclone has no remote called ${REMOTE%%:*}. Do step 3 of docs/platform-setup/backup.md first."; exit 1; }
rclone config show "${REMOTE%%:*}" | grep -qx 'type = crypt' || { echo "${REMOTE%%:*} is not a crypt remote. Do step 3 of docs/platform-setup/backup.md again."; exit 1; }
rclone lsd "$REMOTE" >/dev/null 2>&1 || { echo "rclone cannot reach ${REMOTE} (Google sign-in expired?). Run: rclone config reconnect gdrive:"; exit 1; }
mkdir -p "$LOG_DIR" "$HOME/Library/LaunchAgents"
PATH_FOR_JOB="$(dirname "$(command -v rclone)"):$(dirname "$(command -v node)"):/usr/bin:/bin:/usr/sbin:/sbin"
cat > "$PLIST" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array><string>/bin/bash</string><string>$ROOT/scripts/m1/backup.sh</string></array>
  <key>WorkingDirectory</key><string>$ROOT</string>
  <key>EnvironmentVariables</key><dict><key>PATH</key><string>$PATH_FOR_JOB</string></dict>
  <key>StartCalendarInterval</key><dict><key>Hour</key><integer>3</integer><key>Minute</key><integer>15</integer></dict>
  <key>RunAtLoad</key><false/>
  <key>StandardOutPath</key><string>$LOG_DIR/backup.log</string>
  <key>StandardErrorPath</key><string>$LOG_DIR/backup.log</string>
</dict>
</plist>
PLIST
launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$PLIST"
echo "installed $LABEL: runs every night at 03:15. Log: $LOG_DIR/backup.log"
if [ "$NOW" = 1 ]; then
  echo "running one backup now"
  bash "$ROOT/scripts/m1/backup.sh"
  cat "$LOG_DIR/backup-last.txt"
fi
