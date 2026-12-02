"""Every pack must draw every kind, so a new part can't ship in one style only (design 42.5 §3)."""
from __future__ import annotations

import pytest

from story_render.graph import Cast, Light, Prop, SceneGraph, Shot
from story_render.packs import FlatVector, InkCel
from story_render.parts import PARAM_SCHEMA, PROPS

PACKS = {"flat-vector": FlatVector, "ink-cel": InkCel}
EXTERIOR_KINDS = ["tower", "building", "boat", "rock", "cliff", "path", "pole", "jetty"]
INTERIOR_KINDS = ["door", "bed", "clock", "coat_hook", "lamp", "table", "chair"]


def _default_params(kind: str) -> dict:
    out = {}
    for key, choices in PARAM_SCHEMA.get(kind, {}).items():
        if choices:
            out[key] = sorted(choices)[0]
    return out


@pytest.mark.parametrize("pack_name", PACKS)
@pytest.mark.parametrize("kind", EXTERIOR_KINDS)
def test_exterior_kind_renders_in_every_pack(pack_name: str, kind: str) -> None:
    shot = Shot(
        id="t_" + kind,
        place="land" if kind in ("tower", "building", "rock", "cliff", "path", "pole", "jetty") else "sea",
        middle=[Prop(prop=kind, at=(540, 1400), scale=0.8, params=_default_params(kind))],
    )
    graph = SceneGraph(title="coverage", shots=[shot])
    arr = PACKS[pack_name]().render(graph, shot)
    assert arr.shape == (1920, 1080, 4)


@pytest.mark.parametrize("pack_name", PACKS)
@pytest.mark.parametrize("kind", INTERIOR_KINDS)
def test_interior_kind_renders_in_every_pack(pack_name: str, kind: str) -> None:
    shot = Shot(id="t_" + kind, place="interior", middle=[Prop(prop=kind, at=(540, 1400), scale=1.0)])
    graph = SceneGraph(title="coverage", shots=[shot])
    arr = PACKS[pack_name]().render(graph, shot)
    assert arr.shape == (1920, 1080, 4)


@pytest.mark.parametrize("pack_name", PACKS)
def test_cast_renders_in_every_pack(pack_name: str) -> None:
    shot = Shot(
        id="t_cast",
        cast=[Cast(id="aa", era="modern", costume="civilian", at=(540, 1200), pose="hold_lantern")],
        lights=[Light(kind="lantern", at=(700, 1200))],
    )
    graph = SceneGraph(title="coverage", shots=[shot])
    arr = PACKS[pack_name]().render(graph, shot)
    assert arr.shape == (1920, 1080, 4)


def test_props_table_matches_param_schema() -> None:
    assert set(PROPS) == set(PARAM_SCHEMA)
