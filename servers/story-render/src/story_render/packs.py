"""Style packs: renderers over the same scene graph. `FlatVector` and `InkCel`. Code draws everything; nothing is an image asset.

A pack decides how each part role looks (palette), how a shape is drawn (flat fill, or fill + shadow + highlight + tapered ink line),
the sky, sea and light, the caption and the finish (grain, colour-channel offset).
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np
import skia

from . import parts
from .geo import Pt, blend, catmull, col, ink_strokes, path_of, rgb, rng, seed_of, tapered, xform
from .graph import Cast, Light, Prop, SceneGraph, Shot

FONTS = Path(__file__).parent / "fonts"


def _font(name: str, size: float) -> skia.Font:
    return skia.Font(skia.Typeface.MakeFromFile(str(FONTS / name)), size)


#: Daylight: every palette colour is blended this far toward warm white, and lamp glows keep this share of their strength.
DAY_LIFT = (255, 246, 226)
DAY_LIFT_AMOUNT = 0.4
DAY_LIGHT = 0.2
#: Roles that keep their night colour in daylight: the face's dark marks and the ink.
DAY_KEEP = {"pupil", "mouth_in", "ink_line", "eye_white", "tooth", "tongue", "wrinkle"}


def _hex(c: tuple[int, int, int]) -> str:
    r, g, b = (max(0, min(255, round(v))) for v in c)
    return f"#{r:02x}{g:02x}{b:02x}"


#: Camera speed per layer (sky, back + sea, middle, front + cast): 1 follows the camera exactly, less moves more slowly, so the far things lag.
PARALLAX = (0.4, 0.6, 0.85, 1.0)
BLINK_PERIOD_S = 3.6
BLINK_S = 0.16
BEAM_PERIOD_S = 6.0


@dataclass
class Layers:
    """A shot's world as separate layers, painted once; `Pack.sample_layers` moves them per frame."""
    images: list[skia.Image]
    present: list[bool]
    blink: skia.Image | None
    size: tuple[int, int]
    ppu: tuple[float, float]
    clouds: list[tuple[float, float, float, float, float]] = field(default_factory=list)
    waves: list[tuple[float, float, float, float, float]] = field(default_factory=list)
    blink_phase: float = 0.0
    beams: list[Light] = field(default_factory=list)
    cloud_rgb: tuple[int, int, int] = (58, 63, 140)
    cloud_alpha: float = 0.7
    shimmer_rgb: tuple[int, int, int] = (116, 193, 191)


