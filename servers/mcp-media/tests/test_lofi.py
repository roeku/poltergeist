# ruff: noqa: F811, F401, I001
"""Lo-fi long-form video (item 2c): ingesting audio and images, the tracklist arithmetic, and a real render."""
from __future__ import annotations
import subprocess
from pathlib import Path
import pytest
from mcp import Client
from mcp_media.render import lofi
from .conftest import ffmpeg_bin, make_media, needs_ffmpeg
from .test_render import frame_rgb, probe_streams, sc
def make_audio(dest: Path, seconds: float, freq: int = 440) -> Path:
    subprocess.run([ffmpeg_bin(), "-nostdin", "-v", "error", "-y", "-f", "lavfi", "-i", f"sine=f={freq}:r=22050:d={seconds}", str(dest)], check=True)
    return dest
def make_image(dest: Path, color: str = "0x3355aa") -> Path:
    subprocess.run([ffmpeg_bin(), "-nostdin", "-v", "error", "-y", "-f", "lavfi", "-i", f"color=c={color}:s=640x360", "-frames:v", "1", str(dest)], check=True)
    return dest
def test_tracklist_timestamps_follow_the_track_lengths_and_crossfade():
    items, total = lofi.tracklist([120.0, 200.5, 90.0], ["A", "B", "C"], 0.0)
    assert [i["time"] for i in items] == ["00:00", "02:00", "05:20"] and total == 410.5
    items, total = lofi.tracklist([120.0, 200.0, 90.0], ["A", "B", "C"], 4.0)
    assert [i["start_s"] for i in items] == [0.0, 116.0, 312.0] and total == 402.0
    items, _ = lofi.tracklist([1800.0, 1800.0, 1800.0], ["A", "B", "C"], 0.0)
    assert items[2]["time"] == "1:00:00" and items[0]["time"] == "0:00:00"
def test_description_block_is_chapter_lines_and_problems_are_named():
    items, _ = lofi.tracklist([100.0, 100.0, 100.0], ["Rain", "Night bus", "Tea"], 0.0)
    assert lofi.description_block(items) == "00:00 Rain\n01:40 Night bus\n03:20 Tea"
    assert lofi.chapter_problems(items) == []
    short, _ = lofi.tracklist([100.0, 5.0, 100.0], ["a", "b", "c"], 0.0)
    assert "less than 10 s" in lofi.chapter_problems(short)[0]
    assert "three timestamps" in lofi.chapter_problems(items[:2])[0]
def test_titles_are_cleaned_of_extensions_numbers_and_control_characters():
    assert lofi.clean_title("01 - Rainy_Window.mp3") == "Rainy Window"
    assert lofi.clean_title("Track\nTwo\x00.wav") == "Track Two"
    assert lofi.clean_title("x" * 300) == "x" * 100
    assert lofi.clean_title("") == "Untitled"
def test_audio_graph_shapes():
    assert "concat=n=3:v=0:a=1[a]" in lofi.audio_graph(3, 0)
    g = lofi.audio_graph(3, 2.5)
    assert g.count("acrossfade=d=2.5") == 2 and g.endswith("[a]")
    assert lofi.audio_graph(1, 0).endswith("[p0]anull[a]")
@pytest.mark.anyio
@needs_ffmpeg
async def test_audio_and_images_are_ingested_but_not_cut_as_clips(server, work):
    wav = make_audio(work / "videos" / "01 - rain.wav", 5)
    png = make_image(work / "videos" / "room.png")
    async with Client(server) as c:
        a = sc(await c.call_tool("inspect_video", {"path": str(wav)}))
        i = sc(await c.call_tool("inspect_video", {"path": str(png)}))
        assert a["has_video"] is False and a["has_audio"] is True and a["duration_s"] == pytest.approx(5, abs=0.2)
        assert i["is_image"] is True and i["has_audio"] is False
        for vid in (a["video_id"], i["video_id"]):
            r = await c.call_tool("render_clip", {"video_id": vid, "start_s": 0, "end_s": 3, "captions": False})
            assert r.is_error and sc(r)["error"]["code"] == "INVALID_INPUT"
        lib = sc(await c.call_tool("list_library", {}))
        assert {v["video_id"]: (v["has_video"], v["is_image"]) for v in lib["videos"]} == {a["video_id"]: (False, False), i["video_id"]: (True, True)}
