from __future__ import annotations

import numpy as np
import pytest

from mcp_media.signals import neural


def synth(n_rows: int, onset_response_t: float, vertices: int = 60, seed: int = 0, until: float | None = None):
    """Quiet baseline, then a strong response pattern from `onset_response_t` on (optionally only until `until`)."""
    rng = np.random.default_rng(seed)
    preds = rng.normal(0, 0.3, (n_rows, vertices)).astype(np.float16)
    pattern = rng.normal(0, 1, vertices)
    for t in range(n_rows):
        if t >= onset_response_t and (until is None or t < until):
            preds[t] += (3 * pattern).astype(np.float16)
    return preds, [float(t) for t in range(n_rows)]


def test_energy_is_high_during_a_transient_response():
    preds, _ = synth(40, 15, until=20)  # a brief burst; energy is measured against the video's own mean
    e, _ = neural.energy_and_novelty(preds)
    assert e[15:20].mean() > e[:10].mean() * 2


def test_a_sustained_step_is_a_novelty_event_not_an_energy_event():
    # Documents why calibration uses novelty: half the video sits at each level, so both halves are equally far from the mean.
    e, nov = neural.energy_and_novelty(synth(30, 15)[0])
    assert e[20:].mean() == pytest.approx(e[:10].mean(), rel=0.2)
    assert nov.max() > 3 * np.median(nov)
    assert int(np.argmax(nov)) in (14, 15, 16)  # the jump is at row 15; smoothing spreads it over 3 samples


def test_lag_moves_the_response_back_to_the_stimulus_that_caused_it():
    preds, times = synth(30, 15)
    shifted = neural.reduce_to_tracks(preds, times, 5.0, 1.0, 30)["neural_novelty"]
    unshifted = neural.reduce_to_tracks(preds, times, 0.0, 1.0, 30)["neural_novelty"]
    assert neural.peak_time_s(shifted, 1.0) == pytest.approx(10.0, abs=1.1)
    assert neural.peak_time_s(unshifted, 1.0) == pytest.approx(15.0, abs=1.1)


def test_bins_without_data_stay_none_never_zero():
    t = neural.to_bins(np.array([1.0, 2.0]), np.array([10.0, 11.0]), 5.0, 1.0, 12)
    assert t[5] == 1.0 and t[6] == 2.0
    assert [i for i, v in enumerate(t) if v is None] == [0, 1, 2, 3, 4, 7, 8, 9, 10, 11]


def test_coarser_intervals_average_the_samples_in_a_bin():
    t = neural.to_bins(np.array([1.0, 3.0, 10.0]), np.array([4.2, 5.5, 9.0]), 0.0, 2.0, 5)
    assert t[2] == pytest.approx(2.0) and t[4] == pytest.approx(10.0)


def test_samples_that_map_before_the_start_are_dropped():
    assert neural.to_bins(np.array([1.0]), np.array([3.0]), 5.0, 1.0, 5) == [None] * 5


def test_standardize_gives_zero_mean_unit_variance_and_keeps_gaps():
    s = neural.standardize([1.0, 2.0, 3.0, None])
    ok = np.array([v for v in s if v is not None])
    assert abs(ok.mean()) < 1e-6 and ok.std() == pytest.approx(1.0, abs=1e-2) and s[3] is None
    assert neural.standardize([2.0, 2.0, 2.0]) == [0.0, 0.0, 0.0]  # constant: nothing to rank


def test_length_mismatch_is_an_error_not_a_silent_misalignment():
    with pytest.raises(ValueError):
        neural.reduce_to_tracks(np.zeros((3, 4), dtype=np.float16), [0.0, 1.0], 5.0, 1.0, 3)


def test_calibration_accepts_a_correct_lag_and_rejects_a_wrong_one():
    preds, times = synth(20, 10 + 5)  # stimulus onset at 10 s, response 5 s later
    ok = neural.calibration_error_s(preds, times, 5.0)
    assert ok["ok"] and abs(ok["onset_error_s"]) <= neural.CALIBRATION_TOLERANCE_S
    bad = neural.calibration_error_s(preds, times, 0.0)  # pretending there is no lag misplaces the onset by 5 s
    assert not bad["ok"] and bad["onset_error_s"] == pytest.approx(5.0, abs=1.1)
    late = neural.calibration_error_s(*synth(25, 22), 5.0)
    assert not late["ok"]


def test_calibration_with_too_few_predictions_fails_cleanly():
    r = neural.calibration_error_s(*synth(4, 2), 5.0)
    assert r["ok"] is False and r["reason"]
