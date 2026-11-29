"""Face track processing. Pure numpy: no OpenCV here, so this module is safe to import in the server process."""

from __future__ import annotations

import numpy as np

GAP_FILL_S = 1.0  # linearly bridge gaps up to this long
HOLD_S = 1.0  # then hold the last position this long...
EASE_S = 1.0  # ...then drift back to centre over this long
DEAD_ZONE = 0.04  # of frame width: ignore smaller errors, like a camera operator
MAX_PAN_PER_S = 0.25  # of frame width
FOLLOW = 0.35  # fraction of the error closed per sample once outside the dead zone


def raw_arrays(samples: list[list[float] | None], fps: float) -> tuple[np.ndarray, np.ndarray]:
    t = np.arange(len(samples), dtype=float) / fps
    cx = np.array([np.nan if s is None else s[0] for s in samples], dtype=float)
    return t, cx


def to_bins(samples: list[list[float] | None], fps: float, interval: float, n: int) -> tuple[list[float], list[float | None]]:
    """1 Hz style tracks: face_presence (fraction of samples with a face) and face_center_x (mean over those, else None)."""
    presence = [0.0] * n
    count = [0] * n
    sums = [0.0] * n
    for i, s in enumerate(samples):
        b = int((i / fps) // interval)
        if b >= n:
            break
        count[b] += 1
        if s is not None:
            presence[b] += 1
            sums[b] += s[0]
    pres = [round(presence[b] / count[b], 3) if count[b] else 0.0 for b in range(n)]
    cx = [round(sums[b] / presence[b], 4) if presence[b] else None for b in range(n)]
    return pres, cx


def _fill(cx: np.ndarray, fps: float) -> np.ndarray:
    """Bridge short gaps, hold then ease to centre for long ones."""
    out = cx.copy()
    n = len(out)
    i = 0
    last_val = 0.5
    last_idx = -1
    while i < n:
        if not np.isnan(out[i]):
            last_val, last_idx = out[i], i
            i += 1
            continue
        j = i
        while j < n and np.isnan(out[j]):
            j += 1
        gap_s = (j - i) / fps
        nxt = out[j] if j < n else None
        if last_idx >= 0 and nxt is not None and gap_s <= GAP_FILL_S:
            out[i:j] = np.interp(np.arange(i, j), [i - 1, j], [last_val, nxt])
        else:
            for k in range(i, j):
                since = (k - i + 1) / fps
                if last_idx < 0:
                    out[k] = 0.5
                elif since <= HOLD_S:
                    out[k] = last_val
                else:
                    f = min(1.0, (since - HOLD_S) / EASE_S)
                    out[k] = last_val + (0.5 - last_val) * f
        i = j
    return out


def _median(x: np.ndarray, k: int = 5) -> np.ndarray:
    if len(x) < k:
        return x
    pad = k // 2
    p = np.pad(x, pad, mode="edge")
    return np.array([np.median(p[i : i + k]) for i in range(len(x))])


def camera_path(samples: list[list[float] | None], fps: float) -> tuple[np.ndarray, np.ndarray]:
    """Smoothed horizontal crop centre (0..1 of frame width) at the sampling rate.

    Gap fill -> median(5) -> an "operator" that holds still inside a dead zone and otherwise follows with a capped pan speed.
    """
    t, cx = raw_arrays(samples, fps)
    if len(cx) == 0:
        return t, cx
    x = _median(_fill(cx, fps))
    out = np.empty_like(x)
    cur = x[0]
    max_step = MAX_PAN_PER_S / fps
    for i, target in enumerate(x):
        err = target - cur
        if abs(err) > DEAD_ZONE:
            step = float(np.clip(err * FOLLOW, -max_step, max_step))
            cur = float(np.clip(cur + step, 0.0, 1.0))
        out[i] = cur
    return t, out


def crop_x_per_frame(
    samples: list[list[float] | None], track_fps: float, start_s: float, duration_s: float, out_fps: float, src_w: int, crop_w: int
) -> list[int]:
    """Left edge of the crop window for every output frame of a clip, clamped inside the frame and rounded to even pixels."""
    t, cx = camera_path(samples, track_fps)
    frames = max(1, int(round(duration_s * out_fps)))
    tt = start_s + np.arange(frames) / out_fps
    centre = np.interp(tt, t, cx) if len(t) else np.full(frames, 0.5)
    left = np.clip(centre * src_w - crop_w / 2, 0, max(0, src_w - crop_w))
    return [int(round(v / 2) * 2) for v in left]

def keyframes_for(samples: list[list[float] | None], track_fps: float, start_s: float, end_s: float, src_w: int, src_h: int, step_s: float = 0.5) -> list[dict[str, float]]:
    """Crop boxes (fractions of the source frame, 9:16, as tall as the frame) every `step_s` between start and end, from the smoothed camera path.
    These are what the reframe editor starts from and what the Clip_Spec stores."""
    t, cx = camera_path(samples, track_fps)
    if len(t) == 0:
        return []
    w = min(1.0, (src_h * 9 / 16) / max(src_w, 1))
    out: list[dict[str, float]] = []
    n = max(1, int((end_s - start_s) / step_s) + 1)
    for i in range(n):
        ts = min(end_s, start_s + i * step_s)
        c = float(np.interp(ts, t, cx))
        x = float(np.clip(c - w / 2, 0.0, 1.0 - w))
        out.append({"t": round(ts, 3), "x": round(x, 4), "y": 0.0, "w": round(w, 4), "h": 1.0})
    return out
