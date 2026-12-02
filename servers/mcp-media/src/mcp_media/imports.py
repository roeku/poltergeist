"""The workspace's imports folder: files the owner puts there with their own tools (Finder, scp, AirDrop, a downloader they run themselves).

Poltergeist only reads from it. It never fetches anything from the internet to fill it, and every name is checked after symlinks are resolved,
so a link inside the folder cannot lead to a file outside it.
"""
from __future__ import annotations

import os
import re
import time
from pathlib import Path
from typing import Any

from mcp_media import ingest
from mcp_media.errors import MediaError
from mcp_media.models import VideoInfo
from mcp_media.paths import MEDIA_EXTS
from mcp_media.redact import display_path
from mcp_media.settings import Settings

SETTLE_S = 15.0  # a file changed in the last seconds is probably still being copied
MAX_DEPTH = 2  # imports/, imports/folder/
MAX_LISTED = 200
_PARTIAL_SUFFIXES = (".part", ".crdownload", ".download", ".tmp", ".partial", ".aria2")
def _bad(reason: str, message: str, **details: Any) -> MediaError:
    return MediaError("INVALID_INPUT", message, {"fields": [{"field": "name", "reason": reason}], **details})
def _is_candidate(p: Path) -> bool:
    n = p.name
    return not n.startswith(".") and p.suffix.lower() in MEDIA_EXTS and not n.lower().endswith(_PARTIAL_SUFFIXES)
def _root(settings: Settings) -> Path:
    root = settings.imports_dir
    root.mkdir(parents=True, exist_ok=True, mode=0o700)
    return root.resolve()
def _contained(path: Path, root: Path) -> Path | None:
    """The real path when it is a regular file inside `root` once symlinks are resolved, else None."""
    try:
        real = path.resolve(strict=True)
    except (OSError, RuntimeError):
        return None
    return real if real.is_relative_to(root) and real.is_file() else None
def list_imports(settings: Settings, now: float | None = None) -> dict[str, Any]:
    root = _root(settings)
    t = time.time() if now is None else now
    files: list[dict[str, Any]] = []
    skipped = 0
    stack = [(root, 0)]
    while stack and len(files) < MAX_LISTED:
        folder, depth = stack.pop()
        try:
            entries = sorted(folder.iterdir(), key=lambda p: p.name.lower())
        except OSError:
            continue
        for p in entries:
            if p.name.startswith("."):
                continue
            if p.is_dir() and not p.is_symlink():
                if depth + 1 < MAX_DEPTH:
                    stack.append((p, depth + 1))
                continue
            if not _is_candidate(p):
                continue
            real = _contained(p, root)
            if real is None:
                skipped += 1  # a link that leaves the folder, or a broken one
                continue
            st = real.stat()
            status = "too_large" if st.st_size > settings.import_max_bytes else "still_copying" if t - st.st_mtime < SETTLE_S else "ready"
            files.append({"name": p.relative_to(root).as_posix(), "size_bytes": st.st_size, "modified": int(st.st_mtime), "status": status})
    files.sort(key=lambda f: f["modified"], reverse=True)
    return {"type": "import_list", "folder": display_path(root), "files": files[:MAX_LISTED], "skipped_links": skipped, "max_bytes": settings.import_max_bytes}
def import_file(settings: Settings, tc: Any, registry: Any, name: str, now: float | None = None) -> VideoInfo:
    if "\x00" in name or name.startswith(("/", "~")) or "\\" in name or ".." in Path(name).parts:
        raise _bad("must be a name from list_imports", "Pass a file name exactly as list_imports shows it")
    root = _root(settings)
    candidate = root / name
    if not _is_candidate(candidate):
        raise _bad("not a video file name", "That is not a video file this server reads (mp4, mov, mkv, webm, avi, m4v, mpg, mts)")
    real = _contained(candidate, root)
    if real is None:
        listing = [f["name"] for f in list_imports(settings, now)["files"]][:20]
        raise MediaError("FILE_NOT_FOUND", "There is no such file in the imports folder. Call list_imports to see what is there.", {"name": name, "folder": display_path(root), "available": listing})
    st = real.stat()
    if st.st_size > settings.import_max_bytes:
        raise MediaError("LIMIT_EXCEEDED", f"That file is {st.st_size / 1024**3:.1f} GB, over the {settings.import_max_bytes / 1024**3:.0f} GB import limit", {"size_bytes": st.st_size, "limit_bytes": settings.import_max_bytes})
    if (time.time() if now is None else now) - st.st_mtime < SETTLE_S:
        raise MediaError("FILE_NOT_FOUND", "That file changed a few seconds ago, so it may still be copying. Wait for the copy to finish and try again.", {"name": name, "reason": "still_copying"})
    if not os.access(real, os.R_OK):
        raise MediaError("FILE_NOT_FOUND", "That file is not readable by the server", {"name": name})
    return ingest.inspect(settings, tc, registry, str(real))

EXPLAINER_ID_RE = re.compile(r"^explainer_[0-9a-f]{16}$")
def adopt_render(settings: Settings, tc: Any, registry: Any, explainer_id: str, title: str | None = None) -> VideoInfo:
    """Make a video the render worker wrote into this workspace's clips folder a source, like an upload, so it can be transcribed and cut into clips."""
    if not EXPLAINER_ID_RE.match(explainer_id):
        raise _bad("must look like explainer_<16 hex>", "That is not an explainer id")
    root = settings.output_dir.resolve()
    path = (root / f"{explainer_id}.mp4").resolve(strict=False)
    if path.parent != root or not path.is_file():
        raise MediaError("FILE_NOT_FOUND", "That explainer is not in this workspace's clips folder. Render it again.", {"explainer_id": explainer_id})
    info = ingest.describe(tc, path)
    clean = " ".join((title or "").split())[:100].strip()
    if clean:
        info["filename"] = f"{clean}.mp4"  # what the library shows
    rec = registry.register(path, info)
    return VideoInfo(video_id=rec["video_id"], sha256=rec["sha256"], filename=str(info.get("filename") or path.name), size_bytes=rec["size"], **{k: v for k, v in info.items() if k != "filename"})
