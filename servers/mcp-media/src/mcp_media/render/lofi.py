"""Lo-fi long-form video (item 2c): several audio tracks played in order over one looping visual, with a tracklist for the description.

Output is 1920x1080 (16:9), H.264 and AAC. A still picture is encoded at a low frame rate, which keeps hours of video quick to make.
The tracklist timestamps follow from the tracks' own lengths (minus any crossfade), so they match the audio exactly.
"""
from __future__ import annotations

import os
import re
import shutil
import tempfile
from collections.abc import Awaitable, Callable
from pathlib import Path
from typing import Any

import anyio

from mcp_media.cache import SCHEMA_VERSION, atomic_write_bytes, atomic_write_json, canonical_hash, read_json
from mcp_media.errors import MediaError
from mcp_media.ffmpeg import FfmpegFailed, Toolchain, probe, run_ffmpeg
from mcp_media.render import brand as brandmod
from mcp_media.settings import Settings

LOFI_VERSION = 1
WIDTH, HEIGHT = 1920, 1080
MAX_TRACKS = 60
MAX_TOTAL_S = 6 * 3600
MIN_TOTAL_S = 10.0
STILL_FPS = 5
CLIP_FPS = 30
MAX_CROSSFADE_S = 6.0
Progress = Callable[[float], Awaitable[None]]
AUDIO_SUFFIXES = (".mp3", ".wav", ".m4a", ".flac", ".ogg", ".aac")
def clean_title(raw: str) -> str:
    """A track title for the description: no file extension, no control characters, no leading track number, one line."""
    t = raw[: -len(Path(raw).suffix)] if raw.lower().endswith(AUDIO_SUFFIXES) else raw
    t = re.sub(r"[\x00-\x1f\x7f]", " ", t)
    t = re.sub(r"^\s*\d{1,3}\s*[-_.)]\s*", "", t)
    t = re.sub(r"_+", " ", t)
    t = re.sub(r"\s+", " ", t).strip()
    return t[:100] or "Untitled"
def timestamp(seconds: float, hours: bool) -> str:
    s = int(seconds)
    h, rem = divmod(s, 3600)
    m, sec = divmod(rem, 60)
    return f"{h}:{m:02d}:{sec:02d}" if hours else f"{m:02d}:{sec:02d}"
def tracklist(durations: list[float], titles: list[str], crossfade_s: float) -> tuple[list[dict[str, Any]], float]:
    """Start time of each track and the total length. With a crossfade each next track starts that much before the previous ends."""
    starts: list[float] = []
    t = 0.0
    for i, d in enumerate(durations):
        starts.append(round(t, 2))
        t += d - (crossfade_s if i < len(durations) - 1 else 0.0)
    total = t
    hours = total >= 3600
    return [{"n": i + 1, "start_s": starts[i], "time": timestamp(starts[i], hours), "title": titles[i]} for i in range(len(durations))], round(total, 2)
def description_block(items: list[dict[str, Any]]) -> str:
    """YouTube chapters: lines starting with a time, the first at 0:00, each at least 10 s after the last."""
    return "\n".join(f"{x['time']} {x['title']}" for x in items)
def chapter_problems(items: list[dict[str, Any]]) -> list[str]:
    out = []
    if len(items) < 3:
        out.append("YouTube shows chapters only with at least three timestamps.")
    for a, b in zip(items, items[1:], strict=False):
        if b["start_s"] - a["start_s"] < 10:
            out.append(f"Track {b['n']} starts less than 10 s after track {a['n']}, so YouTube will not make chapters.")
            break
    return out
def key_for(tracks: list[dict[str, Any]], visual: dict[str, Any], titles: list[str], crossfade_s: float, brand: brandmod.Brand | None) -> str:
    base = {"v": SCHEMA_VERSION, "l": LOFI_VERSION, "tracks": [t["sha256"] for t in tracks], "visual": visual["sha256"], "titles": titles, "xf": round(crossfade_s, 2)}
    bp = brandmod.key_part(brand)
    return canonical_hash({**base, "brand": bp} if bp else base)
