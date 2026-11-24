from __future__ import annotations

import json
import os
import shutil
import tempfile
from collections.abc import Awaitable, Callable
from pathlib import Path
from typing import Any

import anyio

from mcp_media.cache import SCHEMA_VERSION, atomic_write_bytes, atomic_write_json, canonical_hash, read_json
from mcp_media.errors import MediaError
from mcp_media.ffmpeg import FfmpegFailed, Toolchain, probe, run_ffmpeg
from mcp_media.redact import display_path
from mcp_media.render import captions, reframe
from mcp_media.settings import Settings
from mcp_media.signals import faces, tracking

RENDER_VERSION = 1
MIN_CLIP_S = 1.0
MAX_CLIP_S = 180.0  # YouTube Shorts limit
FACE_MIN_COVERAGE = 0.4
Progress = Callable[[float], Awaitable[None]]


def clip_key(video: dict[str, Any], transcript_id: str | None, start: float, end: float, reframe_req: str, style: captions.CaptionStyle, burn: bool, profile: str) -> str:
    return canonical_hash({
        "v": SCHEMA_VERSION, "r": RENDER_VERSION, "sha": video["sha256"], "tr": transcript_id, "s": round(start, 3), "e": round(end, 3),
        "reframe": reframe_req, "style": style.model_dump(), "burn": burn, "profile": profile,
    })


def validate_range(start: float, end: float, duration: float) -> tuple[float, float]:
    if end > duration + 0.05 or start >= duration:
        raise MediaError("INVALID_RANGE", f"The range {start:g}s to {end:g}s is outside the video, which is {duration:g}s long", {"start_s": start, "end_s": end, "duration_s": duration})
    end = min(end, duration)
    length = end - start
    if length < MIN_CLIP_S or length > MAX_CLIP_S:
        raise MediaError("INVALID_RANGE", f"A clip must be between {MIN_CLIP_S:g} and {MAX_CLIP_S:g} seconds long (this one is {length:.1f}s)", {"start_s": start, "end_s": end, "length_s": round(length, 3)})
    return start, end


def _face_coverage(samples: list[list[float] | None], fps: float, start: float, end: float) -> float:
    i0, i1 = int(start * fps), max(int(start * fps) + 1, int(end * fps))
    window = samples[i0:i1]
    return (sum(1 for s in window if s is not None) / len(window)) if window else 0.0


async def decide_reframe(
    settings: Settings, tc: Toolchain, video: dict[str, Any], requested: str, start: float, end: float, on_progress: Progress | None
) -> tuple[str, list[list[float] | None] | None, str | None]:
    """Returns (mode used, face samples, note). `auto` picks a face-following crop only when a face is on screen most of the clip."""
    info = video["info"]
    if requested in ("center", "blur"):
        return requested, None, None
    if not reframe.can_pan(info["width"], info["height"]):
        return "center", None, "The video is already about as narrow as 9:16, so a centre crop is used."
    try:
        raw = await faces.detect_faces(settings, tc, video, on_progress)
    except MediaError as e:
        if e.code != "DEPENDENCY_MISSING":
            raise
        return "center", None, "Face tracking is unavailable (model missing), so a centre crop is used."
    samples = raw["samples"]
    cov = _face_coverage(samples, raw["fps"], start, end)
    if cov < FACE_MIN_COVERAGE:
        return "center", None, f"A face was visible in only {cov:.0%} of this range, so a centre crop is used."
    return "face", samples, None


