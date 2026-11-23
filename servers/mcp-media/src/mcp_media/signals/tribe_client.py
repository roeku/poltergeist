"""Runs the optional TRIBE v2 worker in a separate process and turns its output into signal tracks.

The server never imports torch or tribev2. The worker prints JSON Lines on stdout, its logs go to stderr, and it runs in its own
process group so cancellation can kill grandchildren too (WhisperX runs under `uvx`).
"""

from __future__ import annotations

import json
import os
import shutil
import signal
import subprocess
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import anyio
import numpy as np

from mcp_media.cache import SCHEMA_VERSION, atomic_write_json, canonical_hash, read_json, sha256_file
from mcp_media.ffmpeg import FfmpegFailed, Toolchain, run_ffmpeg
from mcp_media.redact import redact
from mcp_media.settings import Settings
from mcp_media.signals import neural

Progress = Callable[[float], Awaitable[None]]
CHUNK_S = 45.0
OVERLAP_S = 5.0
CPU_REALTIME_FACTOR = 12  # reference: ~12x real time at FP32 on an NVIDIA GB10 (third-party report). CPU is expected to be far slower.
NOTICE = "predicted brain-response proxy for an average viewer, not measured audience retention. TRIBE v2 is CC BY-NC 4.0 (non-commercial)."


@dataclass
class Outcome:
    tracks: dict[str, list[float | None]] | None = None
    reason: str | None = None
    detail: str | None = None
    notes: list[str] = field(default_factory=list)


def _cmd(settings: Settings, *args: str) -> list[str]:
    return [settings.tribe_python or "", "-m", "poltergeist_tribe_worker", *args]


async def probe(settings: Settings) -> dict[str, Any] | None:
    """`check` call: versions, CUDA, HF token, uv. None when the worker cannot be run at all."""
    try:
        with anyio.fail_after(90):
            r = await anyio.run_process(_cmd(settings, "check"), stdin=subprocess.DEVNULL, check=False)
    except (OSError, TimeoutError):
        return None
    if r.returncode != 0:
        return None
    for line in reversed(r.stdout.decode(errors="replace").splitlines()):
        try:
            return json.loads(line)
        except json.JSONDecodeError:
            continue
    return None


class WorkerError(Exception):
    def __init__(self, reason: str, message: str = "") -> None:
        super().__init__(message or reason)
        self.reason = reason
        self.message = message


async def _run_worker(settings: Settings, tc: Toolchain, video: str, out_dir: Path, on_progress: Progress | None) -> None:
    """Runs `analyze` into `out_dir` (a .partial directory). Raises WorkerError. Kills the whole process group on cancellation."""
    cmd = _cmd(settings, "analyze", "--video", video, "--out", str(out_dir), "--ffmpeg", tc.require_ffmpeg(), "--chunk-seconds", str(CHUNK_S), "--overlap-seconds", str(OVERLAP_S))
    out_dir.mkdir(parents=True, exist_ok=True)
    proc = await anyio.open_process(cmd, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE, start_new_session=True)
    result: dict[str, Any] = {}
    err_tail = bytearray()

    async def read_err() -> None:
        assert proc.stderr is not None
        async for c in proc.stderr:
            err_tail.extend(c)
            del err_tail[:-2000]

    async def read_out() -> None:
        assert proc.stdout is not None
        buf = b""
        async for c in proc.stdout:
            buf += c
            while b"\n" in buf:
                line, buf = buf.split(b"\n", 1)
                try:
                    ev = json.loads(line)
                except json.JSONDecodeError:
                    continue  # stray output from a library: ignore, never trust it
                if not isinstance(ev, dict):
                    continue
                if ev.get("type") == "progress" and on_progress and ev.get("of"):
                    await on_progress(min(1.0, float(ev.get("chunk", 0)) / float(ev["of"])))
                elif ev.get("type") in ("result", "error"):
                    result.update(ev)

    try:
        async with anyio.create_task_group() as tg:
            tg.start_soon(read_err)
            tg.start_soon(read_out)
            await proc.wait()
    except BaseException:
        _kill_group(proc, signal.SIGTERM)
        with anyio.move_on_after(5, shield=True):
            await proc.wait()
        if proc.returncode is None:
            _kill_group(proc, signal.SIGKILL)
            with anyio.move_on_after(5, shield=True):
                await proc.wait()
        raise
    if result.get("type") == "error":
        raise WorkerError(str(result.get("reason") or "tribe_failed"), redact(str(result.get("message", ""))))
    if proc.returncode != 0 or result.get("type") != "result":
        raise WorkerError("tribe_worker_crashed", redact(err_tail.decode(errors="replace")[-300:]))


def _kill_group(proc: Any, sig: int) -> None:
    try:
        os.killpg(proc.pid, sig)
    except (ProcessLookupError, PermissionError):
        pass


async def _ensure_raw(settings: Settings, tc: Toolchain, video: str, sha: str, version: str, on_progress: Progress | None) -> tuple[np.ndarray, list[float]]:
    key = canonical_hash({"v": SCHEMA_VERSION, "sha": sha, "tribe": version, "chunk": CHUNK_S, "overlap": OVERLAP_S, "tier": "full"})[:16]
    final = settings.cache_dir / "tribe" / key
    if not ((final / "preds.npy").exists() and (final / "times.json").exists()):
        partial = final.with_name(f"{key}.partial")
        shutil.rmtree(partial, ignore_errors=True)
        try:
            await _run_worker(settings, tc, video, partial, on_progress)
            for junk in partial.glob("chunk_*.mp4"):
                junk.unlink(missing_ok=True)
            shutil.rmtree(partial / "model-cache", ignore_errors=True)
            if final.exists():
                shutil.rmtree(final)
            os.replace(partial, final)
        finally:
            shutil.rmtree(partial, ignore_errors=True)  # failure or cancellation: no partial results survive
    preds = np.load(final / "preds.npy")
    times = [float(t) for t in json.loads((final / "times.json").read_text())]
    return preds, times