class Pack:
    name = "base"
    palette: dict[str, str] = {}
    grain = 5.0
    fringe = False
    char_style = "ink"
    #: True while painting layers for video: clouds and sweeping beams are left out, because `draw_motion` moves them per frame.
    animated = False
    cloud_rgb: tuple[int, int, int] = (58, 63, 140)
    cloud_alpha = 0.7
    cloud_blur = 0.0
    shimmer_rgb: tuple[int, int, int] = (116, 193, 191)

    # ------------------------------------------------------------------ frame
    def render(self, graph: SceneGraph, shot: Shot) -> np.ndarray:
        """One still at the shot's resting zoom/focus (contact sheets, the fixture compare, `still`). Unchanged behaviour:
        the still is the single-frame special case of `render_world`/`sample_world` at `zoom=shot.zoom, focus=shot.focus`."""
        w, h = graph.size
        world = self.render_world(graph, shot, shot.zoom)
        arr = self.sample_world(world, w, h, shot.zoom, shot.focus, shot.zoom)
        arr = self.draw_overlays(arr, shot, w, h, caption_active=shot.caption.active if shot.caption else None)
        return self.finish(arr, seed_of(graph.seed, shot.id, "finish"))

    # ------------------------------------------------------------------ world (painted once per shot; camera-independent)
    def render_world(self, graph: SceneGraph, shot: Shot, max_zoom: float) -> np.ndarray:
        """Everything the camera moves over, painted once at `max_zoom` so a push-in never upsamples a blurrier source.
        Labels and the caption are not here: they are screen-space overlays, drawn fresh per frame by `draw_overlays`."""
        w, h = graph.size
        surface, c, r = self._begin(graph, shot, max_zoom)
        self._paint_all(c, w, h, shot, r)
        img = surface.makeImageSnapshot()
        return img.toarray(colorType=skia.kRGBA_8888_ColorType, alphaType=skia.kUnpremul_AlphaType)

    @staticmethod
    def _surface(graph: SceneGraph, max_zoom: float) -> tuple[skia.Surface, skia.Canvas]:
        w, h = graph.size
        surface = skia.Surface(round(w * max_zoom), round(h * max_zoom))
        c = surface.getCanvas()
        c.scale(round(w * max_zoom) / w, round(h * max_zoom) / h)
        return surface, c

    def _begin(self, graph: SceneGraph, shot: Shot, max_zoom: float) -> tuple[skia.Surface, skia.Canvas, np.random.Generator]:
        """A transparent canvas for the whole world at `max_zoom` pixels per frame unit. Everything is drawn in frame units
        (1080x1920), so the canvas is scaled and a push-in never upsamples a blurrier source."""
        w, h = graph.size
        surface, c = self._surface(graph, max_zoom)
        r = rng(seed_of(graph.seed, shot.id, self.name))
        self.glow = (w * 0.5, shot.sky.horizon * h)
        self.in_char = False
        self.palette = self._palette_for(shot)
        return surface, c, r

    def _paint_all(self, c: skia.Canvas, w: int, h: int, shot: Shot, r: np.random.Generator) -> None:
        if shot.place == "interior":
            self.room(c, w, h, shot, r)
        else:
            self.sky(c, w, h, shot, r)
        for p in shot.back:
            self.prop(c, p, "back", shot)
        if shot.sea:
            self.sea(c, w, h, shot, r)
        for p in shot.middle:
            self.prop(c, p, "middle", shot)
        if shot.sea:
            self.front_waves(c, w, h, shot, r)
        for p in shot.foreground:
            self.prop(c, p, "foreground", shot)
        for m in shot.cast:
            self.cast(c, m, shot)
        for lt in self._lights(shot):
            self.light(c, lt, w, h)

    def sample_world(self, world: np.ndarray, w: int, h: int, zoom: float, focus: tuple[float, float], max_zoom: float) -> np.ndarray:
        """The `w`x`h` frame a camera at `zoom`/`focus` sees into a world painted at `max_zoom` (`zoom` <= `max_zoom`).
        `zoom=1` is the whole world shrunk to frame size; `zoom=max_zoom` is a 1:1 crop, pixel for pixel."""
        wh_, ww_ = world.shape[0], world.shape[1]
        # Size (in world pixels) of the window a camera at `zoom` sees: all of it at zoom 1, a 1:1 w x h crop at max_zoom.
        win_w = min(ww_, w * (max_zoom / zoom))
        win_h = min(wh_, h * (max_zoom / zoom))
        fx, fy = focus[0] * ww_, focus[1] * wh_
        x0 = min(max(0.0, fx - win_w / 2), ww_ - win_w)
        y0 = min(max(0.0, fy - win_h / 2), wh_ - win_h)
        img = skia.Image.fromarray(world, colorType=skia.kRGBA_8888_ColorType, alphaType=skia.kUnpremul_AlphaType)
        surface = skia.Surface(w, h)
        c = surface.getCanvas()
        src = skia.Rect.MakeXYWH(x0, y0, win_w, win_h)
        dst = skia.Rect.MakeXYWH(0, 0, w, h)
        c.drawImageRect(img, src, dst, skia.SamplingOptions(skia.FilterMode.kLinear, skia.MipmapMode.kLinear), skia.Paint(AntiAlias=True), skia.Canvas.kStrict_SrcRectConstraint)
        out = surface.makeImageSnapshot().toarray(colorType=skia.kRGBA_8888_ColorType, alphaType=skia.kUnpremul_AlphaType)
        return out

    # ------------------------------------------------------------------ day
    @staticmethod
    def is_day(shot: Shot) -> bool:
        return shot.sky.kind.startswith("day")

    def _palette_for(self, shot: Shot) -> dict[str, str]:
        """The class palette at night; in daylight every colour lifted toward warm white, so the same parts read as lit by the sun."""
        base = type(self).palette
        if not self.is_day(shot):
            return base
        cache = type(self).__dict__.get("_day_palette")
        if cache is None:
            cache = {k: (v if k in DAY_KEEP else _hex(blend(rgb(v), DAY_LIFT, DAY_LIFT_AMOUNT))) for k, v in base.items()}
            type(self)._day_palette = cache
        return cache

    def _lights(self, shot: Shot) -> list[Light]:
        """The shot's lights; in daylight lamp glows and beams are a faint fraction of their night strength."""
        if not self.is_day(shot):
            return list(shot.lights)
        return [lt.model_copy(update={"strength": lt.strength * DAY_LIGHT}) for lt in shot.lights]

    @staticmethod
    def day_cloud(shot: Shot) -> tuple[tuple[int, int, int], float]:
        return ((255, 255, 255), 0.92) if shot.sky.kind == "day_clear" else ((196, 203, 212), 0.9)

    def day_sky(self, c: skia.Canvas, w: int, h: int, shot: Shot, r: np.random.Generator) -> None:
        hz = shot.sky.horizon * h
        stops = [(0, "#4aa5e6"), (0.65, "#8ccdf2"), (1, "#e8f2e6")] if shot.sky.kind == "day_clear" else [(0, "#8793a2"), (0.7, "#b7c0ca"), (1, "#dde2e6")]
        _lin(c, 0, 0, 0, hz, stops, (0, 0, w, hz + 2))
        if shot.sky.sun and shot.sky.kind == "day_clear":
            sx, sy = shot.sky.sun
            _radial(c, sx, sy, 380, (255, 244, 200), 0.55)
            c.drawCircle(sx, sy, 92, skia.Paint(AntiAlias=True, Color=col("#fff6c4")))
        cr, ca = self.day_cloud(shot)
        for _ in range(shot.sky.clouds):
            x, y = float(r.uniform(-100, w - 200)), float(r.uniform(hz * 0.12, hz * 0.62))
            cw, ch = float(r.uniform(260, 520)), float(r.uniform(34, 66))
            if self.animated:
                continue  # drawn moving, per frame, by `sample_layers`
            self.cloud(c, x, y, cw, ch, cr, ca)

    def day_sea(self, c: skia.Canvas, w: int, h: int, shot: Shot, r: np.random.Generator) -> None:
        hz = shot.sky.horizon * h
        _lin(c, 0, hz, 0, h, [(0, "#5cc0d2"), (0.35, "#2f8fb8"), (1, "#1d5a92")], (0, hz, w, h))
        for i in range(int((h - hz) / 78)):
            y0 = hz + 24 + i * 78 + float(r.uniform(-8, 8))
            amp, phase = 9 + i * 0.7, float(r.uniform(0, 6.28))
            pts = [(x, y0 + amp * math.sin(x / 150 + phase) + 0.4 * amp * math.sin(x / 61 + phase * 2)) for x in range(-20, w + 40, 24)]
            _stroke(c, pts, 3.2, col("#e4f6f7", max(0.14, 0.62 - i * 0.04)))

    # ------------------------------------------------------------------ layers (video: parallax, motion, blink)
    def render_layers(self, graph: SceneGraph, shot: Shot, max_zoom: float) -> Layers:
        """The same world as `render_world`, painted back to front as four transparent layers (sky, back + sea, middle,
        front + cast + lights) so the camera can move each at its own speed. Clouds, the sea's shimmer and sweeping beams
        are left out and drawn moving by `sample_layers`; a second front layer with the cast's eyes shut is the blink.
        Draw order and random draws match `render_world`, so layer 1..4 stacked at one speed equal the still."""
        w, h = graph.size
        self.animated = True
        try:
            surface, c, r = self._begin(graph, shot, max_zoom)
            surfaces = [surface]
            canvases = [c]
            for _ in range(3):
                sf, cv = self._surface(graph, max_zoom)
                surfaces.append(sf)
                canvases.append(cv)
            sky, back, mid, front = canvases
            if shot.place == "interior":
                self.room(sky, w, h, shot, r)
            else:
                self.sky(sky, w, h, shot, r)
            for p in shot.back:
                self.prop(back, p, "back", shot)
            if shot.sea:
                self.sea(back, w, h, shot, r)
            for p in shot.middle:
                self.prop(mid, p, "middle", shot)
            if shot.sea:
                self.front_waves(mid, w, h, shot, r)
            for p in shot.foreground:
                self.prop(front, p, "foreground", shot)
            for m in shot.cast:
                self.cast(front, m, shot)
            for lt in self._lights(shot):
                self.light(front, lt, w, h)
            arrays = [sf.makeImageSnapshot().toarray(colorType=skia.kRGBA_8888_ColorType, alphaType=skia.kUnpremul_AlphaType) for sf in surfaces]
            blink = None
            if any(m.expression == "neutral" for m in shot.cast):
                bsf, bc = self._surface(graph, max_zoom)
                self.in_char = False
                for p in shot.foreground:
                    self.prop(bc, p, "foreground", shot)
                for m in shot.cast:
                    self.cast(bc, m.model_copy(update={"expression": "blink"}) if m.expression == "neutral" else m, shot)
                for lt in self._lights(shot):
                    self.light(bc, lt, w, h)
                blink = bsf.makeImageSnapshot()
        finally:
            self.animated = False
        mr = rng(seed_of(graph.seed, shot.id, "motion"))
        hz = shot.sky.horizon * h
        clouds = [] if shot.place == "interior" else [
            (float(mr.uniform(0, w)), float(mr.uniform(hz * 0.12, hz * 0.62)), float(mr.uniform(260, 520)), float(mr.uniform(30, 60)), float(mr.uniform(10, 26)))
            for _ in range(shot.sky.clouds)
        ]
        waves = [] if not shot.sea else [
            (float(mr.uniform(0, w)), hz + 50 + i * (h - hz - 90) / 7 + float(mr.uniform(-10, 10)), float(mr.uniform(110, 260)), float(mr.uniform(8, 22)) * (1 if i % 2 else -1), float(mr.uniform(0, 6.28)))
            for i in range(7)
        ]
        blink_phase = (seed_of(graph.seed, shot.id, "blink") % 3400) / 1000.0
        images = [skia.Image.fromarray(a, colorType=skia.kRGBA_8888_ColorType, alphaType=skia.kUnpremul_AlphaType) for a in arrays]
        present = [True, bool(arrays[1][..., 3].any()), bool(arrays[2][..., 3].any()), bool(arrays[3][..., 3].any())]
        day = self.is_day(shot)
        return Layers(images=images, present=present, blink=blink, size=(arrays[0].shape[1], arrays[0].shape[0]), ppu=(arrays[0].shape[1] / w, arrays[0].shape[0] / h),
                      clouds=clouds, waves=waves, blink_phase=blink_phase, beams=[lt for lt in self._lights(shot) if lt.kind == "beam" and lt.sweep_deg],
                      cloud_rgb=self.day_cloud(shot)[0] if day else self.cloud_rgb, cloud_alpha=self.day_cloud(shot)[1] if day else self.cloud_alpha,
                      shimmer_rgb=(235, 248, 250) if day else self.shimmer_rgb)

    def sample_layers(self, layers: Layers, w: int, h: int, zoom: float, focus: tuple[float, float], max_zoom: float, t_s: float) -> np.ndarray:
        """One frame at shot-local time `t_s`: each layer sampled through the camera at its own speed (`PARALLAX`), with the
        clouds, sea shimmer, the lighthouse beam and the blink drawn for that moment. Pure in its arguments."""
        ww, wh = layers.size
        win_w = min(ww, w * (max_zoom / zoom))
        win_h = min(wh, h * (max_zoom / zoom))
        fx, fy = focus[0] * ww, focus[1] * wh
        x0 = min(max(0.0, fx - win_w / 2), ww - win_w)
        y0 = min(max(0.0, fy - win_h / 2), wh - win_h)
        cx0, cy0 = (ww - win_w) / 2, (wh - win_h) / 2
        sc = w / win_w
        sampling = skia.SamplingOptions(skia.FilterMode.kLinear, skia.MipmapMode.kLinear)
        surface = skia.Surface(w, h)
        c = surface.getCanvas()
        paint = skia.Paint(AntiAlias=True)

        def window(k: float) -> tuple[float, float]:
            return cx0 + (x0 - cx0) * k, cy0 + (y0 - cy0) * k

        def draw(i: int, image: skia.Image | None = None) -> tuple[float, float]:
            lx, ly = window(PARALLAX[i])
            c.drawImageRect(image or layers.images[i], skia.Rect.MakeXYWH(lx, ly, win_w, win_h), skia.Rect.MakeWH(w, h), sampling, paint, skia.Canvas.kStrict_SrcRectConstraint)
            return lx, ly

        def enter(lx: float, ly: float) -> None:
            c.save()
            c.translate(-lx * sc, -ly * sc)
            c.scale(layers.ppu[0] * sc, layers.ppu[1] * sc)  # from here, draw in frame units

        lx, ly = draw(0)
        if layers.clouds:
            enter(lx, ly)
            for cx, cy, cw, ch, speed in layers.clouds:
                x = (cx + speed * t_s + cw) % (w + 2 * cw) - cw
                self.cloud(c, x, cy, cw, ch, layers.cloud_rgb, layers.cloud_alpha)
            c.restore()
        lx, ly = draw(1)
        if layers.waves:
            enter(lx, ly)
            for wx, wy, wl, speed, ph in layers.waves:
                x = (wx + speed * t_s) % (w + wl) - wl / 2
                y = wy + 5 * math.sin(t_s * 1.3 + ph)
                c.drawRRect(skia.RRect.MakeRectXY(skia.Rect.MakeXYWH(x, y, wl, 7), 3.5, 3.5), skia.Paint(AntiAlias=True, Color=col(layers.shimmer_rgb, 0.34)))
            c.restore()
        if layers.present[2]:
            draw(2)
        if layers.present[3]:
            blinking = layers.blink is not None and (t_s + layers.blink_phase) % BLINK_PERIOD_S < BLINK_S
            lx, ly = draw(3, layers.blink if blinking else None)
            if layers.beams:
                enter(lx, ly)
                for lt in layers.beams:
                    self.beam(c, lt, lt.angle_deg + lt.sweep_deg * math.sin(2 * math.pi * t_s / BEAM_PERIOD_S), w, h)
                c.restore()
        return surface.makeImageSnapshot().toarray(colorType=skia.kRGBA_8888_ColorType, alphaType=skia.kUnpremul_AlphaType)

    def cloud(self, c: skia.Canvas, x: float, y: float, cw: float, ch: float, rgb: tuple[int, int, int], alpha: float) -> None:
        mask = skia.MaskFilter.MakeBlur(skia.kNormal_BlurStyle, self.cloud_blur) if self.cloud_blur else None
        paint = skia.Paint(AntiAlias=True, Color=col(rgb, alpha), MaskFilter=mask)
        c.drawRRect(skia.RRect.MakeRectXY(skia.Rect.MakeXYWH(x, y, cw, ch), ch / 2, ch / 2), paint)
        c.drawRRect(skia.RRect.MakeRectXY(skia.Rect.MakeXYWH(x + cw * 0.15, y - ch * 0.35, cw * 0.55, ch * 0.9), ch / 2, ch / 2), paint)

    def draw_overlays(self, arr: np.ndarray, shot: Shot, w: int, h: int, caption_active: int | None) -> np.ndarray:
        """Labels and the caption, in screen space, drawn on top of a sampled frame. `caption_active` overrides the
        shot's own caption word index so the video renderer can move the highlight as the narration plays."""
        if not shot.labels and not shot.caption:
            return arr
        img = skia.Image.fromarray(arr, colorType=skia.kRGBA_8888_ColorType, alphaType=skia.kUnpremul_AlphaType)
        surface = skia.Surface(w, h)
        c = surface.getCanvas()
        c.drawImage(img, 0, 0)
        for lb in shot.labels:
            self.label(c, lb, w, h)
        if shot.caption:
            cap = shot.caption.model_copy(update={"active": caption_active})
            self.caption(c, cap, w, h)
        return surface.makeImageSnapshot().toarray(colorType=skia.kRGBA_8888_ColorType, alphaType=skia.kUnpremul_AlphaType)

    # ------------------------------------------------------------------ finish
    def finish(self, arr: np.ndarray, seed: int) -> np.ndarray:
        out = arr[..., :3].astype(np.float32)
        if self.fringe:
            red = 0.5 * (np.roll(out[..., 0], 1, axis=1) + np.roll(out[..., 0], 2, axis=1))
            blue = 0.5 * (np.roll(out[..., 2], -1, axis=1) + np.roll(out[..., 2], -2, axis=1))
            out[..., 0], out[..., 2] = red, blue
        noise = rng(seed).normal(0, self.grain, out.shape[:2]).astype(np.float32)
        out += noise[..., None]
        arr[..., :3] = np.clip(out, 0, 255).astype(np.uint8)
        arr[..., 3] = 255
        return arr

    # ------------------------------------------------------------------ placing
    def prop(self, c: skia.Canvas, p: Prop, layer: str, shot: Shot) -> None:
        shapes = parts.PROPS[p.prop](p.seed or seed_of(p.prop), p.params)
        far = 0.55 if layer == "back" else 1.0
        self.draw(c, shapes, p.scale, p.at, p.flip, shot, far)
        if p.lit:
            pass

    def cast(self, c: skia.Canvas, m: Cast, shot: Shot) -> None:
        shapes = parts.character(m.head, m.build, m.hair, m.facial, m.costume, m.expression, m.pose, style=self.char_style, era=m.era)
        self.in_char = True
        self.draw(c, shapes, m.scale, m.at, m.flip, shot, 1.0, character=True)
        self.in_char = False

    def light_toward(self, centre: Pt, shot: Shot) -> tuple[float, float]:
        best, bd = None, 1e18
        for lt in shot.lights:
            if lt.kind != "lantern":
                continue
            d = math.hypot(lt.at[0] - centre[0], lt.at[1] - centre[1])
            if d < bd:
                best, bd = lt, d
        if best is not None and bd < 1400:
            dx, dy = best.at[0] - centre[0], best.at[1] - centre[1]
            n = math.hypot(dx, dy) or 1
            return dx / n, dy / n
        return -0.5, -0.86  # the moon, high and to the left

    def draw(self, c: skia.Canvas, shapes: list[parts.Shape], scale: float, at: Pt, flip: bool, shot: Shot, far: float, character: bool = False) -> None:
        for sh in shapes:
            pts = catmull(sh.pts, sh.closed, 6) if (sh.smooth and len(sh.pts) >= 3) else sh.pts
            pts = xform(pts, scale, at[0], at[1], flip)
            self.shape(c, sh, pts, scale, shot, far)

    def shape(self, c: skia.Canvas, sh: parts.Shape, pts: list[Pt], scale: float, shot: Shot, far: float) -> None:  # pragma: no cover
        raise NotImplementedError

    # ------------------------------------------------------------------ to override
    def sky(self, c, w, h, shot, r): ...  # noqa: ANN001
    def room(self, c, w, h, shot, r): ...  # noqa: ANN001
    def sea(self, c, w, h, shot, r): ...  # noqa: ANN001
    def front_waves(self, c, w, h, shot, r): ...  # noqa: ANN001
    def light(self, c, lt: Light, w, h): ...  # noqa: ANN001
    def beam(self, c, lt: Light, angle_deg: float, w, h): ...  # noqa: ANN001
    def label(self, c, lb, w, h): ...  # noqa: ANN001
    def caption(self, c, cap, w, h): ...  # noqa: ANN001


