from __future__ import annotations

import hashlib
import json
import subprocess
import sys
import urllib.request
from collections.abc import Awaitable, Callable
from pathlib import Path
from typing import Any

import anyio

from mcp_media.cache import SCHEMA_VERSION, atomic_write_bytes, canonical_hash, read_json
from mcp_media.errors import MediaError
from mcp_media.ffmpeg import Toolchain
from mcp_media.redact import redact
from mcp_media.settings import Settings

MODEL_NAME = "face_detection_yunet_2023mar.onnx"
MODEL_URL = f"https://github.com/opencv/opencv_zoo/raw/main/models/face_detection_yunet/{MODEL_NAME}"
MODEL_SHA256 = "8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4"
FACE_FPS = 5.0
WORKER_VERSION = 1
FRAME_W = 640


def model_path(settings: Settings) -> Path:
    return settings.models_dir / "models" / MODEL_NAME


def _sha(p: Path) -> str:
    return hashlib.sha256(p.read_bytes()).hexdigest()


def ensure_model(settings: Settings) -> Path:
    """The detector model is 232 KB. It is downloaded once and verified against a pinned SHA-256."""
    p = model_path(settings)
    if p.exists() and _sha(p) == MODEL_SHA256:
        return p
    try:
        with urllib.request.urlopen(MODEL_URL, timeout=30) as r:  # noqa: S310 - fixed https URL
            data = r.read(5_000_000)
    except Exception as e:  # noqa: BLE001
        raise MediaError("DEPENDENCY_MISSING", "The face detection model is not downloaded and could not be fetched", {"missing": MODEL_NAME, "hint": f"Download {MODEL_URL} to {p}", "reason": type(e).__name__}) from e
    if hashlib.sha256(data).hexdigest() != MODEL_SHA256:
        raise MediaError("DEPENDENCY_MISSING", "The downloaded face model failed its checksum and was discarded", {"missing": MODEL_NAME})
    atomic_write_bytes(p, data)
    return p


def raw_path(settings: Settings, video: dict[str, Any]) -> Path:
    key = canonical_hash({"v": SCHEMA_VERSION, "w": WORKER_VERSION, "sha": video["sha256"], "model": MODEL_SHA256, "fps": FACE_FPS})
    return settings.cache_dir / "faces" / f"{key[:16]}.json"


def load_raw(settings: Settings, video: dict[str, Any]) -> dict[str, Any] | None:
    return read_json(raw_path(settings, video))


async def detect_faces(
    settings: Settings,
    tc: Toolchain,
    video: dict[str, Any],
    on_progress: Callable[[float], Awaitable[None]] | None = None,
) -> dict[str, Any]:
    """Raw 5 Hz face samples for the whole video, cached by file hash. Runs OpenCV in a child process."""
    cached = load_raw(settings, video)
    if cached:
        return cached
    model = await anyio.to_thread.run_sync(ensure_model, settings)
    info = video["info"]
    w = FRAME_W
    h = max(2, round(info["height"] * w / max(info["width"], 1) / 2) * 2)
    out = raw_path(settings, video)
    out.parent.mkdir(parents=True, exist_ok=True)
    job = {"ffmpeg": tc.require_ffmpeg(), "video": video["path"], "model": str(model), "out": str(out), "fps": FACE_FPS, "width": w, "height": h, "duration": info["duration_s"]}
    proc = await anyio.open_process([sys.executable, "-m", "mcp_media.faces_worker", json.dumps(job)], stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    err = bytearray()

    async def read_err() -> None:
        assert proc.stderr is not None
        async for c in proc.stderr:
            if len(err) < 4000:
                err.extend(c)

    async def read_out() -> None:
        assert proc.stdout is not None
        buf = b""
        async for c in proc.stdout:
            buf += c
            while b"\n" in buf:
                line, buf = buf.split(b"\n", 1)
                try:
                    p = json.loads(line).get("progress")
                except json.JSONDecodeError:
                    continue
                if on_progress and isinstance(p, float):
                    await on_progress(p)

    try:
        async with anyio.create_task_group() as tg:
            tg.start_soon(read_err)
            tg.start_soon(read_out)
            await proc.wait()
    except BaseException:
        if proc.returncode is None:
            proc.kill()
        with anyio.move_on_after(5, shield=True):
            await proc.wait()
        for p in out.parent.glob(f"{out.name}.tmp-*"):
            p.unlink(missing_ok=True)
        raise
    if proc.returncode != 0:
        raise MediaError("ANALYSIS_FAILED", "Face detection failed", {"signal": "face_presence", "stderr": redact(err.decode(errors="replace")[-400:])})
    data = read_json(out)
    if not data:
        raise MediaError("ANALYSIS_FAILED", "Face detection produced no result", {"signal": "face_presence"})
    return data
