from __future__ import annotations

import hashlib
from pathlib import Path

import pytest
from mcp import Client

from mcp_media.server import build_server
from mcp_media.settings import Settings

from .conftest import SAMPLE, make_media, needs_ffmpeg

pytestmark = [pytest.mark.anyio, needs_ffmpeg]


def sc(r):
    return r.structured_content


def err(r):
    assert r.is_error, sc(r)
    return sc(r)["error"]


async def inspect(server, path: Path | str):
    async with Client(server) as c:
        return await c.call_tool("inspect_video", {"path": str(path)})


async def test_inspects_the_fixture(work: Path, server):
    f = work / "videos" / "sample.mp4"
    f.write_bytes(SAMPLE.read_bytes())
    r = await inspect(server, f)
    assert not r.is_error
    d = sc(r)
    assert d["type"] == "video_info"
    assert (d["width"], d["height"], d["has_audio"], d["has_video"]) == (960, 540, True, True)
    assert d["fps"] == pytest.approx(30.0)
    assert d["duration_s"] == pytest.approx(19.66, abs=0.05)
    assert d["sha256"].startswith(d["video_id"]) and len(d["video_id"]) == 16
    assert d["sha256"] == hashlib.sha256(f.read_bytes()).hexdigest()
    assert d["filename"] == "sample.mp4"


async def test_never_modifies_the_source(work: Path, server):
    f = work / "videos" / "sample.mp4"
    f.write_bytes(SAMPLE.read_bytes())
    before = (hashlib.sha256(f.read_bytes()).hexdigest(), f.stat().st_mtime_ns)
    await inspect(server, f)
    await inspect(server, f)
    assert (hashlib.sha256(f.read_bytes()).hexdigest(), f.stat().st_mtime_ns) == before
    assert [p.name for p in f.parent.iterdir()] == ["sample.mp4"]  # nothing written next to the source


async def test_video_id_is_stable_across_paths_with_the_same_content(work: Path, server):
    a, b = work / "videos" / "a.mp4", work / "videos" / "b.mp4"
    a.write_bytes(SAMPLE.read_bytes())
    b.write_bytes(SAMPLE.read_bytes())
    assert sc(await inspect(server, a))["video_id"] == sc(await inspect(server, b))["video_id"]


async def test_file_without_audio_is_unsupported(work: Path, server):
    f = make_media(work / "videos" / "silent.mp4", audio=False)
    e = err(await inspect(server, f))
    assert e["code"] == "UNSUPPORTED_MEDIA" and "audio" in e["message"]


async def test_audio_only_file_is_unsupported(work: Path, server):
    f = make_media(work / "videos" / "song.m4a", video=False)
    assert err(await inspect(server, f))["code"] == "UNSUPPORTED_MEDIA"


async def test_corrupt_file_is_unsupported(work: Path, server):
    f = work / "videos" / "fake.mp4"
    f.write_text("this is not a video")
    assert err(await inspect(server, f))["code"] == "UNSUPPORTED_MEDIA"


async def test_missing_file_and_outside_roots(work: Path, server):
    assert err(await inspect(server, work / "videos" / "nope.mp4"))["code"] == "FILE_NOT_FOUND"
    outside = work / "outside.mp4"
    outside.write_bytes(SAMPLE.read_bytes())
    e = err(await inspect(server, outside))
    assert e["code"] == "INVALID_INPUT" and "allowed_roots" in e["details"]


@pytest.mark.parametrize("args", [{}, {"path": ""}, {"path": 5}, {"path": "/x", "extra": 1}])
async def test_invalid_input(server, args):
    async with Client(server) as c:
        r = await c.call_tool("inspect_video", args)
    assert err(r)["code"] == "INVALID_INPUT"


async def test_missing_ffprobe_is_dependency_missing(work: Path):
    f = work / "videos" / "sample.mp4"
    f.write_bytes(SAMPLE.read_bytes())
    s = Settings.from_env({
        "POLTERGEIST_DATA_DIR": str(work / "data"), "POLTERGEIST_ALLOWED_ROOTS": str(work / "videos"),
        "FFMPEG_BIN": "/nonexistent/ffmpeg", "FFPROBE_BIN": "/nonexistent/ffprobe",
    })
    e = err(await inspect(build_server(s), f))
    assert e["code"] == "DEPENDENCY_MISSING" and e["details"]["missing"] == "ffprobe"
