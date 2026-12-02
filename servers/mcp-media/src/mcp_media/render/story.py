"""Illustrated story videos (design 14.17): frame by frame, not HyperFrames. `story_render` (Skia) draws every output
frame; this module only feeds those raw frames and the narration audio into one ffmpeg process and lands the result where
every other render does, so the library card, Approve and Publish work unchanged.

The agent's `Story` already carries narration timing (`shots[].start_s`/`reveal_s`, `narration_s`) by the time it reaches
here, set by the same TypeScript `alignExplainer`-style alignment built for 42.4. This module never derives timing itself.

Parallax, motion (clouds, sea, a lighthouse beam, a blink) and the `zoom`/`whip` transitions are `story_render.video`'s job
(42.5.4); this module only consumes the frames it yields.
"""
from __future__ import annotations

import os
import shutil
import tempfile
from collections.abc import Callable
from pathlib import Path
from typing import Any

import numpy as np
from pydantic import ValidationError
from story_render.graph import SceneGraph
from story_render.packs import FlatVector, InkCel, Pack
from story_render.story import Story, expand, timed_shots
from story_render.video import FPS, HEIGHT, WIDTH, frame_count, render_frames, timeline

from mcp_media.cache import atomic_write_json, canonical_hash, read_json
from mcp_media.errors import MediaError
from mcp_media.ffmpeg import FfmpegFailed, Toolchain, probe, run_ffmpeg_piped
from mcp_media.settings import Settings

STORY_RENDER_VERSION = 1
PACKS: dict[str, type[Pack]] = {"flat-vector": FlatVector, "ink-cel": InkCel}
MAX_STORY_S = 10 * 60.0
MIN_STORY_S = 3.0
Progress = Callable[[float], None]


AUDIO_ID_RE = r"^audio_[0-9a-f]{16}$"


def resolve_audio(settings: Settings, audio_id: str) -> dict[str, Any]:
    """The file and metadata `prepare_audio` wrote (mirrors the render worker's `resolveAudio` for Explainer, task 42.4):
    the narration this story is timed to. `audio_id` is checked by the tool's own pattern before this is called."""
    root = settings.output_dir / "proxies"
    path = root / f"{audio_id}.m4a"
    meta_path = root / f"{audio_id}.json"
    try:
        real = path.resolve(strict=True)
    except FileNotFoundError:
        raise MediaError("NOT_FOUND", "That audio does not exist. Make it again with prepare_audio.", {"audio_id": audio_id}) from None
    if root.resolve() not in real.parents:
        raise MediaError("INVALID_INPUT", "Invalid audio id", {"fields": [{"field": "audio_id", "reason": "outside the proxies folder"}]})
    meta = read_json(meta_path)
    if not meta:
        raise MediaError("NOT_FOUND", "That audio has no description file. Make it again with prepare_audio.", {"audio_id": audio_id})
    return {"path": str(real), "duration_s": float(meta["duration_s"]), "sha256": canonical_hash({"p": str(real), "s": meta.get("size_bytes")})}


def parse_story(raw: dict[str, Any]) -> Story:
    """The agent's `Story`, as the render job sees it: Pydantic-validated, `extra='forbid'` (inherited from `_M`), no
    coordinates or free HTML to trust. A bad or untimed `Story` is refused now, not partway into a render."""
    try:
        return Story.model_validate(raw)
    except ValidationError as e:
        fields = [{"field": ".".join(str(p) for p in i["loc"]) or "spec", "reason": i["msg"]} for i in e.errors()]
        raise MediaError("INVALID_INPUT", "This story does not match the Story schema", {"fields": fields}) from e


def validate(story: Story, pack_name: str, audio_duration_s: float | None) -> tuple[SceneGraph, list[dict[str, Any]], float]:
    if pack_name not in PACKS:
        raise MediaError("INVALID_INPUT", f"pack must be one of {sorted(PACKS)}", {"fields": [{"field": "pack", "reason": pack_name}]})
    graph, gaps = expand(story)
    try:
        shots = timed_shots(story, graph)
    except ValueError as e:
        raise MediaError("INVALID_INPUT", str(e), {"fields": [{"field": "shots", "reason": "missing narration timing"}]}) from e
    total = timeline(shots)
    if not MIN_STORY_S <= total <= MAX_STORY_S:
        raise MediaError("INVALID_RANGE", f"The story would be {total:.1f} s. It must be between {MIN_STORY_S:g} and {MAX_STORY_S:g} s.", {"total_s": round(total, 1)})
    if audio_duration_s is not None and abs(audio_duration_s - total) > 1.5:
        raise MediaError(
            "INVALID_INPUT",
            f"The narration is {audio_duration_s:.1f} s but the timed story is {total:.1f} s. Re-run narration timing against this audio.",
            {"fields": [{"field": "audio_id", "reason": "duration mismatch"}]},
        )
    return graph, [g.model_dump() for g in gaps], total


