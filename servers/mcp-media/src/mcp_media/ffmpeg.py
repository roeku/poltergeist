from __future__ import annotations

import json
import re
import shutil
import subprocess
import threading
from collections import deque
from collections.abc import AsyncIterator, Awaitable, Callable
from functools import cached_property
from pathlib import Path
from typing import Any

import anyio
from anyio.streams.buffered import BufferedByteReceiveStream

from mcp_media.errors import MediaError
from mcp_media.redact import display_path, redact
from mcp_media.settings import Settings

# Keg-only Homebrew builds that include libass. The default `brew install ffmpeg` does not.
_FULL_BUILDS = ("/opt/homebrew/opt/ffmpeg-full/bin", "/usr/local/opt/ffmpeg-full/bin")
_FIX = "Install a build with libass (macOS: `brew install ffmpeg-full`) and set FFMPEG_BIN to its ffmpeg."


def _run(cmd: list[str], timeout: float = 30) -> subprocess.CompletedProcess[str]:
    return subprocess.run(cmd, capture_output=True, text=True, timeout=timeout, stdin=subprocess.DEVNULL, check=False)


def _filters(ffmpeg: str) -> set[str]:
    out = _run([ffmpeg, "-hide_banner", "-filters"]).stdout
    names: set[str] = set()
    for line in out.splitlines():
        parts = line.split()
        if len(parts) >= 3 and re.fullmatch(r"[TSC.]{2,3}", parts[0]):
            names.add(parts[1])
    return names


class Toolchain:
    """Locates ffmpeg and ffprobe and knows whether the ffmpeg build can burn subtitles."""

    def __init__(self, settings: Settings) -> None:
        self.settings = settings

    def _candidates(self) -> list[str]:
        s = self.settings
        if s.ffmpeg_bin:
            return [s.ffmpeg_bin]
        found = [shutil.which("ffmpeg")] + [str(Path(d) / "ffmpeg") for d in _FULL_BUILDS]
        return [c for c in found if c and Path(c).exists()]

    @cached_property
    def ffmpeg(self) -> str | None:
        cands = self._candidates()
        usable: list[str] = []
        for c in cands:
            try:
                if _run([c, "-version"], 10).returncode == 0:
                    usable.append(c)
            except (OSError, subprocess.SubprocessError):
                continue
        if self.settings.ffmpeg_bin:
            return usable[0] if usable else None
        # Prefer a build with libass so captions work without extra setup.
        for c in usable:
            if {"ass", "subtitles"} <= _filters(c):
                return c
        return usable[0] if usable else None

    @cached_property
    def ffprobe(self) -> str | None:
        if self.settings.ffprobe_bin:
            return self.settings.ffprobe_bin if shutil.which(self.settings.ffprobe_bin) or Path(self.settings.ffprobe_bin).exists() else None
        if self.ffmpeg:
            sibling = Path(self.ffmpeg).with_name("ffprobe")
            if sibling.exists():
                return str(sibling)
        return shutil.which("ffprobe")

    @cached_property
    def filter_names(self) -> set[str]:
        return _filters(self.ffmpeg) if self.ffmpeg else set()

    @cached_property
    def has_libass(self) -> bool:
        return {"ass", "subtitles"} <= self.filter_names

    @cached_property
    def version(self) -> str | None:
        if not self.ffmpeg:
            return None
        first = _run([self.ffmpeg, "-version"], 10).stdout.splitlines()
        m = re.match(r"ffmpeg version (\S+)", first[0]) if first else None
        return m.group(1) if m else None

    def require_ffmpeg(self) -> str:
        if not self.ffmpeg:
            raise MediaError("DEPENDENCY_MISSING", "ffmpeg was not found", {"missing": "ffmpeg", "hint": "Install ffmpeg or set FFMPEG_BIN. " + _FIX})
        return self.ffmpeg

    def require_ffprobe(self) -> str:
        if not self.ffprobe:
            raise MediaError("DEPENDENCY_MISSING", "ffprobe was not found", {"missing": "ffprobe", "hint": "Install ffmpeg (ffprobe ships with it) or set FFPROBE_BIN."})
        return self.ffprobe

    def require_libass(self) -> str:
        ff = self.require_ffmpeg()
        if not self.has_libass:
            raise MediaError(
                "DEPENDENCY_MISSING",
                "This ffmpeg build cannot burn captions (it was built without libass)",
                {"missing": "libass (subtitles filter)", "ffmpeg": display_path(ff), "hint": _FIX},
            )
        return ff


def probe(tc: Toolchain, path: Path) -> dict[str, Any]:
    """ffprobe JSON for a file. Raises UNSUPPORTED_MEDIA when it cannot be decoded."""
    cmd = [tc.require_ffprobe(), "-v", "error", "-show_entries",
           "format=duration,size:stream=index,codec_type,codec_name,width,height,r_frame_rate,avg_frame_rate,duration",
           "-of", "json", str(path)]
    try:
        r = _run(cmd, 60)
    except subprocess.TimeoutExpired:
        raise MediaError("UNSUPPORTED_MEDIA", "ffprobe timed out reading this file") from None
    if r.returncode != 0:
        if "moov atom not found" in r.stderr:
            raise MediaError(
                "UNSUPPORTED_MEDIA",
                "This file has no index (a 'moov atom'), so it cannot be read. This usually means the recording was never finished or the upload was cut short. "
                "Check that the recording plays to the end on your computer (open it in QuickTime or VLC and skip to the last seconds), then export or re-save it and upload it again.",
                {"reason": "moov_atom_missing", "hint": "unfinished_recording_or_truncated_upload"},
            )
        raise MediaError("UNSUPPORTED_MEDIA", "This file could not be read as a video", {"reason": redact(r.stderr.strip()[-300:])})
    try:
        return json.loads(r.stdout)
    except json.JSONDecodeError:
        raise MediaError("UNSUPPORTED_MEDIA", "ffprobe returned unreadable output") from None


