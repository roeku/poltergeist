from __future__ import annotations

import math
from typing import Any

import numpy as np

PAUSE_GAP_S = 0.3


def speech_tracks(words: list[dict[str, Any]], interval: float, n: int) -> tuple[list[float], list[float]]:
    """speech_rate: words per second in a 3 s window centred on each bin. pause_density: fraction of each bin outside speech.

    Words separated by less than 0.3 s count as continuous speech, so only real pauses register.
    """
    starts = np.array([w["start"] for w in words], dtype=float)
    mids = np.array([(w["start"] + w["end"]) / 2 for w in words], dtype=float)
    rate: list[float] = []
    for i in range(n):
        c = (i + 0.5) * interval
        lo, hi = c - 1.5, c + 1.5
        rate.append(round(float(((mids >= lo) & (mids < hi)).sum()) / 3.0, 3))
    merged: list[list[float]] = []
    for w in sorted(words, key=lambda x: x["start"]):
        if merged and w["start"] - merged[-1][1] <= PAUSE_GAP_S:
            merged[-1][1] = max(merged[-1][1], w["end"])
        else:
            merged.append([w["start"], w["end"]])
    pause: list[float] = []
    for i in range(n):
        a, b = i * interval, (i + 1) * interval
        covered = sum(max(0.0, min(b, e) - max(a, s)) for s, e in merged if e > a and s < b)
        pause.append(round(max(0.0, 1.0 - covered / interval), 3))
    del starts
    return rate, pause


def bins(duration_s: float, interval: float) -> int:
    return max(1, math.ceil(duration_s / interval - 1e-9))
