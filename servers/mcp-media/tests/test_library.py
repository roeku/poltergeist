"""list_library: what the Studio's library is built from."""
from __future__ import annotations

import dataclasses
import json

import pytest
from mcp import Client

from mcp_media import library
from mcp_media.server import build_server

from .conftest import make_media, needs_ffmpeg

pytestmark = [pytest.mark.anyio, needs_ffmpeg]


def sc(r):
    return r.structured_content


def with_uploads(settings):
    up = settings.data_dir / "uploads"
    up.mkdir(parents=True, exist_ok=True)
    settings.imports_dir.mkdir(parents=True, exist_ok=True)
    return dataclasses.replace(settings, allowed_roots=(*settings.allowed_roots, up.resolve()))


async def test_registered_videos_and_rendered_clips_are_listed_with_their_origin(settings):
    settings = with_uploads(settings)
    server = build_server(settings)
    uploaded = make_media(settings.data_dir / "uploads" / "talk.mp4")
    imported = make_media(settings.imports_dir / "game.mp4", seconds=4)
    async with Client(server) as c:
        a = sc(await c.call_tool("inspect_video", {"path": str(uploaded)}))
        b = sc(await c.call_tool("inspect_video", {"path": str(imported)}))
        settings.output_dir.mkdir(parents=True, exist_ok=True)
        (settings.output_dir / "clip_abc123.mp4").write_bytes(b"x" * 10)
        (settings.output_dir / "clip_abc123.json").write_text(json.dumps({
            "clip_id": "clip_abc123", "video_id": a["video_id"], "second_video_id": b["video_id"], "duration_s": 12.5,
            "size_bytes": 10, "start_s": 3.0, "end_s": 15.5, "layout": "split",
        }))
        (settings.output_dir / "clip_broken.json").write_text("not json")
        r = sc(await c.call_tool("list_library", {}))
    assert r["type"] == "library"
    by_id = {v["video_id"]: v for v in r["videos"]}
    assert by_id[a["video_id"]]["origin"] == "upload" and by_id[a["video_id"]]["filename"] == "talk.mp4"
    assert by_id[b["video_id"]]["origin"] == "import" and by_id[b["video_id"]]["available"] is True
    assert [c["clip_id"] for c in r["renders"]] == ["clip_abc123"]
    clip = r["renders"][0]
    assert (clip["video_id"], clip["second_video_id"], clip["layout"], clip["available"]) == (a["video_id"], b["video_id"], "split", True)


async def test_a_file_that_is_gone_is_reported_as_unavailable(settings):
    settings = with_uploads(settings)
    f = make_media(settings.data_dir / "uploads" / "gone.mp4")
    async with Client(build_server(settings)) as c:
        a = sc(await c.call_tool("inspect_video", {"path": str(f)}))
    f.unlink()
    v = next(x for x in library.snapshot(settings)["videos"] if x["video_id"] == a["video_id"])
    assert v["available"] is False


async def test_an_empty_workspace_has_an_empty_library(settings):
    assert library.snapshot(settings) == {"type": "library", "videos": [], "renders": []}