def validate(tracks: list[dict[str, Any]], visual: dict[str, Any], crossfade_s: float) -> float:
    if not 1 <= len(tracks) <= MAX_TRACKS:
        raise MediaError("INVALID_INPUT", f"A long-form video takes 1 to {MAX_TRACKS} tracks", {"fields": [{"field": "track_video_ids", "reason": f"{len(tracks)} given"}]})
    for i, t in enumerate(tracks):
        if not t["info"].get("has_audio", True):
            raise MediaError("INVALID_INPUT", f"Track {i + 1} has no sound", {"fields": [{"field": f"track_video_ids.{i}", "reason": "no audio stream"}]})
    if not visual["info"].get("has_video", True):
        raise MediaError("INVALID_INPUT", "The visual has no picture. Give an image or a short video clip.", {"fields": [{"field": "visual_video_id", "reason": "audio file"}]})
    if not 0 <= crossfade_s <= MAX_CROSSFADE_S:
        raise MediaError("INVALID_INPUT", f"crossfade_s is 0 to {MAX_CROSSFADE_S:g}", {"fields": [{"field": "crossfade_s", "reason": "out of range"}]})
    durs = [float(t["info"]["duration_s"]) for t in tracks]
    if crossfade_s and any(d <= crossfade_s * 2 for d in durs):
        raise MediaError("INVALID_INPUT", "A track is shorter than twice the crossfade", {"fields": [{"field": "crossfade_s", "reason": "longer than the shortest track allows"}]})
    total = sum(durs) - crossfade_s * (len(durs) - 1)
    if total < MIN_TOTAL_S or total > MAX_TOTAL_S:
        raise MediaError("INVALID_RANGE", f"The video would be {total / 60:.1f} minutes. It must be between {MIN_TOTAL_S:g} seconds and {MAX_TOTAL_S // 3600} hours.", {"total_s": round(total, 1)})
    return total
def audio_graph(n: int, crossfade_s: float) -> str:
    prep = "".join(f"[{i}:a]aresample=48000,aformat=channel_layouts=stereo[p{i}];" for i in range(n))
    if n == 1:
        return prep + "[p0]anull[a]"
    if crossfade_s <= 0:
        return prep + "".join(f"[p{i}]" for i in range(n)) + f"concat=n={n}:v=0:a=1[a]"
    chain, last = "", "p0"
    for i in range(1, n):
        out = "a" if i == n - 1 else f"x{i}"
        chain += f"[{last}][p{i}]acrossfade=d={crossfade_s:g}:c1=tri:c2=tri[{out}];"
        last = out
    return prep + chain.rstrip(";")
