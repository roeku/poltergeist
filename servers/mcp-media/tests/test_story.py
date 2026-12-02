"""Illustrated story videos (design 14.17): story_render draws every frame, this module pipes them into ffmpeg with the
narration. A real (tiny) render, cache reuse, and the input checks that must fail before a job is started."""
from __future__ import annotations

import json
from pathlib import Path

import pytest

from mcp_media.errors import MediaError
from mcp_media.ffmpeg import Toolchain
from mcp_media.render import proxy as proxymod
from mcp_media.render import story as storymod
from mcp_media.settings import Settings

from .conftest import ffmpeg_bin, needs_ffmpeg
from .test_render import probe_streams

pytestmark = [needs_ffmpeg]


def _story(n_shots: int = 2, shot_s: float = 2.0, caption: bool = False) -> dict:
    """At least `storymod.MIN_STORY_S` long in total, so a valid test story never trips the minimum-length check."""
    shots = []
    t = 0.0
    for _i in range(n_shots):
        shot: dict = {"framing": "empty_mood", "things": [], "cast": [], "start_s": t}
        if caption:
            shot["things"] = [{"kind": "rock"}]
        t += shot_s
        shots.append(shot)
    return {"v": 1, "title": "Test story", "place": "sea", "time": "night", "cast": [], "shots": shots, "narration_s": t}


def _ingest_source(tc: Toolchain, settings: Settings, work: Path, seconds: float = 2.0) -> dict:
    """A minimal registry-less 'source' dict shaped like `prepare_audio` expects (path, info, sha256)."""
    import hashlib
    import subprocess

    path = work / "videos" / "narration.wav"
    subprocess.run([ffmpeg_bin(), "-nostdin", "-v", "error", "-y", "-f", "lavfi", "-i", f"sine=f=440:r=16000:d={seconds}", str(path)], check=True)
    sha = hashlib.sha256(path.read_bytes()).hexdigest()
    return {"path": str(path), "sha256": sha, "video_id": sha[:16], "info": {"has_audio": True, "duration_s": seconds}}


def test_parse_story_rejects_extra_fields_and_bad_shapes():
    with pytest.raises(MediaError) as ei:
        storymod.parse_story({"v": 1, "title": "t", "shots": [{"framing": "nope"}], "not_a_field": True})
    assert ei.value.code == "INVALID_INPUT"


def test_validate_rejects_a_story_with_no_narration_timing(settings: Settings):
    story = storymod.parse_story({"v": 1, "title": "t", "shots": [{"framing": "empty_mood"}]})  # no start_s, no narration_s
    with pytest.raises(MediaError) as ei:
        storymod.validate(story, "flat-vector", None)
    assert ei.value.code == "INVALID_INPUT"


def test_validate_rejects_an_unknown_pack(settings: Settings):
    story = storymod.parse_story(_story())
    with pytest.raises(MediaError) as ei:
        storymod.validate(story, "oil-painting", None)
    assert "pack" in ei.value.message


def test_validate_rejects_a_story_shorter_than_the_minimum(settings: Settings):
    story = storymod.parse_story({"v": 1, "title": "t", "shots": [{"framing": "empty_mood", "start_s": 0.0}], "narration_s": 0.5})
    with pytest.raises(MediaError) as ei:
        storymod.validate(story, "flat-vector", None)
    assert ei.value.code == "INVALID_RANGE"


def test_validate_rejects_audio_whose_length_disagrees_with_the_timed_story(settings: Settings):
    story = storymod.parse_story(_story(n_shots=3))  # narration_s = 3.0
    with pytest.raises(MediaError) as ei:
        storymod.validate(story, "flat-vector", 10.0)
    assert ei.value.code == "INVALID_INPUT"
    assert "mismatch" in str(ei.value.details["fields"][0]["reason"])


def test_resolve_audio_rejects_an_unknown_id(settings: Settings):
    with pytest.raises(MediaError) as ei:
        storymod.resolve_audio(settings, "audio_" + "0" * 16)
    assert ei.value.code == "NOT_FOUND"


@pytest.mark.slow
def test_renders_a_1080x1920_mp4_with_no_audio(settings: Settings, work: Path):
    tc = Toolchain(settings)
    rec = storymod.render(settings, tc, _story(n_shots=2), "flat-vector", None)
    assert rec["kind"] == "story" and rec["width"] == 1080 and rec["height"] == 1920
    assert Path(rec["path"]).exists()
    streams = probe_streams(rec["path"])
    kinds = {s["codec_type"] for s in streams["streams"]}
    assert "video" in kinds and "audio" not in kinds
    assert rec["gaps"] == []
    # Rendering again returns the cached file (same key), not a second render.
    rec2 = storymod.render(settings, tc, _story(n_shots=2), "flat-vector", None)
    assert rec2["cached"] is True and rec2["path"] == rec["path"]


@pytest.mark.slow
@pytest.mark.anyio
async def test_renders_with_narration_audio_muxed_in(settings: Settings, work: Path):
    tc = Toolchain(settings)
    source = _ingest_source(tc, settings, work, seconds=4.0)
    prepared = await proxymod.prepare_audio(settings, tc, source)
    rec = storymod.render(settings, tc, _story(n_shots=2, shot_s=2.0), "flat-vector", prepared["audio_id"])
    streams = probe_streams(rec["path"])
    kinds = {s["codec_type"] for s in streams["streams"]}
    assert "audio" in kinds
    assert abs(float(streams["format"]["duration"]) - 4.0) < 0.5


@pytest.mark.slow
def test_a_gap_is_reported_for_an_unknown_noun_but_still_renders(settings: Settings):
    tc = Toolchain(settings)
    story = _story()
    story["shots"][0]["things"] = [{"kind": "unknown_noun_xyz"}]
    rec = storymod.render(settings, tc, story, "flat-vector", None)
    assert Path(rec["path"]).exists()
    assert any("unknown_noun_xyz" in g["reason"] for g in rec["gaps"])
    assert any("unknown_noun_xyz" in n for n in rec["notes"])


@pytest.mark.slow
def test_progress_callback_is_called_with_increasing_fractions(settings: Settings):
    tc = Toolchain(settings)
    seen: list[float] = []
    storymod.render(settings, tc, _story(), "flat-vector", None, on_progress=seen.append)
    assert seen, "on_progress was never called"
    assert seen == sorted(seen)
    assert seen[-1] <= 1.0


@pytest.mark.slow
def test_both_packs_render_the_same_story_to_different_files(settings: Settings):
    tc = Toolchain(settings)
    story = _story()
    a = storymod.render(settings, tc, story, "flat-vector", None)
    b = storymod.render(settings, tc, story, "ink-cel", None)
    assert a["path"] != b["path"]
    assert a["pack"] == "flat-vector" and b["pack"] == "ink-cel"


@pytest.mark.slow
def test_result_metadata_round_trips_through_json(settings: Settings):
    tc = Toolchain(settings)
    rec = storymod.render(settings, tc, _story(), "flat-vector", None)
    meta_path = Path(rec["path"]).with_suffix(".json")
    assert json.loads(meta_path.read_text())["clip_id"] == rec["clip_id"]
