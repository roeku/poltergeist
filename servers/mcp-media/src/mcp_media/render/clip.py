from __future__ import annotations

import json
import os
import shutil
import tempfile
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import anyio

from mcp_media.cache import SCHEMA_VERSION, atomic_write_bytes, atomic_write_json, canonical_hash, read_json
from mcp_media.errors import MediaError
from mcp_media.ffmpeg import FfmpegFailed, Toolchain, probe, run_ffmpeg
from mcp_media.redact import display_path
from mcp_media.render import brand as brandmod
from mcp_media.render import captions, gameplay, reframe
from mcp_media.settings import Settings
from mcp_media.signals import faces, speakers, tracking

RENDER_VERSION = 1
MIN_CLIP_S = 1.0
MAX_CLIP_S = 180.0  # YouTube Shorts limit
FACE_MIN_COVERAGE = 0.4
Progress = Callable[[float], Awaitable[None]]
DEFAULT_SECOND_VOLUME = 0.2
@dataclass(frozen=True, eq=False)
class Mix:
    """Per-source volume and the optional second source of a split-screen clip.

    `volume` scales the main video's sound (1.0 leaves it alone). When `second` is set the frame is two stacked pictures: the main video
    on top (`split` is its share of the height) and `second` below, with its sound at `second_volume`. `second_start_s` None means
    "the most active stretch of the second video".
    """
    volume: float = 1.0
    second: dict[str, Any] | None = None
    second_start_s: float | None = None
    second_volume: float = DEFAULT_SECOND_VOLUME
    split: float = 0.5
    def fingerprint(self) -> dict[str, Any] | None:
        if self.volume == 1.0 and self.second is None:
            return None  # same key as before this option existed
        return {"vol": round(self.volume, 3), "second": self.second["sha256"] if self.second else None, "ss": self.second_start_s,
                "sv": round(self.second_volume, 3), "split": round(self.split, 3)}
def _vol(v: float) -> str:
    return f"{v:.3f}".rstrip("0").rstrip(".") or "0"


