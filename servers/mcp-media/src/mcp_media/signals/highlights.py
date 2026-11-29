"""Highlights for footage with no speech to read (gameplay, screen recordings, sport) (item 2b).
Windows are ranked from three things ffmpeg can measure: loudness peaks against their surroundings, how much the picture
changes between frames, and how often the scene cuts. It says where the video gets loud and busy, not what happens in it.
"""
from __future__ import annotations

from collections.abc import Awaitable, Callable
from pathlib import Path
from typing import Any

import anyio
import numpy as np

from mcp_media.cache import SCHEMA_VERSION, atomic_write_json, canonical_hash, read_json
from mcp_media.errors import MediaError
from mcp_media.ffmpeg import Toolchain
from mcp_media.render import gameplay
from mcp_media.settings import Settings
from mcp_media.signals import audio, scenes

STEP_S = gameplay.STEP_S  # 0.5 s: the motion series is built on this grid, loudness and cuts are put on it
CONTEXT_S = 30.0  # a loud moment is judged against the previous and next 30 s
WEIGHTS = {"loudness": 0.4, "motion": 0.35, "cuts": 0.25}
VERSION = 1
Progress = Callable[[float], Awaitable[None]]
def _rank(x: np.ndarray) -> np.ndarray:
    """Percentile rank 0..1 of each value; a flat series ranks 0, so a video where nothing varies has no highlights from it."""
    if x.size == 0 or float(np.ptp(x)) < 1e-9:
        return np.zeros_like(x, dtype=float)
    # Equal values share one rank (the share of values below them), so a flat baseline stays at the bottom.
    below = np.searchsorted(np.sort(x), x, side="left").astype(float)
    return below / max(1, len(x) - 1)
