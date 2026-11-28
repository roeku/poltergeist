"""Short tools for the hosted Studio: upload ingest, waveform peaks for the range editor, single frames for the reframe editor."""

from __future__ import annotations

import http.client
import os
import re
import secrets
import subprocess
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any
from urllib.parse import unquote, urlsplit

import anyio
import numpy as np

from mcp_media import housekeeping, ingest
from mcp_media.cache import atomic_write_json, canonical_hash, read_json
from mcp_media.errors import MediaError
from mcp_media.ffmpeg import FfmpegFailed, Toolchain, run_ffmpeg
from mcp_media.models import VideoInfo
from mcp_media.redact import redact
from mcp_media.settings import Settings

MAX_UPLOAD_BYTES = 2 * 1024**3
PEAKS_RATE = 8000
_SAFE_NAME = re.compile(r"[^A-Za-z0-9._-]+")


def _bad(field: str, reason: str, message: str) -> MediaError:
    return MediaError("INVALID_INPUT", message, {"fields": [{"field": field, "reason": reason}]})


def check_upload_url(settings: Settings, url: str) -> tuple[str, str]:
    """Return (url, filename) when the URL is on our Blob host and under this user's uploads prefix."""
    if not settings.blob_host or not settings.user_id:
        raise MediaError("DEPENDENCY_MISSING", "Uploads are not configured on this server", {"reason": "uploads_disabled"})
    parts = urlsplit(url)
    if parts.scheme != "https" or (parts.hostname or "").lower() != settings.blob_host or parts.port not in (None, 443):
        raise _bad("blob_url", "not the Studio's upload storage", "That URL is not a Poltergeist upload")
    if parts.username or parts.password or parts.query or parts.fragment:
        raise _bad("blob_url", "unexpected URL parts", "That URL is not a Poltergeist upload")
    path = unquote(parts.path)
    prefix = f"/uploads/{settings.user_id}/"
    if not path.startswith(prefix) or ".." in path.split("/") or "\x00" in path:
        raise _bad("blob_url", "not one of your uploads", "That upload does not belong to you")
    name = _SAFE_NAME.sub("_", path[len(prefix):].rsplit("/", 1)[-1])[:120].strip("._") or "upload"
    return url, name


DOWNLOAD_ATTEMPTS = 4
def _short(received: int, expected: int | None) -> MediaError:
    tail = f" ({received} of {expected} bytes)" if expected else ""
    return MediaError("FILE_NOT_FOUND", f"The download stopped early{tail}. Try again.", {"reason": "short_download", "received": received, "expected": expected})
def _download_once(url: str, dest: Path, token: str | None, offset: int) -> tuple[int, int | None]:
    """One attempt. Resumes at `offset` with a Range request; when the store ignores Range (200), starts over. Returns (bytes in file, expected total)."""
    headers = {"Authorization": f"Bearer {token}"} if token else {}
    if offset:
        headers["Range"] = f"bytes={offset}-"
    opener = urllib.request.build_opener(urllib.request.HTTPRedirectHandler())
    size = offset
    expected: int | None = None
    with opener.open(urllib.request.Request(url, headers=headers), timeout=60) as resp:  # noqa: S310 - host checked above
        if urlsplit(resp.geturl()).hostname != urlsplit(url).hostname:
            raise MediaError("INVALID_INPUT", "The upload redirected somewhere else", {"fields": [{"field": "blob_url", "reason": "redirected"}]})
        length = int(resp.headers.get("Content-Length") or 0) or None
        if offset and resp.status == 206:
            mode = "ab"
            expected = offset + length if length else None
        else:
            mode, size = "wb", 0  # no resume support (or first attempt): write from the start
            expected = length
        with open(dest, mode) as out:
            while chunk := resp.read(1024 * 1024):
                size += len(chunk)
                if size > MAX_UPLOAD_BYTES:
                    raise MediaError("LIMIT_EXCEEDED", "The upload is larger than 2 GB", {"limit_bytes": MAX_UPLOAD_BYTES})
                out.write(chunk)
    return size, expected
def _download(url: str, dest: Path, token: str | None) -> int:
    """Download to `dest`. A connection that ends early is resumed with HTTP Range (up to DOWNLOAD_ATTEMPTS times) and compared with the size the store announced."""
    dest.write_bytes(b"")
    size, expected = 0, None
    last: Exception | None = None
    for attempt in range(DOWNLOAD_ATTEMPTS):
        if attempt:
            time.sleep(min(2.0, 0.5 * attempt))
        try:
            size, expected = _download_once(url, dest, token, dest.stat().st_size)
            if expected is None or size == expected:
                return size
            last = _short(size, expected)
        except MediaError:
            raise
        except urllib.error.HTTPError as e:
            if e.code == 416 and dest.stat().st_size:  # asked to resume past the end: the file is whole or the offset is stale
                dest.write_bytes(b"")
                continue
            raise MediaError("FILE_NOT_FOUND", "Could not download the upload", {"status": e.code}) from None
        except http.client.IncompleteRead as e:
            last = e
        except (TimeoutError, ConnectionError, urllib.error.URLError, OSError) as e:
            last = e
            if attempt == 0 and not dest.stat().st_size and isinstance(e, urllib.error.URLError):
                raise MediaError("FILE_NOT_FOUND", "Could not reach the upload storage", {"reason": redact(str(e.reason))}) from None
    got = dest.stat().st_size
    if isinstance(last, MediaError):
        raise last
    if got:
        raise _short(got, expected)
    raise MediaError("FILE_NOT_FOUND", "The download from the upload storage was interrupted. Try again.", {"reason": redact(type(last).__name__)})
