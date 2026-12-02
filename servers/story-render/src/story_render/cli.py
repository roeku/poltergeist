"""Render stills from a scene graph file: `story-render still <graph.json> <shot> <flat-vector|ink-cel> <out.png>`."""
from __future__ import annotations

import json
import sys
from pathlib import Path

import skia

from .graph import SceneGraph
from .packs import FlatVector, InkCel

PACKS = {"flat-vector": FlatVector, "ink-cel": InkCel}


def render_still(graph_path: str, shot_id: str, style: str, out: str) -> None:
    graph = SceneGraph.model_validate(json.loads(Path(graph_path).read_text()))
    arr = PACKS[style]().render(graph, graph.shot(shot_id))
    img = skia.Image.fromarray(arr, colorType=skia.kRGBA_8888_ColorType, alphaType=skia.kUnpremul_AlphaType)
    img.save(out, skia.kPNG)


def compare(out: str, ours: str, refs: list[str], labels: list[str]) -> None:
    """Ours beside the reference frames, each at 720x1280, in one image."""
    imgs = [skia.Image.open(p) for p in [ours, *refs]]
    w, h, gap = 720, 1280, 24
    surface = skia.Surface(w * len(imgs) + gap * (len(imgs) - 1), h + 60)
    c = surface.getCanvas()
    c.clear(skia.Color(18, 18, 24))
    font = skia.Font(skia.Typeface.MakeDefault(), 28)
    for i, im in enumerate(imgs):
        x = i * (w + gap)
        c.drawImageRect(im, skia.Rect.MakeXYWH(x, 60, w, h), skia.SamplingOptions(skia.FilterMode.kLinear, skia.MipmapMode.kLinear))
        c.drawString(labels[i] if i < len(labels) else "", x + 8, 38, font, skia.Paint(AntiAlias=True, Color=skia.Color(235, 235, 235)))
    surface.makeImageSnapshot().save(out, skia.kPNG)


def main(argv: list[str] | None = None) -> int:
    a = list(sys.argv[1:] if argv is None else argv)
    if a and a[0] == "compare" and len(a) >= 4:
        compare(a[1], a[2], a[3:], [])
        return 0
    if a and a[0] == "contact" and len(a) == 4:
        from .contact import PACKS as CONTACT_PACKS
        from .contact import contact_sheet, save_png
        from .story import Story
        if a[2] not in CONTACT_PACKS:
            sys.stderr.write("pack must be flat-vector or ink-cel\n")
            return 2
        save_png(contact_sheet(Story.model_validate(json.loads(Path(a[1]).read_text())), a[2]), a[3])
        return 0
    if len(a) != 5 or a[0] != "still":
        sys.stderr.write("usage: story-render still <graph.json> <shot> <flat-vector|ink-cel> <out.png>\n       story-render contact <story.json> <flat-vector|ink-cel> <out.png>\n")
        return 2
    render_still(a[1], a[2], a[3], a[4])
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
