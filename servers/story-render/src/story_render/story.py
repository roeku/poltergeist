"""The Story: what the Poltergeist agent actually writes (design 42.5). A list of framings, each with slots the agent fills
with generic kinds and a cast it defines itself. Nothing here names a story, a person or a place: `expand()` turns a Story
into the SceneGraph the renderer draws, choosing every coordinate, camera value and colour-free placement.

Gaps, never dead ends: when the agent names something no `Framing` or `PropId` covers, `expand()` falls back to the nearest
kind or a plain mood shot, and returns what it could not draw so the séance can show the person a short gap list."""
from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from .graph import Cast, Label, Light, Prop, Room, SceneGraph, Shot, Sky

Framing = Literal[
    "establishing_wide",   # the whole setting from a distance: up to 4 structure/ground slots. No cast.
    "subject_from_below",  # one structure, seen from low, tall against the sky. 1 structure slot.
    "object_closeup",      # one prop close up, no people. 1 slot (any kind).
    "person_close",        # one cast member, head and shoulders, a structure small behind. 1 cast slot.
    "group_2_3",           # two or three cast members side by side. 2-3 cast slots.
    "figure_on_path",       # a path or stair with a small figure on it. 1 path slot, 0-1 cast.
    "interior",             # a room with a few objects. 0-4 object slots, 0-2 cast.
    "empty_mood",           # the setting with nothing and no one in it. 0-1 structure slot, for time and loneliness.
]
#: Kinds each framing's slots accept. `object_closeup` and `empty_mood` take anything, loosely.
FRAMING_SLOTS: dict[str, set[str] | None] = {
    "establishing_wide": {"tower", "building", "boat", "rock", "cliff", "pole", "jetty", "path"},
    "subject_from_below": {"tower", "building", "rock", "cliff"},
    "object_closeup": None,
    "person_close": None,
    "group_2_3": None,
    "figure_on_path": {"path"},
    "interior": {"door", "bed", "clock", "coat_hook", "lamp", "table", "chair"},
    "empty_mood": None,
}
#: A kind with no good match in a framing's slot falls back to the nearest of these (design 42.5 §2).
NEAREST_KIND: dict[str, str] = {
    "tower": "tower", "building": "building", "boat": "boat", "rock": "rock", "cliff": "cliff",
    "path": "path", "pole": "pole", "jetty": "jetty", "door": "door", "bed": "bed", "clock": "clock",
    "coat_hook": "coat_hook", "lamp": "lamp", "table": "table", "chair": "chair",
    # Common narration nouns with no part yet: the nearest kind standing in for them.
    "house": "building", "cottage": "building", "lighthouse": "tower", "chimney": "tower",
    "ship": "boat", "steamer": "boat", "vessel": "boat", "island": "rock", "hill": "rock", "mountain": "cliff",
    "stair": "path", "stairs": "path", "staircase": "path", "steps": "path", "flagpole": "pole", "flag": "pole",
    "post": "pole", "sign": "pole", "dock": "jetty", "pier": "jetty", "wharf": "jetty",
    "gate": "door", "bedroom": "bed", "oilskins": "coat_hook", "coat": "coat_hook", "hook": "coat_hook",
}


class _M(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)


class StoryCast(_M):
    """A character the agent invents for this story, by appearance alone: no name from any existing show or person."""

    id: str = Field(pattern=r"^[a-z][a-z0-9_]{1,31}$", description="A short lowercase id the agent picks, e.g. 'moore' or 'narrator'")
    head: Literal["long", "round", "square"] = "long"
    build: Literal["thin", "average", "short", "huge"] = "average"
    hair: Literal["none", "short"] = "short"
    facial: Literal["none", "moustache", "walrus", "beard"] = "none"
    era: Literal["1900", "modern"] = "modern"
    costume: Literal["work", "oilskin", "civilian"] = "civilian"


class Thing(_M):
    """One filled slot: a generic kind, loosely parameterized, with no coordinates (the framing places it)."""

    kind: str = Field(max_length=40, description="A PropId (tower, building, boat, rock, cliff, path, pole, jetty, door, bed, clock, coat_hook, lamp, table, chair) or any narration noun; unknown nouns fall back to the nearest kind")
    params: dict[str, str] = Field(default_factory=dict, description="Optional kind parameters, e.g. {'top': 'lantern'} for a tower, {'roof': 'pitched'} for a building")
    lit: bool = False


class Person(_M):
    cast_id: str
    expression: Literal["neutral", "blink", "anger", "joy", "shock"] = "neutral"
    pose: Literal["stand", "hold_lantern"] = "stand"


class StoryLabel(_M):
    top: str = Field(max_length=40)
    bottom: str | None = Field(None, max_length=40)


