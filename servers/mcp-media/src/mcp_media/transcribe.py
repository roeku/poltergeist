from __future__ import annotations

import sys
import threading
from collections.abc import Callable
from pathlib import Path
from typing import Any

import anyio.from_thread

from mcp_media.cache import SCHEMA_VERSION, atomic_write_json, canonical_hash, key_lock, read_json
from mcp_media.errors import MediaError
from mcp_media.paths import valid_cache_id
from mcp_media.settings import Settings

WHISPER_SIZES = (
    "tiny", "tiny.en", "base", "base.en", "small", "small.en", "medium", "medium.en",
    "large-v3", "large-v3-turbo", "distil-large-v3",
)
PREVIEW_CHARS = 600
_COMPUTE = {"cpu": "int8", "mps": "float16", "cuda": "float16"}

_model_lock = threading.Lock()
_model_cache: dict[tuple[str, str], Any] = {}


def transcript_dir(settings: Settings) -> Path:
    return settings.cache_dir / "transcripts"


def transcript_key(sha256: str, model: str, language: str | None, vad: bool) -> str:
    """Language and VAD change the result, so they are part of the key along with the file hash and model size."""
    return canonical_hash({"v": SCHEMA_VERSION, "sha": sha256, "model": model, "lang": language or "auto", "vad": vad})


def transcript_path(settings: Settings, transcript_id: str) -> Path:
    valid_cache_id(transcript_id, "tr")
    return transcript_dir(settings) / f"{transcript_id}.json"


def load_model(settings: Settings, size: str, device: str) -> Any:
    from faster_whisper import WhisperModel  # lazy: heavy import, and keeps import-time output off stdout

    with _model_lock:
        cached = _model_cache.get((size, device))
        if cached is not None:
            return cached
        try:
            model = WhisperModel(size, device=device, compute_type=_COMPUTE[device], download_root=str(settings.models_dir / "whisper"))
        except Exception as e:  # noqa: BLE001 - any load/download failure is reported the same way
            raise MediaError(
                "MODEL_LOAD_FAILED",
                f"Could not load the Whisper '{size}' model on {device}. The first use downloads it, so check the network connection.",
                {"model_size": size, "device": device, "reason": type(e).__name__},
            ) from e
        _model_cache.clear()  # keep one model in memory
        _model_cache[(size, device)] = model
        return model


def check_device(device: str) -> None:
    if device == "cuda" and sys.platform == "darwin":
        raise MediaError("INVALID_INPUT", "CUDA is not available on macOS. Use device 'cpu' or the experimental 'mps'.", {"fields": [{"field": "device", "reason": "cuda unavailable on macOS"}]})


def run_transcription(
    settings: Settings,
    video: dict[str, Any],
    size: str,
    language: str | None,
    vad: bool,
    device: str,
    report: Callable[[float, str | None], None],
) -> dict[str, Any]:
    """Blocking. Runs in a worker thread. `report` and cancellation checks hop back to the event loop."""
    check_device(device)
    key = transcript_key(video["sha256"], size, language, vad)
    tid = f"tr_{key[:16]}"
    path = transcript_path(settings, tid)
    with key_lock(key):
        hit = read_json(path)
        if hit:
            return {**hit, "cached": True}
        report(0.0, f"loading Whisper {size}")
        model = load_model(settings, size, device)
        anyio.from_thread.check_cancelled()
        segments, info = model.transcribe(
            video["path"], word_timestamps=True, vad_filter=vad, language=language, beam_size=5,
        )
        duration = float(info.duration or video["info"]["duration_s"] or 0) or 1.0
        words: list[dict[str, Any]] = []
        seg_text: list[dict[str, Any]] = []
        for seg in segments:  # lazy generator: decoding happens here
            anyio.from_thread.check_cancelled()
            seg_text.append({"start": float(seg.start), "end": float(seg.end), "text": seg.text.strip()})
            for w in seg.words or []:
                text = w.word.strip()
                if not text:
                    continue
                start, end = float(w.start), float(w.end)
                words.append({"w": text, "start": round(start, 3), "end": round(max(end, start), 3), "p": round(float(w.probability), 3)})
            report(min(float(seg.end) / duration, 0.99), f"transcribed {int(seg.end)}s of {int(duration)}s")
        if not words:
            raise MediaError("NO_SPEECH_DETECTED", "No speech was detected in this video's audio", {"video_id": video["video_id"]})
        result = {
            "transcript_id": tid,
            "video_id": video["video_id"],
            "sha256": video["sha256"],
            "model_size": size,
            "language": info.language or (language or "unknown"),
            "duration_s": round(duration, 3),
            "text": " ".join(w["w"] for w in words),
            "words": words,
            "segments": seg_text,
        }
        atomic_write_json(path, result)
        return {**result, "cached": False}


def load_transcript(settings: Settings, transcript_id: str) -> dict[str, Any]:
    rec = read_json(transcript_path(settings, transcript_id))
    if not rec:
        raise MediaError("NOT_FOUND", "Unknown transcript id. Call transcribe first.", {"transcript_id": transcript_id})
    return rec


def preview(text: str) -> tuple[str, bool]:
    return (text[:PREVIEW_CHARS], len(text) > PREVIEW_CHARS)