def clip_key(video: dict[str, Any], transcript_id: str | None, start: float, end: float, reframe_req: str, style: captions.CaptionStyle, burn: bool, profile: str, mix: Mix | None = None, brand: brandmod.Brand | None = None, keyframes: list[dict[str, float]] | None = None) -> str:
    base = {
        "v": SCHEMA_VERSION, "r": RENDER_VERSION, "sha": video["sha256"], "tr": transcript_id, "s": round(start, 3), "e": round(end, 3),
        "reframe": reframe_req, "style": style.key_dict(), "burn": burn, "profile": profile,
    }
    fp = mix.fingerprint() if mix else None
    if fp:
        base = {**base, "mix": fp}
    if keyframes:
        base = {**base, "kf": canonical_hash({"k": keyframes})[:16]}
    bp = brandmod.key_part(brand)
    if bp:
        base = {**base, "brand": bp}
    return canonical_hash(base)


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
    settings: Settings, tc: Toolchain, video: dict[str, Any], requested: str, start: float, end: float, on_progress: Progress | None,
    transcript: dict[str, Any] | None = None,
) -> tuple[str, Any, str | None]:
    """Returns (mode used, face samples or a speaker plan, note). `auto` picks a face-following crop only when a face is on screen most of the clip.
    `speaker` follows whoever is talking when two or more faces are on screen and there is a transcript; otherwise it says why and uses `auto`."""
    info = video["info"]
    if requested in ("center", "blur"):
        return requested, None, None
    speaker_note: str | None = None
    if requested == "speaker":
        speaker_note = "Speaker following was not possible, so the usual reframe is used."
        if not reframe.can_pan(info["width"], info["height"]):
            return "center", None, "The video is already about as narrow as 9:16, so there is no one to follow with a crop. A centre crop is used."
        if not transcript:
            return "center", None, "Following the speaker needs a transcript of the range. Pass transcript_id. The usual reframe is used."
        try:
            data = await speakers.detect_tracks(settings, tc, video, on_progress)
        except MediaError as e:
            if e.code != "DEPENDENCY_MISSING":
                raise
            return "center", None, "Face tracking is unavailable (model missing), so a centre crop is used."
        plan, why = speakers.plan_speakers(data, transcript["words"], start, end)
        if plan is not None:
            return "speaker", plan, f"Followed {plan.speakers} speaker{'s' if plan.speakers != 1 else ''} among {plan.tracks_used} faces, {max(0, len(plan.switches) - 1)} change{'s' if len(plan.switches) != 2 else ''} of speaker (mouth movement matched to speech)."
        requested = "auto"
        speaker_note = f"{why} The usual reframe is used."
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
        return "center", None, (speaker_note + " " if speaker_note else "") + f"A face was visible in only {cov:.0%} of this range, so a centre crop is used."
    return "face", samples, speaker_note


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
    mix: Mix | None = None,
    brand: brandmod.Brand | None = None,
    keyframes: list[dict[str, float]] | None = None,
) -> dict[str, Any]:
    info = video["info"]
    start, end = validate_range(start, end, float(info["duration_s"]))
    duration = end - start
    intro_s = min(brandmod.MAX_BRAND_CLIP_S, float(brand.intro["info"]["duration_s"])) if brand and brand.intro else 0.0
    outro_s = min(brandmod.MAX_BRAND_CLIP_S, float(brand.outro["info"]["duration_s"])) if brand and brand.outro else 0.0
    if duration + intro_s + outro_s > MAX_CLIP_S:
        raise MediaError("INVALID_RANGE", f"With the intro and outro this clip would be {duration + intro_s + outro_s:.0f}s, over the {MAX_CLIP_S:g}s limit. Pick a shorter moment.", {"clip_s": round(duration, 3), "intro_s": intro_s, "outro_s": outro_s})
    second = mix.second if mix else None
    if second is not None:
        s_len = float(second["info"]["duration_s"])
        if not second["info"].get("has_video", True) or not second["info"].get("width"):
            raise MediaError("INVALID_INPUT", "The second source has no picture", {"fields": [{"field": "second_video_id", "reason": "no video stream"}]})
        if s_len + 0.05 < duration:
            raise MediaError("INVALID_RANGE", f"The second video is {s_len:.1f}s long, shorter than the {duration:.1f}s clip. Pick a shorter moment or a longer second video.", {"second_duration_s": s_len, "clip_s": round(duration, 3)})
        if mix.second_start_s is not None and mix.second_start_s + duration > s_len + 0.05:
            raise MediaError("INVALID_RANGE", f"The second video has only {max(0.0, s_len - mix.second_start_s):.1f}s after {mix.second_start_s:g}s, and the clip needs {duration:.1f}s", {"second_start_s": mix.second_start_s, "second_duration_s": s_len, "clip_s": round(duration, 3)})
    if burn_captions:
        tc.require_libass()
    else:
        tc.require_ffmpeg()
    tid = transcript["transcript_id"] if transcript else None
    key = clip_key(video, tid, start, end, reframe_req, style, burn_captions, profile, mix, brand, keyframes)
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
    if second is not None:
        mode, samples, note = "split", None, "Split screen: each half is cropped to fill its area."
    else:
        if keyframes and reframe_req in ("face", "auto") and reframe.can_pan(info["width"], info["height"]):
            mode, samples, note = "face", samples_from_keyframes(keyframes, faces.FACE_FPS, end), "The crop follows the keyframes set in the editor."
        else:
            mode, samples, note = await decide_reframe(settings, tc, video, reframe_req, start, end, None if on_progress is None else _band(on_progress, 0.0, 0.2), transcript)
    fps = float(info.get("fps") or 30.0)
    final_fps = 60.0 if fps > 60.5 else None

    cues = captions.build_cues(transcript["words"], start, end) if (transcript and burn_captions) else []
    if not info.get("has_audio", True):
        note = (note + " " if note else "") + "The source video has no sound, so the clip is silent and has no captions."
    elif burn_captions and not cues:
        note = (note + " " if note else "") + "No speech in this range, so there are no captions."
    subs = bool(cues)
    second_start: float | None = None
    top_h = bot_h = 0
    if second is not None:
        assert mix is not None
        second_start = mix.second_start_s
        if second_start is None:
            second_start = await gameplay.most_active_start(settings, tc, second, duration)
        top_h = reframe.even(target.height * mix.split)
        bot_h = target.height - top_h

    tmp_dir = Path(tempfile.mkdtemp(prefix="render-", dir=_tmp_root(settings)))
    tmp_out = out_dir / f"clip_{clip_id}.tmp.mp4"
    try:
        if subs:
            (tmp_dir / "subs.ass").write_text(captions.to_ass(cues, duration, style, seam_y=round(1920 * mix.split) if (second is not None and mix) else None), encoding="utf-8")
        args: list[str] = ["-ss", f"{start:.3f}", "-t", f"{duration:.3f}", "-i", video["path"]]
        if second is not None:
            assert mix is not None and second_start is not None
            args += ["-ss", f"{second_start:.3f}", "-t", f"{duration:.3f}", "-i", second["path"]]
            main_a, second_a = info.get("has_audio", True), second["info"].get("has_audio", True)
            fc, amap = split_graph(target, top_h, bot_h, subs, final_fps or 30.0, main_a, second_a, mix.volume, mix.second_volume)
            if amap is None:  # neither source has sound: a silent track keeps every clip the same shape
                args += ["-f", "lavfi", "-t", f"{duration:.3f}", "-i", "anullsrc=r=48000:cl=stereo"]
                amap = "2:a:0"
            args += ["-filter_complex", fc, "-map", "[v]", "-map", amap]
        else:
            # A source without sound gets a silent track, so every clip has the same layout and plays the same everywhere.
            audio_in = "0:a:0"
            if not info.get("has_audio", True):
                args += ["-f", "lavfi", "-t", f"{duration:.3f}", "-i", "anullsrc=r=48000:cl=stereo"]
                audio_in = "1:a:0"
            if mode in ("face", "speaker"):
                assert samples is not None
                if mode == "speaker":
                    xs = speakers.crop_x_per_frame(samples, duration, fps, info["width"], reframe.crop_width(info["height"]))
                else:
                    xs = tracking.crop_x_per_frame(samples, faces.FACE_FPS, start, duration, fps, info["width"], reframe.crop_width(info["height"]))
                (tmp_dir / "cmds.txt").write_text("".join(f"{i / fps:.4f} crop x {x};\n" for i, x in enumerate(xs)), encoding="utf-8")
                args += ["-vf", reframe.simple_chain(reframe.face_chain(info["height"], target), subs, final_fps), "-map", "0:v:0", "-map", audio_in]
            elif mode == "blur":
                args += ["-filter_complex", reframe.blur_graph(target, subs, final_fps), "-map", "[v]", "-map", audio_in]
            else:
                args += ["-vf", reframe.simple_chain(reframe.center_chain(target), subs, final_fps), "-map", "0:v:0", "-map", audio_in]
            if mix is not None and mix.volume != 1.0:
                args += ["-af", f"volume={_vol(mix.volume)}"]
        if brand is not None and subs and brand.font_path is not None:
            fonts = tmp_dir / "fonts"
            fonts.mkdir()
            shutil.copyfile(brand.font_path, fonts / ("brand" + brand.font_path.suffix))
            args = [brandmod.with_fonts_dir(a) if "ass=filename" in a else a for a in args]
        if brand is not None and brand.logo_path is not None and brand.logo is not None:
            args = _add_logo_to_args(args, brand, duration, target.width)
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
        if brand is not None and (brand.intro or brand.outro):
            joined = out_dir / f"clip_{clip_id}.joined.tmp.mp4"
            try:
                await _join(tc, brand, tmp_out, out_info, joined, target, intro_s + duration + outro_s, on_progress)
                os.replace(joined, tmp_out)
            finally:
                joined.unlink(missing_ok=True)
            out_info = await anyio.to_thread.run_sync(probe, tc, tmp_out)
            note = (note + " " if note else "") + f"Intro and outro from the brand kit are added ({intro_s:.1f}s and {outro_s:.1f}s)."
        os.replace(tmp_out, final)
        if burn_captions:
            atomic_write_bytes(srt_path, captions.to_srt(cues, duration, offset_s=intro_s).encode("utf-8"))
        result = {
            "clip_id": f"clip_{clip_id}", "video_id": video["video_id"], "transcript_id": tid, "path": str(final),
            "srt_path": str(srt_path) if burn_captions else None, "duration_s": round(float(out_info["format"]["duration"]), 3),
            "size_bytes": final.stat().st_size, "width": target.width, "height": target.height, "reframe_requested": reframe_req,
            "reframe_used": mode, "caption_cues": len(cues), "start_s": round(start, 3), "end_s": round(end, 3), "profile": profile,
            "notes": [note] if note else [],
            "layout": "split" if second is not None else "single",
            "second_video_id": second["video_id"] if second is not None else None,
            "second_start_s": round(second_start, 3) if second_start is not None else None,
            "volume": mix.volume if mix else 1.0,
            "second_volume": mix.second_volume if second is not None and mix else None,
            "split": mix.split if second is not None and mix else None,
            "brand": sorted(brandmod.key_part(brand) or {}) or None,
        }
        atomic_write_json(meta_path, result)
        return {**result, "title": title, "cached": False}
    finally:
        # Partial output must never survive a failure or cancellation (Req 7.11).
        tmp_out.unlink(missing_ok=True)
        shutil.rmtree(tmp_dir, ignore_errors=True)


