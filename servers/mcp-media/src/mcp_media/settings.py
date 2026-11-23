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
    data_dir: Path
    cache_dir: Path
    output_dir: Path
    allowed_roots: tuple[Path, ...]
    ffmpeg_bin: str | None
    ffprobe_bin: str | None
    tribe_python: str | None
    whisper_device: str

    @classmethod
    def from_env(cls, env: dict[str, str] | None = None) -> Settings:
        e = dict(os.environ if env is None else env)
        data = Path(e.get("POLTERGEIST_DATA_DIR") or "./data").expanduser().resolve()
        out = Path(e.get("POLTERGEIST_OUTPUT_DIR") or (data / "clips")).expanduser().resolve()
        raw_roots = [r for r in (e.get("POLTERGEIST_ALLOWED_ROOTS") or "").split(os.pathsep) if r.strip()]
        roots = tuple(Path(r).expanduser().resolve() for r in (raw_roots or _default_roots()))
        return cls(
            data_dir=data,
            cache_dir=data / "cache",
            output_dir=out,
            allowed_roots=roots,
            ffmpeg_bin=e.get("FFMPEG_BIN") or None,
            ffprobe_bin=e.get("FFPROBE_BIN") or None,
            tribe_python=e.get("TRIBE_WORKER_PYTHON") or None,
            whisper_device=e.get("POLTERGEIST_WHISPER_DEVICE") or "cpu",
        )