async def _make_calibration_clip(tc: Toolchain, dest: Path) -> None:
    """10 s of black and silence, then 10 s of busy picture and a tone. The onset is at exactly 10 s."""
    if dest.exists():
        return
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_name(dest.name + ".tmp.mp4")
    try:
        await run_ffmpeg(
            tc,
            ["-f", "lavfi", "-i", "color=c=black:s=640x360:r=15:d=10", "-f", "lavfi", "-i", "testsrc2=s=640x360:r=15:d=10",
             "-f", "lavfi", "-i", "anullsrc=r=16000:cl=mono", "-f", "lavfi", "-i", "sine=f=440:r=16000:d=10",
             "-filter_complex", "[0:v][1:v]concat=n=2:v=1:a=0[v];[2:a]atrim=0:10[a0];[a0][3:a]concat=n=2:v=0:a=1[a]",
             "-map", "[v]", "-map", "[a]", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-f", "mp4", str(tmp)],
            cwd=dest.parent,
        )
        os.replace(tmp, dest)
    except FfmpegFailed as e:
        raise WorkerError("tribe_calibration_clip_failed", " ".join(e.tail[-2:])) from e
    finally:
        tmp.unlink(missing_ok=True)


async def _calibrate(settings: Settings, tc: Toolchain, version: str, lag_s: float, on_progress: Progress | None) -> dict[str, Any]:
    key = canonical_hash({"v": neural.REDUCTION_VERSION, "tribe": version, "lag": lag_s, "chunk": CHUNK_S})[:16]
    path = settings.cache_dir / "tribe" / f"calibration-{key}.json"
    hit = read_json(path)
    if hit:
        return hit
    clip = settings.cache_dir / "tribe" / "calibration.mp4"
    await _make_calibration_clip(tc, clip)
    preds, times = await _ensure_raw(settings, tc, str(clip), sha256_file(clip), version, on_progress)
    res = neural.calibration_error_s(preds, times, lag_s)
    atomic_write_json(path, res)
    return res


def estimate(duration_s: float) -> str:
    minutes = duration_s / 60 * CPU_REALTIME_FACTOR
    return f"Without a CUDA GPU expect at least {CPU_REALTIME_FACTOR}x real time (about {minutes:.0f} minutes for this video), likely much slower, and CPU needs local patches to TRIBE. Ask the user before continuing."


async def run(
    settings: Settings, tc: Toolchain, video: dict[str, Any], interval: float, n: int, opts: dict[str, Any], on_progress: Progress | None
) -> Outcome:
    """Never raises for expected problems: they become `Outcome.reason` so the rest of signal analysis still completes."""
    if not settings.tribe_python:
        return Outcome(reason="tribe_not_installed", detail="Set TRIBE_WORKER_PYTHON to the worker venv's python (see tools/tribe-worker/README.md)")
    if opts.get("tier", "full") != "full":
        return Outcome(reason="tribe_fast_tier_unavailable", detail="Only the full tier is implemented")
    info = await probe(settings)
    if info is None:
        return Outcome(reason="tribe_worker_unreachable", detail="The worker python could not be started")
    if not info.get("tribe_installed"):
        return Outcome(reason="tribe_not_installed", detail="tribev2 is not installed in the worker environment")
    if not info.get("hf_token"):
        return Outcome(reason="tribe_no_hf_token", detail="Set HF_TOKEN for an account approved for meta-llama/Llama-3.2-3B")
    if not info.get("uv"):
        return Outcome(reason="tribe_uv_missing", detail="WhisperX runs through uvx, so uv must be on PATH")
    if not info.get("cuda") and not opts.get("allow_cpu"):
        return Outcome(reason="tribe_needs_confirmation", detail=estimate(float(video["info"]["duration_s"])))

    version = str(info.get("version") or "unknown") + ("+cpu" if not info.get("cuda") else "")
    lag = float(opts.get("lag_seconds", 5.0))
    try:
        cal = await _calibrate(settings, tc, version, lag, None if on_progress is None else _band(on_progress, 0.0, 0.3))
        if not cal.get("ok"):
            return Outcome(reason="tribe_alignment_failed", detail=f"Calibration clip onset was off by {cal.get('onset_error_s')} s with lag_seconds={lag:g}. {cal.get('reason') or 'Try a different tribe_lag_seconds.'}")
        preds, times = await _ensure_raw(settings, tc, video["path"], video["sha256"], version, None if on_progress is None else _band(on_progress, 0.3, 0.95))
    except WorkerError as e:
        return Outcome(reason=e.reason, detail=e.message or None)
    if len(preds) < 3:
        return Outcome(reason="tribe_too_short", detail="TRIBE returned fewer than 3 seconds of predictions")
    tracks = neural.reduce_to_tracks(preds, times, lag, interval, n)
    return Outcome(tracks=tracks, notes=[f"neural_engagement is a {NOTICE}", f"Responses were mapped to stimulus time with lag_seconds={lag:g}; calibration onset error {cal.get('onset_error_s')} s."])


def _band(cb: Progress, lo: float, hi: float) -> Progress:
    async def inner(f: float) -> None:
        await cb(lo + (hi - lo) * max(0.0, min(1.0, f)))

    return inner
