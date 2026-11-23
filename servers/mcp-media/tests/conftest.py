from __future__ import annotations

import os
import shutil
from pathlib import Path

import pytest

from mcp_media.server import build_server
from mcp_media.settings import Settings

FFMPEG_FULL = "/opt/homebrew/opt/ffmpeg-full/bin/ffmpeg"


@pytest.fixture
def anyio_backend() -> str:
    return "asyncio"


@pytest.fixture
def work(tmp_path: Path) -> Path:
    (tmp_path / "videos").mkdir()
    return tmp_path


@pytest.fixture
def settings(work: Path) -> Settings:
    env = {
        "POLTERGEIST_DATA_DIR": str(work / "data"),
        "POLTERGEIST_OUTPUT_DIR": str(work / "data" / "clips"),
        "POLTERGEIST_ALLOWED_ROOTS": str(work / "videos"),
    }
    if os.path.exists(FFMPEG_FULL):
        env["FFMPEG_BIN"] = FFMPEG_FULL
    return Settings.from_env(env)


@pytest.fixture
def server(settings: Settings):
    return build_server(settings)


needs_libass = pytest.mark.skipif(not os.path.exists(FFMPEG_FULL), reason="ffmpeg-full (libass) not installed")
needs_ffmpeg = pytest.mark.skipif(not (shutil.which("ffmpeg") or os.path.exists(FFMPEG_FULL)), reason="ffmpeg not installed")


REPO = Path(__file__).resolve().parents[3]
SAMPLE = REPO / "fixtures" / "sample.mp4"


def ffmpeg_bin() -> str:
    return FFMPEG_FULL if os.path.exists(FFMPEG_FULL) else (shutil.which("ffmpeg") or "ffmpeg")


def make_media(dest: Path, *, audio: bool = True, video: bool = True, seconds: int = 3, silent: bool = False) -> Path:
    """Generate a small test file with ffmpeg's lavfi sources."""
    import subprocess

    cmd = [ffmpeg_bin(), "-nostdin", "-v", "error", "-y"]
    if video:
        cmd += ["-f", "lavfi", "-i", f"testsrc2=s=320x240:r=15:d={seconds}"]
    if audio:
        cmd += ["-f", "lavfi", "-i", f"{'anullsrc=r=16000:cl=mono' if silent else 'sine=f=440:r=16000'}", "-t", str(seconds)]
    cmd += ["-c:v", "libx264", "-pix_fmt", "yuv420p"] if video else []
    cmd += ["-c:a", "aac"] if audio else []
    cmd += [str(dest)]
    subprocess.run(cmd, check=True)
    return dest


@pytest.fixture(scope="session")
def slow_settings(tmp_path_factory) -> Settings:
    """One data dir for every slow test, so the Whisper model is downloaded once per run."""
    base = tmp_path_factory.mktemp("slow")
    env = {
        "POLTERGEIST_DATA_DIR": str(base / "data"),
        "POLTERGEIST_OUTPUT_DIR": str(base / "data" / "clips"),
        "POLTERGEIST_ALLOWED_ROOTS": str(REPO / "fixtures"),
    }
    if os.path.exists(FFMPEG_FULL):
        env["FFMPEG_BIN"] = FFMPEG_FULL
    return Settings.from_env(env)


@pytest.fixture(autouse=True)
def _fresh_model_cache():
    from mcp_media import transcribe

    transcribe._model_cache.clear()
    yield
    transcribe._model_cache.clear()