def parse_fraction(s: str | None) -> float | None:
    if not s or "/" not in s:
        return None
    n, _, d = s.partition("/")
    try:
        return float(n) / float(d) if float(d) else None
    except ValueError:
        return None


class FfmpegFailed(Exception):
    def __init__(self, returncode: int, tail: list[str]) -> None:
        super().__init__(f"ffmpeg exited with {returncode}")
        self.returncode = returncode
        self.tail = tail


def run_ffmpeg_piped(
    ffmpeg: str,
    args: list[str],
    *,
    frames: Any,
    frame_bytes: Callable[[Any], bytes],
    cwd: Path,
    on_progress: Callable[[float], None] | None = None,
    total_frames: int | None = None,
    loglevel: str = "error",
) -> None:
    """Blocking: runs ffmpeg with raw frames written to its stdin as they are produced, instead of pre-encoding them to
    files first. Call this from a worker thread (`run_in_thread`), never from the event loop: writing to a pipe blocks
    when ffmpeg is still encoding the previous frames, which is the point (it paces the frame generator to ffmpeg's speed
    instead of buffering the whole clip in memory). `frames` is an iterable (e.g. a generator); `frame_bytes` turns one
    frame into the raw bytes ffmpeg's `-f rawvideo` input expects, in the pixel format the caller put in `args`.

    `on_progress` is called with 0..1 as frames are written (by count, not by ffmpeg's own `-progress`, since stdin
    pacing means "frames written" already reflects real progress closely enough for a job's percentage)."""
    cmd = [ffmpeg, "-nostdin", "-hide_banner", "-v", loglevel, "-y", *args]
    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, cwd=cwd)
    tail: deque[str] = deque(maxlen=20)

    def drain_stderr() -> None:
        assert proc.stderr is not None
        for raw in proc.stderr:
            line = raw.decode(errors="replace").rstrip("\r\n")
            if line.strip():
                tail.append(redact(line))

    err_thread = threading.Thread(target=drain_stderr, daemon=True)
    err_thread.start()
    written = 0
    try:
        assert proc.stdin is not None
        for frame in frames:
            if proc.poll() is not None:
                break  # ffmpeg exited early (e.g. a bad arg); stop feeding it and report the real error below
            try:
                proc.stdin.write(frame_bytes(frame))
            except BrokenPipeError:
                break
            written += 1
            if on_progress and total_frames:
                on_progress(min(1.0, written / total_frames))
        proc.stdin.close()
        proc.wait(timeout=120)
    except BaseException:
        if proc.poll() is None:
            proc.kill()
        proc.wait(timeout=5)
        raise
    finally:
        err_thread.join(timeout=5)
    if proc.returncode != 0:
        raise FfmpegFailed(proc.returncode or -1, list(tail))


async def _lines(stream: anyio.abc.ByteReceiveStream) -> AsyncIterator[str]:
    buf = BufferedByteReceiveStream(stream)
    while True:
        try:
            raw = await buf.receive_until(b"\n", 65536)
        except (anyio.EndOfStream, anyio.IncompleteRead):
            return
        yield raw.decode(errors="replace").rstrip("\r")


async def run_ffmpeg(
    tc: Toolchain,
    args: list[str],
    *,
    cwd: Path,
    duration_s: float | None = None,
    on_progress: Callable[[float], Awaitable[None]] | None = None,
    loglevel: str = "error",
    on_stderr: Callable[[str], None] | None = None,
) -> None:
    """Run ffmpeg without a shell. Reports fraction complete from `-progress`, keeps the last 20 stderr lines,
    and kills the process if the surrounding task is cancelled."""
    cmd = [tc.require_ffmpeg(), "-nostdin", "-hide_banner", "-v", loglevel, "-y", "-progress", "pipe:1", "-nostats", *args]
    proc = await anyio.open_process(cmd, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE, cwd=cwd)
    tail: deque[str] = deque(maxlen=20)

    async def drain_err() -> None:
        assert proc.stderr is not None
        async for line in _lines(proc.stderr):
            if line.strip():
                tail.append(redact(line))
                if on_stderr:
                    on_stderr(line)

    async def read_progress() -> None:
        assert proc.stdout is not None
        async for line in _lines(proc.stdout):
            key, _, val = line.partition("=")
            if key == "out_time_us" and on_progress and duration_s and val.strip().lstrip("-").isdigit():
                await on_progress(max(0.0, min(1.0, int(val) / 1e6 / duration_s)))

    try:
        async with anyio.create_task_group() as tg:
            tg.start_soon(drain_err)
            tg.start_soon(read_progress)
            await proc.wait()
    except BaseException:
        if proc.returncode is None:
            proc.kill()
        with anyio.move_on_after(5, shield=True):
            await proc.wait()
        raise
    if proc.returncode != 0:
        raise FfmpegFailed(proc.returncode or -1, list(tail))
