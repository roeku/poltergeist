"""Breadth (design 14.17, 42.5.5): the day setting end to end, every era/costume pairing, and the fixes the approved
cmp2 comparison needed (stair placement, the ink rim light, the flat sleeve) checked under the generic parts vocabulary."""
from __future__ import annotations

import itertools

import numpy as np
import pytest

from story_render import parts
from story_render.graph import Cast, Light, Prop, SceneGraph, Shot, Sky
from story_render.packs import FlatVector, InkCel
from story_render.story import Person, Story, StoryCast, StoryShot, Thing, expand, timed_shots
from story_render.video import render_frames

PACKS = {"flat-vector": FlatVector, "ink-cel": InkCel}
ERAS = ["1900", "modern"]
COSTUMES = ["work", "oilskin", "civilian"]


def _graph(*shots: Shot) -> SceneGraph:
    return SceneGraph(title="breadth", seed=3, shots=list(shots))


def _luma(a: np.ndarray) -> float:
    return float(a[..., :3].astype(float).mean())


# ---------------------------------------------------------------------------------------------------- day, end to end
def _story(time: str) -> Story:
    return Story(
        title="day", time=time, place="sea", cast=[StoryCast(id="moore", era="1900", costume="work")], narration_s=2.4,
        shots=[
            StoryShot(framing="establishing_wide", start_s=0.0, things=[Thing(kind="tower", lit=True), Thing(kind="boat")]),
            StoryShot(framing="person_close", start_s=1.2, cast=[Person(cast_id="moore")], transition="zoom"),
        ],
    )


def test_day_story_expands_to_a_day_sky_with_a_sun() -> None:
    graph, gaps = expand(_story("day"))
    assert gaps == []
    for shot in graph.shots:
        assert shot.sky.kind == "day_clear" and shot.sky.sun is not None and shot.sky.moon is None


@pytest.mark.parametrize("name", PACKS)
def test_day_stills_are_brighter_and_bluer_than_night(name: str) -> None:
    pack = PACKS[name]()
    night, _ = expand(_story("night"))
    day, _ = expand(_story("day"))
    for i in range(2):
        n, d = pack.render(night, night.shots[i]), pack.render(day, day.shots[i])
        assert _luma(d) > _luma(n) * 1.5, (name, i)
    sky = pack.render(day, day.shots[0])[:300, :, :3].astype(float).mean(axis=(0, 1))
    assert sky[2] > sky[0]  # a day sky is blue, not the night's violet-red horizon


@pytest.mark.parametrize("name", PACKS)
def test_day_video_frames_render_with_motion_and_transition(name: str) -> None:
    pack = PACKS[name]()
    story = _story("day")
    graph, _ = expand(story)
    frames = list(render_frames(pack, graph, timed_shots(story, graph), fps=5))
    assert len(frames) == 12 and all(f.shape == (1920, 1080, 4) for f in frames)
    assert _luma(frames[2]) > 90  # daylight, not the night palette
    assert not np.array_equal(frames[0], frames[-1])


def test_day_overcast_is_greyer_than_clear() -> None:
    pack = FlatVector()
    clear = Shot(id="aa", place="land", sky=Sky(kind="day_clear", sun=(800, 300), stars=0))
    grey = Shot(id="bb", place="land", sky=Sky(kind="day_overcast", stars=0))
    g = _graph(clear, grey)
    c, o = pack.render(g, clear)[:300, :, :3].astype(float), pack.render(g, grey)[:300, :, :3].astype(float)
    assert (c[..., 2] - c[..., 0]).mean() > (o[..., 2] - o[..., 0]).mean() + 15


def test_night_is_unchanged_by_the_day_support() -> None:
    """The night palette stays the class palette: a day shot never leaks into the next night shot."""
    pack = FlatVector()
    day = Shot(id="aa", place="land", sky=Sky(kind="day_clear", stars=0), back=[Prop(prop="tower", at=(540, 1500), scale=0.8)])
    night = Shot(id="bb", place="land", sky=Sky(kind="night_dusk", stars=0), back=[Prop(prop="tower", at=(540, 1500), scale=0.8)])
    g = _graph(day, night)
    before = pack.render(g, night)
    pack.render(g, day)
    assert np.array_equal(before, pack.render(g, night))


# ------------------------------------------------------------------------------------------- era and costume pairings
@pytest.mark.parametrize("name", PACKS)
def test_every_era_and_costume_pairing_draws(name: str) -> None:
    pack = PACKS[name]()
    out = {}
    for era, costume in itertools.product(ERAS, COSTUMES):
        shot = Shot(id="aa", cast=[Cast(id="aa", era=era, costume=costume, at=(540, 1250), scale=1.0)])
        out[(era, costume)] = pack.render(_graph(shot), shot)
        assert out[(era, costume)].shape == (1920, 1080, 4)
    # Oilskin differs from everything else in either era. The peaked cap is the one era-specific piece and it goes only with
    # 1900 work clothes, so modern "work" draws the same as "civilian" (a known limit: no distinct modern work wear yet).
    for era in ERAS:
        assert not np.array_equal(out[(era, "oilskin")], out[(era, "civilian")])
        assert not np.array_equal(out[(era, "oilskin")], out[(era, "work")])
    assert not np.array_equal(out[("1900", "work")], out[("1900", "civilian")])
    assert np.array_equal(out[("modern", "work")], out[("modern", "civilian")])
    assert not np.array_equal(out[("1900", "work")], out[("modern", "work")])
    assert np.array_equal(out[("1900", "civilian")], out[("modern", "civilian")])
    assert np.array_equal(out[("1900", "oilskin")], out[("modern", "oilskin")])


