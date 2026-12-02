"""Contact sheets (design 14.17): one still per shot, numbered, with its caption and start time, drawn in each pack, so a
person can pick a look before the full frame-by-frame render. Uses `Pack.render` (the shot's resting still), nothing new."""
from __future__ import annotations

import numpy as np
import skia

from .packs import FlatVector, InkCel, Pack, _font
from .story import Story, expand

PACKS: dict[str, type[Pack]] = {"flat-vector": FlatVector, "ink-cel": InkCel}
BG = skia.Color(18, 18, 24)
FG = skia.Color(235, 235, 235)
DIM = skia.Color(150, 150, 160)
def start_label(seconds: float | None) -> str:
    """`m:ss.s`, or a dash while the story has no narration timing yet."""
    if seconds is None:
        return "--:--"
    m, s = divmod(seconds, 60)
    return f"{int(m)}:{s:04.1f}"
def shot_caption(story: Story, index: int, limit: int = 44) -> str:
    """The words under a still: the narrator's cue, or the first spoken words once timed, or the framing's name."""
    ss = story.shots[index]
    text = (" ".join(ss.caption_words) if ss.caption_words else ss.cue) or ss.framing.replace("_", " ")
    return text if len(text) <= limit else text[: limit - 1].rstrip() + "…"
def contact_sheet(story: Story, pack_name: str, cols: int = 4, thumb_w: int = 270) -> np.ndarray:
    """A grid of numbered stills for `pack_name` as an RGBA array. Nothing here needs narration timing: untimed shots show `--:--`."""
    if pack_name not in PACKS:
        raise ValueError(f"pack must be one of {sorted(PACKS)}")
    if not 1 <= cols <= 8:
        raise ValueError("cols must be 1 to 8")
    pack = PACKS[pack_name]()
    graph, _ = expand(story)
    thumb_h = round(thumb_w * 16 / 9)
    gap, head, foot = 16, 52, 70
    rows = -(-len(graph.shots) // cols)
    cell_h = thumb_h + foot
    width = cols * thumb_w + (cols + 1) * gap
    height = head + rows * (cell_h + gap) + gap
    surface = skia.Surface(width, height)
    c = surface.getCanvas()
    c.clear(BG)
    title = _font("ArchivoBlack-Regular.ttf", 24)
    small = _font("ArchivoBlack-Regular.ttf", 17)
    c.drawString(f"{story.title}  ·  {pack_name}", gap, 36, title, skia.Paint(AntiAlias=True, Color=FG))
    sampling = skia.SamplingOptions(skia.FilterMode.kLinear, skia.MipmapMode.kLinear)
    for i, shot in enumerate(graph.shots):
        x = gap + (i % cols) * (thumb_w + gap)
        y = head + gap + (i // cols) * (cell_h + gap)
        still = pack.render(graph, shot)
        img = skia.Image.fromarray(still, colorType=skia.kRGBA_8888_ColorType, alphaType=skia.kUnpremul_AlphaType)
        c.drawImageRect(img, skia.Rect.MakeXYWH(x, y, thumb_w, thumb_h), sampling)
        paint = skia.Paint(AntiAlias=True, Color=FG)
        c.drawString(f"{i + 1:02d}  {start_label(story.shots[i].start_s)}", x, y + thumb_h + 24, small, paint)
        c.drawString(shot_caption(story, i), x, y + thumb_h + 50, small, skia.Paint(AntiAlias=True, Color=DIM))
    return surface.makeImageSnapshot().toarray(colorType=skia.kRGBA_8888_ColorType, alphaType=skia.kUnpremul_AlphaType)
def contact_sheets(story: Story, cols: int = 4, thumb_w: int = 270) -> dict[str, np.ndarray]:
    """One sheet per pack, same shots, so the looks can be compared side by side."""
    return {name: contact_sheet(story, name, cols, thumb_w) for name in PACKS}
def save_png(arr: np.ndarray, path: str) -> None:
    skia.Image.fromarray(arr, colorType=skia.kRGBA_8888_ColorType, alphaType=skia.kUnpremul_AlphaType).save(path, skia.kPNG)