@pytest.mark.anyio
@needs_ffmpeg
async def test_a_still_and_three_tracks_make_a_16x9_video_with_a_matching_tracklist(server, work):
    tracks = [make_audio(work / "videos" / f"{n}.wav", d, f) for n, d, f in (("01 - rain", 12, 330), ("02_night_bus", 14, 440), ("03 - tea.mp3", 16, 550))]
    png = make_image(work / "videos" / "room.png")
    async with Client(server) as c:
        ids = [sc(await c.call_tool("inspect_video", {"path": str(t)}))["video_id"] for t in tracks]
        vis = sc(await c.call_tool("inspect_video", {"path": str(png)}))["video_id"]
        r = await c.call_tool("render_lofi", {"track_video_ids": ids, "visual_video_id": vis})
        assert not r.is_error, sc(r)
        d = sc(r)
        again = sc(await c.call_tool("render_lofi", {"track_video_ids": ids, "visual_video_id": vis}))
        faded = sc(await c.call_tool("render_lofi", {"track_video_ids": ids, "visual_video_id": vis, "crossfade_s": 2, "titles": ["One", "Two", "Three"]}))
    assert d["type"] == "clip" and d["kind"] == "lofi" and (d["width"], d["height"]) == (1920, 1080) and d["cached"] is False and again["cached"] is True
    assert d["duration_s"] == pytest.approx(42.0, abs=0.7)
    assert [t["time"] for t in d["tracks"]] == ["00:00", "00:12", "00:26"] and d["tracklist"].splitlines()[1] == "00:12 night bus"
    assert Path(d["tracklist_file"]).read_text().strip() == d["tracklist"]
    info = probe_streams(d["path"])
    kinds = {s["codec_type"]: s for s in info["streams"]}
    assert (kinds["video"]["width"], kinds["video"]["height"]) == (1920, 1080) and kinds["audio"]["codec_name"] == "aac"
    px = frame_rgb(d["path"], 5.0, 1920, 1080)
    assert abs(int(px[500, 900, 2]) - 0xAA) < 24  # the still's colour fills the frame
    assert faded["clip_id"] != d["clip_id"] and faded["duration_s"] == pytest.approx(38.0, abs=0.8)
    assert [t["start_s"] for t in faded["tracks"]] == [0.0, 10.0, 22.0] and faded["tracklist"].startswith("00:00 One")
@pytest.mark.anyio
@needs_ffmpeg
async def test_a_looping_clip_is_the_visual_and_bad_input_is_refused(server, work):
    wav = make_audio(work / "videos" / "a.wav", 20)
    loop = make_media(work / "videos" / "loop.mp4", audio=False, seconds=3)
    async with Client(server) as c:
        a = sc(await c.call_tool("inspect_video", {"path": str(wav)}))["video_id"]
        v = sc(await c.call_tool("inspect_video", {"path": str(loop)}))["video_id"]
        r = await c.call_tool("render_lofi", {"track_video_ids": [a], "visual_video_id": v})
        assert not r.is_error, sc(r)
        d = sc(r)
        assert d["duration_s"] == pytest.approx(20, abs=0.7) and (d["width"], d["height"]) == (1920, 1080)
        assert any("three timestamps" in n for n in d["notes"])  # one track: no chapters
        for bad in (
            {"track_video_ids": [], "visual_video_id": v},
            {"track_video_ids": [a], "visual_video_id": a},  # audio as the visual
            {"track_video_ids": [a], "visual_video_id": v, "crossfade_s": 12},
            {"track_video_ids": [a], "visual_video_id": v, "titles": ["a", "b"]},
            {"track_video_ids": ["0" * 16], "visual_video_id": v},
            {"track_video_ids": [v], "visual_video_id": v},  # a silent clip as a track
        ):
            r = await c.call_tool("render_lofi", bad)
            assert r.is_error, bad