@pytest.mark.parametrize("era,costume", list(itertools.product(ERAS, COSTUMES)))
def test_story_cast_carries_era_and_costume_into_the_graph(era: str, costume: str) -> None:
    story = Story(title="t", cast=[StoryCast(id="moore", era=era, costume=costume)], shots=[StoryShot(framing="person_close", cast=[Person(cast_id="moore")])])
    graph, gaps = expand(story)
    assert gaps == [] and (graph.shots[0].cast[0].era, graph.shots[0].cast[0].costume) == (era, costume)


def test_only_work_clothes_in_1900_wear_the_peaked_cap() -> None:
    def roles(era: str, costume: str) -> set[str]:
        return {s.role for s in parts.character("long", "average", "short", "none", costume, "neutral", "stand", style="ink", era=era)}
    assert "cap" in roles("1900", "work") and "cap" not in roles("modern", "work")
    assert "cap" not in roles("1900", "civilian") and "cap" not in roles("1900", "oilskin")


# ------------------------------------------------------------------------------------------------- cmp2 fixes, renamed
@pytest.mark.parametrize("flights", [1, 2, 3, 4, 5])
def test_path_flights_chain_upward_and_their_steps_sit_on_the_stair(flights: int) -> None:
    shapes = parts.path(1, {"flights": str(flights)})
    slabs = [s for s in shapes if s.role == "stair"]
    assert len(slabs) == flights
    ends = []
    for slab in slabs:
        xs, ys = [p[0] for p in slab.pts], [p[1] for p in slab.pts]
        ends.append((min(xs), max(xs), min(ys), max(ys)))
    for (_, _, _, prev_bottom), (_, _, top, _) in itertools.pairwise(ends):
        assert top < prev_bottom  # each flight starts where the last one ends and climbs
    for s in shapes:
        if s.role in ("tread", "rail"):
            for x, y in s.pts:
                assert any(x0 - 50 <= x <= x1 + 50 and y0 - 90 <= y <= y1 + 45 for x0, x1, y0, y1 in ends), (s.role, x, y)
    landings = [s for s in shapes if s.role == "wood"]
    assert len(landings) == flights


@pytest.mark.parametrize("name", PACKS)
def test_a_figure_stands_on_the_path_in_every_pack(name: str) -> None:
    story = Story(
        title="t", cast=[StoryCast(id="moore")],
        shots=[StoryShot(framing="figure_on_path", things=[Thing(kind="stairs")], cast=[Person(cast_id="moore")])],
    )
    graph, gaps = expand(story)
    assert [g.reason for g in gaps] == ['"stairs" has no matching part; used the nearest kind, path']
    shot = graph.shots[0]
    assert shot.back and shot.back[0].prop == "path"
    assert PACKS[name]().render(graph, shot).shape == (1920, 1080, 4)


def _rim_contrast(light_x: float) -> float:
    """Redness (R minus B) of the tower's left edge strip minus its right edge strip, with a lantern at `light_x`."""
    tower = Prop(prop="tower", at=(540, 1500), scale=0.9)
    shot = Shot(id="aa", place="land", sky=Sky(stars=0, clouds=0), back=[tower], lights=[Light(kind="lantern", at=(light_x, 1300), radius=50, strength=0.0)])
    arr = InkCel().render_world(_graph(shot), shot, 1.0)[1100, :, :3].astype(float)
    red = arr[:, 0] - arr[:, 2]
    return float(red[446:462].mean() - red[618:634].mean())


def test_ink_rim_light_faces_the_lantern() -> None:
    left, right = _rim_contrast(100), _rim_contrast(980)
    assert left > 20 and right < -20, (left, right)


def test_flat_sleeves_are_drawn_in_the_sleeve_tone_not_the_coat_tone() -> None:
    shot = Shot(id="aa", cast=[Cast(id="aa", era="1900", costume="work", at=(540, 1250), scale=1.0)])
    arr = FlatVector().render(_graph(shot), shot)[..., :3].astype(int)
    sleeve = np.array([0x45, 0x53, 0xB6])
    coat = np.array([0x3D, 0x49, 0xA8])
    near = lambda c: (np.abs(arr - c).sum(axis=2) < 30)  # noqa: E731
    assert near(sleeve).sum() > 2000
    # The sleeve tone is a distinct, lighter blue than the coat: both colours are present.
    assert near(coat).sum() > 2000
    roles = {s.role for s in parts.character("long", "average", "short", "none", "work", "neutral", "stand", style="flat", era="1900")}
    assert "sleeve" in roles
    oil = {s.role for s in parts.character("long", "average", "short", "none", "oilskin", "neutral", "stand", style="flat", era="1900")}
    assert "sleeve" not in oil and "oilskin" in oil