def _contrast(db: np.ndarray, context_steps: int) -> np.ndarray:
    """Loudness above the local median, so a game that is loud all the time does not make every second a peak."""
    n = len(db)
    out = np.zeros(n)
    half = max(1, context_steps // 2)
    for i in range(n):
        lo, hi = max(0, i - half), min(n, i + half + 1)
        out[i] = db[i] - float(np.median(db[lo:hi]))
    return np.maximum(out, 0.0)
def score_windows(
    loud_db: list[float] | None, motion: list[float], cut_times: list[float], duration_s: float, window_s: float, top_n: int, min_gap_s: float
) -> tuple[list[dict[str, Any]], list[str]]:
    """Pure scoring: returns (top windows, notes). Series are on the STEP_S grid. `loud_db` None means no audio."""
    n = max(1, int(duration_s / STEP_S))
    notes: list[str] = []
    mo = np.zeros(n)
    m = np.asarray(motion[:n], dtype=float)
    mo[: len(m)] = m
    cuts = np.zeros(n)
    for t in cut_times:
        i = int(t / STEP_S)
        if 0 <= i < n:
            cuts[i] += 1
    weights = dict(WEIGHTS)
    if loud_db is None:
        weights.pop("loudness")
        notes.append("The video has no sound, so the ranking uses motion and scene changes only.")
        peak = np.zeros(n)
    else:
        db = np.full(n, audio.FLOOR_DB)
        d = np.asarray(loud_db[:n], dtype=float)
        db[: len(d)] = d
        peak = _contrast(db, int(CONTEXT_S / STEP_S))
    total = sum(weights.values())
    w = {k: v / total for k, v in weights.items()}
    r_loud, r_motion = _rank(peak), _rank(mo)
    r_cuts = _rank(np.convolve(cuts, np.ones(int(2 / STEP_S)), mode="same"))
    per_step = (w.get("loudness", 0.0) * r_loud) + w["motion"] * r_motion + w["cuts"] * r_cuts
    k = max(1, int(window_s / STEP_S))
    if n <= k:
        starts = np.array([0])
        sums = np.array([per_step.sum()])
    else:
        c = np.concatenate([[0.0], np.cumsum(per_step)])
        sums = c[k:] - c[:-k]
        starts = np.arange(len(sums))
    # A highlight is a moment with a peak, not a long stretch of mild activity: add the best single step in the window.
    best_step = np.array([per_step[s : s + k].max() for s in starts])
    score = sums / k * 0.6 + best_step * 0.4
    order = np.argsort(score)[::-1]
    picked: list[int] = []
    gap = max(min_gap_s, window_s)
    for idx in order:
        t = idx * STEP_S
        if all(abs(t - p * STEP_S) >= gap for p in picked):
            picked.append(int(idx))
        if len(picked) >= top_n:
            break
    items = []
    for rank, idx in enumerate(picked, start=1):
        a, b = int(starts[idx]), int(starts[idx]) + k
        seg_peak = peak[a:b]
        reasons: list[str] = []
        if loud_db is not None and float(seg_peak.max()) >= 3.0:
            reasons.append(f"loudness jumps {float(seg_peak.max()):.0f} dB above its surroundings")
        if float(r_motion[a:b].mean()) >= 0.65:
            reasons.append("a lot of movement on screen")
        n_cuts = int(cuts[a:b].sum())
        if n_cuts >= 2:
            reasons.append(f"{n_cuts} scene changes")
        items.append({
            "rank": rank, "start_s": round(a * STEP_S, 2), "end_s": round(min(duration_s, b * STEP_S), 2), "score": round(float(score[idx]), 3),
            "loudness_peak_db": None if loud_db is None else round(float(seg_peak.max()), 1),
            "motion": round(float(r_motion[a:b].mean()), 3), "scene_changes": n_cuts,
            "reasons": reasons or ["among the busiest stretches of the video"],
        })
    return items, notes
async def find_highlights(
    settings: Settings, tc: Toolchain, video: dict[str, Any], top_n: int, window_s: float, min_gap_s: float, on_progress: Progress | None = None
) -> dict[str, Any]:
    info = video["info"]
    if not info.get("has_video", True) or not info.get("width"):
        raise MediaError("INVALID_INPUT", "This file has no picture, so there is no motion to score.", {"fields": [{"field": "video_id", "reason": "no video stream"}]})
    duration = float(info["duration_s"])
    key = canonical_hash({"v": SCHEMA_VERSION, "h": VERSION, "sha": video["sha256"], "n": top_n, "w": window_s, "g": min_gap_s})[:16]
    cache = settings.cache_dir / "highlights" / f"{key}.json"
    hit = read_json(cache)
    if hit:
        return {**hit, "cached": True}
    async def band(lo: float, hi: float) -> Progress | None:
        if on_progress is None:
            return None
        async def inner(f: float) -> None:
            await on_progress(lo + (hi - lo) * max(0.0, min(1.0, f)))
        return inner
    n = max(1, int(duration / STEP_S))
    loud: list[float] | None = None
    if info.get("has_audio", True):
        loud = await audio.loudness_track(tc, Path(video["path"]), STEP_S, n, await band(0.0, 0.3))
    motion = await gameplay.activity_series(settings, tc, video)
    if on_progress:
        await on_progress(0.6)
    cuts = await scenes.scene_cut_times(tc, Path(video["path"]), duration, await band(0.6, 0.95))
    items, notes = await anyio.to_thread.run_sync(score_windows, loud, motion, cuts, duration, window_s, top_n, min_gap_s)
    if not items:
        notes.append("No highlight windows were found.")
    rec = {
        "type": "highlights", "video_id": video["video_id"], "duration_s": round(duration, 2), "window_s": window_s,
        "items": items, "notes": notes + ["Ranked by loudness peaks, movement and scene changes. This says where the video is loud and busy, not what happens in it. Look at the picks before using them."],
    }
    atomic_write_json(cache, rec)
    if on_progress:
        await on_progress(1.0)
    return {**rec, "cached": False}
