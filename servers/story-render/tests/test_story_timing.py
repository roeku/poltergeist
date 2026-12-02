"""`story.timed_shots`: pairs a narration-timed `Story` with the `SceneGraph` `expand()` drew from it, as the video
renderer's `TimedShot` list. The render job calls this; it never derives timing itself (design 14.17)."""
from __future__ import annotations

import pytest

from story_render.story import Person, Story, StoryCast, StoryShot, expand, timed_shots


def _story(**overrides: object) -> Story:
    base = dict(
        title="t",
        shots=[
            StoryShot(framing="establishing_wide", start_s=0.0, reveal_s=[0.1, 0.4]),
            StoryShot(framing="person_close", cue="no one", cast=[], start_s=3.0, reveal_s=[3.1, 3.6, 4.0]),
        ],
        narration_s=6.0,
    )
    base.update(overrides)
    return Story(**base)


def test_timed_shots_pairs_each_shot_with_its_start_and_next_start_as_end() -> None:
    story = _story()
    graph, gaps = expand(story)
    ts = timed_shots(story, graph)
    assert gaps == []
    assert len(ts) == 2
    assert ts[0].start_s == 0.0
    assert ts[0].end_s == 3.0  # the next shot's start_s
    assert ts[1].start_s == 3.0
    assert ts[1].end_s == 6.0  # narration_s, since it is the last shot
    assert ts[0].word_times == (0.1, 0.4)
    assert ts[1].word_times == (3.1, 3.6, 4.0)


def test_timed_shots_raises_without_narration_s() -> None:
    story = _story(narration_s=None)
    graph, _ = expand(story)
    with pytest.raises(ValueError, match="narration_s"):
        timed_shots(story, graph)


def test_timed_shots_raises_when_a_shot_has_no_start_s() -> None:
    story = _story(shots=[StoryShot(framing="establishing_wide", start_s=None), StoryShot(framing="empty_mood", start_s=1.0)], narration_s=4.0)
    graph, _ = expand(story)
    with pytest.raises(ValueError, match=r"shots\[0\]\.start_s"):
        timed_shots(story, graph)


def test_timed_shots_shot_with_no_reveal_s_has_no_word_times() -> None:
    story = _story(shots=[StoryShot(framing="empty_mood", start_s=0.0)], narration_s=2.0)
    graph, _ = expand(story)
    ts = timed_shots(story, graph)
    assert ts[0].word_times == ()


def test_timed_shots_cast_still_resolves_through_expand() -> None:
    story = _story(cast=[StoryCast(id="moore")])
    story = story.model_copy(update={"shots": [story.shots[0].model_copy(update={"cast": [Person(cast_id="moore")]}), story.shots[1]]})
    graph, gaps = expand(story)
    assert gaps == []
    ts = timed_shots(story, graph)
    assert len(ts[0].shot.cast) == 1
def test_caption_words_page_by_three_and_follow_the_spoken_word() -> None:
    from story_render.video import caption_at
    story = _story(shots=[StoryShot(framing="empty_mood", start_s=0.0, reveal_s=[0.1, 0.5, 0.9, 1.3, 1.7], caption_words=["a", "b", "c", "d", "e"])], narration_s=3.0)
    graph, _ = expand(story)
    ts = timed_shots(story, graph)[0]
    assert ts.caption_words == ("a", "b", "c", "d", "e")
    assert caption_at(ts, None)[0].words == ["a", "b", "c"] and caption_at(ts, None)[1] is None
    cap, active = caption_at(ts, 1)
    assert cap.words == ["a", "b", "c"] and active == 1
    cap, active = caption_at(ts, 4)
    assert cap.words == ["d", "e"] and active == 1


def test_caption_words_and_reveal_s_must_match() -> None:
    with pytest.raises(ValueError, match="one entry per spoken word"):
        StoryShot(framing="empty_mood", start_s=0.0, reveal_s=[0.1], caption_words=["a", "b"])
