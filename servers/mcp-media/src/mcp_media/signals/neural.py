"""Turns raw TRIBE v2 predictions into per-bin tracks. Pure numpy.

TRIBE predicts an average viewer's cortical response. These tracks are a *proxy* for how strongly the content drives a typical brain,
not a measure of audience retention. REDUCTION_VERSION is part of cache keys, so changing any maths here invalidates old results.
"""

from __future__ import annotations

from typing import Any

import numpy as np

REDUCTION_VERSION = 1
CALIBRATION_ONSET_S = 10.0
CALIBRATION_TOLERANCE_S = 2.5


def zscore_vertices(preds: np.ndarray) -> np.ndarray:
    x = preds.astype(np.float32)
    return (x - x.mean(axis=0)) / (x.std(axis=0) + 1e-6)


def _smooth(x: np.ndarray, k: int = 3) -> np.ndarray:
    if len(x) < k:
        return x
    pad = k // 2
    p = np.pad(x, pad, mode="edge")
    return np.convolve(p, np.ones(k) / k, mode="valid")[: len(x)]


def energy_and_novelty(preds: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """energy: RMS of the z-scored vertices (how far the predicted cortex is from its baseline).
    novelty: 1 - cosine similarity with the previous second, smoothed over 3 s (how much the response pattern just changed).
    Energy rises during sustained, strong responses. Novelty spikes at changes. Neither is validated as engagement."""
    z = zscore_vertices(preds)
    energy = np.sqrt((z * z).mean(axis=1))
    norms = np.linalg.norm(z, axis=1) + 1e-9
    cos = np.einsum("ij,ij->i", z[1:], z[:-1]) / (norms[1:] * norms[:-1])
    novelty = np.concatenate([[0.0], 1.0 - cos])
    return energy, _smooth(novelty)


def to_bins(values: np.ndarray, response_times: np.ndarray, lag_s: float, interval: float, n: int) -> list[float | None]:
    """Map each response sample to the stimulus time that caused it (response time minus `lag_s`), then average into analysis bins.

    TRIBE already compensates the haemodynamic lag internally (inputs are taken from [t-5, T-5]), so the response to second s shows up
    around row s+5. `lag_s` is configurable and checked by calibration rather than trusted. Bins with no sample stay None.
    """
    stim = response_times - lag_s
    sums = np.zeros(n)
    counts = np.zeros(n)
    for v, s in zip(values, stim, strict=True):
        if s < 0:
            continue
        b = int(s // interval)
        if b < n:
            sums[b] += v
            counts[b] += 1
    return [round(float(sums[i] / counts[i]), 4) if counts[i] else None for i in range(n)]


def standardize(track: list[float | None]) -> list[float | None]:
    a = np.array([np.nan if v is None else v for v in track], dtype=float)
    ok = a[~np.isnan(a)]
    if ok.size < 2 or ok.std() < 1e-9:
        return [None if np.isnan(v) else 0.0 for v in a]
    return [None if np.isnan(v) else round(float((v - ok.mean()) / ok.std()), 3) for v in a]


def reduce_to_tracks(preds: np.ndarray, times: list[float], lag_s: float, interval: float, n: int) -> dict[str, list[float | None]]:
    if len(times) != len(preds):
        raise ValueError("preds and times differ in length")
    e, nov = energy_and_novelty(preds)
    t = np.asarray(times, dtype=float)
    return {
        "neural_engagement": standardize(to_bins(e, t, lag_s, interval, n)),
        "neural_novelty": standardize(to_bins(nov, t, lag_s, interval, n)),
    }


def peak_time_s(track: list[float | None], interval: float) -> float | None:
    """Stimulus time of the highest value, with gaps ignored."""
    a = np.array([np.nan if v is None else v for v in track], dtype=float)
    if np.isnan(a).all():
        return None
    return float(int(np.nanargmax(a)) * interval)


def calibration_error_s(preds: np.ndarray, times: list[float], lag_s: float) -> dict[str, Any]:
    n = int(max(times) - lag_s) + 1 if times else 0
    if n < 5:
        return {"ok": False, "onset_error_s": None, "reason": "calibration clip produced too few predictions"}
    # The clip is a hard step (quiet, then busy). A sustained step barely changes "energy" because that is measured against the video's own
    # mean, but the response *pattern* changes abruptly, so novelty is what marks the onset.
    track = reduce_to_tracks(preds, times, lag_s, 1.0, n)["neural_novelty"]
    onset = peak_time_s(track, 1.0)
    if onset is None:
        return {"ok": False, "onset_error_s": None, "reason": "no response detected"}
    err = onset - CALIBRATION_ONSET_S
    return {"ok": abs(err) <= CALIBRATION_TOLERANCE_S, "onset_error_s": round(err, 2), "reason": None}