def split_graph(t: reframe.Target, top_h: int, bot_h: int, subs: bool, fps: float, main_audio: bool, second_audio: bool, vol: float, second_vol: float) -> tuple[str, str | None]:
    """Two sources stacked: main on top, second below, each scaled up and cropped to fill its area. Returns (filter graph, audio label or None when neither has sound)."""
    def fill(i: int, label: str, h: int) -> str:
        return f"[{i}:v]fps={fps:g},scale={t.width}:{h}:force_original_aspect_ratio=increase:flags=lanczos,crop={t.width}:{h},setsar=1[{label}]"
    tail = ",ass=filename=subs.ass" if subs else ""
    parts = [fill(0, "top", top_h), fill(1, "bot", bot_h), f"[top][bot]vstack=inputs=2{tail}[v]"]
    chains = []
    if main_audio:
        chains.append(f"[0:a]aresample=48000,aformat=channel_layouts=stereo,volume={_vol(vol)}[a0]")
    if second_audio:
        chains.append(f"[1:a]aresample=48000,aformat=channel_layouts=stereo,volume={_vol(second_vol)}[a1]")
    if len(chains) == 2:
        # normalize=0 keeps each source at the level asked for; the limiter only catches a sum that would clip.
        parts += chains + ["[a0][a1]amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.95[a]"]
    elif chains:
        parts += [chains[0].replace("[a0]", "[a]").replace("[a1]", "[a]")]
    else:
        return ";".join(parts), None
    return ";".join(parts), "[a]"
