# ruff: noqa: F811, F401, I001
"""Highlights without speech (item 2b): the scoring, and a real run on a generated video with one loud, busy stretch."""
from __future__ import annotations
import subprocess
import numpy as np
import pytest
from mcp import Client
from mcp_media.signals import highlights as hl
from .conftest import ffmpeg_bin, needs_ffmpeg
from .test_render import sc
STEP = hl.STEP_S
def series(n, base, bursts):
    x = [base] * n
    for a, b, v in bursts:
        for i in range(int(a / STEP), int(b / STEP)):
            x[i] = v
    return x
def test_the_busy_loud_stretches_win_and_picks_do_not_overlap():
    dur = 300.0
    n = int(dur / STEP)
    loud = series(n, -40.0, [(60, 64, -10.0), (200, 204, -12.0)])
    motion = series(n, 1.0, [(58, 70, 30.0), (198, 210, 25.0)])
    items, notes = hl.score_windows(loud, motion, [60.0, 61.0, 62.5, 200.5, 201.0], dur, 20.0, 3, 0.0)
    first_two = sorted(i["start_s"] for i in items[:2])
    assert 40 <= first_two[0] <= 70 and 180 <= first_two[1] <= 210 and not notes
    starts = sorted(i["start_s"] for i in items)
    assert all(b - a >= 20 for a, b in zip(starts, starts[1:], strict=False))
    top = items[0]
    assert 40 <= top["start_s"] <= 70 or 180 <= top["start_s"] <= 210
    assert top["reasons"] and top["loudness_peak_db"] > 3 and top["rank"] == 1
def test_a_game_that_is_loud_all_the_time_does_not_make_everything_a_peak():
    n = int(200 / STEP)
    loud = series(n, -12.0, [(100, 102, -8.0)])
    items, _ = hl.score_windows(loud, [5.0] * n, [], 200.0, 20.0, 1, 0.0)
    assert 80 <= items[0]["start_s"] <= 102
def test_without_sound_it_ranks_on_picture_alone_and_says_so():
    n = int(120 / STEP)
    items, notes = hl.score_windows(None, series(n, 1.0, [(50, 60, 40.0)]), [], 120.0, 20.0, 2, 0.0)
    assert any("no sound" in x for x in notes) and items[0]["loudness_peak_db"] is None and 35 <= items[0]["start_s"] <= 60
def test_top_n_and_a_flat_video():
    n = int(100 / STEP)
    items, _ = hl.score_windows([-30.0] * n, [1.0] * n, [], 100.0, 20.0, 4, 0.0)
    assert len(items) <= 4 and all(0 <= i["start_s"] < 100 for i in items)
    assert len(hl.score_windows([-30.0] * n, [1.0] * n, [], 100.0, 20.0, 1, 0.0)[0]) == 1
@pytest.mark.anyio
@needs_ffmpeg
async def test_a_real_video_with_one_loud_busy_stretch(server, work):
    dest = work / "videos" / "game.mp4"
    subprocess.run([
        ffmpeg_bin(), "-nostdin", "-v", "error", "-y",
        "-f", "lavfi", "-i", "color=c=gray:s=320x240:r=15:d=60",
        "-f", "lavfi", "-i", "testsrc2=s=320x240:r=15:d=60",
        "-f", "lavfi", "-i", "sine=f=440:r=16000:d=60",
        "-filter_complex", "[0:v][1:v]overlay=enable='between(t,35,45)'[v];[2:a]volume='if(between(t,36,42),1.0,0.02)':eval=frame[a]",
        "-map", "[v]", "-map", "[a]", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", str(dest),
    ], check=True)
    async with Client(server) as c:
        vid = sc(await c.call_tool("inspect_video", {"path": str(dest)}))["video_id"]
        r = await c.call_tool("find_highlights", {"video_id": vid, "top_n": 2, "window_s": 10})
        assert not r.is_error, sc(r)
        d = sc(r)
        again = sc(await c.call_tool("find_highlights", {"video_id": vid, "top_n": 2, "window_s": 10}))
    assert d["type"] == "highlights" and d["items"] and again["cached"] is True
    first = d["items"][0]
    assert first["start_s"] <= 43 and first["end_s"] >= 37, first  # the window covers the loud, moving stretch
    assert any("Ranked by" in n for n in d["notes"])
@pytest.mark.anyio
async def test_input_is_validated(server):
    async with Client(server) as c:
        for bad in ({"video_id": "zz"}, {"video_id": "a" * 16, "top_n": 0}, {"video_id": "a" * 16, "window_s": 2}):
            r = await c.call_tool("find_highlights", bad)
            assert r.is_error