def _lin(c: skia.Canvas, x0: float, y0: float, x1: float, y1: float, stops: list[tuple[float, str]], rect: tuple[float, float, float, float]) -> None:
    shader = skia.GradientShader.MakeLinear([(x0, y0), (x1, y1)], [col(s) for _, s in stops], [p for p, _ in stops])
    c.drawRect(skia.Rect.MakeLTRB(*rect), skia.Paint(AntiAlias=True, Shader=shader))


def _radial(c: skia.Canvas, cx: float, cy: float, rad: float, inner: tuple[int, int, int], a: float, blendmode: skia.BlendMode | None = None) -> None:
    shader = skia.GradientShader.MakeRadial((cx, cy), rad, [col(inner, a), col(inner, a * 0.35), col(inner, 0)], [0, 0.45, 1])
    paint = skia.Paint(AntiAlias=True, Shader=shader)
    if blendmode is not None:
        paint.setBlendMode(blendmode)
    c.drawCircle(cx, cy, rad, paint)


def _sparkle(c: skia.Canvas, x: float, y: float, s: float, color: int) -> None:
    p = skia.Path()
    p.moveTo(x, y - s)
    p.quadTo(x, y, x + s, y)
    p.quadTo(x, y, x, y + s)
    p.quadTo(x, y, x - s, y)
    p.quadTo(x, y, x, y - s)
    c.drawPath(p, skia.Paint(AntiAlias=True, Color=color))


