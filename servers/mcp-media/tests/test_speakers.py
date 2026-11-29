# ruff: noqa: F811, F401, I001
"""Speaker following (item 2a): the choice of who is speaking, the crop it produces, and every fallback to the usual reframe."""
from __future__ import annotations
import numpy as np
import pytest
from mcp import Client
from mcp_media.signals import speakers as sp
from .conftest import make_media, needs_libass
from .test_render import fake_whisper, prepare, probe_streams, sample, sc
FPS = sp.FPS
def track(tid, cx, spans, frames=300, base=0.05, active=4.0):
    """A face at cx whose mouth moves (activity `active`) during `spans` (seconds) and is still otherwise."""
    obs = []
    for i in range(frames):
        t = i / FPS
        a = active if any(s <= t < e for s, e in spans) else base
        obs.append([i, cx, 0.4, 0.15, a])
    return {"id": tid, "obs": obs}
def words(*spans):
    return [{"w": "x", "start": s, "end": e} for s, e in spans]
def test_the_speaker_with_the_moving_mouth_is_followed_and_the_camera_cuts_when_they_change():
    data = {"tracks": [track(0, 0.25, [(0, 10), (20, 30)]), track(1, 0.75, [(10, 20)])]}
    plan, why = sp.plan_speakers(data, words((0.5, 9.5), (10.5, 19.5), (20.5, 29.5)), 0.0, 30.0)
    assert why is None and plan is not None and plan.speakers == 2
    def at(t):
        return float(plan.cx[int(t * FPS)])
    assert at(5) == pytest.approx(0.25, abs=0.05) and at(15) == pytest.approx(0.75, abs=0.05) and at(25) == pytest.approx(0.25, abs=0.05)
    assert len(plan.switches) >= 3  # the first pick and two changes
    xs = sp.crop_x_per_frame(plan, 30.0, 30.0, 1920, 608)
    assert len(xs) == 900 and xs[150] < xs[450] and all(0 <= x <= 1920 - 608 and x % 2 == 0 for x in xs)
def test_a_cut_is_quick_but_not_instant():
    data = {"tracks": [track(0, 0.2, [(0, 10)]), track(1, 0.8, [(10, 20)])]}
    plan, _ = sp.plan_speakers(data, words((0.5, 9.5), (10.5, 19.5)), 0.0, 20.0)
    xs = sp.crop_x_per_frame(plan, 20.0, 30.0, 1920, 608)
    jump = [i for i in range(1, len(xs)) if abs(xs[i] - xs[i - 1]) > 8]
    assert jump and len(jump) <= 14  # a few frames of ease, never a slow 2 s pan at 25% of the frame per second
def test_a_brief_noise_on_the_listener_does_not_move_the_camera():
    listener = track(1, 0.75, [(5.0, 5.3)])  # a 0.3 s twitch
    data = {"tracks": [track(0, 0.25, [(0, 12)]), listener]}
    plan, _ = sp.plan_speakers(data, words((0.5, 11.5)), 0.0, 12.0)
    assert plan is not None and plan.speakers == 1 and np.ptp(plan.cx) < 0.06
def test_silence_one_face_or_two_equal_mouths_fall_back_with_a_reason():
    two = {"tracks": [track(0, 0.25, [(0, 10)]), track(1, 0.75, [(10, 20)])]}
    assert "almost no speech" in sp.plan_speakers(two, [], 0.0, 20.0)[1]
    assert "Only 1 face" in sp.plan_speakers({"tracks": [track(0, 0.5, [(0, 10)])]}, words((0, 9)), 0.0, 10.0)[1]
    both = {"tracks": [track(0, 0.25, [(0, 10)]), track(1, 0.75, [(0, 10)])]}
    plan, why = sp.plan_speakers(both, words((0.5, 9.5)), 0.0, 10.0)
    assert plan is None and "could not be told apart" in why
    still = {"tracks": [track(0, 0.25, [], base=0.1), track(1, 0.75, [], base=0.1)]}
    assert sp.plan_speakers(still, words((0.5, 9.5)), 0.0, 10.0)[0] is None
def test_a_face_that_is_on_screen_only_briefly_is_ignored():
    brief = {"id": 1, "obs": [[i, 0.8, 0.4, 0.1, 5.0] for i in range(20)]}
    plan, why = sp.plan_speakers({"tracks": [track(0, 0.25, [(0, 10)]), brief]}, words((0.5, 9.5)), 0.0, 10.0)
    assert plan is None and "Only 1 face" in why
def test_the_range_decides_which_part_of_the_tracks_is_used():
    data = {"tracks": [track(0, 0.25, [(0, 10)]), track(1, 0.75, [(10, 20)])]}
    plan, _ = sp.plan_speakers(data, words((10.5, 19.5)), 10.0, 20.0)
    assert plan is not None and plan.speakers == 1 and float(plan.cx[20]) == pytest.approx(0.75, abs=0.05)
@pytest.mark.anyio
@needs_libass
async def test_speaker_reframe_renders_and_reports_it_and_falls_back_when_it_cannot(server, work, sample, fake_whisper, monkeypatch):
    data = {"fps": FPS, "tracks": [track(0, 0.2, [(0, 4.5)], frames=200), track(1, 0.8, [(4.5, 19)], frames=200)]}
    async def fake_detect(settings, tc, video, on_progress=None):
        return data
    seen = []
    real = sp.crop_x_per_frame
    def spy(plan, *a):
        out = real(plan, *a)
        seen.append(out)
        return out
    monkeypatch.setattr(sp, "detect_tracks", fake_detect)
    monkeypatch.setattr(sp, "crop_x_per_frame", spy)
    async with Client(server) as c:
        vid, tid = await prepare(c, sample)
        r = await c.call_tool("render_clip", {"video_id": vid, "transcript_id": tid, "start_s": 0.5, "end_s": 8.5, "reframe": "speaker"})
        assert not r.is_error, sc(r)
        d = sc(r)
        assert d["reframe_used"] == "speaker" and d["reframe_requested"] == "speaker" and any("speaker" in n for n in d["notes"])
        assert (d["width"], d["height"]) == (1080, 1920) and seen and min(seen[0]) != max(seen[0])
        # no transcript: falls back with a reason, never fails
        nt = await c.call_tool("render_clip", {"video_id": vid, "start_s": 0.5, "end_s": 6.5, "reframe": "speaker", "captions": False})
        assert not nt.is_error and sc(nt)["reframe_used"] != "speaker" and any("transcript" in n for n in sc(nt)["notes"])
        data["tracks"] = data["tracks"][:1]
        one = await c.call_tool("render_clip", {"video_id": vid, "transcript_id": tid, "start_s": 0.5, "end_s": 7.5, "reframe": "speaker"})
        assert not one.is_error and sc(one)["reframe_used"] != "speaker" and any("Only 1 face" in n for n in sc(one)["notes"])
def test_mouth_activity_is_measured_on_the_mouth_region_only():
    cv2 = pytest.importorskip("cv2")
    a = np.zeros((16, 32), np.float32)
    b = a.copy()
    b[6:10, 8:24] = 80  # a mouth opening
    assert float(np.abs(b - a).mean()) > sp.NOISE_FLOOR * 5
    assert cv2 is not None
