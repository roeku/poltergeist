"""Picks the most active stretch of a second source (gameplay, a screen recording) by frame-to-frame change. Pure ffmpeg and numpy."""
from __future__ import annotations

import subprocess
from typing import Any

import anyio
import numpy as np

from mcp_media.cache import atomic_write_json, canonical_hash, read_json
from mcp_media.errors import MediaError
from mcp_media.ffmpeg import Toolchain
from mcp_media.redact import redact
from mcp_media.settings import Settings

STEP_S = 0.5  # one activity value per half second
W, H = 64, 36
MAX_SCAN_S = 4 * 3600
def best_window(activity: list[float], step_s: float, window_s: float) -> float:
    """Start time (seconds) of the window with the highest total activity. Ties go to the earliest."""
    n = max(1, round(window_s / step_s))
    if len(activity) <= n:
        return 0.0
    c = np.concatenate([[0.0], np.cumsum(np.asarray(activity, dtype=np.float64))])
    sums = c[n:] - c[:-n]
    return round(float(np.argmax(sums)) * step_s, 3)
async def activity_series(settings: Settings, tc: Toolchain, video: dict[str, Any]) -> list[float]:
    """Mean absolute pixel change between consecutive small gray frames, 2 per second. Cached by the source's hash."""
    cache = settings.cache_dir / "activity" / f"{canonical_hash({'sha': video['sha256'], 'v': 1})[:16]}.json"
    hit = read_json(cache)
    if hit:
        return [float(x) for x in hit["activity"]]
    cmd = [tc.require_ffmpeg(), "-nostdin", "-hide_banner", "-v", "error", "-t", str(MAX_SCAN_S), "-i", video["path"], "-an",
           "-vf", f"fps={1 / STEP_S:g},scale={W}:{H}:flags=area,format=gray", "-f", "rawvideo", "-"]
    r = await anyio.run_process(cmd, stdin=subprocess.DEVNULL, check=False)
    if r.returncode != 0:
        raise MediaError("ANALYSIS_FAILED", "Could not read the second video to find its most active part", {"stderr": redact(r.stderr.decode(errors="replace")[-300:])})
    frames = np.frombuffer(r.stdout[: len(r.stdout) // (W * H) * (W * H)], dtype=np.uint8).reshape(-1, W * H).astype(np.int16)
    if len(frames) < 2:
        return [0.0]
    act = np.abs(np.diff(frames, axis=0)).mean(axis=1)
    series = [round(float(x), 3) for x in act]
    atomic_write_json(cache, {"activity": series, "step_s": STEP_S})
    return series
async def most_active_start(settings: Settings, tc: Toolchain, video: dict[str, Any], window_s: float) -> float:
    series = await activity_series(settings, tc, video)
    latest = max(0.0, float(video["info"]["duration_s"]) - window_s)
    return min(best_window(series, STEP_S, window_s), latest)
