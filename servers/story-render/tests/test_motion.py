"""Parallax, motion and transitions (design 14.17, 42.5.4): layers move at different speeds, the clouds, sea, beam and blink
are drawn per frame, `zoom`/`whip` blend shots, and a frame depends only on the graph, the seed and its index."""
from __future__ import annotations

import numpy as np
import pytest

from story_render.graph import Cast, Light, Prop, SceneGraph, Shot, Sky
from story_render.packs import BLINK_PERIOD_S, BLINK_S, PARALLAX, FlatVector, InkCel
from story_render.story import Person, Story, StoryCast, StoryLabel, StoryShot, Thing, expand, timed_shots
from story_render.video import FPS, TimedShot, _camera_at, camera_keys, render_frames, render_shot_frames, transition_frame

PACKS = {"flat-vector": FlatVector, "ink-cel": InkCel}
W, H = 1080, 1920
TOWER = Prop(prop="tower", at=(540, 1500), scale=0.7)


def _graph(*shots: Shot) -> SceneGraph:
    return SceneGraph(title="motion", seed=7, shots=list(shots))


def _plain(**kw: object) -> Shot:
    return Shot(id="aa", place="land", sky=Sky(stars=0, clouds=0), **kw)


@pytest.mark.parametrize("name", PACKS)
def test_layers_stacked_at_one_speed_equal_the_still(name: str) -> None:
    pack = PACKS[name]()
    shot = _plain(back=[TOWER], middle=[Prop(prop="rock", at=(300, 1700), scale=0.6)], cast=[Cast(id="aa", at=(700, 1600), scale=0.8, expression="anger")])
    g = _graph(shot)
    still = pack.sample_world(pack.render_world(g, shot, 1.0), W, H, 1.0, (0.5, 0.5), 1.0)
    layered = pack.sample_layers(pack.render_layers(g, shot, 1.0), W, H, 1.0, (0.5, 0.5), 1.0, 0.0)
    assert np.abs(still[..., :3].astype(int) - layered[..., :3]).mean() < 1.5


@pytest.mark.parametrize("name", PACKS)
def test_far_layers_move_less_than_near_ones_under_a_pan(name: str) -> None:
    pack = PACKS[name]()
    prop = Prop(prop="pole", at=(540, 1500), scale=1.0)
    shifts = {}
    for where in ("back", "foreground"):
        shot = _plain(**{where: [prop]})
        blank = _plain()
        g = _graph(shot)
        lay, lay0 = pack.render_layers(g, shot, 1.5), pack.render_layers(_graph(blank), blank, 1.5)
        xs = []
        for fx in (0.46, 0.54):
            a = pack.sample_layers(lay, W, H, 1.5, (fx, 0.5), 1.5, 0.0)[..., :3].astype(int)
            b = pack.sample_layers(lay0, W, H, 1.5, (fx, 0.5), 1.5, 0.0)[..., :3].astype(int)
            mask = np.abs(a - b).sum(axis=2) > 60
            assert mask.sum() > 200
            xs.append(float(np.nonzero(mask)[1].mean()))
        shifts[where] = abs(xs[1] - xs[0])
    assert shifts["back"] < shifts["foreground"] * 0.8
    assert PARALLAX[0] < PARALLAX[1] < PARALLAX[2] < PARALLAX[3] == 1.0


@pytest.mark.parametrize("name", PACKS)
def test_clouds_and_sea_move_between_frames(name: str) -> None:
    pack = PACKS[name]()
    shot = Shot(id="aa", place="sea", sky=Sky(stars=0, clouds=4))
    g = _graph(shot)
    lay = pack.render_layers(g, shot, 1.0)
    a = pack.sample_layers(lay, W, H, 1.0, (0.5, 0.5), 1.0, 0.0)
    b = pack.sample_layers(lay, W, H, 1.0, (0.5, 0.5), 1.0, 2.0)
    sky_rows = slice(0, int(shot.sky.horizon * H))
    sea_rows = slice(int(shot.sky.horizon * H) + 20, H)
    assert np.abs(a[sky_rows, :, :3].astype(int) - b[sky_rows, :, :3]).mean() > 0.05
    assert np.abs(a[sea_rows, :, :3].astype(int) - b[sea_rows, :, :3]).mean() > 0.05


