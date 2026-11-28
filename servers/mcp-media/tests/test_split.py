"""Podcast-over-gameplay: two sources stacked 1080x1920, the main sound at full volume, the second turned down, captions at the seam."""
from __future__ import annotations

import json
import subprocess
from pathlib import Path
from types import SimpleNamespace

import numpy as np
import pytest
from mcp import Client

from mcp_media.render import gameplay

from .conftest import ffmpeg_bin, make_media, needs_libass

pytestmark = [pytest.mark.anyio, needs_libass]
def sc(r):
    return r.structured_content
def volume_db(path: str, start: float, seconds: float) -> float:
    """Mean level of the clip's audio in a window, in dB."""
    out = subprocess.run([ffmpeg_bin(), "-nostdin", "-ss", str(start), "-t", str(seconds), "-i", path, "-vn", "-af", "volumedetect", "-f", "null", "-"], capture_output=True, text=True, check=True).stderr
    line = next(ln for ln in out.splitlines() if "mean_volume" in ln)
    return float(line.split("mean_volume:")[1].split("dB")[0])
def frame(path: str, t: float, w: int = 1080, h: int = 1920) -> np.ndarray:
    raw = subprocess.run([ffmpeg_bin(), "-nostdin", "-v", "error", "-ss", str(t), "-i", path, "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], capture_output=True, check=True).stdout
    return np.frombuffer(raw, dtype=np.uint8).reshape(h, w, 3)
def streams(path: str) -> dict:
    out = subprocess.run([str(Path(ffmpeg_bin()).with_name("ffprobe")), "-v", "error", "-show_entries", "stream=codec_type,width,height", "-of", "json", path], capture_output=True, text=True, check=True).stdout
    return {s["codec_type"]: s for s in json.loads(out)["streams"]}
@pytest.fixture
def fake_whisper(monkeypatch):
    import faster_whisper
    def seg(start, end, *words):
        ws = [SimpleNamespace(word=f" {w}", start=start + i * 0.3, end=start + i * 0.3 + 0.25, probability=0.9) for i, w in enumerate(words)]
        return SimpleNamespace(start=start, end=end, text=" ".join(words), words=ws)
    class FakeModel:
        def __init__(self, *a, **k): ...
        def transcribe(self, path, **kw):
            return iter([seg(0.5, 3, "podcast", "words", "here")]), SimpleNamespace(language="en", duration=8.0)
    monkeypatch.setattr(faster_whisper, "WhisperModel", FakeModel)
def make_tone(dest: Path, seconds: int = 8, *, tone: bool = True) -> Path:
    """A 320x240 clip with a loud tone, or a silent audio track."""
    return make_media(dest, audio=True, seconds=seconds, silent=not tone)
async def ingest(c: Client, path: Path) -> str:
    return sc(await c.call_tool("inspect_video", {"path": str(path)}))["video_id"]
async def test_split_stacks_two_sources_mixes_sound_and_puts_captions_at_the_seam(work, server, fake_whisper):
    podcast = make_tone(work / "videos" / "podcast.mp4")
    game = make_media(work / "videos" / "game.mp4", audio=False, seconds=8)  # no audio track at all
    async with Client(server) as c:
        pid, gid = await ingest(c, podcast), await ingest(c, game)
        tid = sc(await c.call_tool("transcribe_video", {"video_id": pid, "model_size": "tiny"}))["transcript_id"]
        r = await c.call_tool("render_clip", {"video_id": pid, "transcript_id": tid, "start_s": 0, "end_s": 6, "second_video_id": gid, "second_start_s": 1})
        assert not r.is_error, sc(r)
        d = sc(r)
    assert d["layout"] == "split" and d["second_video_id"] == gid and d["second_start_s"] == 1 and d["split"] == 0.5 and d["second_volume"] == 0.2
    assert (d["width"], d["height"]) == (1080, 1920) and d["reframe_used"] == "split" and d["caption_cues"] >= 1
    st = streams(d["path"])
    assert (st["video"]["width"], st["video"]["height"]) == (1080, 1920) and "audio" in st
    top, bottom = frame(d["path"], 3.0)[100:900], frame(d["path"], 3.0)[1020:1820]
    assert top.std() > 5 and bottom.std() > 5  # both halves show a picture
    # The caption sits on the seam (row 960): the only pixels that differ from the same clip without captions are around it.
    async with Client(server) as c:
        plain = sc(await c.call_tool("render_clip", {"video_id": pid, "start_s": 0, "end_s": 6, "captions": False, "second_video_id": gid, "second_start_s": 1}))
    diff = np.abs(frame(d["path"], 1.0).astype(int) - frame(plain["path"], 1.0).astype(int)).sum(axis=2) > 120
    ys = np.where(diff.any(axis=1))[0]
    assert diff.sum() > 2000 and ys.min() > 800 and ys.max() < 1120, (ys.min(), ys.max())
async def test_second_source_is_turned_down_and_volume_is_adjustable(work, server):
    podcast = make_tone(work / "videos" / "podcast.mp4")
    game = make_tone(work / "videos" / "game.mp4")
    async with Client(server) as c:
        pid, gid = await ingest(c, podcast), await ingest(c, game)
        base = {"video_id": pid, "start_s": 0, "end_s": 6, "captions": False, "second_video_id": gid, "second_start_s": 0}
        only_main = sc(await c.call_tool("render_clip", {**base, "second_volume": 0}))
        default = sc(await c.call_tool("render_clip", base))
        loud = sc(await c.call_tool("render_clip", {**base, "second_volume": 1.0}))
        quiet_main = sc(await c.call_tool("render_clip", {**base, "second_volume": 0, "volume": 0.5}))
    m, dflt, full = (volume_db(x["path"], 1, 3) for x in (only_main, default, loud))
    assert m < dflt < full  # 0% < 20% < 100% of the second sound added to the main one
    assert volume_db(quiet_main["path"], 1, 3) == pytest.approx(m - 6.0, abs=1.0)  # volume 0.5 is about -6 dB
    assert len({only_main["clip_id"], default["clip_id"], loud["clip_id"], quiet_main["clip_id"]}) == 4  # each setting is its own cached clip
async def test_a_silent_source_still_renders_and_two_silent_sources_give_a_silent_track(work, server):
    podcast = make_tone(work / "videos" / "podcast.mp4")
    silent_track = make_tone(work / "videos" / "silent.mp4", tone=False)
    no_audio = make_media(work / "videos" / "none.mp4", audio=False, seconds=8)
    async with Client(server) as c:
        pid, sid, nid = await ingest(c, podcast), await ingest(c, silent_track), await ingest(c, no_audio)
        a = sc(await c.call_tool("render_clip", {"video_id": pid, "start_s": 0, "end_s": 5, "captions": False, "second_video_id": sid, "second_start_s": 0}))
        b = sc(await c.call_tool("render_clip", {"video_id": nid, "start_s": 0, "end_s": 5, "captions": False, "second_video_id": nid, "second_start_s": 0}))
    assert volume_db(a["path"], 1, 3) > -40  # the podcast tone survives next to a silent second source
    assert "audio" in streams(b["path"]) and volume_db(b["path"], 1, 3) < -80  # nothing to hear, but the track exists
async def test_split_height_and_the_second_start_are_validated(work, server):
    podcast = make_tone(work / "videos" / "podcast.mp4")
    game = make_tone(work / "videos" / "game.mp4", seconds=4)
    async with Client(server) as c:
        pid, gid = await ingest(c, podcast), await ingest(c, game)
        base = {"video_id": pid, "start_s": 0, "end_s": 3, "captions": False}
        r = await c.call_tool("render_clip", {**base, "second_video_id": gid, "second_start_s": 0, "split": 0.6})
        assert not r.is_error and sc(r)["split"] == 0.6
        px = frame(sc(r)["path"], 1.5)
        assert px[1150:1900].std() > 5  # the lower area (40%) still shows the second source
        for bad, code in (({"second_video_id": gid, "split": 0.9}, None), ({"second_start_s": 2}, "INVALID_INPUT"), ({"second_video_id": gid, "second_start_s": 3}, "INVALID_RANGE"), ({"second_video_id": gid, "end_s": 6}, "INVALID_RANGE")):
            r = await c.call_tool("render_clip", {**base, **bad})
            assert r.is_error, bad
            if code:
                assert sc(r)["error"]["code"] == code, sc(r)
async def test_the_second_start_defaults_to_its_most_active_stretch(work, server):
    podcast = make_tone(work / "videos" / "podcast.mp4", seconds=12)
    busy = work / "videos" / "game.mp4"
    # 6 s of a still frame, then 6 s of moving test pattern.
    subprocess.run([ffmpeg_bin(), "-nostdin", "-v", "error", "-y", "-f", "lavfi", "-i", "color=c=gray:s=320x240:r=15:d=6", "-f", "lavfi", "-i", "testsrc2=s=320x240:r=15:d=6",
                    "-filter_complex", "[0:v][1:v]concat=n=2:v=1:a=0[v]", "-map", "[v]", "-c:v", "libx264", "-pix_fmt", "yuv420p", str(busy)], check=True)
    async with Client(server) as c:
        pid, gid = await ingest(c, podcast), await ingest(c, busy)
        d = sc(await c.call_tool("render_clip", {"video_id": pid, "start_s": 0, "end_s": 4, "captions": False, "second_video_id": gid}))
    assert d["second_start_s"] >= 5.5  # inside the moving part (it starts at 6 s; the window must fit in the 12 s video)
def test_best_window_picks_the_busiest_stretch():
    act = [0.0] * 10 + [5.0] * 6 + [0.0] * 4
    assert gameplay.best_window(act, 0.5, 2.0) == 5.0
    assert gameplay.best_window([1.0, 1.0], 0.5, 10.0) == 0.0
    assert gameplay.best_window([2.0, 2.0, 2.0, 2.0], 0.5, 1.0) == 0.0  # ties go to the earliest
async def test_a_single_clip_volume_applies_without_a_second_source(work, server):
    podcast = make_tone(work / "videos" / "podcast.mp4")
    async with Client(server) as c:
        pid = await ingest(c, podcast)
        base = {"video_id": pid, "start_s": 0, "end_s": 5, "captions": False, "reframe": "center"}
        full, half = sc(await c.call_tool("render_clip", base)), sc(await c.call_tool("render_clip", {**base, "volume": 0.5}))
    assert full["layout"] == "single" and half["volume"] == 0.5
    assert volume_db(half["path"], 1, 3) == pytest.approx(volume_db(full["path"], 1, 3) - 6.0, abs=1.0)