def _tmp_root(settings: Settings) -> Path:
    p = settings.cache_dir / "tmp"
    p.mkdir(parents=True, exist_ok=True)
    return p


def _band(cb: Progress, lo: float, hi: float) -> Progress:
    async def inner(f: float) -> None:
        await cb(lo + (hi - lo) * max(0.0, min(1.0, f)))

    return inner


__all__ = ["Mix", "render", "validate_range", "clip_key", "display_path", "json"]

def samples_from_keyframes(keyframes: list[dict[str, float]], fps: float, end_s: float) -> list[list[float] | None]:
    """Face-track style samples (centre x, centre y, width, score) at `fps` from crop-box keyframes (fractions of the frame, source seconds)."""
    import numpy as np
    ks = sorted(keyframes, key=lambda k: k["t"])
    ts = np.array([k["t"] for k in ks])
    cx = np.array([k["x"] + k["w"] / 2 for k in ks])
    cy = np.array([k["y"] + k["h"] / 2 for k in ks])
    n = int(end_s * fps) + 2
    grid = np.arange(n) / fps
    return [[round(float(np.interp(t, ts, cx)), 4), round(float(np.interp(t, ts, cy)), 4), round(float(ks[0]["w"]), 4), 1.0] for t in grid]
def _add_logo_to_args(args: list[str], brand: brandmod.Brand, duration: float, width: int) -> list[str]:
    """Adds the logo as a looping image input and puts it over the picture. A plain -vf chain becomes a filter_complex first."""
    assert brand.logo_path is not None
    out = list(args)
    n_inputs = out.count("-i")
    if "-vf" in out:
        i = out.index("-vf")
        chain = out[i + 1]
        out[i : i + 2] = ["-filter_complex", f"[0:v]{chain}[v]"]
        j = out.index("-map")  # the first -map is the video
        if out[j + 1] == "0:v:0":
            out[j + 1] = "[v]"
    i = out.index("-filter_complex")
    out[i + 1] = brandmod.add_logo(out[i + 1], n_inputs, brand, width)
    out[i:i] = ["-loop", "1", "-t", f"{duration:.3f}", "-i", str(brand.logo_path)]
    return out
async def _join(tc: Toolchain, brand: brandmod.Brand, main: Path, main_info: dict[str, Any], dest: Path, t: reframe.Target, total_s: float, on_progress: Progress | None) -> None:
    from mcp_media.ffmpeg import parse_fraction
    parts: list[tuple[Path, dict[str, Any] | None, bool]] = []
    if brand.intro:
        parts.append((Path(brand.intro["path"]), brand.intro, bool(brand.intro["info"].get("has_audio", True))))
    parts.append((main, None, True))
    if brand.outro:
        parts.append((Path(brand.outro["path"]), brand.outro, bool(brand.outro["info"].get("has_audio", True))))
    v = next((s for s in main_info["streams"] if s["codec_type"] == "video"), {})
    fps = 60.0 if (parse_fraction(v.get("avg_frame_rate")) or 30.0) > 45 else 30.0
    inputs, graph = brandmod.concat_args(parts, t.width, t.height, fps)
    args = [*inputs, "-filter_complex", graph, "-map", "[v]", "-map", "[a]", "-c:v", "libx264", "-crf", "20", "-preset", "veryfast", "-pix_fmt", "yuv420p"]
    args += ["-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart", "-f", "mp4", str(dest)]
    try:
        await run_ffmpeg(tc, args, cwd=dest.parent, duration_s=total_s, on_progress=None if on_progress is None else _band(on_progress, 0.98, 1.0))
    except FfmpegFailed as e:
        raise MediaError("RENDER_FAILED", "ffmpeg could not add the intro or outro", {"exit_code": e.returncode, "ffmpeg_tail": e.tail}) from e
