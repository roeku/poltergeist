"""Contact sheets: one numbered still per shot with its caption and start time, per pack (design 14.17)."""
from __future__ import annotations

import numpy as np
import pytest

from story_render.contact import contact_sheet, contact_sheets, shot_caption, start_label
from story_render.story import Person, Story, StoryCast, StoryShot


def _story(timed: bool = True) -> Story:
    t = (lambda v: v) if timed else (lambda v: None)
    return Story(
        title="sheet", cast=[StoryCast(id="moore")], narration_s=t(9.0),
        shots=[
            StoryShot(framing="establishing_wide", start_s=t(0.0), caption_words=["a", "light"] if timed else None, reveal_s=[0.2, 0.6] if timed else None),
            StoryShot(framing="person_close", cue="then one night the keeper heard a knock at the door and nobody", cast=[Person(cast_id="moore")], start_s=t(3.5)),
            StoryShot(framing="empty_mood", cue="nobody stood", start_s=t(7.25)),
        ],
    )
def test_start_label_and_caption() -> None:
    assert start_label(None) == "--:--"
    assert start_label(75.25) == "1:15.2" or start_label(75.25) == "1:15.3"
    s = _story()
    assert shot_caption(s, 0) == "a light"
    assert shot_caption(s, 1).endswith("…") and len(shot_caption(s, 1)) <= 44
    assert shot_caption(Story(title="x", shots=[StoryShot(framing="interior")]), 0) == "interior"
@pytest.mark.parametrize("pack", ["flat-vector", "ink-cel"])
def test_sheet_has_one_cell_per_shot_and_is_deterministic(pack: str) -> None:
    a = contact_sheet(_story(), pack, cols=2, thumb_w=120)
    b = contact_sheet(_story(), pack, cols=2, thumb_w=120)
    assert np.array_equal(a, b)
    assert a.shape[1] == 2 * 120 + 3 * 16
    rows_two = contact_sheet(_story(), pack, cols=3, thumb_w=120)
    assert rows_two.shape[0] < a.shape[0]  # three columns fit three shots in one row
    assert a[..., :3].std() > 10  # not blank


def test_untimed_story_still_gets_a_sheet_and_packs_differ() -> None:
    sheets = contact_sheets(_story(timed=False), cols=3, thumb_w=120)
    assert set(sheets) == {"flat-vector", "ink-cel"}
    assert not np.array_equal(sheets["flat-vector"], sheets["ink-cel"])


def test_bad_arguments_are_refused() -> None:
    with pytest.raises(ValueError):
        contact_sheet(_story(), "watercolour")
    with pytest.raises(ValueError):
        contact_sheet(_story(), "ink-cel", cols=0)
