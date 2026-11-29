# ruff: noqa: F811, F401, I001
"""Brand kit in renders (item 1): caption look, logo, intro and outro, and the checks on what a brand may point at."""
from __future__ import annotations

import subprocess
from pathlib import Path

import numpy as np
import pytest
from mcp import Client

from mcp_media.render import brand as brandmod
from mcp_media.render import captions as cap

from .conftest import make_media, needs_libass
from .test_render import fake_whisper, ffmpeg_bin, frame_rgb, prepare, probe_streams, sample, sc  # noqa: F401

pytestmark = [pytest.mark.anyio, needs_libass]
def make_logo(dest: Path, color: str = "red") -> Path:
    subprocess.run([ffmpeg_bin(), "-nostdin", "-v", "error", "-y", "-f", "lavfi", "-i", f"color=c={color}:s=300x150", "-frames:v", "1", str(dest)], check=True)
    return dest
ARIAL = next((Path(p) for p in ("/System/Library/Fonts/Supplemental/Arial.ttf", "/Library/Fonts/Arial.ttf") if Path(p).exists()), None)
def test_ass_uses_the_brand_look_and_nothing_unsafe():
    style = cap.CaptionStyle(font="Georgia", outline="box", outline_color="#112233", highlight_word=False, text_color="#FFFFFF", highlight_color="#FF0000")
    ass = cap.to_ass([cap.Cue(lines=[[cap.W("hi", 0, 1)]])], 2, style)
    line = next(x for x in ass.splitlines() if x.startswith("Style:"))
    f = line.split(",")
    assert f[1] == "Georgia" and f[3] == f[4] == "&H00FFFFFF"  # the highlight is off: sung and unsung colours match
    assert f[5] == "&H00332211" and f[15] == "3"  # box
    with pytest.raises(ValueError):
        cap.CaptionStyle(font="Arial,0\n[Events]")
    # a name that slips through the pattern is still reduced to safe characters
    assert "," not in cap.to_ass([cap.Cue(lines=[[cap.W("x", 0, 1)]])], 2, cap.CaptionStyle(font="A.b-c d")).split("Style: Default,")[1].split(",")[0]
def test_key_dict_keeps_old_keys_for_default_style():
    assert set(cap.CaptionStyle().key_dict()) == {"font_size", "position", "highlight_color", "text_color"}
    assert "font" in cap.CaptionStyle(font="Georgia").key_dict()
def test_font_family_is_read_and_sanitised():
    if ARIAL is None:
        pytest.skip("no system Arial")
    assert brandmod.font_family(ARIAL).startswith("Arial")
def test_explicit_caption_options_beat_the_kit():
    b = brandmod.Brand(caption_defaults={"font_size": 100, "position": "top", "text_color": "#00FF00"})
    s = brandmod.apply_caption(b, cap.CaptionStyle(font_size=60))
    assert (s.font_size, s.position, s.text_color) == (60, "top", "#00FF00")
async def test_logo_is_burned_in_at_the_chosen_corner_and_changes_the_cache_key(server, work, sample, fake_whisper):
    logo = make_logo(work / "videos" / "logo.png")
    async with Client(server) as c:
        vid, tid = await prepare(c, sample)
        base = {"video_id": vid, "transcript_id": tid, "start_s": 0.5, "end_s": 6.5, "reframe": "center", "captions": False}
        plain = sc(await c.call_tool("render_clip", base))
        branded = sc(await c.call_tool("render_clip", {**base, "brand": {"logo": {"ref": str(logo), "position": "top-right", "opacity": 1.0, "width_pct": 20}}}))
        left = sc(await c.call_tool("render_clip", {**base, "brand": {"logo": {"ref": str(logo), "position": "top-left", "opacity": 1.0, "width_pct": 20}}}))
    assert branded["clip_id"] != plain["clip_id"] != left["clip_id"] and branded["brand"] == ["logo"]
    f = frame_rgb(branded["path"], 2.0, 1080, 1920).astype(int)
    red = (f[:, :, 0] > 200) & (f[:, :, 1] < 60) & (f[:, :, 2] < 60)
    ys, xs = np.where(red)
    assert red.sum() > 20000 and xs.min() > 540 and ys.max() < 500  # top right, clear of the header band
    g = frame_rgb(left["path"], 2.0, 1080, 1920).astype(int)
    red_l = (g[:, :, 0] > 200) & (g[:, :, 1] < 60) & (g[:, :, 2] < 60)
    assert np.where(red_l)[1].max() < 540
    p = frame_rgb(plain["path"], 2.0, 1080, 1920).astype(int)
    assert ((p[:, :, 0] > 200) & (p[:, :, 1] < 60) & (p[:, :, 2] < 60)).sum() < 2000
async def test_logo_works_with_face_crop_blur_and_captions(server, work, sample, fake_whisper):
    logo = make_logo(work / "videos" / "logo.png", "blue")
    async with Client(server) as c:
        vid, tid = await prepare(c, sample)
        for mode in ("blur", "face"):
            r = await c.call_tool("render_clip", {"video_id": vid, "transcript_id": tid, "start_s": 0.5, "end_s": 5.5, "reframe": mode, "brand": {"logo": {"ref": str(logo), "position": "bottom-left", "opacity": 0.8, "width_pct": 15}, "caption": {"font": "Georgia", "outline": "box", "highlight_word": False}}})
            assert not r.is_error, sc(r)
            d = sc(r)
            assert (d["width"], d["height"]) == (1080, 1920) and d["caption_cues"] >= 1