async def ingest_upload(settings: Settings, tc: Toolchain, registry: Any, blob_url: str) -> VideoInfo:
    url, name = check_upload_url(settings, blob_url)
    folder = settings.data_dir / "uploads"
    folder.mkdir(parents=True, exist_ok=True, mode=0o700)
    await anyio.to_thread.run_sync(housekeeping.make_room, settings, "uploads", 0)
    final = folder / name
    if final.exists():
        final = folder / f"{final.stem}-{secrets.token_hex(3)}{final.suffix}"
    partial = folder / f".{final.name}.partial"
    token = os.environ.get("BLOB_READ_WRITE_TOKEN") or None
    if not token:
        # The store is private: without the token every download is refused with 403.
        raise MediaError("DEPENDENCY_MISSING", "Uploads cannot be read on this server: BLOB_READ_WRITE_TOKEN is not set on the server host", {"reason": "blob_token_missing"})
    try:
        await anyio.to_thread.run_sync(_download, url, partial, token, abandon_on_cancel=True)
        os.replace(partial, final)
    finally:
        partial.unlink(missing_ok=True)
    await anyio.to_thread.run_sync(housekeeping.sweep, settings)  # the new file is protected for ten minutes
    try:
        return ingest.inspect(settings, tc, registry, str(final))
    except MediaError:
        final.unlink(missing_ok=True)  # not a usable video: do not keep it
        raise


async def waveform_peaks(settings: Settings, tc: Toolchain, video: dict[str, Any], samples: int) -> dict[str, Any]:
    """Peak amplitude (0 to 1) per bucket across the whole video, for drawing a waveform without decoding in the browser."""
    duration = float(video["info"]["duration_s"])
    key = canonical_hash({"sha": video["sha256"], "samples": samples, "v": 1})[:16]
    cache = settings.cache_dir / "peaks" / f"{key}.json"
    hit = read_json(cache)
    if hit:
        return {**hit, "cached": True}
    if not video["info"].get("has_audio", True):  # nothing to decode: a flat line
        return {"type": "waveform_peaks", "video_id": video["video_id"], "duration_s": duration, "samples": samples, "peaks": [0.0] * samples, "cached": False}
    cmd = [tc.require_ffmpeg(), "-nostdin", "-hide_banner", "-v", "error", "-i", video["path"], "-vn", "-ac", "1", "-ar", str(PEAKS_RATE), "-f", "s16le", "-"]
    result = await anyio.run_process(cmd, stdin=subprocess.DEVNULL, check=False)
    if result.returncode != 0:
        raise MediaError("ANALYSIS_FAILED", "Could not decode the audio for the waveform", {"stderr": redact(result.stderr.decode(errors="replace")[-400:])})
    pcm = np.frombuffer(result.stdout[: len(result.stdout) // 2 * 2], dtype="<i2")
    if pcm.size == 0:
        peaks = [0.0] * samples
    else:
        edges = np.linspace(0, pcm.size, samples + 1).astype(np.int64)
        absval = np.abs(pcm.astype(np.int32))
        peaks = [round(float(absval[a:b].max()) / 32768.0, 3) if b > a else 0.0 for a, b in zip(edges[:-1], edges[1:], strict=True)]
    rec = {"type": "waveform_peaks", "video_id": video["video_id"], "duration_s": duration, "samples": samples, "peaks": peaks}
    atomic_write_json(cache, rec)
    return {**rec, "cached": False}


async def extract_frame(settings: Settings, tc: Toolchain, video: dict[str, Any], t_s: float, width: int) -> dict[str, Any]:
    """One JPEG frame at t_s, written under the output folder so the Studio can serve it like a clip."""
    duration = float(video["info"]["duration_s"])
    if t_s > duration:
        raise _bad("t_s", "after the end of the video", "That time is after the end of the video")
    frame_id = canonical_hash({"sha": video["sha256"], "t": round(t_s, 3), "w": width})[:16]
    out_dir = settings.output_dir / "frames"
    out_dir.mkdir(parents=True, exist_ok=True)
    out = out_dir / f"{frame_id}.jpg"
    if not out.exists():
        tmp = out_dir / f".{frame_id}.tmp.jpg"
        try:
            await run_ffmpeg(tc, ["-ss", f"{t_s:.3f}", "-i", video["path"], "-frames:v", "1", "-vf", f"scale={width}:-2", "-q:v", "3", str(tmp)], cwd=out_dir)
            os.replace(tmp, out)
        except FfmpegFailed as e:
            raise MediaError("ANALYSIS_FAILED", "Could not extract that frame", {"stderr": e.tail[-5:]}) from None
        finally:
            tmp.unlink(missing_ok=True)
    src_w, src_h = int(video["info"]["width"]), int(video["info"]["height"])
    return {
        "type": "frame",
        "frame_id": frame_id,
        "video_id": video["video_id"],
        "t_s": round(t_s, 3),
        "path": f"frames/{out.name}",
        "width": width,
        "height": round(width * src_h / src_w / 2) * 2 if src_w else width,
        "source_width": src_w,
        "source_height": src_h,
    }
