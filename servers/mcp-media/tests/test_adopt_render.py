# ruff: noqa: F811, F401, I001
"""adopt_render: a video the render worker wrote into the clips folder becomes a source (explainer script-to-video)."""
from __future__ import annotations
import pytest
from mcp import Client
from .conftest import make_media, needs_ffmpeg
from .test_render import sc
@pytest.mark.anyio
@needs_ffmpeg
async def test_an_explainer_in_the_clips_folder_becomes_a_source_with_the_title_as_its_name(server, settings, work):
    out = settings.output_dir
    out.mkdir(parents=True, exist_ok=True)
    make_media(out / ("explainer_" + "a" * 16 + ".mp4"), seconds=3)
    async with Client(server) as c:
        r = await c.call_tool("adopt_render", {"explainer_id": "explainer_" + "a" * 16, "title": "Five ghosts"})
        assert not r.is_error, sc(r)
        d = sc(r)
        again = sc(await c.call_tool("adopt_render", {"explainer_id": "explainer_" + "a" * 16, "title": "Five ghosts"}))
        assert d["filename"] == "Five ghosts.mp4" and d["has_video"] and d["has_audio"] and again["video_id"] == d["video_id"]
        # it is a normal source now: other tools accept its id
        info = sc(await c.call_tool("get_video_info", {"video_id": d["video_id"]}))
        assert info["video_id"] == d["video_id"]
        lib = sc(await c.call_tool("list_library", {}))
        assert d["video_id"] in [v["video_id"] for v in lib["videos"]]
@pytest.mark.anyio
async def test_adopt_render_refuses_ids_that_are_not_explainers_and_files_that_are_missing(server):
    async with Client(server) as c:
        for bad in ("clip_" + "a" * 16, "explainer_../../x", "explainer_" + "g" * 16):
            r = await c.call_tool("adopt_render", {"explainer_id": bad})
            assert r.is_error
        r = await c.call_tool("adopt_render", {"explainer_id": "explainer_" + "b" * 16})
        assert r.is_error and sc(r)["error"]["code"] == "FILE_NOT_FOUND"