@pytest.mark.parametrize("name", PACKS)
def test_beam_sweeps(name: str) -> None:
    pack = PACKS[name]()
    shot = _plain(back=[TOWER], lights=[Light(kind="beam", at=(540, 900), radius=140, angle_deg=0, sweep_deg=28)])
    lay = pack.render_layers(_graph(shot), shot, 1.0)
    assert lay.beams
    a = pack.sample_layers(lay, W, H, 1.0, (0.5, 0.5), 1.0, 0.0)
    b = pack.sample_layers(lay, W, H, 1.0, (0.5, 0.5), 1.0, 1.5)  # a quarter period later: the beam has swung
    assert np.abs(a[..., :3].astype(int) - b[..., :3]).mean() > 0.2
    still = _plain(back=[TOWER], lights=[Light(kind="beam", at=(540, 900), radius=140, angle_deg=0)])
    lay2 = pack.render_layers(_graph(still), still, 1.0)
    assert not lay2.beams  # a beam with no sweep is painted into the layer, not moved


@pytest.mark.parametrize("name", PACKS)
def test_cast_blinks_on_a_schedule_and_only_when_neutral(name: str) -> None:
    pack = PACKS[name]()
    shot = _plain(cast=[Cast(id="aa", at=(540, 1250), scale=1.0, expression="neutral")])
    lay = pack.render_layers(_graph(shot), shot, 1.0)
    assert lay.blink is not None
    t_blink = (-lay.blink_phase) % BLINK_PERIOD_S + BLINK_S / 2
    t_open = (t_blink + BLINK_PERIOD_S / 2) % BLINK_PERIOD_S
    a = pack.sample_layers(lay, W, H, 1.0, (0.5, 0.5), 1.0, t_open)
    b = pack.sample_layers(lay, W, H, 1.0, (0.5, 0.5), 1.0, t_blink)
    assert 0 < np.abs(a[..., :3].astype(int) - b[..., :3]).sum() < 5_000_000  # only the eyes change
    angry = _plain(cast=[Cast(id="aa", at=(540, 1250), scale=1.0, expression="anger")])
    assert pack.render_layers(_graph(angry), angry, 1.0).blink is None


def test_zoom_above_one_paints_the_world_at_scale() -> None:
    """A shot at zoom 1.5 is the zoom-1 picture magnified, not the top-left of a bigger canvas."""
    import skia
    pack = FlatVector()
    a_shot, b_shot = _plain(back=[TOWER]), Shot(id="bb", place="land", sky=Sky(stars=0, clouds=0), back=[TOWER], zoom=1.5)
    g = _graph(a_shot, b_shot)
    a, b = pack.render(g, a_shot), pack.render(g, b_shot)
    img = skia.Image.fromarray(a, colorType=skia.kRGBA_8888_ColorType, alphaType=skia.kUnpremul_AlphaType)
    s = skia.Surface(W, H)
    s.getCanvas().drawImageRect(img, skia.Rect.MakeXYWH(W / 6, H / 6, W / 1.5, H / 1.5), skia.Rect.MakeWH(W, H))
    expected = s.makeImageSnapshot().toarray(colorType=skia.kRGBA_8888_ColorType, alphaType=skia.kUnpremul_AlphaType)
    assert np.abs(expected[..., :3].astype(int) - b[..., :3]).mean() < 9


def test_camera_moves() -> None:
    for move in ("hold", "push_in", "pull_out", "drift_left", "drift_right", "rise"):
        shot = Shot(id="aa", move=move, zoom=1.4)
        (z0, f0), (z1, f1) = camera_keys(shot)
        assert 1.0 <= z0 <= 3.0 and 1.0 <= z1 <= 3.0
        zoom, max_zoom, focus = _camera_at(shot, 0.5)
        assert max_zoom == max(z0, z1) and 0 < focus[0] < 1 and 0 < focus[1] < 1
    assert camera_keys(Shot(id="aa", move="push_in"))[1][0] > camera_keys(Shot(id="aa", move="push_in"))[0][0]
    assert camera_keys(Shot(id="aa", move="pull_out"))[0][0] > camera_keys(Shot(id="aa", move="pull_out"))[1][0]
    assert camera_keys(Shot(id="aa", move="drift_left"))[1][1][0] < camera_keys(Shot(id="aa", move="drift_left"))[0][1][0]
    assert camera_keys(Shot(id="aa", move="hold", zoom=1.3))[0] == camera_keys(Shot(id="aa", move="hold", zoom=1.3))[1]


