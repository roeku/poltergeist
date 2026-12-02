"""Frame-by-frame video for a Story (design 14.17): the camera eases across each shot and the caption highlights the word
being spoken, drawn fresh every frame; nothing here is a flat still stretched with `zoompan`. `Pack.render_layers`/
`sample_layers` paint the shot once as four parallax layers and sample them per frame with motion (clouds, sea shimmer, a
sweeping beam, a blink) and the eased camera; `render_world`/`sample_world` remain the single-layer path `render()` (the
still) uses, unchanged.

Determinism: frame `n` depends only on the scene graph, the pack's name (part of its seed) and `n` (by way of which shot and
what point in that shot's eased camera `n` falls on). No wall-clock, no per-process random state.
"""
from __future__ import annotations

import math
from collections.abc import Iterator
from dataclasses import dataclass

import numpy as np
import skia

from .graph import Caption, SceneGraph, Shot
from .packs import Pack

FPS = 30
CAPTION_PAGE = 3
WIDTH, HEIGHT = 1080, 1920


def ease_in_out(t: float) -> float:
    """Smoothstep: 0 at t=0, 1 at t=1, flat tangent at both ends so a push never starts or stops with a jolt."""
    t = min(1.0, max(0.0, t))
    return t * t * (3 - 2 * t)


@dataclass(frozen=True)
class TimedShot:
    """One shot with when it plays and, for its caption, when each shown word is spoken (design 42.5, 42.4's narration timing)."""

    shot: Shot
    start_s: float
    end_s: float
    #: One time per caption word (same length as `shot.caption.words`), or empty if the shot has no caption.
    word_times: tuple[float, ...] = ()
    #: Every word spoken in the shot, shown `CAPTION_PAGE` at a time with the spoken one highlighted. Empty: the shot's own `caption`.
    caption_words: tuple[str, ...] = ()

    @property
    def duration_s(self) -> float:
        return max(0.0, self.end_s - self.start_s)

    def active_word(self, t_s: float) -> int | None:
        """The caption word index spoken at `t_s` (absolute, same clock as `start_s`): the last word whose time has passed."""
        if not self.word_times:
            return None
        idx = None
        for i, wt in enumerate(self.word_times):
            if wt <= t_s:
                idx = i
            else:
                break
        return idx


def caption_at(ts: TimedShot, active: int | None) -> tuple[Caption | None, int | None]:
    """The caption page to draw and the highlighted index inside it. Narrated words page by `CAPTION_PAGE`: the page holding
    the spoken word shows, and before the first word the first page shows with nothing highlighted."""
    if not ts.caption_words:
        return ts.shot.caption, active
    page = (active or 0) // CAPTION_PAGE
    words = list(ts.caption_words[page * CAPTION_PAGE : (page + 1) * CAPTION_PAGE])
    return Caption(words=words, y=ts.shot.caption.y if ts.shot.caption else 0.78), (None if active is None else active % CAPTION_PAGE)
def timeline(shots: list[TimedShot]) -> float:
    """Total duration in seconds: the last shot's end, or 0 for an empty list."""
    return shots[-1].end_s if shots else 0.0


def frame_count(duration_s: float, fps: int = FPS) -> int:
    return max(1, round(duration_s * fps))


#: A moving shot travels this much: a 12 % push or pull, or a pan of 4 % of the frame either side of its focus.
MOVE_ZOOM = 1.12
MOVE_PAN = 0.04
#: A transition covers at most this many frames at the start of the incoming shot (0.3 s at 30 fps), and never more than a third of it.
TRANSITION_FRAMES = 9
Key = tuple[float, tuple[float, float]]


def camera_keys(shot: Shot) -> tuple[Key, Key]:
    """The camera at the start and the end of a shot: (zoom, focus) each. `settle` is the whole frame easing to the resting
    `zoom`/`focus`. Every other move starts from the resting `zoom`/`focus` and travels a fixed small distance, so no move
    can leave the painted world (the sampler clamps the window inside it as well)."""
    base, (fx, fy) = shot.zoom, shot.focus
    big = min(3.0, base * MOVE_ZOOM)
    if shot.move == "settle":
        return (1.0, (0.5, 0.5)), (base, (fx, fy))
    if shot.move == "hold":
        return (base, (fx, fy)), (base, (fx, fy))
    if shot.move == "push_in":
        return (base, (fx, fy)), (big, (fx, fy))
    if shot.move == "pull_out":
        return (big, (fx, fy)), (base, (fx, fy))
    if shot.move == "drift_left":
        return (big, (fx + MOVE_PAN, fy)), (big, (fx - MOVE_PAN, fy))
    if shot.move == "drift_right":
        return (big, (fx - MOVE_PAN, fy)), (big, (fx + MOVE_PAN, fy))
    return (big, (fx, fy + MOVE_PAN)), (big, (fx, fy - MOVE_PAN))  # rise