def _key(story: Story, pack_name: str, audio_sha256: str | None) -> str:
    return canonical_hash({"v": STORY_RENDER_VERSION, "story": story.model_dump(mode="json"), "pack": pack_name, "audio": audio_sha256})


def render(
    settings: Settings, tc: Toolchain, story_raw: dict[str, Any], pack_name: str, audio_id: str | None, on_progress: Progress | None = None,
) -> dict[str, Any]:
    tc.require_ffmpeg()
    story = parse_story(story_raw)
    audio = resolve_audio(settings, audio_id) if audio_id else None
    graph, gaps, total_s = validate(story, pack_name, audio["duration_s"] if audio else None)
    key = _key(story, pack_name, audio["sha256"] if audio else None)
    clip_id = key[:16]
    out_dir = settings.output_dir
    out_dir.mkdir(parents=True, exist_ok=True)
    final = out_dir / f"clip_{clip_id}.mp4"
    meta_path = final.with_suffix(".json")
    meta = read_json(meta_path)
    if meta and final.exists() and final.stat().st_size > 0:
        return {**meta, "cached": True}
    pack = PACKS[pack_name]()
    shots = timed_shots(story, graph)
    n_frames = sum(frame_count(ts.duration_s, FPS) for ts in shots)

    def frame_bytes(arr: np.ndarray) -> bytes:
        return np.ascontiguousarray(arr[..., :3]).tobytes()  # drop alpha: ffmpeg reads this as rawvideo rgb24

    tmp_root = settings.cache_dir / "tmp"
    tmp_root.mkdir(parents=True, exist_ok=True)
    tmp_dir = Path(tempfile.mkdtemp(prefix="story-", dir=tmp_root))
    tmp_out = out_dir / f"clip_{clip_id}.tmp.mp4"
    try:
        video_in = ["-f", "rawvideo", "-pixel_format", "rgb24", "-video_size", f"{WIDTH}x{HEIGHT}", "-framerate", str(FPS), "-i", "pipe:0"]
        args = [*video_in]
        if audio:
            args += ["-i", str(audio["path"]), "-map", "0:v:0", "-map", "1:a:0", "-shortest"]
        else:
            args += ["-map", "0:v:0"]
        args += ["-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p"]
        if audio:
            args += ["-c:a", "aac", "-b:a", "192k"]
        args += ["-movflags", "+faststart", "-f", "mp4", str(tmp_out)]
        try:
            run_ffmpeg_piped(
                tc.require_ffmpeg(), args, frames=render_frames(pack, graph, shots, FPS, (WIDTH, HEIGHT)), frame_bytes=frame_bytes,
                cwd=tmp_dir, on_progress=on_progress, total_frames=n_frames,
            )
        except FfmpegFailed as e:
            raise MediaError("RENDER_FAILED", "ffmpeg could not render this story", {"exit_code": e.returncode, "ffmpeg_tail": e.tail}) from e
        out_info = probe(tc, tmp_out)
        v = next((s for s in out_info["streams"] if s["codec_type"] == "video"), None)
        if not v or (int(v["width"]), int(v["height"])) != (WIDTH, HEIGHT):
            raise MediaError("RENDER_FAILED", "The rendered file did not have the expected size")
        if audio and not next((s for s in out_info["streams"] if s["codec_type"] == "audio"), None):
            raise MediaError("RENDER_FAILED", "The rendered file is missing its narration track")
        os.replace(tmp_out, final)
        notes = [g["reason"] for g in gaps]  # one line per gap, plain English, no coordinates
        result = {
            "clip_id": f"clip_{clip_id}", "kind": "story", "title": story.title, "video_id": None, "transcript_id": None,
            "path": str(final), "srt_path": None, "duration_s": round(float(out_info["format"]["duration"]), 3),
            "size_bytes": final.stat().st_size, "width": WIDTH, "height": HEIGHT, "start_s": 0.0, "end_s": round(total_s, 3),
            "reframe_requested": "none", "reframe_used": "none", "caption_cues": sum(1 for ts in shots if ts.shot.caption), "profile": "default",
            "notes": notes, "layout": "single", "second_video_id": None, "pack": pack_name, "gaps": gaps,
        }
        atomic_write_json(meta_path, result)
        return {**result, "cached": False}
    finally:
        tmp_out.unlink(missing_ok=True)
        shutil.rmtree(tmp_dir, ignore_errors=True)
