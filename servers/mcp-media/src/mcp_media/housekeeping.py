"""Disk caps per workspace on the server host, with cleanup of old files (task 35.4).

Three areas, each with its own cap (0 = no cap):
- uploads: videos people uploaded. Removed when older than the age limit, then oldest first when over the cap.
  An upload that is the source of a clip a draft still needs is never removed.
- clips: rendered clips with their caption and metadata files. A clip is kept while any draft that is not published
  references it, and for a few days after the draft was published. Everything else goes oldest first when over the cap.
- cache: transcripts, signal analyses, frames. They can be made again, so they go when old or over the cap.

The owner's imports/ folder is never touched. Files changed in the last 10 minutes are never touched (they may be in use).
Cleanup is called before an upload or render needs room, once at start, and every 6 hours while the server runs.
"""
from __future__ import annotations

import contextlib
import logging
import os
import sqlite3
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from mcp_media.cache import read_json
from mcp_media.errors import MediaError
from mcp_media.settings import Settings

log = logging.getLogger("mcp_media.housekeeping")

BUSY_S = 600.0  # a file changed in the last ten minutes may still be written or read
DAY_S = 86400.0
SWEEP_EVERY_S = 6 * 3600.0


@dataclass
class AreaReport:
    area: str
    used_bytes: int = 0
    cap_bytes: int = 0
    removed_files: int = 0
    removed_bytes: int = 0
    kept_protected_bytes: int = 0
    removed: list[str] = field(default_factory=list)

    def public(self) -> dict[str, Any]:
        return {
            "area": self.area,
            "used_bytes": self.used_bytes,
            "cap_bytes": self.cap_bytes,
            "removed_files": self.removed_files,
            "removed_bytes": self.removed_bytes,
            "protected_bytes": self.kept_protected_bytes,
        }


def _walk(folder: Path) -> list[tuple[Path, int, float]]:
    """Regular files under `folder` with size and mtime. Symlinks are ignored: they are never followed or deleted."""
    out: list[tuple[Path, int, float]] = []
    if not folder.is_dir():
        return out
    stack = [folder]
    while stack:
        d = stack.pop()
        try:
            entries = list(os.scandir(d))
        except OSError:
            continue
        for e in entries:
            try:
                if e.is_symlink():
                    continue
                if e.is_dir(follow_symlinks=False):
                    stack.append(Path(e.path))
                elif e.is_file(follow_symlinks=False):
                    st = e.stat(follow_symlinks=False)
                    out.append((Path(e.path), st.st_size, st.st_mtime))
            except OSError:
                continue
    return out


def folder_size(folder: Path) -> int:
    return sum(size for _, size, _ in _walk(folder))


def _draft_clip_stems(settings: Settings, now: float) -> set[str]:
    """Names (without extension) of the clips a draft still needs, read from the workspace's social database, read-only."""
    db = settings.data_dir / "social.db"
    if not db.is_file():
        return set()
    keep_after_ms = (now - settings.keep_published_days * DAY_S) * 1000
    stems: set[str] = set()
    con = None
    try:
        con = sqlite3.connect(f"file:{db}?mode=ro", uri=True, timeout=5)
        for clip_path, state, updated_at in con.execute("SELECT clip_path, state, updated_at FROM drafts"):
            if state != "PUBLISHED" or (updated_at or 0) >= keep_after_ms:
                stems.add(Path(str(clip_path)).stem)
    except sqlite3.Error:
        # If the draft list cannot be read, nothing may be deleted from clips: say so to the caller.
        raise MediaError("INTERNAL_ERROR", "Could not read the drafts to see which clips are still needed, so no clips were removed") from None
    finally:
        if con is not None:
            con.close()
    return stems


def _source_paths(settings: Settings, clip_dir: Path, protected_stems: set[str]) -> set[Path]:
    """Uploads that the protected clips were cut from (their metadata names the video ids)."""
    paths: set[Path] = set()
    videos = settings.cache_dir / "videos"
    for stem in protected_stems:
        meta = read_json(clip_dir / f"{stem}.json")
        if not isinstance(meta, dict):
            continue
        for key in ("video_id", "second_video_id"):
            vid = meta.get(key)
            if isinstance(vid, str):
                rec = read_json(videos / f"{vid}.json")
                if isinstance(rec, dict) and isinstance(rec.get("path"), str):
                    with contextlib.suppress(OSError):
                        paths.add(Path(rec["path"]).resolve())
    return paths


def _remove(path: Path, report: AreaReport, size: int, dry_run: bool) -> None:
    if not dry_run:
        try:
            path.unlink()
        except FileNotFoundError:
            return
        except OSError as e:
            log.warning("could not remove a file: %s", type(e).__name__)
            return
    report.removed_files += 1
    report.removed_bytes += size
    report.removed.append(path.name)


