"""Who is speaking, and where to point the 9:16 crop (item 2a).
Mouth activity per face track (speakers_worker) is matched to the transcript's speech: while someone is talking, the face whose
mouth region moves most is taken to be the speaker, with hysteresis so a nod or a laugh does not jump the camera. The crop follows
that face and cuts quickly when the speaker changes. If there are fewer than two usable faces, no speech, or no clear winner,
the caller falls back to its normal reframe. This is mouth movement matched to speech, not voice identification.
"""
from __future__ import annotations

import json
import subprocess
import sys
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from typing import Any

import anyio
import numpy as np

from mcp_media.cache import SCHEMA_VERSION, canonical_hash, read_json
from mcp_media.errors import MediaError
from mcp_media.ffmpeg import Toolchain
from mcp_media.redact import redact
from mcp_media.settings import Settings
from mcp_media.signals import faces, tracking

WORKER_VERSION = 1
FPS = 10.0
MIN_PRESENCE = 0.3  # a track must be on screen this much of the range
SMOOTH_S = 0.8
SWITCH_RATIO = 1.3  # the challenger must beat the current speaker by this factor...
SWITCH_HOLD_S = 0.6  # ...for this long
NOISE_FLOOR = 0.35  # mean abs grey-level change of the mouth region below which a mouth counts as still
CUT_EASE_S = 0.3
SPEECH_GAP_S = 0.4
MIN_SPEECH_COVERAGE_S = 1.0
@dataclass
class Plan:
    """What the crop should do over a clip: (time from clip start, centre x 0..1) per grid step plus the speaker changes."""
    times: np.ndarray
    cx: np.ndarray
    switches: list[float] = field(default_factory=list)
    speakers: int = 0
    tracks_used: int = 0
def raw_path(settings: Settings, video: dict[str, Any]) -> Any:
    key = canonical_hash({"v": SCHEMA_VERSION, "w": WORKER_VERSION, "sha": video["sha256"], "model": faces.MODEL_SHA256, "fps": FPS})
    return settings.cache_dir / "speakers" / f"{key[:16]}.json"
