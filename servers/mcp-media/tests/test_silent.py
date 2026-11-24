"""A video with no audio track (a screen recording, for example) can be inspected, analysed and cut; only transcription is refused."""
from __future__ import annotations

import json
import subprocess
from pathlib import Path

import pytest
from mcp import Client

from .conftest import ffmpeg_bin, make_media, needs_ffmpeg

pytestmark = [pytest.mark.anyio, needs_ffmpeg]
def sc(r):
    return r.structured_content
async def test_a_silent_video_is_inspected_analysed_and_cut_but_not_transcribed(work: Path, server):
    f = make_media(work / "videos" / "screen.mp4", audio=False, seconds=4)
    async with Client(server) as c:
        info = await c.call_tool("inspect_video", {"path": str(f)})
        assert not info.is_error, sc(info)
        d = sc(info)
        assert (d["has_audio"], d["audio_codec"], d["has_video"]) == (False, None, True)
        vid = d["video_id"]

        tr = await c.call_tool("transcribe_video", {"video_id": vid, "model_size": "tiny"})
        assert tr.is_error and sc(tr)["error"]["code"] == "NO_AUDIO"
        assert "render_clip" in sc(tr)["error"]["message"]

        an = await c.call_tool("analyze_signals", {"video_id": vid, "face": False})
        assert not an.is_error, sc(an)
        a = sc(an)
        missing = {u["signal"]: u["reason"] for u in a["unavailable_signals"]}
        assert missing["loudness"] == "no_audio"

        peaks = sc(await c.call_tool("get_waveform_peaks", {"video_id": vid, "samples": 100}))
        assert peaks["peaks"] == [0.0] * 100

        clip = await c.call_tool("render_clip", {"video_id": vid, "start_s": 0, "end_s": 3, "reframe": "center"})  # captions left on
        assert not clip.is_error, sc(clip)
        assert sc(clip)["caption_cues"] == 0
        assert any("no sound" in n for n in sc(clip)["notes"])
        out = Path(sc(clip)["path"].replace("~", str(Path.home()), 1))
    probe = subprocess.run([str(Path(ffmpeg_bin()).with_name("ffprobe")), "-v", "error", "-show_streams", "-of", "json", str(out)], capture_output=True, text=True, check=True)
    streams = {s["codec_type"]: s for s in json.loads(probe.stdout)["streams"]}
    assert (streams["video"]["width"], streams["video"]["height"]) == (1080, 1920)
    assert streams["audio"]["codec_name"] == "aac"  # a silent track, so the clip plays the same as any other
