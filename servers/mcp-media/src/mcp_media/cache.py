from __future__ import annotations

import hashlib
import json
import os
import threading
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import Any

from mcp_media.errors import MediaError
from mcp_media.paths import valid_video_id
from mcp_media.settings import Settings

SCHEMA_VERSION = 1
_locks: dict[str, threading.Lock] = {}
_locks_guard = threading.Lock()


def sha256_file(path: Path) -> str:
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def canonical_hash(obj: Any) -> str:
    return hashlib.sha256(json.dumps(obj, sort_keys=True, separators=(",", ":"), default=str).encode()).hexdigest()


def atomic_write_bytes(path: Path, data: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f"{path.name}.tmp-{os.getpid()}-{threading.get_ident()}")
    try:
        tmp.write_bytes(data)
        os.replace(tmp, path)
    finally:
        tmp.unlink(missing_ok=True)


def atomic_write_json(path: Path, obj: Any) -> None:
    atomic_write_bytes(path, json.dumps(obj, separators=(",", ":")).encode())


def read_json(path: Path) -> Any | None:
    try:
        return json.loads(path.read_text())
    except (FileNotFoundError, json.JSONDecodeError):
        return None


@contextmanager
def key_lock(key: str) -> Iterator[None]:
    """One run per cache key: identical concurrent requests wait for the first one and then hit the cache."""
    with _locks_guard:
        lock = _locks.setdefault(key, threading.Lock())
    with lock:
        yield


class VideoRegistry:
    """Maps video_id (first 16 hex of the SHA-256) to the resolved source path, so later tools never take a path."""

    def __init__(self, settings: Settings) -> None:
        self.dir = settings.cache_dir / "videos"
        self.settings = settings

    def _file(self, video_id: str) -> Path:
        return self.dir / f"{video_id}.json"

    def hash_with_memo(self, path: Path) -> str:
        st = path.stat()
        memo = self.dir / "memo.json"
        index: dict[str, Any] = read_json(memo) or {}
        key = str(path)
        hit = index.get(key)
        if hit and hit["size"] == st.st_size and hit["mtime_ns"] == st.st_mtime_ns:
            return hit["sha256"]
        digest = sha256_file(path)
        index[key] = {"size": st.st_size, "mtime_ns": st.st_mtime_ns, "sha256": digest}
        atomic_write_json(memo, index)
        return digest

    def register(self, path: Path, info: dict[str, Any]) -> dict[str, Any]:
        st = path.stat()
        sha = self.hash_with_memo(path)
        rec = {"video_id": sha[:16], "sha256": sha, "path": str(path), "size": st.st_size, "mtime_ns": st.st_mtime_ns, "info": info}
        atomic_write_json(self._file(rec["video_id"]), rec)
        return rec

    def get(self, video_id: str) -> dict[str, Any]:
        """Return the record, re-checking that the file is still there, unchanged, and inside an allowed root."""
        valid_video_id(video_id)
        rec = read_json(self._file(video_id))
        if not rec:
            raise MediaError("NOT_FOUND", "Unknown video id. Call inspect_video with the file path first.", {"video_id": video_id})
        p = Path(rec["path"])
        try:
            st = p.stat()
        except FileNotFoundError:
            raise MediaError("FILE_NOT_FOUND", "The source video is no longer there", {"video_id": video_id}) from None
        if not any(p.resolve(strict=False).is_relative_to(r) for r in self.settings.allowed_roots):
            raise MediaError("INVALID_INPUT", "The source video is no longer inside an allowed folder", {"video_id": video_id})
        if st.st_size != rec["size"] or st.st_mtime_ns != rec["mtime_ns"]:
            raise MediaError("FILE_NOT_FOUND", "The source video changed since it was inspected. Call inspect_video again.", {"video_id": video_id})
        return rec