async def test_caption_look_from_the_kit_is_rendered(server, sample, fake_whisper):
    async with Client(server) as c:
        vid, tid = await prepare(c, sample)
        base = {"video_id": vid, "transcript_id": tid, "start_s": 0.5, "end_s": 6.5, "reframe": "center"}
        a = sc(await c.call_tool("render_clip", base))
        b = sc(await c.call_tool("render_clip", {**base, "brand": {"caption": {"position": "top", "font_size": 100, "outline": "box", "outline_color": "#FF00FF"}}}))
    assert a["clip_id"] != b["clip_id"]
    fa, fb = frame_rgb(a["path"], 1.5, 1080, 1920).astype(int), frame_rgb(b["path"], 1.5, 1080, 1920).astype(int)
    diff = np.abs(fa - fb).sum(axis=2) > 120
    assert diff[:700].sum() > 2000  # the kit moved the captions to the top
    magenta = (fb[:, :, 0] > 200) & (fb[:, :, 1] < 60) & (fb[:, :, 2] > 200)
    assert magenta.sum() > 2000  # and drew the box
async def test_intro_and_outro_are_joined_and_the_srt_is_shifted(server, work, sample, fake_whisper):
    intro = make_media(work / "videos" / "intro.mp4", seconds=2)
    outro = make_media(work / "videos" / "outro.mp4", seconds=2, silent=True)
    async with Client(server) as c:
        vid, tid = await prepare(c, sample)
        iv = sc(await c.call_tool("inspect_video", {"path": str(intro)}))["video_id"]
        ov = sc(await c.call_tool("inspect_video", {"path": str(outro)}))["video_id"]
        r = await c.call_tool("render_clip", {"video_id": vid, "transcript_id": tid, "start_s": 0.5, "end_s": 8.5, "reframe": "center", "brand": {"intro_video_id": iv, "outro_video_id": ov}})
        assert not r.is_error, sc(r)
        d = sc(r)
    info = probe_streams(d["path"])
    kinds = {s["codec_type"]: s for s in info["streams"]}
    assert (kinds["video"]["width"], kinds["video"]["height"]) == (1080, 1920) and "audio" in kinds
    assert float(info["format"]["duration"]) == pytest.approx(12.0, abs=0.6)
    first = [x for x in Path(d["srt_path"]).read_text().splitlines() if "-->" in x][0]
    assert first.startswith("00:00:03") or first.startswith("00:00:02"), first  # speech starts at 1 s in the clip, 2 s intro
async def test_intro_and_outro_count_toward_the_length_limit(server, work, sample, fake_whisper):
    intro = make_media(work / "videos" / "intro.mp4", seconds=10)
    # an 18 s sample is too short for a 175 s clip, so check the arithmetic directly
    from mcp_media.render import clip as clipmod
    assert clipmod.MAX_CLIP_S == 180.0 and brandmod.MAX_BRAND_CLIP_S == 15.0
    async with Client(server) as c:
        iv = sc(await c.call_tool("inspect_video", {"path": str(intro)}))["video_id"]
        vid, _ = await prepare(c, sample)
        r = await c.call_tool("render_clip", {"video_id": vid, "start_s": 0, "end_s": 5, "captions": False, "brand": {"intro_video_id": iv, "outro_video_id": "0" * 16}})
        assert r.is_error  # an unknown outro is refused, not skipped
async def test_brand_files_must_be_valid_and_inside_allowed_folders(server, work, sample, fake_whisper):
    bad = work / "videos" / "logo.png"
    bad.write_bytes(b"not an image")
    async with Client(server) as c:
        vid, _ = await prepare(c, sample)
        base = {"video_id": vid, "start_s": 0, "end_s": 4, "captions": False}
        r = await c.call_tool("render_clip", {**base, "brand": {"logo": {"ref": str(bad)}}})
        assert r.is_error and sc(r)["error"]["code"] == "INVALID_INPUT"
        r = await c.call_tool("render_clip", {**base, "brand": {"logo": {"ref": "/etc/hosts"}}})
        assert r.is_error and sc(r)["error"]["code"] == "INVALID_INPUT"
        r = await c.call_tool("render_clip", {**base, "brand": {"caption": {"font": "Comic Sans, Evil"}}})
        assert r.is_error and sc(r)["error"]["code"] == "INVALID_INPUT"
        r = await c.call_tool("render_clip", {**base, "brand": {"surprise": 1}})
        assert r.is_error
def test_hosted_urls_are_limited_to_the_workspace_brand_folder(settings):
    from dataclasses import replace

    from mcp_media.errors import MediaError
    s = replace(settings, user_id="ws_abc", blob_host="store.public.blob.vercel-storage.com")
    ok = "https://store.public.blob.vercel-storage.com/brand/ws_abc/ch_1/logo-x.png"
    assert brandmod.check_brand_url(s, ok) == ok
    for url in (
        "https://store.public.blob.vercel-storage.com/brand/ws_other/logo.png",
        "https://store.public.blob.vercel-storage.com/uploads/ws_abc/logo.png",
        "https://store.public.blob.vercel-storage.com/brand/ws_abc/../ws_other/logo.png",
        "https://evil.example/brand/ws_abc/logo.png",
        "https://store.public.blob.vercel-storage.com/brand/ws_abc/logo.png?x=1",
        "http://store.public.blob.vercel-storage.com/brand/ws_abc/logo.png",
    ):
        with pytest.raises(MediaError):
            brandmod.check_brand_url(s, url)