async def render(
    settings: Settings,
    tc: Toolchain,
    video: dict[str, Any],
    transcript: dict[str, Any] | None,
    start: float,
    end: float,
    reframe_req: str,
    style: captions.CaptionStyle,
    burn_captions: bool,
    profile: str,
    title: str | None,
    on_progress: Progress | None = None,
) -> dict[str, Any]:
    info = video["info"]
    start, end = validate_range(start, end, float(info["duration_s"]))
    duration = end - start
    if burn_captions:
        tc.require_libass()
    else:
        tc.require_ffmpeg()
    tid = transcript["transcript_id"] if transcript else None
    key = clip_key(video, tid, start, end, reframe_req, style, burn_captions, profile)
    clip_id = key[:16]
    out_dir = settings.output_dir
    out_dir.mkdir(parents=True, exist_ok=True)
    final = out_dir / f"clip_{clip_id}.mp4"
    srt_path = final.with_suffix(".srt")
    meta_path = final.with_suffix(".json")

    meta = read_json(meta_path)
    if meta and final.exists() and final.stat().st_size > 0 and (srt_path.exists() or not burn_captions):
        return {**meta, "title": title or meta.get("title"), "cached": True}

    target = reframe.X_PROFILE if profile == "x" else reframe.DEFAULT
    mode, samples, note = await decide_reframe(settings, tc, video, reframe_req, start, end, None if on_progress is None else _band(on_progress, 0.0, 0.2))
    fps = float(info.get("fps") or 30.0)
    final_fps = 60.0 if fps > 60.5 else None

    cues = captions.build_cues(transcript["words"], start, end) if (transcript and burn_captions) else []
    if not info.get("has_audio", True):
        note = (note + " " if note else "") + "The source video has no sound, so the clip is silent and has no captions."
    elif burn_captions and not cues:
        note = (note + " " if note else "") + "No speech in this range, so there are no captions."
    subs = bool(cues)

    tmp_dir = Path(tempfile.mkdtemp(prefix="render-", dir=_tmp_root(settings)))
    tmp_out = out_dir / f"clip_{clip_id}.tmp.mp4"
    try:
        if subs:
            (tmp_dir / "subs.ass").write_text(captions.to_ass(cues, duration, style), encoding="utf-8")
        args: list[str] = ["-ss", f"{start:.3f}", "-t", f"{duration:.3f}", "-i", video["path"]]
        # A source without sound gets a silent track, so every clip has the same layout and plays the same everywhere.
        audio_in = "0:a:0"
        if not info.get("has_audio", True):
            args += ["-f", "lavfi", "-t", f"{duration:.3f}", "-i", "anullsrc=r=48000:cl=stereo"]
            audio_in = "1:a:0"
        if mode == "face":
            assert samples is not None
            xs = tracking.crop_x_per_frame(samples, faces.FACE_FPS, start, duration, fps, info["width"], reframe.crop_width(info["height"]))
            (tmp_dir / "cmds.txt").write_text("".join(f"{i / fps:.4f} crop x {x};\n" for i, x in enumerate(xs)), encoding="utf-8")
            args += ["-vf", reframe.simple_chain(reframe.face_chain(info["height"], target), subs, final_fps), "-map", "0:v:0", "-map", audio_in]
        elif mode == "blur":
            args += ["-filter_complex", reframe.blur_graph(target, subs, final_fps), "-map", "[v]", "-map", audio_in]
        else:
            args += ["-vf", reframe.simple_chain(reframe.center_chain(target), subs, final_fps), "-map", "0:v:0", "-map", audio_in]
        args += ["-c:v", "libx264", "-crf", "20", "-preset", "veryfast", "-pix_fmt", "yuv420p"]
        if profile == "x":
            args += ["-profile:v", "high", "-level", "4.1"]
        args += ["-c:a", "aac", "-b:a", "160k"] + (["-ac", "2"] if profile == "x" else []) + ["-movflags", "+faststart", "-f", "mp4", str(tmp_out)]

        try:
            await run_ffmpeg(tc, args, cwd=tmp_dir, duration_s=duration, on_progress=None if on_progress is None else _band(on_progress, 0.2, 0.98))
        except FfmpegFailed as e:
            raise MediaError("RENDER_FAILED", "ffmpeg could not render this clip", {"exit_code": e.returncode, "ffmpeg_tail": e.tail}) from e

        out_info = await anyio.to_thread.run_sync(probe, tc, tmp_out)
        v = next((s for s in out_info["streams"] if s["codec_type"] == "video"), None)
        a = next((s for s in out_info["streams"] if s["codec_type"] == "audio"), None)
        if not v or (v["width"], v["height"]) != (target.width, target.height) or not a:
            raise MediaError("RENDER_FAILED", "The rendered file did not have the expected size or an audio track", {"got": [v and v.get("width"), v and v.get("height")], "audio": a is not None})
        os.replace(tmp_out, final)
        if burn_captions:
            atomic_write_bytes(srt_path, captions.to_srt(cues, duration).encode("utf-8"))
        result = {
            "clip_id": f"clip_{clip_id}", "video_id": video["video_id"], "transcript_id": tid, "path": str(final),
            "srt_path": str(srt_path) if burn_captions else None, "duration_s": round(float(out_info["format"]["duration"]), 3),
            "size_bytes": final.stat().st_size, "width": target.width, "height": target.height, "reframe_requested": reframe_req,
            "reframe_used": mode, "caption_cues": len(cues), "start_s": round(start, 3), "end_s": round(end, 3), "profile": profile,
            "notes": [note] if note else [],
        }
        atomic_write_json(meta_path, result)
        return {**result, "title": title, "cached": False}
    finally:
        # Partial output must never survive a failure or cancellation (Req 7.11).
        tmp_out.unlink(missing_ok=True)
        shutil.rmtree(tmp_dir, ignore_errors=True)


def _tmp_root(settings: Settings) -> Path:
    p = settings.cache_dir / "tmp"
    p.mkdir(parents=True, exist_ok=True)
    return p


def _band(cb: Progress, lo: float, hi: float) -> Progress:
    async def inner(f: float) -> None:
        await cb(lo + (hi - lo) * max(0.0, min(1.0, f)))

    return inner


__all__ = ["render", "validate_range", "clip_key", "display_path", "json"]
