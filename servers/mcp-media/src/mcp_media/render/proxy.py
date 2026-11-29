"""Proxy media for the HyperFrames renderer and the editors' preview (task 33.3).
HyperFrames seeks by frame, and footage with sparse keyframes freezes. So the range (plus a second each side) is re-encoded with a
keyframe every 12 frames, at most 1080 px tall. The renderer and the preview both read this file, never the original upload."""
from __future__ import annotations

import os
from pathlib import Path
from typing import Any

import anyio

from mcp_media.cache import atomic_write_json, canonical_hash, read_json
from mcp_media.errors import MediaError
from mcp_media.ffmpeg import FfmpegFailed, Toolchain, probe, run_ffmpeg
from mcp_media.render.clip import MAX_CLIP_S, validate_range
from mcp_media.settings import Settings

PROXY_VERSION = 1
PAD_S = 1.0
GOP = 12
def proxy_dir(settings: Settings) -> Path:
    return settings.output_dir / "proxies"
async def make_proxy(settings: Settings, tc: Toolchain, video: dict[str, Any], start_s: float, end_s: float) -> dict[str, Any]:
    info = video["info"]
    if not info.get("has_video", True) or info.get("is_image"):
        raise MediaError("INVALID_INPUT", "A proxy needs a video with a picture", {"fields": [{"field": "video_id", "reason": "no moving picture"}]})
    start_s, end_s = validate_range(start_s, end_s, float(info["duration_s"]))
    duration_total = float(info["duration_s"])
    a = max(0.0, start_s - PAD_S)
    b = min(duration_total, end_s + PAD_S)
    key = canonical_hash({"v": PROXY_VERSION, "sha": video["sha256"], "a": round(a, 3), "b": round(b, 3)})[:16]
    out_dir = proxy_dir(settings)
    out_dir.mkdir(parents=True, exist_ok=True)
    final = out_dir / f"proxy_{key}.mp4"
    meta_path = final.with_suffix(".json")
    meta = read_json(meta_path)
    if meta and final.exists() and final.stat().st_size > 0:
        return {**meta, "cached": True}
    tmp = out_dir / f"proxy_{key}.tmp.mp4"
    height = min(1080, int(info["height"]) // 2 * 2)
    args = ["-ss", f"{a:.3f}", "-t", f"{b - a:.3f}", "-i", video["path"], "-map", "0:v:0", "-map", "0:a:0?",
            "-vf", f"scale=-2:{height}:flags=lanczos,setsar=1", "-r", "30", "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p",
            "-g", str(GOP), "-keyint_min", str(GOP), "-sc_threshold", "0", "-c:a", "aac", "-b:a", "128k", "-ac", "2", "-movflags", "+faststart", "-f", "mp4", str(tmp)]
    try:
        await run_ffmpeg(tc, args, cwd=out_dir, duration_s=b - a)
        got = await anyio.to_thread.run_sync(probe, tc, tmp)
        os.replace(tmp, final)
    except FfmpegFailed as e:
        raise MediaError("RENDER_FAILED", "ffmpeg could not make the proxy", {"exit_code": e.returncode, "ffmpeg_tail": e.tail}) from e
    finally:
        tmp.unlink(missing_ok=True)
    rec = {
        "type": "proxy", "proxy_id": f"proxy_{key}", "video_id": video["video_id"], "path": str(final), "relative_path": f"proxies/{final.name}",
        "source_start_s": round(a, 3), "source_end_s": round(b, 3), "media_start_s": round(start_s - a, 3), "duration_s": round(float(got["format"]["duration"]), 3),
        "width": next((int(s["width"]) for s in got["streams"] if s["codec_type"] == "video"), 0),
        "height": next((int(s["height"]) for s in got["streams"] if s["codec_type"] == "video"), 0),
        "size_bytes": final.stat().st_size,
    }
    atomic_write_json(meta_path, rec)
    return {**rec, "cached": False}
AUDIO_MAX_S = 3600.0
async def prepare_audio(settings: Settings, tc: Toolchain, source: dict[str, Any]) -> dict[str, Any]:
    """The sound of an ingested file as AAC in the proxies folder, for a HyperFrames render (narration the user recorded, a music bed)."""
    info = source["info"]
    if not info.get("has_audio", True):
        raise MediaError("NO_AUDIO", "That file has no sound", {"fields": [{"field": "video_id", "reason": "no audio stream"}]})
    duration = float(info["duration_s"])
    if duration > AUDIO_MAX_S:
        raise MediaError("INVALID_INPUT", "Audio for an explainer is up to an hour long", {"fields": [{"field": "video_id", "reason": "longer than an hour"}]})
    key = canonical_hash({"v": PROXY_VERSION, "a": 1, "sha": source["sha256"]})[:16]
    out_dir = proxy_dir(settings)
    out_dir.mkdir(parents=True, exist_ok=True)
    final = out_dir / f"audio_{key}.m4a"
    meta_path = final.with_suffix(".json")
    meta = read_json(meta_path)
    if meta and final.exists() and final.stat().st_size > 0:
        return {**meta, "cached": True}
    tmp = out_dir / f"audio_{key}.tmp.m4a"
    try:
        await run_ffmpeg(tc, ["-i", source["path"], "-map", "0:a:0", "-vn", "-c:a", "aac", "-b:a", "160k", "-ac", "2", "-ar", "48000", "-movflags", "+faststart", "-f", "mp4", str(tmp)], cwd=out_dir, duration_s=duration)
        got = await anyio.to_thread.run_sync(probe, tc, tmp)
        os.replace(tmp, final)
    except FfmpegFailed as e:
        raise MediaError("RENDER_FAILED", "ffmpeg could not prepare the audio", {"exit_code": e.returncode, "ffmpeg_tail": e.tail}) from e
    finally:
        tmp.unlink(missing_ok=True)
    rec = {"type": "prepared_audio", "audio_id": f"audio_{key}", "video_id": source["video_id"], "relative_path": f"proxies/{final.name}", "duration_s": round(float(got["format"]["duration"]), 3), "size_bytes": final.stat().st_size}
    atomic_write_json(meta_path, rec)
    return {**rec, "cached": False}
__all__ = ["make_proxy", "prepare_audio", "proxy_dir", "MAX_CLIP_S"]
