from __future__ import annotations

import numpy as np
import pytest

from mcp_media.signals import tracking
from mcp_media.signals.scenes import scene_density
from mcp_media.signals.speech import bins, speech_tracks
from mcp_media.signals.stats import downsample, summarize, window_stats


def w(text, start, end):
    return {"w": text, "start": start, "end": end}


def test_bins_round_up():
    assert bins(19.658, 1.0) == 20 and bins(20.0, 1.0) == 20 and bins(20.01, 1.0) == 21 and bins(0.2, 1.0) == 1 and bins(10, 2.5) == 4


def test_speech_rate_counts_words_in_a_three_second_window():
    words = [w("a", 0.0, 0.4), w("b", 0.5, 0.9), w("c", 1.0, 1.4), w("d", 1.5, 1.9), w("e", 2.0, 2.4), w("f", 2.5, 2.9)]
    rate, _ = speech_tracks(words, 1.0, 5)
    assert rate[1] == pytest.approx(2.0)  # bin 1 centred on 1.5 s covers [0, 3): six words / 3 s
    assert rate[4] < rate[1]  # speech has stopped by then


def test_pause_density_ignores_gaps_of_0_3_s_or_less_but_counts_real_pauses():
    talking = [w("a", 0.0, 0.5), w("b", 0.7, 1.2), w("c", 1.4, 2.0)]  # 0.2 s gaps are not pauses
    _, pause = speech_tracks(talking, 1.0, 2)
    assert pause == [0.0, 0.0]
    paused = [w("a", 0.0, 0.4), w("b", 1.6, 2.0)]
    _, pause = speech_tracks(paused, 1.0, 3)
    assert pause[0] == pytest.approx(0.6) and pause[1] == pytest.approx(0.6) and pause[2] == pytest.approx(1.0)  # bin 2 has no speech at all


def test_pause_density_is_a_fraction():
    _, pause = speech_tracks([w("a", 0.0, 0.1)], 1.0, 4)
    assert all(0.0 <= p <= 1.0 for p in pause) and pause[3] == 1.0


def test_scene_density_buckets_cuts_and_ignores_out_of_range():
    assert scene_density([8.0, 8.4, 16.0, 99.0, -1.0], 1.0, 20)[8] == 2
    assert sum(scene_density([8.0, 8.4, 16.0, 99.0, -1.0], 1.0, 20)) == 3


def test_summary_and_window_stats():
    vals = [1.0, 2.0, 3.0, 4.0, None, 6.0]
    s = summarize(vals)
    assert s["peak"] == 6.0 and s["peak_index"] == 5 and s["mean"] == pytest.approx(3.2)
    ws = window_stats(vals, s["mean"], s["std"], 0, 4)
    assert ws["mean"] == pytest.approx(2.5) and ws["slope_per_s"] == pytest.approx(1.0) and ws["coverage"] == 1.0
    assert ws["z"] < 0
    empty = window_stats([None, None], None, None, 0, 2)
    assert empty["mean"] is None and empty["coverage"] == 0.0
    assert summarize([None])["mean"] is None


def test_downsample_is_bounded_and_none_aware():
    ds, per = downsample([float(i) for i in range(1000)], 100)
    assert len(ds) <= 100 and per == 10
    assert downsample([1.0, 2.0], 100) == ([1.0, 2.0], 1)
    ds, _ = downsample([None] * 50 + [1.0] * 50, 2)
    assert ds == [None, 1.0]


# --- face track processing -----------------------------------------------------------------------

FPS = 5.0


def face(cx):
    return [cx, 0.4, 0.2, 0.9]


def test_to_bins_gives_presence_and_mean_centre():
    samples = [face(0.4)] * 5 + [None] * 5 + [face(0.6), face(0.8), None, None, None]
    pres, cx = tracking.to_bins(samples, FPS, 1.0, 3)
    assert pres == [1.0, 0.0, 0.4]
    assert cx[0] == pytest.approx(0.4) and cx[1] is None and cx[2] == pytest.approx(0.7)


def test_still_face_gives_a_still_camera():
    _, path = tracking.camera_path([face(0.7)] * 50, FPS)
    assert np.allclose(path, 0.7, atol=1e-6)


def test_small_wobble_inside_the_dead_zone_does_not_move_the_camera():
    rng = np.random.default_rng(1)
    samples = [face(0.5 + float(rng.uniform(-0.02, 0.02))) for _ in range(100)]
    _, path = tracking.camera_path(samples, FPS)
    assert path.max() - path.min() < 0.03


def test_pan_speed_is_capped():
    samples = [face(0.2)] * 10 + [face(0.9)] * 40
    t, path = tracking.camera_path(samples, FPS)
    speeds = np.abs(np.diff(path)) * FPS
    assert speeds.max() <= tracking.MAX_PAN_PER_S + 1e-9
    assert path[-1] > 0.8  # but it does get there


def test_single_frame_outlier_is_rejected_by_the_median():
    samples = [face(0.5)] * 20 + [face(0.95)] + [face(0.5)] * 20
    _, path = tracking.camera_path(samples, FPS)
    assert path.max() < 0.55


def test_short_gaps_are_bridged_and_long_gaps_return_to_centre():
    short = [face(0.3)] * 10 + [None] * 4 + [face(0.3)] * 10
    _, p = tracking.camera_path(short, FPS)
    assert np.allclose(p, 0.3, atol=0.02)
    long_gap = [face(0.9)] * 10 + [None] * 60
    _, p = tracking.camera_path(long_gap, FPS)
    assert p[-1] < p[9] and 0.45 < p[-1] < 0.9  # drifting back toward 0.5, rate-limited


def test_no_face_at_all_is_a_centred_camera():
    _, p = tracking.camera_path([None] * 30, FPS)
    assert np.allclose(p, 0.5)


def test_crop_positions_are_clamped_even_and_one_per_frame():
    src_w, crop_w = 1920, 608
    xs = tracking.crop_x_per_frame([face(0.99)] * 100, FPS, 2.0, 4.0, 30.0, src_w, crop_w)
    assert len(xs) == 120
    assert all(0 <= x <= src_w - crop_w and x % 2 == 0 for x in xs)
    xs = tracking.crop_x_per_frame([face(0.01)] * 100, FPS, 0.0, 2.0, 30.0, src_w, crop_w)
    assert all(x == 0 for x in xs)


def test_crop_positions_follow_the_clip_window_not_the_whole_video():
    # Face is on the left for the first 10 s and on the right afterwards.
    samples = [face(0.2)] * 50 + [face(0.8)] * 150
    left = tracking.crop_x_per_frame(samples, FPS, 0.0, 3.0, 30.0, 1920, 608)
    right = tracking.crop_x_per_frame(samples, FPS, 20.0, 3.0, 30.0, 1920, 608)
    assert np.mean(left) < np.mean(right)
