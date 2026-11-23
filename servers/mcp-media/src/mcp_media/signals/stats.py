from __future__ import annotations

import math
from typing import Any

import numpy as np


def clean(values: list[float | None]) -> np.ndarray:
    return np.array([np.nan if v is None else v for v in values], dtype=float)


def summarize(values: list[float | None]) -> dict[str, Any]:
    a = clean(values)
    ok = a[~np.isnan(a)]
    if ok.size == 0:
        return {"mean": None, "std": None, "peak": None, "peak_index": None}
    return {
        "mean": round(float(ok.mean()), 4),
        "std": round(float(ok.std()), 4),
        "peak": round(float(np.nanmax(a)), 4),
        "peak_index": int(np.nanargmax(a)),
    }


def window_stats(values: list[float | None], video_mean: float | None, video_std: float | None, i0: int, i1: int) -> dict[str, Any]:
    """mean, peak and slope (per bin) over bins [i0, i1). `z` is the window mean in standard deviations from the whole video."""
    a = clean(values)[i0:i1]
    ok = ~np.isnan(a)
    if not ok.any():
        return {"mean": None, "peak": None, "slope_per_s": None, "z": None, "coverage": 0.0}
    x = np.arange(a.size, dtype=float)[ok]
    y = a[ok]
    slope = float(np.polyfit(x, y, 1)[0]) if y.size >= 2 else 0.0
    mean = float(y.mean())
    z = (mean - video_mean) / video_std if video_mean is not None and video_std and video_std > 1e-9 else None
    return {
        "mean": round(mean, 4),
        "peak": round(float(y.max()), 4),
        "slope_per_s": round(slope, 5),
        "z": None if z is None or math.isnan(z) else round(z, 3),
        "coverage": round(float(ok.mean()), 3),
    }


def downsample(values: list[float | None], buckets: int) -> tuple[list[float | None], int]:
    """Mean per bucket so a long video's track fits in a bounded overview. Returns (values, bins_per_bucket)."""
    n = len(values)
    if n <= buckets:
        return [None if v is None else round(v, 3) for v in values], 1
    per = math.ceil(n / buckets)
    out: list[float | None] = []
    a = clean(values)
    for i in range(0, n, per):
        chunk = a[i : i + per]
        out.append(None if np.isnan(chunk).all() else round(float(np.nanmean(chunk)), 3))
    return out, per
