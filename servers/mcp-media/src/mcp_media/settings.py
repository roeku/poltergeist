from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path


def _default_roots() -> list[str]:
    home = Path.home()
    roots = [str(home / d) for d in ("Movies", "Downloads", "Desktop", "Documents")]
    fixtures = Path.cwd() / "fixtures"  # the repo's sample video, when run from the repo root
    return roots + ([str(fixtures)] if fixtures.is_dir() else [])


@dataclass(frozen=True)
class Settings:
    @property
    def imports_dir(self) -> Path:
        """Where the owner drops files for this workspace. Never written to by Poltergeist."""
        return self.data_dir / "imports"

    data_dir: Path
    cache_dir: Path
    # Downloaded models (Whisper, YuNet). Shared by every user in hosted mode.
    models_dir: Path
    output_dir: Path
    allowed_roots: tuple[Path, ...]
    ffmpeg_bin: str | None
    ffprobe_bin: str | None
    tribe_python: str | None
    whisper_device: str
    # Hosted mode only: the user this server instance belongs to, and the only Blob host uploads may come from.
    user_id: str | None = None
    blob_host: str | None = None
    # Largest file import_file accepts from the workspace's imports folder.
    import_max_bytes: int = 8 * 1024**3
    # Disk caps per workspace (0 = no cap) and how long old files stay. See housekeeping.py and docs/platform-setup/m1-server.md.
    uploads_cap_bytes: int = 40 * 1024**3
    clips_cap_bytes: int = 20 * 1024**3
    cache_cap_bytes: int = 10 * 1024**3
    uploads_max_age_days: float = 30.0
    cache_max_age_days: float = 14.0
    keep_published_days: float = 7.0

    @classmethod
    def from_env(cls, env: dict[str, str] | None = None) -> Settings:
        e = dict(os.environ if env is None else env)
        data = Path(e.get("POLTERGEIST_DATA_DIR") or "./data").expanduser().resolve()
        out = Path(e.get("POLTERGEIST_OUTPUT_DIR") or (data / "clips")).expanduser().resolve()
        raw_roots = [r for r in (e.get("POLTERGEIST_ALLOWED_ROOTS") or "").split(os.pathsep) if r.strip()]
        roots = tuple(Path(r).expanduser().resolve() for r in (raw_roots or _default_roots()))
        imports = data / "imports"
        if imports not in roots:
            roots = (*roots, imports)  # files the owner drops here are readable like any other source
        if out not in roots:
            roots = (*roots, out)  # a video the renderer made (an explainer) becomes a source with adopt_render
        try:
            import_max = int(e.get("POLTERGEIST_IMPORT_MAX_BYTES") or 0) or 8 * 1024**3
        except ValueError:
            import_max = 8 * 1024**3
        def num(key: str, default: float) -> float:
            raw = (e.get(key) or "").strip()
            if not raw:
                return default
            try:
                v = float(raw)
            except ValueError:
                return default
            return v if v >= 0 else default

        gb = 1024**3
        return cls(
            data_dir=data,
            cache_dir=data / "cache",
            models_dir=Path(e.get("POLTERGEIST_MODELS_DIR") or (data / "cache")).expanduser().resolve(),
            output_dir=out,
            allowed_roots=roots,
            ffmpeg_bin=e.get("FFMPEG_BIN") or None,
            ffprobe_bin=e.get("FFPROBE_BIN") or None,
            tribe_python=e.get("TRIBE_WORKER_PYTHON") or None,
            whisper_device=e.get("POLTERGEIST_WHISPER_DEVICE") or "cpu",
            user_id=e.get("POLTERGEIST_USER_ID") or None,
            blob_host=(e.get("POLTERGEIST_BLOB_HOST") or "").strip().lower() or None,
            import_max_bytes=max(1, import_max),
            uploads_cap_bytes=int(num("POLTERGEIST_UPLOADS_CAP_GB", 40) * gb),
            clips_cap_bytes=int(num("POLTERGEIST_CLIPS_CAP_GB", 20) * gb),
            cache_cap_bytes=int(num("POLTERGEIST_CACHE_CAP_GB", 10) * gb),
            uploads_max_age_days=num("POLTERGEIST_UPLOADS_MAX_AGE_DAYS", 30),
            cache_max_age_days=num("POLTERGEIST_CACHE_MAX_AGE_DAYS", 14),
            keep_published_days=num("POLTERGEIST_KEEP_PUBLISHED_DAYS", 7),
        )