async def render(
    settings: Settings, tc: Toolchain, tracks: list[dict[str, Any]], visual: dict[str, Any], titles_in: list[str] | None,
    crossfade_s: float, brand: brandmod.Brand | None, on_progress: Progress | None = None,
) -> dict[str, Any]:
    tc.require_ffmpeg()
    total = validate(tracks, visual, crossfade_s)
    if titles_in is not None and len(titles_in) != len(tracks):
        raise MediaError("INVALID_INPUT", "titles must have one entry per track", {"fields": [{"field": "titles", "reason": f"{len(titles_in)} titles for {len(tracks)} tracks"}]})
    names = [clean_title(t) for t in titles_in] if titles_in else [clean_title(str(t["info"].get("filename") or Path(t["path"]).name)) for t in tracks]
    durs = [float(t["info"]["duration_s"]) for t in tracks]
    items, total = tracklist(durs, names, crossfade_s)
    key = key_for(tracks, visual, names, crossfade_s, brand)
    clip_id = key[:16]
    out_dir = settings.output_dir
    out_dir.mkdir(parents=True, exist_ok=True)
    final = out_dir / f"clip_{clip_id}.mp4"
    meta_path = final.with_suffix(".json")
    meta = read_json(meta_path)
    if meta and final.exists() and final.stat().st_size > 0:
        return {**meta, "cached": True}
    is_still = bool(visual["info"].get("is_image"))
    fps = STILL_FPS if is_still else CLIP_FPS
    args: list[str] = []
    for t in tracks:
        args += ["-i", t["path"]]
    n = len(tracks)
    if is_still:
        args += ["-loop", "1", "-framerate", str(fps), "-i", visual["path"]]
    else:
        args += ["-stream_loop", "-1", "-i", visual["path"]]
    vi = n
    video = f"[{vi}:v]scale={WIDTH}:{HEIGHT}:force_original_aspect_ratio=increase:flags=lanczos,crop={WIDTH}:{HEIGHT},setsar=1,fps={fps},format=yuv420p[v]"
    graph = audio_graph(n, crossfade_s) + ";" + video
    if brand is not None and brand.logo_path is not None and brand.logo is not None:
        args += ["-loop", "1", "-framerate", str(fps), "-i", str(brand.logo_path)]
        graph = brandmod.add_logo(graph, n + 1, brand, WIDTH)
    tmp_root = settings.cache_dir / "tmp"
    tmp_root.mkdir(parents=True, exist_ok=True)
    tmp_dir = Path(tempfile.mkdtemp(prefix="lofi-", dir=tmp_root))
    tmp_out = out_dir / f"clip_{clip_id}.tmp.mp4"
    try:
        args += ["-filter_complex", graph, "-map", "[v]", "-map", "[a]", "-t", f"{total:.3f}", "-c:v", "libx264", "-preset", "veryfast", "-crf", "26"]
        if is_still:
            args += ["-tune", "stillimage", "-g", str(fps * 10)]
        args += ["-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", "-f", "mp4", str(tmp_out)]
        try:
            await run_ffmpeg(tc, args, cwd=tmp_dir, duration_s=total, on_progress=on_progress)
        except FfmpegFailed as e:
            raise MediaError("RENDER_FAILED", "ffmpeg could not render this video", {"exit_code": e.returncode, "ffmpeg_tail": e.tail}) from e
        out_info = await anyio.to_thread.run_sync(probe, tc, tmp_out)
        v = next((s for s in out_info["streams"] if s["codec_type"] == "video"), None)
        a = next((s for s in out_info["streams"] if s["codec_type"] == "audio"), None)
        if not v or (v["width"], v["height"]) != (WIDTH, HEIGHT) or not a:
            raise MediaError("RENDER_FAILED", "The rendered file did not have the expected size or an audio track")
        os.replace(tmp_out, final)
        desc = description_block(items)
        txt = final.with_suffix(".tracklist.txt")
        atomic_write_bytes(txt, (desc + "\n").encode("utf-8"))
        notes = chapter_problems(items)
        if is_still:
            notes.append("The picture is a still image, encoded at a low frame rate. That is normal for this kind of video.")
        result = {
            "clip_id": f"clip_{clip_id}", "kind": "lofi", "title": None, "video_id": visual["video_id"], "transcript_id": None, "path": str(final), "srt_path": None,
            "duration_s": round(float(out_info["format"]["duration"]), 3), "size_bytes": final.stat().st_size, "width": WIDTH, "height": HEIGHT,
            "start_s": 0.0, "end_s": round(total, 3), "reframe_requested": "none", "reframe_used": "none", "caption_cues": 0, "profile": "default",
            "notes": notes, "layout": "single", "second_video_id": None, "tracks": items, "tracklist": desc, "tracklist_file": str(txt),
            "brand": sorted(brandmod.key_part(brand) or {}) or None,
        }
        atomic_write_json(meta_path, result)
        return {**result, "cached": False}
    finally:
        tmp_out.unlink(missing_ok=True)
        shutil.rmtree(tmp_dir, ignore_errors=True)