def _solid(v: int) -> np.ndarray:
    a = np.full((H, W, 4), v, dtype=np.uint8)
    a[..., 3] = 255
    return a


@pytest.mark.parametrize("kind", ["zoom", "whip"])
def test_transition_frame_runs_from_the_old_picture_to_the_new(kind: str) -> None:
    prev, cur = _solid(30), _solid(220)
    start, mid, end = (transition_frame(kind, prev, cur, p) for p in (0.0, 0.5, 1.0))
    assert abs(int(start[..., :3].mean()) - 30) <= 2
    assert abs(int(end[..., :3].mean()) - 220) <= 2
    assert 30 < mid[..., :3].mean() < 220
    assert np.array_equal(transition_frame(kind, prev, cur, 0.5), mid)
    assert mid.shape == prev.shape and mid.dtype == np.uint8 and (mid[..., 3] == 255).all()
    assert np.array_equal(transition_frame("cut", prev, cur, 0.5), cur)


@pytest.mark.parametrize("transition", ["zoom", "whip"])
def test_render_frames_blends_only_the_first_frames_of_the_next_shot(transition: str) -> None:
    pack = FlatVector()
    s1, s2 = _plain(back=[TOWER]), Shot(id="bb", place="land", sky=Sky(stars=0, clouds=0), middle=[Prop(prop="rock", at=(400, 1500), scale=0.8)], transition=transition)
    s2cut = s2.model_copy(update={"transition": "cut"})
    shots = [TimedShot(shot=s1, start_s=0.0, end_s=0.5), TimedShot(shot=s2, start_s=0.5, end_s=1.2)]
    cuts = [TimedShot(shot=s1, start_s=0.0, end_s=0.5), TimedShot(shot=s2cut, start_s=0.5, end_s=1.2)]
    with_t = list(render_frames(pack, _graph(s1, s2), shots))
    plain = list(render_frames(pack, _graph(s1, s2cut), cuts))
    assert len(with_t) == len(plain) == round(0.5 * FPS) + round(0.7 * FPS)
    first = round(0.5 * FPS)
    assert not np.array_equal(with_t[first], plain[first])
    assert np.array_equal(with_t[first + 12], plain[first + 12])  # past the transition, identical
    assert np.array_equal(with_t[0], plain[0])


@pytest.mark.parametrize("name", PACKS)
def test_frames_are_deterministic(name: str) -> None:
    pack = PACKS[name]()
    shot = Shot(id="aa", place="sea", move="drift_left", sky=Sky(clouds=3), back=[TOWER], cast=[Cast(id="aa", at=(700, 1600), scale=0.7)],
                lights=[Light(kind="beam", at=(540, 900), radius=140, sweep_deg=20)])
    ts = TimedShot(shot=shot, start_s=1.0, end_s=1.4)
    a = list(render_shot_frames(pack, _graph(shot), ts))
    b = list(render_shot_frames(PACKS[name](), _graph(shot), ts))
    assert len(a) == len(b) == 12
    assert all(np.array_equal(x, y) for x, y in zip(a, b, strict=True))
    assert not np.array_equal(a[0], a[-1])


def test_expand_maps_camera_and_transition_and_sweeps_a_lit_lighthouse() -> None:
    story = Story(
        title="t", cast=[StoryCast(id="moore")],
        shots=[
            StoryShot(framing="establishing_wide", camera="drift_left", transition="cut", things=[Thing(kind="lighthouse", lit=True)]),
            StoryShot(framing="person_close", camera="pull_out", transition="whip", cast=[Person(cast_id="moore")], label=StoryLabel(top="x")),
        ],
    )
    graph, gaps = expand(story)
    assert [s.move for s in graph.shots] == ["drift_left", "pull_out"]
    assert [s.transition for s in graph.shots] == ["cut", "whip"]
    beams = [lt for lt in graph.shots[0].lights if lt.kind == "beam"]
    assert len(beams) == 1 and beams[0].sweep_deg > 0
    assert [g.reason for g in gaps] == ['"lighthouse" has no matching part; used the nearest kind, tower']
    assert timed_shots is not None
