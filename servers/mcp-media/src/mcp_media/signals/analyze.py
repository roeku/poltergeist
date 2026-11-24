from __future__ import annotations

from collections.abc import Awaitable, Callable
from typing import Any

import anyio

from mcp_media.cache import SCHEMA_VERSION, atomic_write_json, canonical_hash, read_json
from mcp_media.errors import MediaError
from mcp_media.ffmpeg import Toolchain
from mcp_media.paths import valid_cache_id
from mcp_media.settings import Settings
from mcp_media.signals import faces, tracking
from mcp_media.signals.audio import loudness_track
from mcp_media.signals.scenes import scene_cut_times, scene_density
from mcp_media.signals.speech import bins, speech_tracks
from mcp_media.signals.stats import downsample, summarize, window_stats

ANALYSIS_VERSION = 1
OVERVIEW_BUCKETS = 120
UNITS = {
    "loudness": "dBFS", "speech_rate": "words/s", "pause_density": "fraction", "scene_cuts": "cuts/bin",
    "face_presence": "fraction", "face_center_x": "0..1 of frame width", "neural_engagement": "z-score", "neural_novelty": "z-score",
}

Progress = Callable[[float], Awaitable[None]]


def analysis_dir(settings: Settings) -> Any:
    return settings.cache_dir / "signals"


def analysis_path(settings: Settings, analysis_id: str):
    valid_cache_id(analysis_id, "sg")
    return analysis_dir(settings) / f"{analysis_id}.json"


def _scaled(cb: Progress | None, lo: float, hi: float) -> Progress | None:
    if cb is None:
        return None

    async def inner(f: float) -> None:
        await cb(lo + (hi - lo) * max(0.0, min(1.0, f)))

    return inner


def analysis_key(video: dict[str, Any], interval: float, face: bool, transcript_id: str | None, tribe: dict[str, Any] | None) -> str:
    return canonical_hash({"v": SCHEMA_VERSION, "a": ANALYSIS_VERSION, "sha": video["sha256"], "i": interval, "face": face, "tr": transcript_id, "tribe": tribe})


