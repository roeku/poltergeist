from __future__ import annotations

import os
import subprocess
from pathlib import Path
from types import SimpleNamespace

import anyio
import numpy as np
import pytest
from mcp import Client

from mcp_media.cache import VideoRegistry, atomic_write_json
from mcp_media.server import build_server
from mcp_media.settings import Settings
from mcp_media.signals import faces

from .conftest import FFMPEG_FULL, SAMPLE, ffmpeg_bin, needs_libass

pytestmark = [pytest.mark.anyio, needs_libass]


def sc(r):
    return r.structured_content


def err(r):
    assert r.is_error, sc(r)
    return sc(r)["error"]


def seg(start, end, *words):
    ws = [SimpleNamespace(word=f" {w}", start=start + i * 0.3, end=start + i * 0.3 + 0.25, probability=0.9) for i, w in enumerate(words)]
    return SimpleNamespace(start=start, end=end, text=" ".join(words), words=ws)


@pytest.fixture
def fake_whisper(monkeypatch):
    import faster_whisper

    class FakeModel:
        def __init__(self, *a, **k): ...

        def transcribe(self, path, **kw):
            segs = [seg(1, 4, "what", "if", "I", "told", "you."), seg(5, 8, "three", "seconds", "decide", "everything.")]
            return iter(segs), SimpleNamespace(language="en", duration=19.66)

    monkeypatch.setattr(faster_whisper, "WhisperModel", FakeModel)


@pytest.fixture
def sample(work: Path) -> Path:
    f = work / "videos" / "sample.mp4"
    f.write_bytes(SAMPLE.read_bytes())
    return f


async def prepare(c: Client, path: Path):
    vid = sc(await c.call_tool("inspect_video", {"path": str(path)}))["video_id"]
    tid = sc(await c.call_tool("transcribe_video", {"video_id": vid, "model_size": "tiny"}))["transcript_id"]
    return vid, tid


def probe_streams(path: str) -> dict:
    out = subprocess.run([str(Path(FFMPEG_FULL).with_name("ffprobe")), "-v", "error", "-show_entries", "stream=codec_type,codec_name,profile,width,height:format=duration,format_name", "-of", "json", path], capture_output=True, text=True, check=True).stdout
    import json

    return json.loads(out)


