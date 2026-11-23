"""Worker protocol (stdout carries ONLY JSON Lines; everything else goes to stderr):

    python -m poltergeist_tribe_worker check
        -> one JSON object: {"tribe_installed", "version", "cuda", "hf_token", "uv"}

    python -m poltergeist_tribe_worker analyze --video V --out DIR --ffmpeg F [--chunk-seconds 45] [--overlap-seconds 5] [--tier full]
        -> {"type":"progress","chunk":i,"of":n} ... then {"type":"result","preds":"preds.npy","times":"times.json"}
           or {"type":"error","reason":"tribe_...","message":"..."}

NOT VERIFIED against a real TRIBE v2 install: this machine had no CUDA, and the API calls below follow the upstream README
(`TribeModel.from_pretrained`, `get_events_dataframe`, `predict`). Run `analyze` once on a short clip before trusting it.
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

# Keep the protocol channel clean: remember the real stdout, then send every stray print to stderr.
_PROTOCOL = os.fdopen(os.dup(1), "w", buffering=1)
sys.stdout = sys.stderr
os.environ.setdefault("TQDM_DISABLE", "1")


def emit(obj: dict) -> None:
    _PROTOCOL.write(json.dumps(obj, separators=(",", ":")) + "\n")
    _PROTOCOL.flush()


def classify(exc: BaseException) -> str:
    text = f"{type(exc).__name__} {exc}".lower()
    if isinstance(exc, ImportError):
        return "tribe_not_installed"
    if "gated" in text or "401" in text or "403" in text or "access to model" in text or "cannot access gated" in text:
        return "tribe_gated_model_access"
    if "out of memory" in text or "outofmemory" in text:
        return "tribe_oom"
    if "uvx" in text or "no such file or directory: 'uv" in text:
        return "tribe_uv_missing"
    return "tribe_failed"


def check() -> int:
    info = {"tribe_installed": False, "version": None, "cuda": False, "hf_token": bool(os.environ.get("HF_TOKEN") or os.environ.get("HUGGING_FACE_HUB_TOKEN")), "uv": shutil.which("uv") is not None}
    try:
        import tribev2  # noqa: F401

        info["tribe_installed"] = True
        info["version"] = getattr(tribev2, "__version__", None) or "unknown"
    except Exception:  # noqa: BLE001
        pass
    try:
        import torch

        info["cuda"] = bool(torch.cuda.is_available())
    except Exception:  # noqa: BLE001
        pass
    _PROTOCOL.write(json.dumps(info) + "\n")
    _PROTOCOL.flush()
    return 0


def duration_of(ffmpeg: str, video: str) -> float:
    ffprobe = str(Path(ffmpeg).with_name("ffprobe")) if Path(ffmpeg).with_name("ffprobe").exists() else "ffprobe"
    out = subprocess.run([ffprobe, "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", video], capture_output=True, text=True, check=True).stdout
    return float(out.strip())


def analyze(a: argparse.Namespace) -> int:
    import numpy as np

    if a.tier != "full":
        emit({"type": "error", "reason": "tribe_fast_tier_unavailable", "message": "Only the full tier is implemented."})
        return 3
    try:
        from tribev2 import TribeModel
    except ImportError as e:
        emit({"type": "error", "reason": "tribe_not_installed", "message": str(e)})
        return 3
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    try:
        total = duration_of(a.ffmpeg, a.video)
        step = max(1.0, a.chunk_seconds - a.overlap_seconds)
        starts = [i * step for i in range(max(1, int(-(-(total - a.overlap_seconds) // step))))]
        model = TribeModel.from_pretrained("facebook/tribev2", cache_folder=str(out / "model-cache"))
        rows, times = [], []
        for i, s in enumerate(starts):
            emit({"type": "progress", "chunk": i, "of": len(starts)})
            chunk = out / f"chunk_{i:04d}.mp4"
            # Chunks stay at or below 45 s so TRIBE never takes its multi-chunk path (upstream issue #29: word timestamps double-offset).
            subprocess.run(
                [a.ffmpeg, "-nostdin", "-v", "error", "-y", "-ss", f"{s:.3f}", "-t", f"{a.chunk_seconds:.3f}", "-i", a.video, "-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-c:a", "aac", str(chunk)],
                check=True, stdin=subprocess.DEVNULL,
            )
            events = model.get_events_dataframe(video_path=str(chunk))
            preds, segments = model.predict(events=events)
            for row, seg in zip(preds, segments, strict=True):
                t = float(seg.start) + s  # key by segment.start, never by row index: empty segments are dropped upstream
                if i > 0 and (t - s) < a.overlap_seconds:
                    continue  # the first seconds of a later chunk lack stimulus history, so the previous chunk's rows win
                rows.append(row.astype(np.float16))
                times.append(t)
            chunk.unlink(missing_ok=True)
        np.save(out / "preds.npy", np.stack(rows))
        (out / "times.json").write_text(json.dumps(times))
        emit({"type": "progress", "chunk": len(starts), "of": len(starts)})
        emit({"type": "result", "preds": "preds.npy", "times": "times.json"})
        return 0
    except BaseException as e:  # noqa: BLE001
        emit({"type": "error", "reason": classify(e), "message": f"{type(e).__name__}: {str(e)[:300]}"})
        return 3


def main() -> int:
    p = argparse.ArgumentParser(prog="poltergeist-tribe-worker")
    sub = p.add_subparsers(dest="cmd", required=True)
    sub.add_parser("check")
    an = sub.add_parser("analyze")
    an.add_argument("--video", required=True)
    an.add_argument("--out", required=True)
    an.add_argument("--ffmpeg", required=True)
    an.add_argument("--chunk-seconds", type=float, default=45.0)
    an.add_argument("--overlap-seconds", type=float, default=5.0)
    an.add_argument("--tier", default="full")
    a = p.parse_args()
    return check() if a.cmd == "check" else analyze(a)


if __name__ == "__main__":
    sys.exit(main())
