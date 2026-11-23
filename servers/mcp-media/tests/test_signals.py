from __future__ import annotations

import subprocess
import urllib.request
from pathlib import Path
from types import SimpleNamespace

import pytest
from mcp import Client

from mcp_media.server import build_server
from mcp_media.settings import Settings

from .conftest import SAMPLE, ffmpeg_bin, needs_ffmpeg

pytestmark = [pytest.mark.anyio, needs_ffmpeg]


def sc(r):
    return r.structured_content


def err(r):
    assert r.is_error, sc(r)
    return sc(r)["error"]


def track(d, name):
    return next(t for t in d["tracks"] if t["name"] == name)


def seg(start, end, *words):
    ws = [SimpleNamespace(word=f" {w}", start=start + i * 0.3, end=start + i * 0.3 + 0.25, probability=0.9) for i, w in enumerate(words)]
    return SimpleNamespace(start=start, end=end, text=" ".join(words), words=ws)


@pytest.fixture
def fake_whisper(monkeypatch):
    import faster_whisper

    class FakeModel:
        def __init__(self, *a, **k): ...

        def transcribe(self, path, **kw):
            segs = [seg(0, 3, "what", "if", "i", "told", "you"), seg(5, 8, "three", "seconds", "decide", "everything")]
            return iter(segs), SimpleNamespace(language="en", duration=19.66)

    monkeypatch.setattr(faster_whisper, "WhisperModel", FakeModel)


@pytest.fixture
def sample(work: Path) -> Path:
    f = work / "videos" / "sample.mp4"
    f.write_bytes(SAMPLE.read_bytes())
    return f


async def prepare(c: Client, path: Path, transcribe: bool = True):
    vid = sc(await c.call_tool("inspect_video", {"path": str(path)}))["video_id"]
    tid = sc(await c.call_tool("transcribe_video", {"video_id": vid, "model_size": "tiny"}))["transcript_id"] if transcribe else None
    return vid, tid


async def test_all_tracks_share_one_grid_and_find_the_scene_cuts(server, sample, fake_whisper):
    async with Client(server) as c:
        vid, tid = await prepare(c, sample)
        r = await c.call_tool("analyze_signals", {"video_id": vid, "transcript_id": tid})
        assert not r.is_error, sc(r)
        d = sc(r)
    assert d["type"] == "signal_analysis" and d["bins"] == 20 and d["interval_s"] == 1.0 and d["cached"] is False
    for t in d["tracks"]:
        assert len(t["values"]) == 20, t["name"]  # 20 s of video, 1 s grid, no downsampling needed
    cuts = track(d, "scene_cuts")["values"]
    assert [i for i, v in enumerate(cuts) if v] == [8, 16]  # the fixture cuts at 8 s and 16 s
    loud = track(d, "loudness")["values"]
    assert all(-90.0 <= v <= 0.0 for v in loud) and max(loud) > -40  # there is real speech energy
    rate = track(d, "speech_rate")["values"]
    assert rate[1] > 0 and rate[12] == 0  # words in the first seconds, silence at 12 s
    assert all(0.0 <= p <= 1.0 for p in track(d, "pause_density")["values"])
    reasons = {u["signal"]: u["reason"] for u in d["unavailable_signals"]}
    assert reasons["neural_engagement"] == "tribe_disabled"
    assert reasons["face_center_x"] == "no_face_detected"  # solid-colour video


async def test_second_run_and_window_reuse_the_cache(server, sample, fake_whisper):
    async with Client(server) as c:
        vid, tid = await prepare(c, sample)
        a = sc(await c.call_tool("analyze_signals", {"video_id": vid, "transcript_id": tid}))
        b = sc(await c.call_tool("analyze_signals", {"video_id": vid, "transcript_id": tid}))
        assert a["analysis_id"] == b["analysis_id"] and b["cached"] is True
        other = sc(await c.call_tool("analyze_signals", {"video_id": vid, "transcript_id": tid, "interval_s": 2.0}))
        assert other["analysis_id"] != a["analysis_id"] and other["bins"] == 10
        w = sc(await c.call_tool("get_signal_window", {"analysis_id": a["analysis_id"], "start_s": 6, "end_s": 12}))
    assert w["type"] == "signal_window"
    assert w["tracks"]["scene_cuts"]["peak"] == 1.0 and w["tracks"]["scene_cuts"]["mean"] == pytest.approx(1 / 6, abs=0.01)
    assert w["tracks"]["loudness"]["coverage"] == 1.0 and w["tracks"]["loudness"]["z"] is not None
    assert len(w["tracks"]["loudness"]["series"]) == 6 and w["series_step_s"] == 1.0


async def test_without_a_transcript_speech_signals_are_listed_as_unavailable(server, sample):
    async with Client(server) as c:
        vid, _ = await prepare(c, sample, transcribe=False)
        d = sc(await c.call_tool("analyze_signals", {"video_id": vid, "face": False}))
    names = {t["name"] for t in d["tracks"]}
    assert {"loudness", "scene_cuts"} <= names and "speech_rate" not in names and "face_presence" not in names
    reasons = {u["signal"]: u["reason"] for u in d["unavailable_signals"]}
    assert reasons["speech_rate"] == "no_transcript" and reasons["face_presence"] == "face_disabled"


