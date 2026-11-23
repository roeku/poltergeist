#!/bin/sh
# Generates fixtures/sample.mp4: ~25 s of synthetic speech over three solid-color scenes (hard cuts at 8 s and 16 s).
# Needs macOS `say` and an ffmpeg build. No real footage or faces are used, so there are no licensing questions.
set -eu
cd "$(dirname "$0")/.."
FFMPEG="${FFMPEG_BIN:-}"
if [ -z "$FFMPEG" ]; then
  if [ -x /opt/homebrew/opt/ffmpeg-full/bin/ffmpeg ]; then FFMPEG=/opt/homebrew/opt/ffmpeg-full/bin/ffmpeg; else FFMPEG=ffmpeg; fi
fi
command -v say >/dev/null 2>&1 || { echo "this script needs macOS 'say'; copy any short speech video to fixtures/sample.mp4 instead" >&2; exit 1; }
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
cat > "$TMP/script.txt" <<'TXT'
What if I told you that most videos are wasted? [[slnc 700]]
Here is the truth about going viral. [[slnc 900]]
First, the opening matters more than anything. In three seconds, people decide to stay or leave. [[slnc 900]]
Second, keep every sentence short and punchy. [[slnc 900]]
Third, end with a reason to come back tomorrow.
TXT
say -v Samantha -r 170 -f "$TMP/script.txt" -o "$TMP/speech.aiff"
DUR="$("${FFMPEG%ffmpeg}ffprobe" -v error -show_entries format=duration -of csv=p=0 "$TMP/speech.aiff" 2>/dev/null || echo 25)"
"$FFMPEG" -nostdin -v error -y \
  -f lavfi -i "color=c=0x1b1230:s=960x540:r=30:d=8,drawgrid=w=96:h=108:t=2:c=0x7CFFB2@0.35[a];color=c=0xd9822b:s=960x540:r=30:d=8,drawgrid=w=120:h=90:t=2:c=0xffd27c@0.35[b];color=c=0x1f6f8b:s=960x540:r=30:d=40,drawgrid=w=60:h=60:t=2:c=0xffffff@0.25[c];[a][b][c]concat=n=3:v=1:a=0" \
  -i "$TMP/speech.aiff" -t "$DUR" -c:v libx264 -crf 28 -preset veryfast -pix_fmt yuv420p -c:a aac -b:a 96k -ac 1 -movflags +faststart -shortest fixtures/sample.mp4
ls -l fixtures/sample.mp4
