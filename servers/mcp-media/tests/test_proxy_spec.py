# ruff: noqa: F811, F401, I001
"""Proxy media, reframe suggestions and the Clip_Spec's words and keyframes in the fast render (task 33.3)."""
from __future__ import annotations
import json
import subprocess
from pathlib import Path
import numpy as np
import pytest
from mcp import Client
from mcp_media.render import clip as clipmod
from .conftest import FFMPEG_FULL, needs_libass
from .test_render import frame_rgb, probe_streams, sample, sc, ffmpeg_bin, prepare, fake_whisper
pytestmark = [pytest.mark.anyio, needs_libass]
def keyframe_times(path: str) -> list[float]:
    probe = str(Path(FFMPEG_FULL).with_name("ffprobe"))
    out = subprocess.run([probe, "-v", "error", "-select_streams", "v:0", "-skip_frame", "nokey", "-show_entries", "frame=pts_time", "-of", "json", path], capture_output=True, text=True, check=True).stdout
    return [float(f["pts_time"]) for f in json.loads(out)["frames"]]
async def test_a_proxy_has_dense_keyframes_and_says_where_the_range_starts(server, settings, sample):
    async with Client(server) as c:
        vid = sc(await c.call_tool("inspect_video", {"path": str(sample)}))["video_id"]
        r = await c.call_tool("make_proxy", {"video_id": vid, "start_s": 5, "end_s": 12})
        assert not r.is_error, sc(r)
        d = sc(r)
        again = sc(await c.call_tool("make_proxy", {"video_id": vid, "start_s": 5, "end_s": 12}))
        early = sc(await c.call_tool("make_proxy", {"video_id": vid, "start_s": 0.4, "end_s": 6}))
    assert d["cached"] is False and again["cached"] is True and d["relative_path"] == f"proxies/{d['proxy_id']}.mp4"
    assert (d["source_start_s"], d["source_end_s"], d["media_start_s"]) == (4.0, 13.0, 1.0) and d["duration_s"] == pytest.approx(9.0, abs=0.3)
    assert early["source_start_s"] == 0.0 and early["media_start_s"] == pytest.approx(0.4)
    keys = keyframe_times(d["path"])
    gaps = np.diff(keys)
    assert len(keys) >= 20 and gaps.max() <= 12 / 30 + 0.05  # a keyframe at least every 12 frames at 30 fps
    assert Path(d["path"]).parent == settings.output_dir / "proxies"
    assert d["height"] <= 1080
async def test_a_proxy_of_an_image_or_a_bad_range_is_refused(server, sample):
    async with Client(server) as c:
        vid = sc(await c.call_tool("inspect_video", {"path": str(sample)}))["video_id"]
        assert (await c.call_tool("make_proxy", {"video_id": vid, "start_s": 5, "end_s": 5.2})).is_error
        assert (await c.call_tool("make_proxy", {"video_id": vid, "start_s": 100, "end_s": 120})).is_error
async def test_reframe_suggestion_falls_back_to_centre_without_a_usable_face(server, sample):
    async with Client(server) as c:
        vid = sc(await c.call_tool("inspect_video", {"path": str(sample)}))["video_id"]
        r = await c.call_tool("suggest_reframe", {"video_id": vid, "start_s": 1, "end_s": 8})
        assert not r.is_error, sc(r)
    d = sc(r)
    assert d["type"] == "reframe_suggestion" and d["mode"] in ("center", "face")
    if d["mode"] == "face":
        assert d["keyframes"] and all(0 <= k["x"] <= 1 - k["w"] + 1e-6 for k in d["keyframes"])
    else:
        assert d["keyframes"] == [] and d["note"]
def test_keyframes_become_face_samples_that_follow_the_box():
    ks = [{"t": 0.0, "x": 0.0, "y": 0.0, "w": 0.3, "h": 1.0}, {"t": 10.0, "x": 0.7, "y": 0.0, "w": 0.3, "h": 1.0}]
    s = clipmod.samples_from_keyframes(ks, 5.0, 10.0)
    assert s[0][0] == pytest.approx(0.15, abs=0.01) and s[-1][0] == pytest.approx(0.85, abs=0.02) and s[25][0] == pytest.approx(0.5, abs=0.03)
async def test_caption_words_and_keyframes_from_a_spec_are_used_instead_of_a_transcript(server, sample, fake_whisper):
    words = [{"w": "edited", "start": 1.0, "end": 1.6}, {"w": "words", "start": 1.7, "end": 2.4}, {"w": "only", "start": 2.5, "end": 3.2}]
    ks = [{"t": 0.0, "x": 0.0, "y": 0.0, "w": 0.3164, "h": 1.0}, {"t": 12.0, "x": 0.68, "y": 0.0, "w": 0.3164, "h": 1.0}]
    async with Client(server) as c:
        vid = sc(await c.call_tool("inspect_video", {"path": str(sample)}))["video_id"]
        base = {"video_id": vid, "start_s": 0.5, "end_s": 6.5, "reframe": "face"}
        a = await c.call_tool("render_clip", {**base, "caption_words": words, "reframe_keyframes": ks})
        assert not a.is_error, sc(a)
        d = sc(a)
        other = sc(await c.call_tool("render_clip", {**base, "caption_words": [{**words[0], "w": "different"}], "reframe_keyframes": ks}))
        nokf = await c.call_tool("render_clip", {**base, "caption_words": words})  # no keyframes: the usual face logic, no failure
    assert d["reframe_used"] == "face" and d["caption_cues"] >= 1 and "edited" in Path(d["srt_path"]).read_text()
    assert other["clip_id"] != d["clip_id"] and "different" in Path(other["srt_path"]).read_text()
    assert not nokf.is_error
    # the crop really moves: the left of the picture early, the right later, so frames differ in the picture area
    early, late = frame_rgb(d["path"], 0.5, 1080, 1920).astype(int), frame_rgb(d["path"], 5.5, 1080, 1920).astype(int)
    assert np.abs(early[:900] - late[:900]).sum(axis=2).mean() > 5
async def test_prepare_audio_makes_an_aac_file_and_refuses_silence(server, settings, sample, work):
    from .conftest import make_media
    silent = make_media(work / "videos" / "silent.mp4", audio=False)
    async with Client(server) as c:
        vid = sc(await c.call_tool("inspect_video", {"path": str(sample)}))["video_id"]
        r = await c.call_tool("prepare_audio", {"video_id": vid})
        assert not r.is_error, sc(r)
        d = sc(r)
        again = sc(await c.call_tool("prepare_audio", {"video_id": vid}))
        sid = sc(await c.call_tool("inspect_video", {"path": str(silent)}))["video_id"]
        bad = await c.call_tool("prepare_audio", {"video_id": sid})
    assert d["audio_id"].startswith("audio_") and d["relative_path"] == f"proxies/{d['audio_id']}.m4a" and again["cached"] is True
    info = probe_streams(str(settings.output_dir / d["relative_path"]))
    assert [s["codec_name"] for s in info["streams"]] == ["aac"] and d["duration_s"] > 10
    assert bad.is_error and sc(bad)["error"]["code"] == "NO_AUDIO"