class StoryShot(_M):
    framing: Framing
    cue: str | None = Field(None, max_length=160, description="First words the narrator says where this shot begins; omit only for the first shot")
    things: list[Thing] = Field(default_factory=list, max_length=6)
    cast: list[Person] = Field(default_factory=list, max_length=3)
    label: StoryLabel | None = None
    camera: Literal["hold", "push_in", "pull_out", "drift_left", "drift_right", "rise"] = "push_in"
    transition: Literal["cut", "zoom", "whip"] = "zoom"
    #: Set by narration timing (the TypeScript `alignExplainer`-style alignment on `cue`, design 42.4), never by the agent.
    #: `expand()` carries these straight onto the `Shot`'s caption word times; the render job refuses a `Story` missing them.
    start_s: float | None = Field(None, ge=0)
    reveal_s: list[float] | None = None
    #: Set by narration timing with `reveal_s` (one per word): the words the narrator says inside this shot, shown 3 at a time.
    caption_words: list[str] | None = Field(None, max_length=60)

    @model_validator(mode="after")
    def _words_match_times(self) -> StoryShot:
        if self.caption_words is not None and self.reveal_s is not None and len(self.caption_words) != len(self.reveal_s):
            raise ValueError("caption_words and reveal_s must have one entry per spoken word")
        if any(not w.strip() or len(w) > 24 or any(ord(c) < 32 for c in w) for w in (self.caption_words or [])):
            raise ValueError("a caption word is 1 to 24 printable characters")
        return self


class Story(_M):
    v: Literal[1] = 1
    title: str = Field(max_length=120)
    place: Literal["sea", "land"] = "sea"
    time: Literal["night", "day"] = "night"
    cast: list[StoryCast] = Field(default_factory=list, max_length=12)
    shots: list[StoryShot] = Field(min_length=1, max_length=120)
    #: Set alongside `shots[].start_s` by narration timing: the whole story's length, i.e. the last shot's end.
    narration_s: float | None = Field(None, ge=0)


# --------------------------------------------------------------------------- expand: Story -> SceneGraph
class Gap(BaseModel):
    shot: str
    reason: str


_SKY_KIND = {"night": "night_dusk", "day": "day_clear"}


def _resolve_kind(name: str, allowed: set[str] | None, gaps: list[Gap], shot_id: str) -> tuple[str | None, bool]:
    """The PropId to draw for a requested kind, and whether a fallback note is needed. None means: draw nothing special."""
    from .parts import PROPS

    exact = name if name in PROPS else NEAREST_KIND.get(name)
    if exact is None:
        gaps.append(Gap(shot=shot_id, reason=f'"{name}" has no matching part; drew a plain shot instead'))
        return None, True
    if allowed is not None and exact not in allowed:
        gaps.append(Gap(shot=shot_id, reason=f'"{name}" does not fit this framing; drew it as the nearest kind, {exact}'))
    elif exact != name:
        gaps.append(Gap(shot=shot_id, reason=f'"{name}" has no matching part; used the nearest kind, {exact}'))
    return exact, False


# Slot layout per framing: where things/cast land, in frame units (1080x1920), and the shot's zoom/focus.
_WIDE_SLOTS = [(800, 1262, 0.9), (610, 1000, 0.75), (430, 1262, 0.55), (560, 1004, 0.6)]
#: Keeps the background structure off to one side and well above head height, so it never collides with the face.
_STRUCTURE_BEHIND_PERSON = (250, 1380, 0.5)
_PERSON_SLOT = (540, 1215, 1.08)
_GROUP_SLOTS = {1: [(540, 1400, 0.9)], 2: [(340, 1420, 0.8), (740, 1420, 0.8)], 3: [(200, 1440, 0.72), (540, 1440, 0.72), (880, 1440, 0.72)]}
#: Floor-standing objects, spaced across the lower two thirds of the frame so a room never looks empty above the furniture line.
_ROOM_SLOTS = [(280, 1560, 1.0), (760, 1560, 1.0), (520, 1760, 0.9), (280, 1760, 0.8)]


def _place_things(shot: StoryShot, gaps: list[Gap], sid: str) -> tuple[list[Prop], list[Light]]:
    allowed = FRAMING_SLOTS.get(shot.framing)
    props: list[Prop] = []
    lights: list[Light] = []
    slots = {
        "establishing_wide": _WIDE_SLOTS,
        "subject_from_below": [(540, 2000, 2.0)],
        "object_closeup": [(540, 1300, 1.6)],
        "person_close": [_STRUCTURE_BEHIND_PERSON],
        "group_2_3": [_STRUCTURE_BEHIND_PERSON],
        "figure_on_path": [(300, 940, 0.5)],
        "interior": _ROOM_SLOTS,
        "empty_mood": [(900, 1190, 0.22)],
    }.get(shot.framing, [(540, 1300, 1.0)])
    for i, thing in enumerate(shot.things[: len(slots)]):
        kind, _ = _resolve_kind(thing.kind, allowed, gaps, sid)
        if kind is None:
            continue
        x, y, scale = slots[i % len(slots)]
        props.append(Prop(prop=kind, at=(x, y), scale=scale, seed=i + 1, lit=thing.lit, params={k: v for k, v in thing.params.items()}))
        if thing.lit:
            lights.append(Light(kind="window", at=(x, y - 40 * scale), radius=110, strength=0.8))
            if kind == "tower" and thing.params.get("top", "lantern") == "lantern":
                # A lit lantern room sweeps a beam over the water: out from the lamp, 28 degrees either side of level.
                lights.append(Light(kind="beam", at=(x, y - 740 * scale), radius=140, strength=0.9, angle_deg=0 if x < 540 else 180, sweep_deg=28))
    return props, lights