def _sweep_area(
    area: str,
    files: list[tuple[Path, int, float]],
    cap: int,
    max_age_s: float | None,
    is_protected: Any,
    now: float,
    dry_run: bool,
    need: int = 0,
) -> AreaReport:
    r = AreaReport(area=area, cap_bytes=cap)
    r.used_bytes = sum(s for _, s, _ in files)
    candidates = sorted(((p, s, m) for p, s, m in files if now - m >= BUSY_S), key=lambda f: f[2])
    r.kept_protected_bytes = sum(s for p, s, _ in files if is_protected(p))
    used = r.used_bytes
    # 1. Old files, whatever the cap is.
    if max_age_s:
        for p, s, m in candidates:
            if now - m > max_age_s and not is_protected(p):
                _remove(p, r, s, dry_run)
                used -= s
    # 2. Oldest first until the cap (and the room asked for) fits.
    if cap:
        for p, s, _m in candidates:
            if used + need <= cap:
                break
            if p.name in r.removed or is_protected(p):
                continue
            _remove(p, r, s, dry_run)
            used -= s
    r.used_bytes = max(0, used)
    return r


def sweep(settings: Settings, *, dry_run: bool = False, need_uploads: int = 0, need_clips: int = 0, now: float | None = None) -> dict[str, Any]:
    """Applies the caps to one workspace. `need_*` asks for that many free bytes under the cap."""
    t = time.time() if now is None else now
    areas: list[AreaReport] = []

    clip_dir = settings.output_dir
    clip_files = _walk(clip_dir)
    clips_error: str | None = None
    try:
        stems = _draft_clip_stems(settings, t)
    except MediaError as e:
        stems, clips_error = set(), e.message
    if clips_error:
        # Without the draft list, protect every clip.
        areas.append(_sweep_area("clips", clip_files, settings.clips_cap_bytes, None, lambda p: True, t, dry_run))
    else:
        areas.append(_sweep_area("clips", clip_files, settings.clips_cap_bytes, None, lambda p: p.stem in stems or p.stem.split(".")[0] in stems, t, dry_run, need_clips))

    upload_dir = settings.data_dir / "uploads"
    keep_sources = _source_paths(settings, clip_dir, stems) if not clips_error else set()
    max_age = settings.uploads_max_age_days * DAY_S or None
    areas.append(_sweep_area("uploads", _walk(upload_dir), settings.uploads_cap_bytes, max_age, lambda p: p.resolve() in keep_sources or clips_error is not None, t, dry_run, need_uploads))

    cache_age = settings.cache_max_age_days * DAY_S or None
    # Small index files the registry needs to find uploads stay; they weigh next to nothing.
    areas.append(_sweep_area("cache", _walk(settings.cache_dir), settings.cache_cap_bytes, cache_age, lambda p: p.parent.name == "videos" or p.name == "memo.json", t, dry_run))
    return {"type": "storage_status", "dry_run": dry_run, "areas": [a.public() for a in areas], "clips_note": clips_error}


def status(settings: Settings) -> dict[str, Any]:
    """Usage against the caps, without removing anything."""
    t = time.time()
    r = sweep(settings, dry_run=True, now=t)
    for a in r["areas"]:
        a["would_remove_files"] = a.pop("removed_files")
        a["would_remove_bytes"] = a.pop("removed_bytes")
    # In a dry run `used_bytes` is what would remain; report what is on disk now.
    on_disk = {
        "clips": folder_size(settings.output_dir),
        "uploads": folder_size(settings.data_dir / "uploads"),
        "cache": folder_size(settings.cache_dir),
    }
    for a in r["areas"]:
        a["used_bytes"] = on_disk[a["area"]]
    r["imports_bytes"] = folder_size(settings.imports_dir)
    return r


def make_room(settings: Settings, area: str, needed: int) -> None:
    """Called before a download or a render. Cleans up if needed and refuses when the cap still would not fit."""
    cap = settings.uploads_cap_bytes if area == "uploads" else settings.clips_cap_bytes
    if not cap:
        return
    folder = settings.data_dir / "uploads" if area == "uploads" else settings.output_dir
    if folder_size(folder) + needed <= cap:
        return
    sweep(settings, need_uploads=needed if area == "uploads" else 0, need_clips=needed if area == "clips" else 0)
    used = folder_size(folder)
    if used + needed > cap:
        gb = 1024**3
        raise MediaError(
            "LIMIT_EXCEEDED",
            f"This workspace's {area} folder is full ({used / gb:.1f} GB of {cap / gb:.0f} GB) and nothing old enough can be removed without breaking a draft. "
            f"Delete finished drafts or old {area} in the Studio, or ask the server owner to raise POLTERGEIST_{area.upper()}_CAP_GB.",
            {"area": area, "used_bytes": used, "cap_bytes": cap, "needed_bytes": needed},
        )


def sweep_all(base_env: dict[str, str], build_settings: Any) -> int:
    """Applies the caps to every workspace folder under the data directory. Returns the number of files removed."""
    base = Path(base_env.get("POLTERGEIST_DATA_DIR") or "./data").expanduser().resolve() / "workspaces"
    removed = 0
    if not base.is_dir():
        return 0
    for d in sorted(base.iterdir()):
        if not d.is_dir() or d.is_symlink():
            continue
        try:
            r = sweep(build_settings(base_env, d.name))
        except Exception:  # one workspace's problem must not stop the others
            log.exception("storage sweep failed for a workspace")
            continue
        removed += sum(a["removed_files"] for a in r["areas"])
    if removed:
        log.info("storage sweep removed %d files", removed)
    return removed