def _camera_at(shot: Shot, local_t: float) -> tuple[float, float, tuple[float, float]]:
    """The eased zoom and focus at `local_t` in [0, 1] through the shot, and the largest zoom it reaches (what the world is
    painted at). For `settle`, from the whole frame centred to the shot's resting `zoom`/`focus`."""
    e = ease_in_out(local_t)
    (z0, f0), (z1, f1) = camera_keys(shot)
    zoom = z0 + (z1 - z0) * e
    focus = (f0[0] + (f1[0] - f0[0]) * e, f0[1] + (f1[1] - f0[1]) * e)
    return zoom, max(z0, z1), focus


def render_shot_frames(pack: Pack, graph: SceneGraph, ts: TimedShot, fps: int = FPS, size: tuple[int, int] = (WIDTH, HEIGHT)) -> Iterator[np.ndarray]:
    """Every output frame for one shot, in order: the layers painted once at the shot's largest zoom, then per frame the
    camera moved over them at each layer's own speed (parallax), the clouds, sea, beam and a blink drawn for that moment, and
    the caption's spoken word highlighted. Frame `i` depends only on the graph, the shot and `i`."""
    w, h = size
    shot = ts.shot
    n = frame_count(ts.duration_s, fps)
    _, max_zoom, _ = _camera_at(shot, 1.0)
    layers = pack.render_layers(graph, shot, max_zoom)
    for i in range(n):
        local_t = (i + 0.5) / n  # frame i covers [i/n, (i+1)/n) of the shot; sample its midpoint
        zoom, _, focus = _camera_at(shot, local_t)
        t_s = ts.start_s + local_t * ts.duration_s
        frame = pack.sample_layers(layers, w, h, zoom, focus, max_zoom, t_s)
        caption, active = caption_at(ts, ts.active_word(t_s))
        frame = pack.draw_overlays(frame, shot.model_copy(update={"caption": caption}) if ts.caption_words else shot, w, h, caption_active=active)
        yield pack.finish(frame, _frame_seed(graph.seed, shot.id, pack.name, i))


def _scaled_about_centre(frame: np.ndarray, factor: float) -> np.ndarray:
    """`frame` magnified by `factor` (>= 1) about its centre, same size."""
    h, w = frame.shape[:2]
    img = skia.Image.fromarray(np.ascontiguousarray(frame), colorType=skia.kRGBA_8888_ColorType, alphaType=skia.kUnpremul_AlphaType)
    surface = skia.Surface(w, h)
    cw, ch = w / factor, h / factor
    surface.getCanvas().drawImageRect(img, skia.Rect.MakeXYWH((w - cw) / 2, (h - ch) / 2, cw, ch), skia.Rect.MakeWH(w, h), skia.SamplingOptions(skia.FilterMode.kLinear, skia.MipmapMode.kLinear))
    return surface.makeImageSnapshot().toarray(colorType=skia.kRGBA_8888_ColorType, alphaType=skia.kUnpremul_AlphaType)


def transition_frame(kind: str, prev: np.ndarray, cur: np.ndarray, progress: float) -> np.ndarray:
    """The frame `progress` (0..1, eased here) of the way from `prev` (the last frame of the shot before) to `cur`.
    `zoom`: the old picture punches in and fades while the new one settles out of a slight push. `whip`: both slide left
    together with horizontal motion blur. `cut`: `cur`. Pure in its arguments."""
    e = ease_in_out(progress)
    if kind == "zoom":
        a = _scaled_about_centre(prev, 1.0 + 0.3 * e).astype(np.float32)
        b = _scaled_about_centre(cur, 1.0 + 0.12 * (1 - e)).astype(np.float32)
        out = a * (1 - e) + b * e
    elif kind == "whip":
        w = cur.shape[1]
        both = np.concatenate([prev, cur], axis=1).astype(np.float32)
        blur = 0.18 * w * math.sin(math.pi * e)
        taps = [min(float(w), max(0.0, e * w + blur * k / 2)) for k in (-2, -1, 0, 1, 2)]
        out = sum(both[:, round(t) : round(t) + w] for t in taps) / len(taps)
    else:
        return cur
    out = np.asarray(out)
    out[..., 3] = 255
    return np.clip(out, 0, 255).astype(np.uint8)


def _frame_seed(graph_seed: int, shot_id: str, pack_name: str, frame_index: int) -> int:
    from .geo import seed_of

    return seed_of(graph_seed, shot_id, pack_name, "finish", frame_index)


def render_frames(pack: Pack, graph: SceneGraph, shots: list[TimedShot], fps: int = FPS, size: tuple[int, int] = (WIDTH, HEIGHT)) -> Iterator[np.ndarray]:
    """Every output frame for the whole story, shot after shot. A shot whose `transition` is `zoom` or `whip` spends its
    first frames (up to `TRANSITION_FRAMES`, at most a third of the shot) arriving from the last frame of the shot before."""
    prev: np.ndarray | None = None
    for ts in shots:
        n = frame_count(ts.duration_s, fps)
        n_t = min(TRANSITION_FRAMES, n // 3) if prev is not None and ts.shot.transition != "cut" else 0
        last: np.ndarray | None = None
        for i, frame in enumerate(render_shot_frames(pack, graph, ts, fps, size)):
            last = frame
            yield transition_frame(ts.shot.transition, prev, frame, (i + 1) / (n_t + 1)) if prev is not None and i < n_t else frame
        prev = last