def frame_rgb(path: str, t: float, w: int, h: int) -> np.ndarray:
    raw = subprocess.run([ffmpeg_bin(), "-nostdin", "-v", "error", "-ss", str(t), "-i", path, "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], capture_output=True, check=True).stdout
    return np.frombuffer(raw, dtype=np.uint8).reshape(h, w, 3)


# ---- the basics ----------------------------------------------------------------------------------

async def test_renders_a_1080x1920_clip_with_audio_captions_and_an_srt(server, settings, sample, fake_whisper):
    before = sample.read_bytes()
    async with Client(server) as c:
        vid, tid = await prepare(c, sample)
        r = await c.call_tool("render_clip", {"video_id": vid, "transcript_id": tid, "start_s": 0.5, "end_s": 8.5, "reframe": "center", "title": "Hook one"})
        assert not r.is_error, sc(r)
        d = sc(r)
    assert d["type"] == "clip" and (d["width"], d["height"]) == (1080, 1920) and d["cached"] is False and d["title"] == "Hook one"
    assert d["reframe_used"] == "center" and d["caption_cues"] >= 2 and d["duration_s"] == pytest.approx(8.0, abs=0.2)
    info = probe_streams(d["path"])
    kinds = {s["codec_type"]: s for s in info["streams"]}
    assert (kinds["video"]["width"], kinds["video"]["height"]) == (1080, 1920) and kinds["video"]["codec_name"] == "h264" and kinds["audio"]["codec_name"] == "aac"
    srt = Path(d["srt_path"]).read_text()
    assert srt.strip() and "what if I told you." in srt
    assert Path(d["path"]).parent == settings.output_dir and Path(d["srt_path"]).parent == settings.output_dir
    assert sample.read_bytes() == before
    leftovers = [p.name for p in settings.output_dir.iterdir() if ".tmp" in p.name]
    assert leftovers == [] and not any((settings.cache_dir / "tmp").iterdir())
    # faststart: moov atom comes before mdat
    head = Path(d["path"]).read_bytes()[:4096]
    assert head.find(b"moov") != -1 and (head.find(b"mdat") == -1 or head.find(b"moov") < head.find(b"mdat"))


async def test_captions_are_actually_burned_into_the_pixels(server, sample, fake_whisper):
    async with Client(server) as c:
        vid, tid = await prepare(c, sample)
        on = sc(await c.call_tool("render_clip", {"video_id": vid, "transcript_id": tid, "start_s": 0.5, "end_s": 6.5, "reframe": "center"}))
        off = sc(await c.call_tool("render_clip", {"video_id": vid, "start_s": 0.5, "end_s": 6.5, "reframe": "center", "captions": False}))
    assert off["srt_path"] is None and off["caption_cues"] == 0 and off["clip_id"] != on["clip_id"]
    a, b = frame_rgb(on["path"], 1.5, 1080, 1920).astype(int), frame_rgb(off["path"], 1.5, 1080, 1920).astype(int)
    diff = np.abs(a - b).sum(axis=2) > 120
    ys = np.where(diff.any(axis=1))[0]
    assert diff.sum() > 2000  # text pixels exist
    assert ys.min() > 1100  # in the lower part of the frame, not the top
    assert diff[:1000].sum() == 0  # and nowhere near the top


async def test_blur_fit_and_the_x_profile(server, sample, fake_whisper):
    async with Client(server) as c:
        vid, tid = await prepare(c, sample)
        blur = sc(await c.call_tool("render_clip", {"video_id": vid, "transcript_id": tid, "start_s": 0, "end_s": 6, "reframe": "blur"}))
        x = sc(await c.call_tool("render_clip", {"video_id": vid, "transcript_id": tid, "start_s": 0, "end_s": 6, "reframe": "center", "profile": "x"}))
    assert (blur["width"], blur["height"], blur["reframe_used"]) == (1080, 1920, "blur")
    px = frame_rgb(blur["path"], 3.0, 1080, 1920)
    sharp_band = px[800:1100].astype(int)  # the 16:9 picture sits in the middle; above it the blurred copy shows through
    assert np.abs(np.diff(px[200:400].astype(int), axis=1)).mean() < np.abs(np.diff(sharp_band, axis=1)).mean()
    v = {s["codec_type"]: s for s in probe_streams(x["path"])["streams"]}
    assert (x["width"], x["height"]) == (720, 1280) and (v["video"]["width"], v["video"]["height"]) == (720, 1280) and v["video"]["profile"] == "High"


async def test_identical_requests_hit_the_cache_without_rerendering(server, sample, fake_whisper):
    async with Client(server) as c:
        vid, tid = await prepare(c, sample)
        args = {"video_id": vid, "transcript_id": tid, "start_s": 1, "end_s": 7, "reframe": "center"}
        a = sc(await c.call_tool("render_clip", args))
        mtime = Path(a["path"]).stat().st_mtime_ns
        b = sc(await c.call_tool("render_clip", {**args, "title": "A new title"}))
        assert b["cached"] is True and b["clip_id"] == a["clip_id"] and b["title"] == "A new title"
        assert Path(b["path"]).stat().st_mtime_ns == mtime
        other = sc(await c.call_tool("render_clip", {**args, "end_s": 7.5}))
        styled = sc(await c.call_tool("render_clip", {**args, "caption_style": {"font_size": 90, "position": "top"}}))
    assert other["clip_id"] != a["clip_id"] and styled["clip_id"] != a["clip_id"]


async def test_a_range_with_no_speech_still_renders_and_says_why(server, sample, fake_whisper):
    async with Client(server) as c:
        vid, tid = await prepare(c, sample)
        d = sc(await c.call_tool("render_clip", {"video_id": vid, "transcript_id": tid, "start_s": 12, "end_s": 18, "reframe": "center"}))
    assert d["caption_cues"] == 0 and any("No speech" in n for n in d["notes"])


# ---- validation ----------------------------------------------------------------------------------

@pytest.mark.parametrize("start,end,why", [(0, 30, "past the end"), (25, 30, "starts after the end"), (5, 5.5, "too short"), (0, 19, "ok-len"), (-1, 5, "negative")])
async def test_range_validation(server, sample, fake_whisper, start, end, why):
    async with Client(server) as c:
        vid, tid = await prepare(c, sample)
        r = await c.call_tool("render_clip", {"video_id": vid, "transcript_id": tid, "start_s": start, "end_s": end, "reframe": "center"})
    if why == "ok-len":
        assert not r.is_error
    elif why == "negative":
        assert err(r)["code"] == "INVALID_INPUT"
    else:
        assert err(r)["code"] == "INVALID_RANGE", why


async def test_clips_longer_than_three_minutes_are_rejected(server, work):
    long = work / "videos" / "long.mp4"
    subprocess.run([ffmpeg_bin(), "-nostdin", "-v", "error", "-y", "-f", "lavfi", "-i", "color=s=160x90:r=5:d=200", "-f", "lavfi", "-i", "anullsrc=r=8000:cl=mono", "-t", "200", "-c:v", "libx264", "-c:a", "aac", str(long)], check=True)
    async with Client(server) as c:
        vid = sc(await c.call_tool("inspect_video", {"path": str(long)}))["video_id"]
        e = err(await c.call_tool("render_clip", {"video_id": vid, "start_s": 0, "end_s": 190, "captions": False}))
    assert e["code"] == "INVALID_RANGE" and "180" in e["message"]


async def test_captions_need_a_transcript_and_it_must_match_the_video(server, sample, work, fake_whisper):
    other = work / "videos" / "other.mp4"
    other.write_bytes(SAMPLE.read_bytes() + b"\x00")
    async with Client(server) as c:
        vid, tid = await prepare(c, sample)
        assert err(await c.call_tool("render_clip", {"video_id": vid, "start_s": 0, "end_s": 5}))["code"] == "INVALID_INPUT"
        vid2 = sc(await c.call_tool("inspect_video", {"path": str(other)}))["video_id"]
        assert err(await c.call_tool("render_clip", {"video_id": vid2, "transcript_id": tid, "start_s": 0, "end_s": 5}))["code"] == "INVALID_INPUT"
        assert err(await c.call_tool("render_clip", {"video_id": "0123456789abcdef", "start_s": 0, "end_s": 5, "captions": False}))["code"] == "NOT_FOUND"


@pytest.mark.parametrize("args", [{"reframe": "zoom"}, {"profile": "tiktok"}, {"caption_style": {"font_size": 1}}, {"caption_style": {"highlight_color": "javascript:1"}}, {"title": "x" * 500}, {"surprise": 1}])
async def test_render_rejects_bad_options(server, args):
    async with Client(server) as c:
        r = await c.call_tool("render_clip", {"video_id": "0123456789abcdef", "start_s": 0, "end_s": 5, **args})
    assert err(r)["code"] == "INVALID_INPUT"


# ---- ffmpeg problems -----------------------------------------------------------------------------

def wrapper(path: Path, body: str) -> str:
    path.write_text(f"#!/bin/sh\nREAL={FFMPEG_FULL}\n{body}\n")
    path.chmod(0o755)
    return str(path)


def settings_with(work: Path, ffmpeg: str) -> Settings:
    return Settings.from_env({
        "POLTERGEIST_DATA_DIR": str(work / "data"), "POLTERGEIST_OUTPUT_DIR": str(work / "data" / "clips"),
        "POLTERGEIST_ALLOWED_ROOTS": str(work / "videos"), "FFMPEG_BIN": ffmpeg, "FFPROBE_BIN": str(Path(FFMPEG_FULL).with_name("ffprobe")),
    })


async def test_a_build_without_libass_is_reported_but_uncaptioned_clips_still_work(work, sample, fake_whisper):
    fake = wrapper(work / "ffmpeg-nolibass", 'case "$*" in *-filters*) echo " .. crop             V->V       Crop"; echo " .. scale            V->V       Scale"; exit 0;; esac\nexec "$REAL" "$@"')
    async with Client(build_server(settings_with(work, fake))) as c:
        vid, tid = await prepare(c, sample)
        e = err(await c.call_tool("render_clip", {"video_id": vid, "transcript_id": tid, "start_s": 0, "end_s": 5}))
        assert e["code"] == "DEPENDENCY_MISSING" and "libass" in e["details"]["missing"] and "FFMPEG_BIN" in e["details"]["hint"]
        ok = await c.call_tool("render_clip", {"video_id": vid, "start_s": 0, "end_s": 5, "captions": False, "reframe": "center"})
        assert not ok.is_error, sc(ok)


async def test_ffmpeg_failure_is_render_failed_with_a_redacted_tail_and_no_partial_files(work, sample, fake_whisper):
    fake = wrapper(work / "ffmpeg-fails", 'case "$*" in *-filters*|*-version*) exec "$REAL" "$@";; esac\nfor a; do last="$a"; done\necho partial > "$last"\necho "boom while reading $HOME/secret/movie.mov" >&2\nexit 1')
    s = settings_with(work, fake)
    async with Client(build_server(s)) as c:
        vid, tid = await prepare(c, sample)
        e = err(await c.call_tool("render_clip", {"video_id": vid, "transcript_id": tid, "start_s": 0, "end_s": 5, "reframe": "center"}))
    assert e["code"] == "RENDER_FAILED" and e["details"]["exit_code"] == 1
    tail = " ".join(e["details"]["ffmpeg_tail"])
    assert "boom" in tail and str(Path.home()) not in tail and "~/secret/movie.mov" in tail
    assert [p.name for p in s.output_dir.iterdir()] == []
    assert not any((s.cache_dir / "tmp").iterdir())


async def test_cancelling_a_render_kills_ffmpeg_and_removes_partial_output(work, sample, fake_whisper):
    pidfile = work / "pid"
    fake = wrapper(work / "ffmpeg-slow", f'case "$*" in *-filters*|*-version*) exec "$REAL" "$@";; esac\nfor a; do last="$a"; done\necho partial > "$last"\necho $$ > {pidfile}\nexec sleep 60')
    s = settings_with(work, fake)
    async with Client(build_server(s)) as c:
        vid, tid = await prepare(c, sample)
        with anyio.move_on_after(1.5) as scope:
            await c.call_tool("render_clip", {"video_id": vid, "transcript_id": tid, "start_s": 0, "end_s": 5, "reframe": "center"})
        assert scope.cancelled_caught
        await anyio.sleep(1.0)
        pid = int(pidfile.read_text())
        with pytest.raises(ProcessLookupError):
            os.kill(pid, 0)
        assert [p.name for p in s.output_dir.iterdir()] == []
        assert not any((s.cache_dir / "tmp").iterdir())
        assert not sc(await c.call_tool("media_health", {})).get("error")  # still serving


# ---- face-following crop -------------------------------------------------------------------------

def make_gradient(dest: Path, seconds: int = 14) -> Path:
    """1280x720 video whose red channel rises left to right, so a crop's mean red tells us where it was taken from."""
    subprocess.run([
        ffmpeg_bin(), "-nostdin", "-v", "error", "-y", "-f", "lavfi", "-i", f"color=s=1280x720:r=30:d={seconds},format=gbrp,geq=r='255*X/W':g=60:b=60,format=yuv420p",
        "-f", "lavfi", "-i", f"sine=f=330:d={seconds}", "-c:v", "libx264", "-crf", "12", "-c:a", "aac", "-shortest", str(dest),
    ], check=True)
    return dest


def seed_faces(settings: Settings, video_id: str, centre_at):
    video = VideoRegistry(settings).get(video_id)
    n = int(video["info"]["duration_s"] * faces.FACE_FPS)
    samples = [None if (cx := centre_at(i / faces.FACE_FPS)) is None else [cx, 0.4, 0.2, 0.9] for i in range(n)]
    p = faces.raw_path(settings, video)
    p.parent.mkdir(parents=True, exist_ok=True)
    atomic_write_json(p, {"fps": faces.FACE_FPS, "frame_w": 640, "frame_h": 360, "samples": samples})


async def test_face_crop_follows_the_face_over_time_even_when_the_clip_starts_late(server, settings, work):
    src = make_gradient(work / "videos" / "grad.mp4")
    async with Client(server) as c:
        vid = sc(await c.call_tool("inspect_video", {"path": str(src)}))["video_id"]
        seed_faces(settings, vid, lambda t: 0.3 + 0.04 * t)  # drifts right, 0.3 -> 0.86 over 14 s
        r = await c.call_tool("render_clip", {"video_id": vid, "start_s": 4, "end_s": 10, "reframe": "face", "captions": False})
        assert not r.is_error, sc(r)
        d = sc(r)
    assert d["reframe_used"] == "face" and (d["width"], d["height"]) == (1080, 1920)
    first = frame_rgb(d["path"], 0.1, 1080, 1920)[:, :, 0].mean()
    last = frame_rgb(d["path"], 5.8, 1080, 1920)[:, :, 0].mean()
    # mean red / 255 is the horizontal centre of the crop. Source time 4 s -> face at 0.46; source time 9.8 s -> 0.69.
    assert abs(first / 255 - 0.46) < 0.07, first / 255
    assert abs(last / 255 - 0.69) < 0.07, last / 255
    assert last - first > 40  # clearly panned. If sendcmd used absolute time, the first frame would already sit at the end position.


async def test_face_crop_stays_inside_the_frame_at_the_edges(server, settings, work):
    src = make_gradient(work / "videos" / "grad.mp4", 8)
    async with Client(server) as c:
        vid = sc(await c.call_tool("inspect_video", {"path": str(src)}))["video_id"]
        seed_faces(settings, vid, lambda t: 0.99)
        d = sc(await c.call_tool("render_clip", {"video_id": vid, "start_s": 0, "end_s": 6, "reframe": "face", "captions": False}))
        mean = frame_rgb(d["path"], 3.0, 1080, 1920)[:, :, 0].mean() / 255
    assert 0.80 < mean <= 1.0  # pinned against the right edge, not black or wrapped


async def test_auto_picks_face_when_a_face_is_present_and_centre_otherwise(server, settings, work):
    src = make_gradient(work / "videos" / "grad.mp4", 10)
    async with Client(server) as c:
        vid = sc(await c.call_tool("inspect_video", {"path": str(src)}))["video_id"]
        seed_faces(settings, vid, lambda t: 0.6 if t < 5 else None)
        with_face = sc(await c.call_tool("render_clip", {"video_id": vid, "start_s": 0, "end_s": 5, "captions": False}))
        without = sc(await c.call_tool("render_clip", {"video_id": vid, "start_s": 5, "end_s": 10, "captions": False}))
        forced = sc(await c.call_tool("render_clip", {"video_id": vid, "start_s": 5, "end_s": 10, "captions": False, "reframe": "face"}))
    assert with_face["reframe_used"] == "face"
    assert without["reframe_used"] == "center" and any("face was visible in only" in n for n in without["notes"])
    assert forced["reframe_used"] == "center" and forced["reframe_requested"] == "face"