async def test_tribe_opt_in_without_a_worker_degrades_gracefully(server, sample, fake_whisper):
    async with Client(server) as c:
        vid, tid = await prepare(c, sample)
        d = sc(await c.call_tool("analyze_signals", {"video_id": vid, "transcript_id": tid, "face": False, "tribe_enabled": True}))
    assert "neural_engagement" not in {t["name"] for t in d["tracks"]}
    assert {u["signal"]: u["reason"] for u in d["unavailable_signals"]}["neural_engagement"] == "tribe_not_installed"


async def test_a_transcript_from_another_video_is_rejected(server, sample, work, fake_whisper):
    other = work / "videos" / "other.mp4"
    other.write_bytes(SAMPLE.read_bytes() + b"\x00")  # different bytes, so a different video_id
    async with Client(server) as c:
        _, tid = await prepare(c, sample)
        vid2, _ = await prepare(c, other, transcribe=False)
        e = err(await c.call_tool("analyze_signals", {"video_id": vid2, "transcript_id": tid}))
    assert e["code"] == "INVALID_INPUT"


@pytest.mark.parametrize("args", [
    {"video_id": "x"}, {"video_id": "0123456789abcdef", "interval_s": 0.1}, {"video_id": "0123456789abcdef", "interval_s": 99},
    {"video_id": "0123456789abcdef", "tribe_lag_seconds": 99}, {"video_id": "0123456789abcdef", "transcript_id": "../x"},
])
async def test_analyze_rejects_bad_input(server, args):
    async with Client(server) as c:
        assert err(await c.call_tool("analyze_signals", args))["code"] == "INVALID_INPUT"


async def test_window_validation(server):
    async with Client(server) as c:
        assert err(await c.call_tool("get_signal_window", {"analysis_id": "sg_0000000000000000", "start_s": 0, "end_s": 5}))["code"] == "NOT_FOUND"
        assert err(await c.call_tool("get_signal_window", {"analysis_id": "sg_0000000000000000", "start_s": 5, "end_s": 5}))["code"] == "INVALID_RANGE"
        for bad in ["../../x", "sg_short", "SG_0000000000000000"]:
            assert err(await c.call_tool("get_signal_window", {"analysis_id": bad, "start_s": 0, "end_s": 5}))["code"] == "INVALID_INPUT"


async def test_progress_is_strictly_increasing_and_not_flooded(server, sample, fake_whisper):
    seen: list[float] = []

    async def cb(progress, total, message):
        seen.append(progress)

    async with Client(server) as c:
        vid, tid = await prepare(c, sample)
        await c.call_tool("analyze_signals", {"video_id": vid, "transcript_id": tid}, progress_callback=cb)
    assert seen == sorted(seen) and len(set(seen)) == len(seen)
    assert len(seen) < 60


# --- real face detection ------------------------------------------------------------------------

LENA = "https://raw.githubusercontent.com/opencv/opencv/4.x/samples/data/lena.jpg"


@pytest.fixture(scope="module")
def lena(tmp_path_factory) -> Path:
    p = tmp_path_factory.mktemp("img") / "lena.jpg"
    try:
        urllib.request.urlopen(LENA, timeout=15).close()
        p.write_bytes(urllib.request.urlopen(LENA, timeout=30).read())
    except Exception:  # noqa: BLE001
        pytest.skip("could not download the OpenCV sample face image (offline)")
    return p


@pytest.mark.slow
async def test_detects_a_moving_face_and_reports_its_position(slow_settings: Settings, lena: Path, tmp_path_factory):
    d = tmp_path_factory.mktemp("facevid")
    out = d / "pan.mp4"
    # A 360 px face image sliding left to right across a 1280x720 canvas at 60 px/s, for 8 s, with a tone for audio.
    subprocess.run([
        ffmpeg_bin(), "-nostdin", "-v", "error", "-y", "-f", "lavfi", "-i", "color=c=black:s=1280x720:r=15:d=8", "-i", str(lena),
        "-f", "lavfi", "-i", "sine=f=300:d=8", "-filter_complex", "[1:v]scale=360:360[f];[0:v][f]overlay=x='t*60':y=180[v]",
        "-map", "[v]", "-map", "2:a", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", str(out),
    ], check=True)
    s = Settings.from_env({
        "POLTERGEIST_DATA_DIR": str(slow_settings.data_dir), "POLTERGEIST_ALLOWED_ROOTS": str(d), "FFMPEG_BIN": slow_settings.ffmpeg_bin or "",
    })
    async with Client(build_server(s)) as c:
        vid = sc(await c.call_tool("inspect_video", {"path": str(out)}))["video_id"]
        r = await c.call_tool("analyze_signals", {"video_id": vid})
        assert not r.is_error, sc(r)
        a = sc(r)
    pres = track(a, "face_presence")["values"]
    cx = track(a, "face_center_x")["values"]
    assert sum(pres) / len(pres) > 0.7, pres  # the face is on screen the whole time
    assert "face_center_x" not in {u["signal"] for u in a["unavailable_signals"]}
    seen = [(i, v) for i, v in enumerate(cx) if v is not None]
    assert seen[0][1] < seen[-1][1]  # it moves right
    for i, v in seen:
        expected = (i + 0.5) * 60 + 180  # centre of the face in canvas pixels
        assert abs(v * 1280 - expected) < 130, (i, v, expected)