async def detect_tracks(settings: Settings, tc: Toolchain, video: dict[str, Any], on_progress: Callable[[float], Awaitable[None]] | None = None) -> dict[str, Any]:
    """Face tracks with mouth activity for the whole video, cached by file hash. Runs OpenCV in a child process."""
    out = raw_path(settings, video)
    hit = read_json(out)
    if hit:
        return hit
    model = await anyio.to_thread.run_sync(faces.ensure_model, settings)
    info = video["info"]
    w = faces.FRAME_W
    h = max(2, round(info["height"] * w / max(info["width"], 1) / 2) * 2)
    out.parent.mkdir(parents=True, exist_ok=True)
    job = {"ffmpeg": tc.require_ffmpeg(), "video": video["path"], "model": str(model), "out": str(out), "fps": FPS, "width": w, "height": h, "duration": info["duration_s"]}
    proc = await anyio.open_process([sys.executable, "-m", "mcp_media.speakers_worker", json.dumps(job)], stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    err = bytearray()
    async def read_err() -> None:
        assert proc.stderr is not None
        async for c in proc.stderr:
            if len(err) < 4000:
                err.extend(c)
    async def read_out() -> None:
        assert proc.stdout is not None
        buf = b""
        async for c in proc.stdout:
            buf += c
            while b"\n" in buf:
                line, buf = buf.split(b"\n", 1)
                try:
                    p = json.loads(line).get("progress")
                except json.JSONDecodeError:
                    continue
                if on_progress and isinstance(p, float):
                    await on_progress(p)
    try:
        async with anyio.create_task_group() as tg:
            tg.start_soon(read_err)
            tg.start_soon(read_out)
            await proc.wait()
    except BaseException:
        if proc.returncode is None:
            proc.kill()
        with anyio.move_on_after(5, shield=True):
            await proc.wait()
        for p in out.parent.glob(f"{out.name}.tmp-*"):
            p.unlink(missing_ok=True)
        raise
    if proc.returncode != 0:
        raise MediaError("ANALYSIS_FAILED", "Speaker detection failed", {"signal": "speakers", "stderr": redact(err.decode(errors="replace")[-400:])})
    data = read_json(out)
    if not data:
        raise MediaError("ANALYSIS_FAILED", "Speaker detection produced no result", {"signal": "speakers"})
    return data
def speech_intervals(words: list[dict[str, Any]], start: float, end: float) -> list[tuple[float, float]]:
    """Merged speech inside [start, end], in clip time."""
    spans = sorted((max(w["start"], start) - start, min(w["end"], end) - start) for w in words if w["end"] > start and w["start"] < end)
    merged: list[list[float]] = []
    for s, e in spans:
        if merged and s - merged[-1][1] <= SPEECH_GAP_S:
            merged[-1][1] = max(merged[-1][1], e)
        else:
            merged.append([s, e])
    return [(s, e) for s, e in merged]
def _series(track: dict[str, Any], grid: np.ndarray, start: float) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """(present, activity, cx, cy-free) of one track on the clip grid. Activity is smoothed over SMOOTH_S; absent frames count as 0."""
    obs = np.array(track["obs"], dtype=float)
    t = obs[:, 0] / FPS - start
    present = np.zeros(len(grid), dtype=bool)
    act = np.zeros(len(grid))
    idx = np.rint((t) * FPS).astype(int)
    ok = (idx >= 0) & (idx < len(grid))
    present[idx[ok]] = True
    act[idx[ok]] = obs[ok, 4]
    k = max(1, int(SMOOTH_S * FPS))
    smooth = np.convolve(act, np.ones(k) / k, mode="same")
    cx = np.interp(grid, t, obs[:, 1])  # holds the first/last value outside the track
    return present, smooth, cx, act
def plan_speakers(data: dict[str, Any], words: list[dict[str, Any]], start: float, end: float) -> tuple[Plan | None, str | None]:
    """Returns (plan, None) or (None, why not). `why not` is a sentence for the clip's notes."""
    duration = end - start
    grid = np.arange(0, duration, 1.0 / FPS)
    if len(grid) < 3:
        return None, "The range is too short to follow a speaker."
    speech = speech_intervals(words, start, end)
    if sum(e - s for s, e in speech) < MIN_SPEECH_COVERAGE_S:
        return None, "There is almost no speech in this range, so there is nobody to follow."
    in_speech = np.zeros(len(grid), dtype=bool)
    for s, e in speech:
        in_speech[(grid >= s) & (grid <= e)] = True
    usable = []
    for tr in data.get("tracks", []):
        present, smooth, cx, _ = _series(tr, grid, start)
        if present.mean() >= MIN_PRESENCE:
            usable.append((tr["id"], present, smooth, cx))
    if len(usable) < 2:
        return None, f"Only {len(usable)} face{'s' if len(usable) != 1 else ''} stayed on screen in this range, so there is no speaker to choose between."
    scores = np.stack([u[2] for u in usable])  # tracks x grid
    cxs = np.stack([u[3] for u in usable])
    n = len(grid)
    cur: int | None = None
    cand: int | None = None
    cand_since = 0
    chosen = np.full(n, -1, dtype=int)
    hold_steps = max(1, int(SWITCH_HOLD_S * FPS))
    switches: list[float] = []
    for i in range(n):
        if in_speech[i]:
            order = np.argsort(scores[:, i])[::-1]
            lead, second = int(order[0]), float(scores[order[1], i])
            lead_score = float(scores[lead, i])
            if cur is None:
                if lead_score > NOISE_FLOOR and lead_score >= SWITCH_RATIO * second:
                    cur = lead
                    switches.append(round(float(grid[i]), 2))
            elif lead != cur and lead_score > NOISE_FLOOR and lead_score > SWITCH_RATIO * float(scores[cur, i]):
                if cand == lead:
                    if i - cand_since >= hold_steps:
                        cur, cand = lead, None
                        switches.append(round(float(grid[i]), 2))
                else:
                    cand, cand_since = lead, i
            else:
                cand = None
        chosen[i] = -1 if cur is None else cur
    if cur is None and (chosen < 0).all():
        return None, "No face's mouth moved clearly while someone was speaking, so the speaker could not be told apart."
    first = int(chosen[chosen >= 0][0])
    chosen[chosen < 0] = first  # before the first clear speaker, start on that person
    heard = len({int(c) for c in chosen})
    target = cxs[chosen, np.arange(n)]
    return Plan(times=grid, cx=_smooth_segments(target, chosen), switches=switches, speakers=heard, tracks_used=len(usable)), None
def _smooth_segments(target: np.ndarray, chosen: np.ndarray) -> np.ndarray:
    """Inside one speaker's stretch the crop follows like the normal face reframe (median, dead zone); between speakers it cuts with a short ease."""
    n = len(target)
    out = np.empty(n)
    bounds = [0] + [i for i in range(1, n) if chosen[i] != chosen[i - 1]] + [n]
    segs: list[np.ndarray] = []
    for a, b in zip(bounds[:-1], bounds[1:], strict=True):
        x = tracking._median(target[a:b])  # noqa: SLF001 - same filter as the face path
        cur = x[0]
        seg = np.empty(len(x))
        for k, tv in enumerate(x):
            if abs(tv - cur) > tracking.DEAD_ZONE:
                cur = float(np.clip(cur + np.clip((tv - cur) * tracking.FOLLOW, -tracking.MAX_PAN_PER_S / FPS, tracking.MAX_PAN_PER_S / FPS), 0, 1))
            seg[k] = cur
        segs.append(seg)
    out = np.concatenate(segs)
    ease = max(1, int(CUT_EASE_S * FPS))
    for b in bounds[1:-1]:
        lo, hi = max(0, b - 1), min(n, b + ease)
        a_val, b_val = out[lo], out[hi - 1]
        out[lo:hi] = np.linspace(a_val, b_val, hi - lo)
    return out
def crop_x_per_frame(plan: Plan, duration_s: float, out_fps: float, src_w: int, crop_w: int) -> list[int]:
    frames = max(1, round(duration_s * out_fps))
    tt = np.arange(frames) / out_fps
    centre = np.interp(tt, plan.times, plan.cx)
    left = np.clip(centre * src_w - crop_w / 2, 0, max(0, src_w - crop_w))
    return [int(round(v / 2) * 2) for v in left]
