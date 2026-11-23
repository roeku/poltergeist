from __future__ import annotations

import math
import subprocess
from collections.abc import Awaitable, Callable
from pathlib import Path

import anyio
import numpy as np

from mcp_media.errors import MediaError
from mcp_media.ffmpeg import Toolchain
from mcp_media.redact import redact

SAMPLE_RATE = 16000
FLOOR_DB = -90.0


async def loudness_track(
    tc: Toolchain,
    path: Path,
    interval: float,
    n: int,
    on_progress: Callable[[float], Awaitable[None]] | None = None,
) -> list[float]:
    """RMS level in dBFS per interval, from 16 kHz mono PCM piped out of ffmpeg and reduced incrementally."""
    per_bin = int(SAMPLE_RATE * interval) * 2  # bytes of s16le
    cmd = [tc.require_ffmpeg(), "-nostdin", "-hide_banner", "-v", "error", "-i", str(path), "-vn", "-ac", "1", "-ar", str(SAMPLE_RATE), "-f", "s16le", "-"]
    proc = await anyio.open_process(cmd, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    out: list[float] = []
    buf = bytearray()
    err = bytearray()

    def flush(final: bool) -> None:
        while len(buf) >= per_bin or (final and len(buf) >= SAMPLE_RATE // 4 * 2):
            chunk = bytes(buf[:per_bin])
            del buf[:per_bin]
            x = np.frombuffer(chunk[: len(chunk) // 2 * 2], dtype="<i2").astype(np.float64) / 32768.0
            rms = math.sqrt(float(np.mean(x * x))) if x.size else 0.0
            out.append(round(max(FLOOR_DB, 20 * math.log10(rms)) if rms > 1e-9 else FLOOR_DB, 2))

    async def read_err() -> None:
        assert proc.stderr is not None
        async for c in proc.stderr:
            if len(err) < 4000:
                err.extend(c)

    try:
        async with anyio.create_task_group() as tg:
            tg.start_soon(read_err)
            assert proc.stdout is not None
            async for chunk in proc.stdout:
                buf.extend(chunk)
                flush(False)
                if on_progress and n:
                    await on_progress(min(len(out) / n, 1.0))
            await proc.wait()
    except BaseException:
        if proc.returncode is None:
            proc.kill()
        with anyio.move_on_after(5, shield=True):
            await proc.wait()
        raise
    flush(True)
    if proc.returncode != 0:
        raise MediaError("ANALYSIS_FAILED", "Could not decode the audio for loudness analysis", {"signal": "loudness", "stderr": redact(err.decode(errors="replace")[-400:])})
    out = out[:n] + [FLOOR_DB] * max(0, n - len(out))
    return out
