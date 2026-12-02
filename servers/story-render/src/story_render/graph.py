"""The scene graph: the only thing the agent fills in. Cast, set, props, lights, camera, caption. No markup, no code, no colours:
style packs own every look decision, so the same graph renders in every pack ("same story, another style").

Props are generic kinds (a tower, a building, a boat, a rock, a cliff, a path, a pole, a jetty, and a few interior objects), not
named story things: there is no "lighthouse" or "ship" anywhere in this file. A narration about anything is described with these
kinds; `parts.KIND_PARAMS` documents each kind's parameters for the agent's catalogue."""
from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from .parts import PARAM_SCHEMA


class _M(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)


Xy = tuple[float, float]
#: Generic kinds the renderer can draw today. Outdoor structures, then a few interior objects (design 42.5 §1, §3).
PropId = Literal[
    "tower", "building", "boat", "rock", "cliff", "path", "pole", "jetty",
    "door", "bed", "clock", "coat_hook", "lamp", "table", "chair",
]
ParamValue = str | int | float | bool


class Prop(_M):
    prop: PropId
    at: Xy
    scale: float = Field(1.0, gt=0.05, le=8)
    flip: bool = False
    seed: int = 0
    #: Props that carry a light of their own (a lit window, a lamp). Packs draw the glow.
    lit: bool = False
    #: Kind-specific choices, e.g. a tower's top or a building's roof. Unknown keys for the kind are ignored, not an error:
    #: the renderer always draws something for a known `prop` kind, even with no params.
    params: dict[str, ParamValue] = {}

    @field_validator("params")
    @classmethod
    def _known_params(cls, v: dict[str, ParamValue], info) -> dict[str, ParamValue]:  # noqa: ANN001
        prop = info.data.get("prop")
        allowed = PARAM_SCHEMA.get(prop, {})
        for key, val in v.items():
            choices = allowed.get(key)
            if choices is not None and val not in choices:
                raise ValueError(f"{prop}.{key} must be one of {sorted(choices)}, got {val!r}")
        return v


class Cast(_M):
    """A character the agent defines for this story. Nothing here names a person or a show; the agent gives each one a name."""

    id: str = Field(pattern=r"^[a-z][a-z0-9_]{1,31}$")
    head: Literal["long", "round", "square"] = "long"
    build: Literal["thin", "average", "short", "huge"] = "average"
    hair: Literal["none", "short"] = "short"
    facial: Literal["none", "moustache", "walrus", "beard"] = "none"
    #: Clothing era and kind, not a costume name: "1900" work clothes, oilskin, or modern civilian dress.
    era: Literal["1900", "modern"] = "1900"
    costume: Literal["work", "oilskin", "civilian"] = "work"
    expression: Literal["neutral", "blink", "anger", "joy", "shock"] = "neutral"
    pose: Literal["stand", "hold_lantern"] = "stand"
    at: Xy
    scale: float = Field(1.0, gt=0.05, le=8)
    flip: bool = False


class Light(_M):
    kind: Literal["lantern", "window", "beam"]
    at: Xy
    radius: float = Field(300, gt=10, le=4000)
    strength: float = Field(1.0, ge=0, le=2)
    #: A beam sweeps from `at` towards `angle_deg` (0 = right, 90 = down).
    angle_deg: float = 0
    #: A beam swings this many degrees either side of `angle_deg` while the video plays (a lighthouse sweep). 0 = still.
    sweep_deg: float = Field(0, ge=0, le=90)


class Sky(_M):
    kind: Literal["night_dusk", "night_cliff", "day_clear", "day_overcast"] = "night_dusk"
    horizon: float = Field(0.58, ge=0.1, le=0.95, description="Where the sea or ground starts, as a share of the frame height")
    moon: Xy | None = None
    sun: Xy | None = None
    stars: int = Field(60, ge=0, le=300)
    clouds: int = Field(4, ge=0, le=12)


class Room(_M):
    """A plain interior: back wall, floor, one window. Objects (door, bed, clock, coat_hook, lamp, table, chair) go in `middle`."""

    window: bool = True
    lit: bool = True


class Label(_M):
    top: str = Field(max_length=40)
    bottom: str | None = Field(None, max_length=40)
    at: Xy
    #: Where the label points: a pack that draws leader lines ends a dotted line in a ring here.
    to: Xy | None = None


class Caption(_M):
    words: list[str] = Field(min_length=1, max_length=3)
    #: Index of the word being spoken, which takes the highlight colour.
    active: int | None = None
    #: Centre height of the caption as a share of the frame height. The lower middle by default; faces stay clear of it.
    y: float = Field(0.78, ge=0.3, le=0.92)

    @field_validator("words")
    @classmethod
    def _plain(cls, v: list[str]) -> list[str]:
        out = []
        for w in v:
            w = w.strip()
            if not w or len(w) > 24 or any(ord(c) < 32 for c in w):
                raise ValueError("a caption word is 1 to 24 printable characters")
            out.append(w)
        return out


class Shot(_M):
    id: str = Field(pattern=r"^[a-z][a-z0-9_]{1,40}$")
    sky: Sky = Sky()
    #: Setting: an exterior over sea, or land (no sea drawn), or an interior room. `sky.kind` still sets night/day light.
    place: Literal["sea", "land", "interior"] = "sea"
    room: Room = Room()
    back: list[Prop] = []
    middle: list[Prop] = []
    foreground: list[Prop] = []
    cast: list[Cast] = []
    lights: list[Light] = []
    labels: list[Label] = []
    caption: Caption | None = None
    #: Camera: 1 is the whole frame; more pushes in on `focus` (a share of the frame). Per-frame moves come with the video renderer.
    zoom: float = Field(1.0, ge=1, le=3)
    focus: Xy = (0.5, 0.5)
    #: How the camera travels over the shot. `settle` eases from the whole frame to `zoom`/`focus`; the others start from
    #: `zoom`/`focus` and travel a small, fixed distance (see `video.camera_keys`).
    move: Literal["settle", "hold", "push_in", "pull_out", "drift_left", "drift_right", "rise"] = "settle"
    #: How this shot replaces the one before it (ignored for the first shot).
    transition: Literal["cut", "zoom", "whip"] = "cut"

    @property
    def sea(self) -> bool:
        return self.place == "sea"


class SceneGraph(_M):
    v: Literal[1] = 1
    title: str = Field(max_length=120)
    seed: int = Field(0, ge=0, le=2**31 - 1)
    size: tuple[int, int] = (1080, 1920)
    shots: list[Shot] = Field(min_length=1, max_length=200)

    def shot(self, shot_id: str) -> Shot:
        for s in self.shots:
            if s.id == shot_id:
                return s
        raise KeyError(shot_id)