async def analyze(
    settings: Settings,
    tc: Toolchain,
    video: dict[str, Any],
    transcript: dict[str, Any] | None,
    interval: float,
    want_face: bool,
    tribe: dict[str, Any] | None,
    on_progress: Progress | None = None,
    tribe_runner: Callable[..., Awaitable[Any]] | None = None,
) -> dict[str, Any]:
    """Compute every signal on one shared time grid. Required signals fail the analysis; optional ones degrade to `unavailable_signals`."""
    from pathlib import Path

    key = analysis_key(video, interval, want_face, transcript["transcript_id"] if transcript else None, tribe)
    aid = f"sg_{key[:16]}"
    path = analysis_path(settings, aid)
    hit = read_json(path)
    if hit:
        return {**hit, "cached": True}

    duration = float(video["info"]["duration_s"])
    n = bins(duration, interval)
    src = Path(video["path"])
    tracks: dict[str, list[float | None]] = {}
    unavailable: list[dict[str, str | None]] = []
    notes: list[str] = []

    # loudness needs sound; scene cuts are always computed
    if video["info"].get("has_audio", True):
        tracks["loudness"] = list(await loudness_track(tc, src, interval, n, _scaled(on_progress, 0.0, 0.25)))
    else:
        unavailable.append({"signal": "loudness", "reason": "no_audio", "detail": "The video has no audio track"})
    cuts = await scene_cut_times(tc, src, duration, _scaled(on_progress, 0.25, 0.5))
    tracks["scene_cuts"] = scene_density(cuts, interval, n)  # type: ignore[assignment]

    # transcript-derived
    if transcript:
        rate, pause = speech_tracks(transcript["words"], interval, n)
        tracks["speech_rate"], tracks["pause_density"] = rate, pause  # type: ignore[assignment]
    else:
        for s in ("speech_rate", "pause_density"):
            unavailable.append({"signal": s, "reason": "no_transcript", "detail": "Pass transcript_id from transcribe_video to include speech signals"})

    # optional: faces
    if want_face:
        try:
            raw = await faces.detect_faces(settings, tc, video, _scaled(on_progress, 0.5, 0.9))
            pres, cx = tracking.to_bins(raw["samples"], raw["fps"], interval, n)
            tracks["face_presence"], tracks["face_center_x"] = pres, cx  # type: ignore[assignment]
            if not any(v is not None for v in cx):
                unavailable.append({"signal": "face_center_x", "reason": "no_face_detected", "detail": None})
                notes.append("No face was detected, so reframing will use a centre crop.")
        except MediaError as e:
            if e.code != "DEPENDENCY_MISSING":
                raise
            for s in ("face_presence", "face_center_x"):
                unavailable.append({"signal": s, "reason": "face_model_unavailable", "detail": e.message})
    else:
        for s in ("face_presence", "face_center_x"):
            unavailable.append({"signal": s, "reason": "face_disabled", "detail": None})

    # optional: neural engagement (TRIBE v2, opt-in). Any problem becomes an `unavailable_signals` entry, never a failed analysis.
    if tribe and tribe.get("enabled"):
        if tribe_runner is None:
            for sname in ("neural_engagement", "neural_novelty"):
                unavailable.append({"signal": sname, "reason": "tribe_not_installed", "detail": "Set TRIBE_WORKER_PYTHON to the worker venv's python (see tools/tribe-worker/README.md)"})
        else:
            outcome = await tribe_runner(video, interval, n, tribe, _scaled(on_progress, 0.9, 0.99))
            if outcome.tracks is None:
                for sname in ("neural_engagement", "neural_novelty"):
                    unavailable.append({"signal": sname, "reason": outcome.reason or "tribe_failed", "detail": outcome.detail})
            else:
                tracks.update(outcome.tracks)
                notes.extend(outcome.notes)
    else:
        unavailable.append({"signal": "neural_engagement", "reason": "tribe_disabled", "detail": "Opt-in. It is a predicted brain-response proxy, not measured retention."})

    stats = {name: summarize(v) for name, v in tracks.items()}
    result = {
        "analysis_id": aid, "video_id": video["video_id"], "duration_s": duration, "interval_s": interval, "bins": n,
        "tracks": tracks, "stats": stats, "unavailable_signals": unavailable, "notes": notes, "scene_cut_times": [round(c, 2) for c in cuts],
    }
    # A failed or unconfirmed TRIBE run must not be cached, or a transient worker problem would stick forever. The cheap signals just recompute.
    tribe_wanted_but_missing = bool(tribe and tribe.get("enabled")) and "neural_engagement" not in tracks
    if not tribe_wanted_but_missing:
        await anyio.to_thread.run_sync(atomic_write_json, path, result)
    if on_progress:
        await on_progress(1.0)
    return {**result, "cached": False}


def overview(rec: dict[str, Any]) -> list[dict[str, Any]]:
    out = []
    for name, values in rec["tracks"].items():
        ds, per = downsample(values, OVERVIEW_BUCKETS)
        st = rec["stats"][name]
        out.append({
            "name": name, "unit": UNITS.get(name, ""), "bucket_s": rec["interval_s"] * per, "values": ds,
            "mean": st["mean"], "std": st["std"], "peak": st["peak"],
            "peak_t_s": None if st["peak_index"] is None else round(st["peak_index"] * rec["interval_s"], 2),
        })
    return out


def window(rec: dict[str, Any], start_s: float, end_s: float) -> dict[str, Any]:
    iv = rec["interval_s"]
    i0 = max(0, int(start_s // iv))
    i1 = min(rec["bins"], max(i0 + 1, int(-(-end_s // iv))))
    out: dict[str, Any] = {}
    step = iv
    for name, values in rec["tracks"].items():
        st = rec["stats"][name]
        ws = window_stats(values, st["mean"], st["std"], i0, i1)
        series, per = downsample(values[i0:i1], 60)
        step = iv * per
        out[name] = {**ws, "series": series}
    return {"series_step_s": step, "tracks": out}
