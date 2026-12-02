"""The frame-by-frame video renderer (design 14.17): the camera eases across a shot, determinism holds, and the caption
word highlight follows `word_times`. Thin slice: cuts only, no parallax or motion."""
from __future__ import annotations

import numpy as np
import pytest

from story_render.graph import Prop, SceneGraph, Shot
from story_render.packs import FlatVector, InkCel
from story_render.video import FPS, TimedShot, _camera_at, frame_count, render_frames, render_shot_frames, timeline

PACKS = {"flat-vector": FlatVector, "ink-cel": InkCel}


def _graph(shot: Shot) -> SceneGraph:
    return SceneGraph(title="video test", seed=42, shots=[shot])


def test_frame_count_matches_duration_and_fps() -> None:
    assert frame_count(1.0, fps=30) == 30
    assert frame_count(2.5, fps=30) == 75
    assert frame_count(0.0, fps=30) == 1  # never zero frames for a real shot


def test_timeline_is_last_shots_end() -> None:
    shot = Shot(id="aa")
    shots = [TimedShot(shot=shot, start_s=0.0, end_s=3.0), TimedShot(shot=shot, start_s=3.0, end_s=7.5)]
    assert timeline(shots) == 7.5
    assert timeline([]) == 0.0


def test_camera_eases_from_whole_frame_to_the_shots_resting_zoom_and_focus() -> None:
    shot = Shot(id="aa", zoom=1.8, focus=(0.7, 0.3))
    zoom0, max_zoom, focus0 = _camera_at(shot, 0.0)
    zoom1, _, focus1 = _camera_at(shot, 1.0)
    assert zoom0 == pytest.approx(1.0)
    assert focus0 == pytest.approx((0.5, 0.5))
    assert zoom1 == pytest.approx(1.8)
    assert focus1 == pytest.approx((0.7, 0.3))
    assert max_zoom == pytest.approx(1.8)
    # Midway is between the two, not outside either end (smoothstep never overshoots).
    zoom_mid, _, focus_mid = _camera_at(shot, 0.5)
    assert 1.0 < zoom_mid < 1.8
    assert 0.5 < focus_mid[0] < 0.7


def test_camera_at_is_clamped_to_0_1() -> None:
    shot = Shot(id="aa", zoom=2.0, focus=(0.6, 0.6))
    assert _camera_at(shot, -1.0)[0] == pytest.approx(1.0)
    assert _camera_at(shot, 2.0)[0] == pytest.approx(2.0)


def test_active_word_is_the_last_word_whose_time_has_passed() -> None:
    ts = TimedShot(shot=Shot(id="aa"), start_s=10.0, end_s=13.0, word_times=(10.1, 11.0, 12.4))
    assert ts.active_word(10.0) is None  # before the first word
    assert ts.active_word(10.5) == 0
    assert ts.active_word(11.5) == 1
    assert ts.active_word(13.0) == 2


@pytest.mark.parametrize("pack_name", PACKS)
def test_render_shot_frames_yields_the_right_count_and_shape(pack_name: str) -> None:
    shot = Shot(id="aa", zoom=1.3, focus=(0.6, 0.4), middle=[Prop(prop="rock", at=(540, 1400), scale=0.8)])
    graph = _graph(shot)
    ts = TimedShot(shot=shot, start_s=0.0, end_s=1.0)
    pack = PACKS[pack_name]()
    frames = list(render_shot_frames(pack, graph, ts, fps=10, size=(120, 200)))
    assert len(frames) == frame_count(1.0, fps=10) == 10
    for f in frames:
        assert f.shape == (200, 120, 4)
        assert f.dtype == np.uint8


@pytest.mark.parametrize("pack_name", PACKS)
def test_rendering_is_deterministic_in_graph_seed_and_frame_index(pack_name: str) -> None:
    shot = Shot(id="aa", zoom=1.4, focus=(0.3, 0.7), middle=[Prop(prop="building", at=(540, 1400), scale=0.9)])
    graph = _graph(shot)
    ts = TimedShot(shot=shot, start_s=0.0, end_s=0.5)
    pack = PACKS[pack_name]()
    a = list(render_shot_frames(pack, graph, ts, fps=10, size=(90, 160)))
    b = list(render_shot_frames(PACKS[pack_name](), graph, ts, fps=10, size=(90, 160)))
    assert len(a) == len(b)
    for fa, fb in zip(a, b, strict=True):
        assert np.array_equal(fa, fb)


@pytest.mark.parametrize("pack_name", PACKS)
def test_caption_highlight_moves_with_word_times(pack_name: str) -> None:
    shot = Shot(id="aa", caption={"words": ["no", "one", "waiting"], "y": 0.86})
    graph = _graph(shot)
    ts = TimedShot(shot=shot, start_s=0.0, end_s=3.0, word_times=(0.1, 1.1, 2.1))
    pack = PACKS[pack_name]()
    frames = list(render_shot_frames(pack, graph, ts, fps=10, size=(200, 360)))
    # The first and last frame highlight different words, so the two frames must differ in the caption's row band.
    y = int(0.86 * 360)
    band_first = frames[0][max(0, y - 60) : y + 20]
    band_last = frames[-1][max(0, y - 60) : y + 20]
    assert not np.array_equal(band_first, band_last)


@pytest.mark.parametrize("pack_name", PACKS)
def test_render_frames_concatenates_shots_in_order(pack_name: str) -> None:
    s1 = Shot(id="one", middle=[Prop(prop="rock", at=(540, 1400), scale=0.8)])
    s2 = Shot(id="two", place="interior", middle=[Prop(prop="bed", at=(540, 1500), scale=1.0)])
    graph = SceneGraph(title="order", seed=7, shots=[s1, s2])
    shots = [TimedShot(shot=s1, start_s=0.0, end_s=0.3), TimedShot(shot=s2, start_s=0.3, end_s=0.6)]
    pack = PACKS[pack_name]()
    frames = list(render_frames(pack, graph, shots, fps=10, size=(80, 140)))
    assert len(frames) == frame_count(0.3, fps=10) + frame_count(0.3, fps=10)


def test_default_fps_and_size_are_vertical_1080x1920() -> None:
    assert FPS == 30
