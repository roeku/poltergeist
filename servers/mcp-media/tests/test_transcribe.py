from __future__ import annotations

import time
from pathlib import Path
from types import SimpleNamespace

import anyio
import pytest
from mcp import Client

from mcp_media import transcribe
from mcp_media.server import build_server
from mcp_media.settings import Settings

from .conftest import SAMPLE, make_media, needs_ffmpeg

pytestmark = [pytest.mark.anyio, needs_ffmpeg]


def sc(r):
    return r.structured_content


def err(r):
    assert r.is_error, sc(r)
    return sc(r)["error"]


async def ingest(c: Client, path: Path) -> str:
    r = await c.call_tool("inspect_video", {"path": str(path)})
    assert not r.is_error, sc(r)
    return sc(r)["video_id"]


def fake_model(segments, language="en", duration=10.0, delay=0.0, calls=None):
    class FakeModel:
        def __init__(self, *a, **k):
            if calls is not None:
                calls.append(("init", a, k))

        def transcribe(self, path, **kw):
            if calls is not None:
                calls.append(("transcribe", path, kw))

            def gen():
                for s in segments:
                    if delay:
                        time.sleep(delay)
                    yield s

            return gen(), SimpleNamespace(language=language, duration=duration)

    return FakeModel


def seg(start, end, *words):
    ws = [SimpleNamespace(word=f" {w}", start=start + i * 0.3, end=start + i * 0.3 + 0.25, probability=0.9) for i, w in enumerate(words)]
    return SimpleNamespace(start=start, end=end, text=" ".join(words), words=ws)


# --- real model --------------------------------------------------------------------------------

@pytest.mark.slow
async def test_transcribes_the_fixture_with_word_timestamps_and_caches(slow_settings: Settings):
    server = build_server(slow_settings)
    events: list[float] = []

    async def on_progress(progress, total, message):
        events.append(progress)

    async with Client(server) as c:
        vid = await ingest(c, SAMPLE)
        r = await c.call_tool("transcribe_video", {"video_id": vid, "model_size": "tiny"}, progress_callback=on_progress)
        assert not r.is_error, sc(r)
        d = sc(r)
        assert d["type"] == "transcript" and d["language"] == "en" and d["cached"] is False
        assert "three seconds" in d["preview"].lower()
        assert d["word_count"] > 30 and d["transcript_id"].startswith("tr_")
        assert events and events == sorted(events) and len(set(events)) == len(events)  # strictly increasing

        again = await c.call_tool("transcribe_video", {"video_id": vid, "model_size": "tiny"})
        assert sc(again)["cached"] is True and sc(again)["transcript_id"] == d["transcript_id"]

        seg_r = await c.call_tool("get_transcript_segment", {"transcript_id": d["transcript_id"], "start_s": 0, "end_s": 20})
        words = sc(seg_r)["words"]
        assert all(w["end"] >= w["start"] for w in words)
        assert all(a["start"] <= b["start"] for a, b in zip(words, words[1:]))
        assert words[-1]["end"] <= 20.2

        part = await c.call_tool("get_transcript_segment", {"transcript_id": d["transcript_id"], "start_s": 2.0, "end_s": 5.0})
        inner = sc(part)["words"]
        assert 0 < len(inner) < len(words)
        assert all(w["end"] > 2.0 and w["start"] < 5.0 for w in inner)


@pytest.mark.slow
async def test_silent_audio_has_no_speech(slow_settings: Settings, tmp_path_factory):
    d = tmp_path_factory.mktemp("silent")
    f = make_media(d / "quiet.mp4", silent=True, seconds=4)
    s = Settings.from_env({
        "POLTERGEIST_DATA_DIR": str(slow_settings.data_dir), "POLTERGEIST_ALLOWED_ROOTS": str(d),
        "FFMPEG_BIN": slow_settings.ffmpeg_bin or "",
    })
    async with Client(build_server(s)) as c:
        vid = await ingest(c, f)
        r = await c.call_tool("transcribe_video", {"video_id": vid, "model_size": "tiny"})
    assert err(r)["code"] == "NO_SPEECH_DETECTED"


# --- fake model: fast, deterministic ------------------------------------------------------------

@pytest.fixture
def sample_in_root(work: Path) -> Path:
    f = work / "videos" / "sample.mp4"
    f.write_bytes(SAMPLE.read_bytes())
    return f


async def test_model_load_failure_reports_the_model_size(server, sample_in_root, monkeypatch):
    import faster_whisper

    def boom(*a, **k):
        raise OSError("no network")

    monkeypatch.setattr(faster_whisper, "WhisperModel", boom)
    async with Client(server) as c:
        vid = await ingest(c, sample_in_root)
        e = err(await c.call_tool("transcribe_video", {"video_id": vid, "model_size": "small"}))
    assert e["code"] == "MODEL_LOAD_FAILED" and e["details"]["model_size"] == "small"
    assert "no network" not in str(e)  # only the exception type is reported


async def test_cache_hit_does_not_touch_the_model(server, sample_in_root, monkeypatch):
    import faster_whisper

    calls: list = []
    monkeypatch.setattr(faster_whisper, "WhisperModel", fake_model([seg(0, 2, "hello", "world")], calls=calls))
    async with Client(server) as c:
        vid = await ingest(c, sample_in_root)
        first = sc(await c.call_tool("transcribe_video", {"video_id": vid, "model_size": "tiny"}))
        n = len(calls)
        second = sc(await c.call_tool("transcribe_video", {"video_id": vid, "model_size": "tiny"}))
        assert first["cached"] is False and second["cached"] is True
        assert len(calls) == n
        other = sc(await c.call_tool("transcribe_video", {"video_id": vid, "model_size": "tiny", "language": "en"}))
        assert other["cached"] is False and other["transcript_id"] != first["transcript_id"]