def _place_cast(shot: StoryShot, cast_by_id: dict[str, StoryCast], gaps: list[Gap], sid: str) -> tuple[list[Cast], list[Light]]:
    out: list[Cast] = []
    lights: list[Light] = []
    slots = _GROUP_SLOTS.get(len(shot.cast), [_PERSON_SLOT]) if shot.framing != "interior" else _ROOM_SLOTS
    for i, person in enumerate(shot.cast[: len(slots)]):
        sc = cast_by_id.get(person.cast_id)
        if sc is None:
            gaps.append(Gap(shot=sid, reason=f'cast "{person.cast_id}" was not defined in the story; skipped'))
            continue
        x, y, scale = slots[i % len(slots)]
        out.append(Cast(id=sc.id, head=sc.head, build=sc.build, hair=sc.hair, facial=sc.facial, era=sc.era, costume=sc.costume,
                         expression=person.expression, pose=person.pose, at=(x, y), scale=scale, flip=(i % 2 == 1)))
        if person.pose == "hold_lantern":
            lights.append(Light(kind="lantern", at=(x + 300 * scale, y - 2), radius=560))
    return out, lights


def expand(story: Story) -> tuple[SceneGraph, list[Gap]]:
    """The Story the agent wrote, turned into a SceneGraph. Never raises for an unmatched kind or cast id: it falls back and
    records a Gap instead, so a narration never ends the séance without a video."""
    gaps: list[Gap] = []
    cast_by_id = {c.id: c for c in story.cast}
    shots: list[Shot] = []
    for idx, ss in enumerate(story.shots):
        sid = f"shot_{idx:03d}"
        place = "interior" if ss.framing == "interior" else story.place
        sky = Sky(kind=_SKY_KIND[story.time], horizon=0.95 if ss.framing in ("subject_from_below", "object_closeup", "figure_on_path") else 0.6,
                  moon=(250, 330) if story.time == "night" else None, sun=(800, 300) if story.time == "day" else None)
        things_layer = "back" if ss.framing in ("subject_from_below", "figure_on_path", "person_close", "group_2_3") else "middle"
        props, thing_lights = _place_things(ss, gaps, sid)
        cast, cast_lights = _place_cast(ss, cast_by_id, gaps, sid)
        zoom = {"subject_from_below": 1.0, "object_closeup": 1.4, "person_close": 1.0}.get(ss.framing, 1.0)
        label = Label(top=ss.label.top, bottom=ss.label.bottom, at=(96, 740), to=(540, 1176)) if ss.label else None
        shots.append(Shot(
            id=sid, sky=sky, place=place, room=Room(window=True, lit=story.time == "night"),
            **{things_layer: props},
            cast=cast, lights=[*thing_lights, *cast_lights], labels=[label] if label else [],
            caption=None, zoom=zoom, focus=(0.5, 0.5), move=ss.camera, transition=ss.transition,
        ))
    return SceneGraph(title=story.title, shots=shots), gaps


def nearest_kind_catalogue() -> dict[str, str]:
    """For the agent's tool description: every noun this renderer already understands, and what it draws as."""
    return dict(NEAREST_KIND)


def timed_shots(story: Story, graph: SceneGraph) -> list[Any]:
    """`story.shots[].start_s`/`reveal_s` (set by narration timing, design 42.4) paired with the `Shot` `expand()` drew for
    each, as the video renderer's `TimedShot` list. Raises if timing is missing: the render job never guesses a start time."""
    from .video import TimedShot

    if story.narration_s is None:
        raise ValueError("story.narration_s is not set; run narration timing (alignExplainer-style, on each shot's cue) before rendering")
    out: list[TimedShot] = []
    for i, ss in enumerate(story.shots):
        if ss.start_s is None:
            raise ValueError(f"shots[{i}].start_s is not set; run narration timing before rendering")
        end = story.shots[i + 1].start_s if i + 1 < len(story.shots) else story.narration_s
        if end is None:
            raise ValueError(f"shots[{i + 1}].start_s is not set; run narration timing before rendering")
        shot = graph.shots[i]
        word_times = tuple(ss.reveal_s) if ss.reveal_s else ()
        words = tuple(w.strip() for w in ss.caption_words) if ss.caption_words else ()
        if words and len(words) != len(word_times):
            words = ()  # without one time per word there is nothing to highlight; draw no caption
        out.append(TimedShot(shot=shot, start_s=ss.start_s, end_s=end, word_times=word_times, caption_words=words))
    return out
