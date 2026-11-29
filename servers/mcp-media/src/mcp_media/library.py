"""What this workspace's media server knows about: every video it has looked at, and every clip it rendered.
The Studio reads this to keep its library (asset table) up to date. Read-only, and it only reports names, sizes and ids."""
from __future__ import annotations

from pathlib import Path
from typing import Any

from mcp_media.cache import read_json
from mcp_media.settings import Settings

MAX_ITEMS = 1000


def _origin(settings: Settings, path: Path) -> str:
    try:
        real = path.resolve(strict=False)
    except OSError:
        return "other"
    if real.is_relative_to((settings.data_dir / "uploads").resolve()):
        return "upload"
    if real.is_relative_to(settings.imports_dir.resolve()):
        return "import"
    return "other"


def _videos(settings: Settings) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    folder = settings.cache_dir / "videos"
    if not folder.is_dir():
        return out
    for f in folder.glob("????????????????.json"):
        rec = read_json(f)
        if not isinstance(rec, dict) or not isinstance(rec.get("path"), str):
            continue
        info = rec.get("info") if isinstance(rec.get("info"), dict) else {}
        p = Path(rec["path"])
        try:
            st = p.stat()
            available = st.st_size == rec.get("size")
            modified = int(st.st_mtime)
        except OSError:
            available, modified = False, int(f.stat().st_mtime)
        out.append({
            "video_id": str(rec.get("video_id", f.stem)),
            "filename": str(info.get("filename") or p.name)[:200],
            "origin": _origin(settings, p),
            "duration_s": float(info.get("duration_s") or 0),
            "size_bytes": int(rec.get("size") or 0),
            "has_audio": bool(info.get("has_audio", True)),
            "has_video": bool(info.get("has_video", True)),
            "is_image": bool(info.get("is_image", False)),
            "available": available,
            "modified": modified,
        })
    out.sort(key=lambda v: v["modified"], reverse=True)
    return out[:MAX_ITEMS]


def _renders(settings: Settings) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    folder = settings.output_dir
    if not folder.is_dir():
        return out
    for meta in folder.glob("clip_*.json"):
        r = read_json(meta)
        if not isinstance(r, dict) or not isinstance(r.get("clip_id"), str) or not isinstance(r.get("video_id"), str):
            continue
        mp4 = meta.with_suffix(".mp4")
        out.append({
            "clip_id": r["clip_id"],
            "video_id": r["video_id"],
            "second_video_id": r.get("second_video_id") if isinstance(r.get("second_video_id"), str) else None,
            "duration_s": float(r.get("duration_s") or 0),
            "size_bytes": int(r.get("size_bytes") or 0),
            "start_s": float(r.get("start_s") or 0),
            "end_s": float(r.get("end_s") or 0),
            "layout": "split" if r.get("layout") == "split" else "single",
            "available": mp4.is_file(),
            "modified": int(meta.stat().st_mtime),
        })
    out.sort(key=lambda c: c["modified"], reverse=True)
    return out[:MAX_ITEMS]


def snapshot(settings: Settings) -> dict[str, Any]:
    return {"type": "library", "videos": _videos(settings), "renders": _renders(settings)}