def _stroke(c: skia.Canvas, pts: list[Pt], width: float, color: int, cap: skia.Paint.Cap = skia.Paint.kRound_Cap) -> None:
    paint = skia.Paint(AntiAlias=True, Color=color, Style=skia.Paint.kStroke_Style, StrokeWidth=width, StrokeCap=cap, StrokeJoin=skia.Paint.kRound_Join)
    c.drawPath(path_of(pts, False), paint)


# ======================================================================================================================================
# Flat vector night illustration
# ======================================================================================================================================
class FlatVector(Pack):
    name = "flat-vector"
    grain = 4.5
    fringe = False
    char_style = "flat"
    #: Roles that get a soft top-to-bottom gradient instead of a flat fill. Never an outline.
    SOFT = {"skin", "skin_nose", "coat", "coat_shade", "cap", "tower", "tower_shade", "house", "roof", "dome", "rock", "rock_light", "rock_dark", "hull", "cabin", "funnel", "wood", "stair", "gallery", "hair", "sleeve"}
    palette = {
        "skin": "#ecc3a1", "skin_nose": "#e3b08f", "hair": "#a9a7b8", "hair_dark": "#6b6a80", "coat": "#3d49a8", "coat_shade": "#2f3a8c", "collar": "#2b3482",
        "button": "#e8b95a", "cap": "#1d2362", "cap_band": "#151a4c", "cap_peak": "#10143c", "badge": "#e8b95a", "cuff": "#e6e2f2", "oilskin": "#c9a83c",
        "eye_white": "#f4efe6", "pupil": "#1a1c40", "mouth_in": "#3b1f35", "tooth": "#f4efe6", "tongue": "#c9606b", "ink_line": "#232650", "wrinkle": "#c99a82",
        "brass": "#e8b95a", "lantern_glass": "#ffd68a",
        "tower": "#b3b4e0", "tower_shade": "#8a8cc4", "tower_band": "#2b2e68", "window": "#2a2c5e", "door": "#2a2c5e", "gallery": "#9a9cd2", "lamp_glass": "#ffd887",
        "dome": "#3a3d84", "house": "#a6a9de", "roof": "#3d3f86",
        "rock": "#2b2a55", "rock_light": "#393770", "rock_dark": "#201f45",
        "hull": "#13133a", "hull_stripe": "#e0763a", "cabin": "#2b2f69", "funnel": "#2b2f69", "funnel_band": "#e0763a", "mast": "#14153e", "light_window": "#f6c964",
        "pole": "#7d80c0", "wood": "#4c4f9c", "rail": "#7d80c0", "stair": "#575cab",
        "gallery_rail": "#cfcdf0", "glaze": "#8a6a3a",
        "cliff0": "#3b4088", "cliff1": "#2f3578", "cliff2": "#262b66", "cliff3": "#1d2152", "cliff4": "#151843",
        "sleeve": "#4553b6", "tread": "#9094dc", "stair_cut": "#1a1e4c",
        "door_frame": "#2b2e68", "bed_frame": "#4c4f9c", "bed_linen": "#cfcdf0", "bed_pillow": "#e8e5fa", "clock_face": "#efe6d2",
    }

    def shape(self, c, sh, pts, scale, shot, far):  # noqa: ANN001
        base = rgb(self.palette[sh.role])
        color = col(base)
        if sh.kind == "line":
            _stroke(c, pts, max(2.0, sh.width * scale * 0.8), color)
            return
        ys = [p[1] for p in pts]
        top, bot = min(ys), max(ys)
        if sh.role.startswith("cliff"):
            up = (min(255, base[0] + 16), min(255, base[1] + 16), min(255, base[2] + 22))
            shader = skia.GradientShader.MakeLinear([(0, top), (0, bot)], [col(up), col(base), col(blend(base, (10, 12, 40), 0.35))], [0, 0.45, 1])
            c.drawPath(path_of(pts), skia.Paint(AntiAlias=True, Shader=shader))
            return
        if sh.role in self.SOFT and bot - top > 36:
            up = (min(255, round(base[0] * 1.07 + 6)), min(255, round(base[1] * 1.07 + 6)), min(255, round(base[2] * 1.05 + 8)))
            dn = (round(base[0] * 0.9), round(base[1] * 0.9), round(base[2] * 0.93))
            shader = skia.GradientShader.MakeLinear([(0, top), (0, bot)], [col(up), col(dn)], [0, 1])
            c.drawPath(path_of(pts), skia.Paint(AntiAlias=True, Shader=shader))
            return
        c.drawPath(path_of(pts), skia.Paint(AntiAlias=True, Color=color))

    def sky(self, c, w, h, shot, r):  # noqa: ANN001
        if self.is_day(shot):
            return self.day_sky(c, w, h, shot, r)
        hz = shot.sky.horizon * h
        _lin(c, 0, 0, 0, hz, [(0, "#14173f"), (0.5, "#262a66"), (0.85, "#4a3a82"), (1, "#7b4f8c")], (0, 0, w, hz + 2))
        for _ in range(shot.sky.stars):
            x, y = float(r.uniform(0, w)), float(r.uniform(0, hz * 0.8))
            c.drawCircle(x, y, float(r.uniform(1.2, 2.8)), skia.Paint(AntiAlias=True, Color=col("#e8e4ff", float(r.uniform(0.5, 1)))))
        for _ in range(max(2, shot.sky.stars // 12)):
            _sparkle(c, float(r.uniform(40, w - 40)), float(r.uniform(40, hz * 0.55)), float(r.uniform(9, 15)), col("#dcd8ff", 0.85))
        for _ in range(shot.sky.clouds):
            x, y = float(r.uniform(-100, w - 200)), float(r.uniform(hz * 0.12, hz * 0.62))
            cw, ch = float(r.uniform(260, 520)), float(r.uniform(30, 56))
            if self.animated:
                continue  # drawn moving, per frame, by `draw_motion`
            c.drawRRect(skia.RRect.MakeRectXY(skia.Rect.MakeXYWH(x, y, cw, ch), ch / 2, ch / 2), skia.Paint(AntiAlias=True, Color=col("#3a3f8c", 0.8)))
            c.drawRRect(skia.RRect.MakeRectXY(skia.Rect.MakeXYWH(x + cw * 0.15, y - ch * 0.35, cw * 0.55, ch * 0.9), ch / 2, ch / 2), skia.Paint(AntiAlias=True, Color=col("#3a3f8c", 0.8)))
        if shot.sky.moon:
            mx, my = shot.sky.moon
            c.drawCircle(mx, my, 108, skia.Paint(AntiAlias=True, Color=col("#f1e5b6")))
            c.drawCircle(mx - 30, my - 14, 24, skia.Paint(AntiAlias=True, Color=col("#dccd98")))
            c.drawCircle(mx + 36, my + 34, 15, skia.Paint(AntiAlias=True, Color=col("#dccd98")))

    def sea(self, c, w, h, shot, r):  # noqa: ANN001
        if self.is_day(shot):
            return self.day_sea(c, w, h, shot, r)
        hz = shot.sky.horizon * h
        _lin(c, 0, hz, 0, h, [(0, "#2d808a"), (0.35, "#1f5878"), (1, "#14234f")], (0, hz, w, h))
        n = int((h - hz) / 78)
        for i in range(n):
            y0 = hz + 24 + i * 78 + float(r.uniform(-8, 8))
            amp = 9 + i * 0.7
            phase = float(r.uniform(0, 6.28))
            pts = [(x, y0 + amp * math.sin(x / 150 + phase) + 0.4 * amp * math.sin(x / 61 + phase * 2)) for x in range(-20, w + 40, 24)]
            _stroke(c, pts, 3.2, col("#74c1bf", max(0.12, 0.6 - i * 0.04)))

    def front_waves(self, c, w, h, shot, r):  # noqa: ANN001
        hz = shot.sky.horizon * h
        y0 = hz + 150
        pts = [(x, y0 + 12 * math.sin(x / 130)) for x in range(-20, w + 40, 24)]
        _stroke(c, pts, 3.4, col("#8fd0cc", 0.55))

    def room(self, c, w, h, shot, r):  # noqa: ANN001
        hz = shot.sky.horizon * h
        night = shot.sky.kind.startswith("night")
        wall = "#262a66" if night else "#8d9ad6"
        floor = "#1a1d4a" if night else "#6a76bd"
        _lin(c, 0, 0, 0, hz, [(0, wall), (1, blend(rgb(wall), (10, 12, 30), 0.3) if night else wall)], (0, 0, w, hz))
        c.drawRect(skia.Rect.MakeLTRB(0, hz, w, h), skia.Paint(AntiAlias=True, Color=col(floor)))
        if shot.room.window:
            wx, wy, ww, wh_ = w * 0.74, hz * 0.18, w * 0.16, hz * 0.4
            c.drawRect(skia.Rect.MakeXYWH(wx, wy, ww, wh_), skia.Paint(AntiAlias=True, Color=col("#ffd68a" if shot.room.lit else "#0c0f30")))

    def beam(self, c, lt, angle_deg, w, h):  # noqa: ANN001
        x, y = lt.at
        a = math.radians(angle_deg)
        ln = max(w, h)
        half = math.radians(5)
        p = skia.Path()
        p.moveTo(x, y)
        p.lineTo(x + ln * math.cos(a - half), y + ln * math.sin(a - half))
        p.lineTo(x + ln * math.cos(a + half), y + ln * math.sin(a + half))
        p.close()
        shader = skia.GradientShader.MakeLinear([(x, y), (x + ln * math.cos(a), y + ln * math.sin(a))], [col("#ffe9a6", 0.5 * lt.strength), col("#ffe9a6", 0)], [0, 1])
        c.drawPath(p, skia.Paint(AntiAlias=True, Shader=shader))
    def light(self, c, lt, w, h):  # noqa: ANN001
        x, y = lt.at
        if lt.kind == "beam" and not (self.animated and lt.sweep_deg):
            self.beam(c, lt, lt.angle_deg, w, h)
        _radial(c, x, y, lt.radius, (255, 214, 130), (0.3 if lt.kind == "lantern" else 0.55) * lt.strength)

    def label(self, c, lb, w, h):  # noqa: ANN001
        font = _font("ArchivoBlack-Regular.ttf", 32)
        x, y = lb.at
        _tracked(c, lb.top.upper(), x, y, font, skia.Paint(AntiAlias=True, Color=col("#e8e0f0", 0.92)), 6)
        if lb.bottom:
            _tracked(c, lb.bottom.upper(), x, y + 46, font, skia.Paint(AntiAlias=True, Color=col("#f0a84a")), 6)
        if lb.to:
            sx, sy = x + 150, y + 68
            ex, ey = lb.to
            path = skia.Path()
            path.moveTo(sx, sy)
            path.cubicTo(sx + 80, sy + 70, ex - 150, ey - 170, ex, ey - 12)
            dots = skia.Paint(AntiAlias=True, Color=col("#e8e0f0", 0.9), Style=skia.Paint.kStroke_Style, StrokeWidth=5, StrokeCap=skia.Paint.kRound_Cap)
            dots.setPathEffect(skia.DashPathEffect.Make([0.1, 15], 0))
            c.drawPath(path, dots)
            c.drawCircle(ex, ey, 11, skia.Paint(AntiAlias=True, Color=col("#f0a84a"), Style=skia.Paint.kStroke_Style, StrokeWidth=4))

    def caption(self, c, cap, w, h):  # noqa: ANN001
        font = _font("ArchivoBlack-Regular.ttf", 92)
        _draw_words(c, cap.words, cap.active, w, cap.y * h, font, fill="#efe6d2", active="#f0a84a", shadow=True)


def _tracked(c: skia.Canvas, text: str, x: float, y: float, font: skia.Font, paint: skia.Paint, tracking: float) -> None:
    for ch in text:
        c.drawString(ch, x, y, font, paint)
        x += font.measureText(ch) + tracking


def _draw_words(c: skia.Canvas, words: list[str], active_idx: int | None, w: int, y: float, font: skia.Font, fill: str, active: str, outline: str | None = None, shadow: bool = False, upper: bool = False) -> None:
    texts = [x.upper() if upper else x for x in words]
    # Fit the line inside 86 % of the width, so a long caption never runs off the frame.
    probe = sum(font.measureText(t) for t in texts) + font.measureText(" ") * (len(texts) - 1)
    if probe > w * 0.86:
        font.setSize(font.getSize() * w * 0.86 / probe)
    gap = font.measureText(" ")
    widths = [font.measureText(t) for t in texts]
    total = sum(widths) + gap * (len(texts) - 1)
    x = (w - total) / 2
    for i, t in enumerate(texts):
        colour = active if (active_idx is not None and i == active_idx) else fill
        if shadow:
            c.drawString(t, x + 3, y + 5, font, skia.Paint(AntiAlias=True, Color=col("#05061c", 0.45), MaskFilter=skia.MaskFilter.MakeBlur(skia.kNormal_BlurStyle, 4)))
        if outline:
            c.drawString(t, x, y, font, skia.Paint(AntiAlias=True, Color=col(outline), Style=skia.Paint.kStroke_Style, StrokeWidth=16, StrokeJoin=skia.Paint.kRound_Join))
        c.drawString(t, x, y, font, skia.Paint(AntiAlias=True, Color=col(colour)))
        x += widths[i] + gap


# ======================================================================================================================================
# Ink cel
# ======================================================================================================================================
SALMON = (255, 138, 124)
COBALT = (28, 44, 140)


def _shade(base: tuple[int, int, int]) -> tuple[int, int, int]:
    dark = (round(base[0] * 0.58), round(base[1] * 0.58), round(base[2] * 0.62))
    return blend(dark, COBALT, 0.28)


def _hilite(base: tuple[int, int, int]) -> tuple[int, int, int]:
    light = (min(255, round(base[0] * 1.18 + 12)), min(255, round(base[1] * 1.12 + 10)), min(255, round(base[2] * 1.05 + 6)))
    return blend(light, SALMON, 0.42)


class InkCel(Pack):
    name = "ink-cel"
    cloud_rgb = (44, 58, 150)
    cloud_alpha = 0.7
    cloud_blur = 12.0
    shimmer_rgb = (166, 200, 240)
    grain = 6.5
    fringe = True
    INK = "#0b0f30"
    #: Roles that take the shadow and highlight tones. Eyes, teeth and small marks stay flat.
    SHADED = {
        "skin", "skin_nose", "coat", "coat_shade", "collar", "cap", "cap_peak", "cuff", "oilskin", "hair", "tower", "house", "roof", "dome", "hull", "cabin", "funnel",
        "rock", "rock_light", "rock_dark", "wood", "stair", "gallery", "sleeve", "door_frame", "door", "bed_frame",
    }
    #: Props that get the big hard cel shadow and the salmon rim light facing the horizon glow.
    BIG = {"tower", "house", "roof", "rock", "hull", "cabin", "dome", "funnel", "wood", "gallery"}
    STROKE_LINES = {"mast", "rail", "pole", "gallery_rail", "glaze"}
    INKED_LINES = {"ink_line", "hair_dark", "wrinkle", "brass", "mast", "rail", "pole", "gallery_rail", "glaze"}
    palette = {
        "skin": "#f2b896", "skin_nose": "#ec9f82", "hair": "#b8b2c8", "hair_dark": "#4a4560", "coat": "#2f46b8", "coat_shade": "#2338a0", "collar": "#24369a",
        "button": "#ffd27a", "cap": "#1b2672", "cap_band": "#131a52", "cap_peak": "#0f1544", "badge": "#ffd27a", "cuff": "#e8e2f4", "oilskin": "#d4ae3a",
        "eye_white": "#fbf3e6", "pupil": "#10143a", "mouth_in": "#3d1634", "tooth": "#fbf3e6", "tongue": "#d4606c", "ink_line": "#0b0f30", "wrinkle": "#b9776a",
        "brass": "#f2b24a", "lantern_glass": "#ffd991",
        "tower": "#d3cff0", "tower_shade": "#9a95cf", "tower_band": "#2a2f7a", "window": "#1c2260", "door": "#1c2260", "gallery": "#aaa6dc", "lamp_glass": "#ffd991",
        "dome": "#3b4296", "house": "#c3bfe8", "roof": "#3a3f94",
        "rock": "#2a2e68", "rock_light": "#3c4085", "rock_dark": "#1c2050",
        "hull": "#121544", "hull_stripe": "#ee7a48", "cabin": "#2d3478", "funnel": "#2d3478", "funnel_band": "#ee7a48", "mast": "#10143c", "light_window": "#ffcf7a",
        "pole": "#8f92d2", "wood": "#4a4fa4", "rail": "#8f92d2", "stair": "#5e64b4",
        "gallery_rail": "#f0d8ee", "glaze": "#2a2f7a",
        "cliff0": "#7a5f9c", "cliff1": "#54529e", "cliff2": "#37408e", "cliff3": "#252d78", "cliff4": "#171d5a",
        "sleeve": "#3a58cc", "tread": "#a8aeee", "stair_cut": "#0b0f30",
        "door_frame": "#2a2f7a", "bed_frame": "#5e64b4", "bed_linen": "#e8e2f4", "bed_pillow": "#fbf3e6", "clock_face": "#fbf3e6",
    }

    def shape(self, c, sh, pts, scale, shot, far):  # noqa: ANN001
        if sh.role == "tower_shade":
            return  # the cel shadow below replaces the fixed shade panel
        base = rgb(self.palette[sh.role])
        # Ink weight in output pixels at 1080 wide. Props: about 9 px on the biggest silhouette, 6 to 8 on the cottage, rock and ship.
        # Characters stay near 8 px. Distance (far) and size thin it a little.
        weight = max(0.62, min(1.15, math.sqrt(scale))) * far
        outer, inner = (15.0 if self.in_char else 21.0) * weight, (6.5 if self.in_char else 9.0) * weight
        if sh.role.startswith("cliff"):
            ys = [p[1] for p in pts]
            top, bot = min(ys), max(ys)
            shader = skia.GradientShader.MakeLinear([(0, top), (0, bot)], [col(blend(base, SALMON, 0.22)), col(base), col(_shade(base))], [0, 0.4, 1])
            c.drawPath(path_of(pts), skia.Paint(AntiAlias=True, Shader=shader, MaskFilter=skia.MaskFilter.MakeBlur(skia.kNormal_BlurStyle, 12)))
            return
        if sh.kind == "line":
            if sh.role in self.STROKE_LINES:
                _stroke(c, pts, max(4.5, sh.width * max(scale, 0.7) * far * 1.25), col(self.palette[sh.role]))
            elif sh.role == "tread":
                _stroke(c, pts, 5.0, col(self.palette[sh.role]))
            elif sh.role in self.INKED_LINES:
                poly = tapered(pts, max(2.4, sh.width * max(scale, 0.6) * far * 1.1), seed_of(sh.role, round(pts[0][0]), round(pts[0][1])), 0.2, 0.35)
                c.drawPath(path_of(poly), skia.Paint(AntiAlias=True, Color=col(self.palette[sh.role])))
            return
        path = path_of(pts)
        fill_paint = skia.Paint(AntiAlias=True, Color=col(base))
        if sh.role in ("rock_light", "rock_dark"):
            fill_paint = skia.Paint(AntiAlias=True, Color=col(base, 0.55))  # let the cel shadow and rim show through the facets
        if sh.role in self.SHADED and sh.outline:
            cx = sum(p[0] for p in pts) / len(pts)
            cy = sum(p[1] for p in pts) / len(pts)
            lx, ly = self.light_toward((cx, cy), shot)
            xs = [p[0] for p in pts]
            ys = [p[1] for p in pts]
            size = max(max(xs) - min(xs), max(ys) - min(ys))
            big = (not self.in_char) and sh.role in self.BIG
            d = min(72.0, max(10.0, size * 0.2)) if big else min(26.0, max(5.0, size * 0.075))
            rim_w = 15.0 if big else d * 0.45
            rim_col = blend(base, (255, 150, 124), 0.82) if big else _hilite(base)
            c.save()
            c.clipPath(path, doAntiAlias=True)
            c.drawPath(path, skia.Paint(AntiAlias=True, Color=col(_shade(base))))
            lit = skia.Path(path)
            lit.offset(lx * d, ly * d)
            c.drawPath(lit, fill_paint)
            away = skia.Path(path)
            away.offset(-lx * rim_w, -ly * rim_w)
            rim = skia.Op(path, away, skia.kDifference_PathOp)
            if rim is not None:
                c.drawPath(rim, skia.Paint(AntiAlias=True, Color=col(rim_col)))
            c.restore()
        else:
            c.drawPath(path, fill_paint)
        if sh.outline:
            seed = seed_of(sh.role, round(pts[0][0]), round(pts[0][1]))
            for poly in ink_strokes(pts, outer if sh.width >= 1.0 else inner, seed, closed=sh.closed):
                c.drawPath(path_of(poly), skia.Paint(AntiAlias=True, Color=col(self.INK)))

    def light_toward(self, centre, shot):  # noqa: ANN001
        for lt in shot.lights:
            if lt.kind == "lantern" and math.hypot(lt.at[0] - centre[0], lt.at[1] - centre[1]) < 1400:
                return super().light_toward(centre, shot)
        dx, dy = self.glow[0] - centre[0], self.glow[1] - centre[1]
        n = math.hypot(dx, dy)
        if n < 40:
            return (-1.0, 0.0)
        # Mostly sideways: the horizon glow sits behind the island, so the near edge facing it takes the rim.
        return (dx / n, max(-0.4, min(0.4, dy / n)) * 0.6)

    # --- backgrounds: softer, painted
    def sky(self, c, w, h, shot, r):  # noqa: ANN001
        if self.is_day(shot):
            return self.day_sky(c, w, h, shot, r)
        hz = shot.sky.horizon * h
        _lin(c, 0, 0, 0, hz, [(0, "#0c1340"), (0.4, "#1b2574"), (0.75, "#4a3a8e"), (0.93, "#b45a88"), (1, "#f08a86")], (0, 0, w, hz + 2))
        mx, my = shot.sky.moon if shot.sky.moon else (w * 0.3, h * 0.15)
        if shot.sky.moon:
            for k in range(3):  # light shafts from the moon, soft and wide
                a = math.radians(78 + k * 14 - 14)
                p = skia.Path()
                p.moveTo(mx, my)
                p.lineTo(mx + 1800 * math.cos(a - 0.09), my + 1800 * math.sin(a - 0.09))
                p.lineTo(mx + 1800 * math.cos(a + 0.09), my + 1800 * math.sin(a + 0.09))
                p.close()
                c.drawPath(p, skia.Paint(AntiAlias=True, Color=col("#ffd0b0", 0.13), MaskFilter=skia.MaskFilter.MakeBlur(skia.kNormal_BlurStyle, 26)))
        for _ in range(shot.sky.stars):
            x, y = float(r.uniform(0, w)), float(r.uniform(0, hz * 0.78))
            c.drawCircle(x, y, float(r.uniform(1.2, 3.0)), skia.Paint(AntiAlias=True, Color=col("#ffe9dd", float(r.uniform(0.5, 1)))))
        for _ in range(shot.sky.clouds):
            x, y = float(r.uniform(-60, w - 120)), float(r.uniform(hz * 0.1, hz * 0.7))
            cw, ch = float(r.uniform(300, 560)), float(r.uniform(46, 90))
            if self.animated:
                continue  # drawn moving, per frame, by `draw_motion`
            c.drawOval(skia.Rect.MakeXYWH(x, y, cw, ch), skia.Paint(AntiAlias=True, Color=col("#2c3a96", 0.75), MaskFilter=skia.MaskFilter.MakeBlur(skia.kNormal_BlurStyle, 12)))
            c.drawOval(skia.Rect.MakeXYWH(x + cw * 0.1, y + ch * 0.55, cw * 0.8, ch * 0.28), skia.Paint(AntiAlias=True, Color=col("#ff9a84", 0.22), MaskFilter=skia.MaskFilter.MakeBlur(skia.kNormal_BlurStyle, 9)))
        if shot.sky.moon:
            _radial(c, mx, my, 330, (255, 214, 176), 0.5)
            c.drawCircle(mx, my, 108, skia.Paint(AntiAlias=True, Color=col("#fff0d0")))
            c.drawCircle(mx - 30, my - 14, 24, skia.Paint(AntiAlias=True, Color=col("#f1dcb4")))
            c.drawCircle(mx + 36, my + 34, 15, skia.Paint(AntiAlias=True, Color=col("#f1dcb4")))
            c.drawCircle(mx, my, 108, skia.Paint(AntiAlias=True, Color=col(self.INK, 0.9), Style=skia.Paint.kStroke_Style, StrokeWidth=0.01))

    def sea(self, c, w, h, shot, r):  # noqa: ANN001
        if self.is_day(shot):
            return self.day_sea(c, w, h, shot, r)
        hz = shot.sky.horizon * h
        _lin(c, 0, hz, 0, h, [(0, "#3a6aa0"), (0.12, "#25508e"), (0.5, "#142a6a"), (1, "#0a1240")], (0, hz, w, h))
        _radial(c, w * 0.5, hz + 8, w * 0.7, (255, 150, 120), 0.18)
        n = int((h - hz) / 70)
        for i in range(n):
            y0 = hz + 22 + i * 70 + float(r.uniform(-8, 8))
            amp = 8 + i * 0.8
            ph = float(r.uniform(0, 6.28))
            pts = [(x, y0 + amp * math.sin(x / 140 + ph) + 0.4 * amp * math.sin(x / 57 + ph * 2)) for x in range(-20, w + 40, 20)]
            poly = tapered(pts, 8, seed_of("wave", i), 0.2, 0.3, wobble=2.0)
            c.drawPath(path_of(poly), skia.Paint(AntiAlias=True, Color=col("#a6c8f0", max(0.14, 0.58 - i * 0.04))))
        for lt in shot.lights:
            if lt.kind in ("window", "lantern") and lt.at[1] < hz + 40:
                for k in range(6):  # glints under a lit window
                    yy = hz + 60 + k * 40
                    c.drawRRect(skia.RRect.MakeRectXY(skia.Rect.MakeXYWH(lt.at[0] - 40 + float(r.uniform(-20, 20)), yy, float(r.uniform(40, 110)), 8), 4, 4), skia.Paint(AntiAlias=True, Color=col("#ffb48a", 0.35 - k * 0.04), MaskFilter=skia.MaskFilter.MakeBlur(skia.kNormal_BlurStyle, 3)))

    def front_waves(self, c, w, h, shot, r):  # noqa: ANN001
        hz = shot.sky.horizon * h
        y0 = hz + 150
        pts = [(x, y0 + 14 * math.sin(x / 120)) for x in range(-20, w + 40, 20)]
        c.drawPath(path_of(tapered(pts, 8, seed_of("front", shot.id), 0.1, 0.25, wobble=2.4)), skia.Paint(AntiAlias=True, Color=col("#a8d2f0", 0.5)))

    def room(self, c, w, h, shot, r):  # noqa: ANN001
        hz = shot.sky.horizon * h
        night = shot.sky.kind.startswith("night")
        wall = (42, 48, 126) if night else (158, 148, 214)
        floor = (23, 27, 90) if night else (108, 100, 180)
        c.drawRect(skia.Rect.MakeLTRB(0, 0, w, hz), skia.Paint(AntiAlias=True, Color=col(wall)))
        c.drawRect(skia.Rect.MakeLTRB(0, hz, w, h), skia.Paint(AntiAlias=True, Color=col(floor)))
        if shot.room.window:
            wx, wy, ww, wh_ = w * 0.74, hz * 0.18, w * 0.16, hz * 0.4
            glow = (255, 214, 138) if shot.room.lit else (12, 15, 48)
            c.drawRect(skia.Rect.MakeXYWH(wx, wy, ww, wh_), skia.Paint(AntiAlias=True, Color=col(glow)))
            _stroke(c, [(wx, wy), (wx + ww, wy), (wx + ww, wy + wh_), (wx, wy + wh_), (wx, wy)], 8, col(self.INK))
            if shot.room.lit:
                _radial(c, wx + ww / 2, wy + wh_ / 2, ww * 1.6, (255, 180, 120), 0.3, skia.BlendMode.kScreen)

    def beam(self, c, lt, angle_deg, w, h):  # noqa: ANN001
        x, y = lt.at
        a = math.radians(angle_deg)
        ln = max(w, h)
        half = math.radians(6)
        p = skia.Path()
        p.moveTo(x, y)
        p.lineTo(x + ln * math.cos(a - half), y + ln * math.sin(a - half))
        p.lineTo(x + ln * math.cos(a + half), y + ln * math.sin(a + half))
        p.close()
        shader = skia.GradientShader.MakeLinear([(x, y), (x + ln * math.cos(a), y + ln * math.sin(a))], [col("#ffd9a8", 0.55 * lt.strength), col("#ffd9a8", 0)], [0, 1])
        paint = skia.Paint(AntiAlias=True, Shader=shader, MaskFilter=skia.MaskFilter.MakeBlur(skia.kNormal_BlurStyle, 8))
        c.drawPath(p, paint)
    def light(self, c, lt, w, h):  # noqa: ANN001
        x, y = lt.at
        if lt.kind == "beam" and not (self.animated and lt.sweep_deg):
            self.beam(c, lt, lt.angle_deg, w, h)
        warm = (255, 170, 120)
        _radial(c, x, y, lt.radius, warm, 0.62 * lt.strength, skia.BlendMode.kScreen)

    def label(self, c, lb, w, h):  # noqa: ANN001
        font = _font("ArchivoBlack-Regular.ttf", 34)
        x, y = lb.at
        for i, (t, fill) in enumerate([(lb.top, "#ffffff"), (lb.bottom, "#ffd93b")]):
            if not t:
                continue
            oy = y + i * 46
            _tracked(c, t.upper(), x, oy, font, skia.Paint(AntiAlias=True, Color=col("#0b0f30"), Style=skia.Paint.kStrokeAndFill_Style, StrokeWidth=9, StrokeJoin=skia.Paint.kRound_Join), 5)
            _tracked(c, t.upper(), x, oy, font, skia.Paint(AntiAlias=True, Color=col(fill)), 5)
        if lb.to:
            sx, sy = x + 150, y + 68
            ex, ey = lb.to
            path = skia.Path()
            path.moveTo(sx, sy)
            path.cubicTo(sx + 80, sy + 70, ex - 150, ey - 170, ex, ey - 12)
            for wd, colr in ((11, "#0b0f30"), (5, "#ffd93b")):
                c.drawPath(path, skia.Paint(AntiAlias=True, Color=col(colr), Style=skia.Paint.kStroke_Style, StrokeWidth=wd, StrokeCap=skia.Paint.kRound_Cap))
            c.drawCircle(ex, ey, 13, skia.Paint(AntiAlias=True, Color=col("#0b0f30"), Style=skia.Paint.kStroke_Style, StrokeWidth=10))
            c.drawCircle(ex, ey, 13, skia.Paint(AntiAlias=True, Color=col("#ffd93b"), Style=skia.Paint.kStroke_Style, StrokeWidth=5))

    def caption(self, c, cap, w, h):  # noqa: ANN001
        font = _font("ArchivoBlack-Regular.ttf", 112)
        _draw_words(c, cap.words, cap.active, w, cap.y * h, font, fill="#ffd93b", active="#ffffff", outline="#0b0f30", shadow=True, upper=True)
