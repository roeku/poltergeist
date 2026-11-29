from __future__ import annotations

import os
import re
from pathlib import Path

from mcp_media.errors import MediaError
from mcp_media.redact import display_path
from mcp_media.settings import Settings

_ID_RE = re.compile(r"^[a-z]{2}_[0-9a-f]{16}$")
_VIDEO_ID_RE = re.compile(r"^[0-9a-f]{16}$")


def _roots_hint(settings: Settings) -> list[str]:
    return [display_path(r) for r in settings.allowed_roots]


VIDEO_EXTS = {".mp4", ".mov", ".mkv", ".webm", ".avi", ".m4v", ".mpg", ".mpeg", ".mts", ".m2ts"}
# Tracks and a still picture for long-form videos (render_lofi) come in through the same folders.
AUDIO_EXTS = {".mp3", ".wav", ".m4a", ".flac", ".ogg", ".aac"}
IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".webp"}
MEDIA_EXTS = VIDEO_EXTS | AUDIO_EXTS | IMAGE_EXTS


def _inside(p: Path, settings: Settings) -> bool:
    return any(p.is_relative_to(root) for root in settings.allowed_roots)


def _folder_error(folder: Path) -> MediaError:
    """The user gave a folder. List the videos in it (names only) so the next call can name one."""
    try:
        names = sorted(c.name for c in folder.iterdir() if c.is_file() and c.suffix.lower() in VIDEO_EXTS)[:20]
    except OSError:
        names = []
    return MediaError(
        "FILE_NOT_FOUND",
        "That path is a folder, not a video file. Pass the full path of one of the videos in it." if names else "That path is a folder, and it holds no video files I recognise.",
        {"path": display_path(folder), "is_folder": True, "video_files": names},
    )


def resolve_source(raw: str, settings: Settings) -> Path:
    """Resolve a user-supplied video path and require it to be a readable file inside an allowed root.

    Absolute paths and `~/...` are used as given. A relative path such as `fixtures/sample.mp4` is looked up under each allowed folder
    and then the working directory, and the first match inside an allowed folder wins. Containment is always checked on the resolved path,
    and before existence, so the error never reveals whether a file outside the allowed folders exists.
    """
    if "\x00" in raw:
        raise MediaError("INVALID_INPUT", "Invalid path", {"fields": [{"field": "path", "reason": "contains a null byte"}]})
    p = Path(raw).expanduser()
    if not p.is_absolute():
        for base in [*settings.allowed_roots, Path.cwd()]:
            cand = (base / p).resolve(strict=False)
            if _inside(cand, settings):
                if cand.is_dir():
                    raise _folder_error(cand)
                if cand.is_file() and os.access(cand, os.R_OK):
                    return cand
        raise MediaError(
            "FILE_NOT_FOUND",
            "I could not find that file in the folders Poltergeist may read. Give the full path, or put the video in one of them.",
            {"path": raw, "allowed_roots": _roots_hint(settings)},
        )
    resolved = p.resolve(strict=False)  # follows symlinks and collapses ..
    if not _inside(resolved, settings):
        raise MediaError(
            "INVALID_INPUT",
            "That path is outside the folders Poltergeist may read. Move the video into one of them or add its folder to POLTERGEIST_ALLOWED_ROOTS.",
            {"fields": [{"field": "path", "reason": "outside allowed folders"}], "allowed_roots": _roots_hint(settings)},
        )
    if resolved.is_dir():
        raise _folder_error(resolved)
    if not resolved.is_file() or not os.access(resolved, os.R_OK):
        raise MediaError("FILE_NOT_FOUND", "The file does not exist or is not readable", {"path": display_path(resolved)})
    return resolved


def ensure_inside(path: Path, root: Path) -> Path:
    """Resolve `path` and require it to be inside `root` (used for outputs and cache files)."""
    r = path.resolve(strict=False)
    if not r.is_relative_to(root.resolve(strict=False)):
        raise MediaError("INTERNAL_ERROR", "Refusing to touch a path outside its directory")
    return r


def valid_cache_id(value: str, prefix: str) -> str:
    if not _ID_RE.match(value) or not value.startswith(prefix + "_"):
        raise MediaError("INVALID_INPUT", f"Invalid {prefix} id", {"fields": [{"field": f"{prefix}_id", "reason": "malformed id"}]})
    return value


def valid_video_id(value: str) -> str:
    if not _VIDEO_ID_RE.match(value):
        raise MediaError("INVALID_INPUT", "Invalid video id", {"fields": [{"field": "video_id", "reason": "must be 16 hex characters"}]})
    return value