async def test_options_reach_whisper(server, sample_in_root, monkeypatch):
    import faster_whisper

    calls: list = []
    monkeypatch.setattr(faster_whisper, "WhisperModel", fake_model([seg(0, 2, "hi")], calls=calls))
    async with Client(server) as c:
        vid = await ingest(c, sample_in_root)
        await c.call_tool("transcribe_video", {"video_id": vid, "model_size": "base", "language": "tr", "vad": False})
    init = next(x for x in calls if x[0] == "init")
    assert init[1][0] == "base" and init[2]["device"] == "cpu" and init[2]["compute_type"] == "int8"
    tr = next(x for x in calls if x[0] == "transcribe")[2]
    assert tr["language"] == "tr" and tr["vad_filter"] is False and tr["word_timestamps"] is True


async def test_no_words_is_no_speech_detected(server, sample_in_root, monkeypatch):
    import faster_whisper

    monkeypatch.setattr(faster_whisper, "WhisperModel", fake_model([]))
    async with Client(server) as c:
        vid = await ingest(c, sample_in_root)
        assert err(await c.call_tool("transcribe_video", {"video_id": vid, "model_size": "tiny"}))["code"] == "NO_SPEECH_DETECTED"


async def test_cuda_on_macos_is_rejected(server, sample_in_root):
    import sys

    if sys.platform != "darwin":
        pytest.skip("macOS only")
    async with Client(server) as c:
        vid = await ingest(c, sample_in_root)
        e = err(await c.call_tool("transcribe_video", {"video_id": vid, "model_size": "tiny", "device": "cuda"}))
    assert e["code"] == "INVALID_INPUT"


@pytest.mark.parametrize("args", [
    {"video_id": "nope"},
    {"video_id": "0123456789abcdef", "model_size": "huge"},
    {"video_id": "0123456789abcdef", "language": "english"},
    {"video_id": "0123456789abcdef", "device": "tpu"},
])
async def test_transcribe_rejects_bad_input(server, args):
    async with Client(server) as c:
        assert err(await c.call_tool("transcribe_video", args))["code"] == "INVALID_INPUT"


async def test_unknown_video_id(server):
    async with Client(server) as c:
        assert err(await c.call_tool("transcribe_video", {"video_id": "0123456789abcdef"}))["code"] == "NOT_FOUND"


async def test_segment_validation(server, sample_in_root, monkeypatch):
    import faster_whisper

    monkeypatch.setattr(faster_whisper, "WhisperModel", fake_model([seg(0, 2, "a", "b", "c")]))
    async with Client(server) as c:
        vid = await ingest(c, sample_in_root)
        tid = sc(await c.call_tool("transcribe_video", {"video_id": vid, "model_size": "tiny"}))["transcript_id"]
        assert err(await c.call_tool("get_transcript_segment", {"transcript_id": tid, "start_s": 5, "end_s": 5}))["code"] == "INVALID_RANGE"
        assert err(await c.call_tool("get_transcript_segment", {"transcript_id": tid, "start_s": -1, "end_s": 5}))["code"] == "INVALID_INPUT"
        assert err(await c.call_tool("get_transcript_segment", {"transcript_id": "tr_0000000000000000", "start_s": 0, "end_s": 5}))["code"] == "NOT_FOUND"
        for bad in ["../../etc/passwd", "tr_../x", "TR_0123456789abcdef", "tr_short"]:
            assert err(await c.call_tool("get_transcript_segment", {"transcript_id": bad, "start_s": 0, "end_s": 5}))["code"] == "INVALID_INPUT"
        ok = sc(await c.call_tool("get_transcript_segment", {"transcript_id": tid, "start_s": 0, "end_s": 0.4}))
        assert [w["w"] for w in ok["words"]] == ["a", "b"]  # overlap rule, not containment
        assert ok["video_id"] == vid and ok["duration_s"] == 10.0  # callers need the length to validate ranges


async def test_long_transcripts_are_previewed_not_dumped(server, sample_in_root, monkeypatch):
    import faster_whisper

    segs = [seg(i * 3.0, i * 3.0 + 2.5, *["word"] * 8) for i in range(60)]
    monkeypatch.setattr(faster_whisper, "WhisperModel", fake_model(segs, duration=200.0))
    async with Client(server) as c:
        vid = await ingest(c, sample_in_root)
        d = sc(await c.call_tool("transcribe_video", {"video_id": vid, "model_size": "tiny"}))
    assert d["word_count"] == 480 and len(d["preview"]) == transcribe.PREVIEW_CHARS and d["preview_truncated"] is True


async def test_cancellation_leaves_no_partial_files_and_the_server_keeps_working(server, settings, sample_in_root, monkeypatch):
    import faster_whisper

    segs = [seg(i * 0.5, i * 0.5 + 0.4, "w") for i in range(40)]  # 2 s of work if nobody stops it
    monkeypatch.setattr(faster_whisper, "WhisperModel", fake_model(segs, duration=20.0, delay=0.05))
    async with Client(server) as c:
        vid = await ingest(c, sample_in_root)
        with anyio.move_on_after(0.5) as scope:
            await c.call_tool("transcribe_video", {"video_id": vid, "model_size": "tiny"})
        assert scope.cancelled_caught
        await anyio.sleep(2.5)  # long enough for an uncancelled run to finish and write its result
        tdir = settings.cache_dir / "transcripts"
        assert not tdir.exists() or [p.name for p in tdir.iterdir()] == []
        assert not sc(await c.call_tool("media_health", {})).get("error")
