# Poltergeist TRIBE v2 worker (optional)

Runs Meta's [TRIBE v2](https://github.com/facebookresearch/tribev2) on a video and writes raw per-second predicted cortical activity.
`mcp-media` turns that into the `neural_engagement` signal. Everything here is **opt-in**: Poltergeist works fully without it.

## Read this first

- **License: CC BY-NC 4.0** for TRIBE v2 code and weights. Fine for a hackathon demo or research. A paid or monetized product needs a separate license from Meta.
- **What the signal is:** a *predicted brain-response proxy* for an average viewer. It is not measured audience retention, and I found no evidence it predicts retention. Poltergeist gives it a small weight.
- **Gated model:** the text path needs `meta-llama/Llama-3.2-3B`. Accept its license on Hugging Face (manual approval) and set `HF_TOKEN`.
- **Size:** first run downloads roughly 15 GB. WhisperX runs through `uvx`, so `uv` must be on PATH.
- **Hardware:** CUDA GPU strongly recommended. Upstream only selects CUDA or CPU, and the released config reportedly pins CUDA, so CPU needs local patches (tribev2 issues #58, #76). Apple Silicon MPS is not supported.
- **Status:** this worker is **not verified against a real install** (the development machine had no CUDA). The server side is tested against a stub of the protocol below.

## Install

```bash
scripts/install-tribe.sh          # creates tools/tribe-worker/.venv
export TRIBE_WORKER_PYTHON="$PWD/tools/tribe-worker/.venv/bin/python"
export HF_TOKEN=hf_...            # a read token for an account approved for Llama 3.2
```

## Protocol

`python -m poltergeist_tribe_worker check` prints one JSON object (`tribe_installed`, `version`, `cuda`, `hf_token`, `uv`).
`python -m poltergeist_tribe_worker analyze --video V --out DIR --ffmpeg F` prints JSON Lines on stdout only
(`progress`, then `result` or `error` with a `reason` code) and writes `DIR/preds.npy` (float16, rows x 20484) and `DIR/times.json`
(seconds, keyed by `segment.start`). Videos are cut into 45 s chunks with a 5 s overlap that is discarded.
