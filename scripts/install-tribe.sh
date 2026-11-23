#!/bin/sh
# Creates the optional TRIBE v2 worker environment. Read tools/tribe-worker/README.md first.
set -eu
cd "$(dirname "$0")/../tools/tribe-worker"
cat <<'NOTICE'
TRIBE v2 is licensed CC BY-NC 4.0 (non-commercial). It needs gated access to meta-llama/Llama-3.2-3B on Hugging Face
and downloads roughly 15 GB on first use. The neural signal is a predicted brain-response proxy, not measured retention.
NOTICE
if [ "${POLTERGEIST_ACCEPT_TRIBE_LICENSE:-}" != "yes" ]; then
  printf 'Type "yes" to continue: '
  read -r answer
  [ "$answer" = "yes" ] || { echo "aborted"; exit 1; }
fi
command -v uv >/dev/null 2>&1 || { echo "uv is required (https://docs.astral.sh/uv/)" >&2; exit 1; }
uv venv --python 3.12 .venv
uv pip install --python .venv/bin/python -e .
echo "Done. export TRIBE_WORKER_PYTHON=\"$(pwd)/.venv/bin/python\""
