from __future__ import annotations

import re
from collections.abc import Awaitable, Callable
from pathlib import Path

import numpy as np

from mcp_media.errors import MediaError
from mcp_media.ffmpeg import FfmpegFailed, Toolchain, run_ffmpeg

_PTS = re.compile(r"pts_time:([0-9]+(?:\.[0-9]+)?)")
SCENE_THRESHOLD = 0.3


async def scene_cut_times(
    tc: Toolchain, path: Path, duration_s: float, on_progress: Callable[[float], Awaitable[None]] | None = None, threshold: float = SCENE_THRESHOLD
) -> list[float]:
    """Hard cut timestamps via ffmpeg's scene score, sampled at 5 fps on a 320 px wide copy so long videos stay fast."""
    times: list[float] = []

    def on_line(line: str) -> None:
        if "Parsed_showinfo" in line:
            m = _PTS.search(line)
            if m:
                times.append(float(m.group(1)))

    vf = f"fps=5,scale=320:-2,select='gt(scene,{threshold})',showinfo"
    try:
        await run_ffmpeg(tc, ["-i", str(path), "-an", "-vf", vf, "-f", "null", "-"], cwd=path.parent, duration_s=duration_s, on_progress=on_progress, loglevel="info", on_stderr=on_line)
    except FfmpegFailed as e:
        raise MediaError("ANALYSIS_FAILED", "Scene detection failed", {"signal": "scene_cuts", "ffmpeg_tail": e.tail[-5:]}) from e
    return sorted(times)


def scene_density(cuts: list[float], interval: float, n: int) -> list[float]:
    counts = np.zeros(n)
    for t in cuts:
        i = int(t // interval)
        if 0 <= i < n:
            counts[i] += 1
    return [float(c) for c in counts]
