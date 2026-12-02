"""Geometry helpers: seeded noise, smooth curves, and variable-width ink strokes drawn as filled polygons.

Everything is deterministic: the same seed always gives the same wobble, so a still object never shimmers between frames.
"""
from __future__ import annotations

import math
import zlib

import numpy as np
import skia

Pt = tuple[float, float]


def seed_of(*parts: object) -> int:
    """A stable 32-bit seed from any parts (Python's hash() is randomised per process, so it is not used)."""
    return zlib.crc32("|".join(str(p) for p in parts).encode()) & 0x7FFFFFFF


class Noise:
    """Smooth 1-D value noise in [-1, 1], period 256."""

    def __init__(self, seed: int) -> None:
        self.v = np.random.RandomState(seed & 0x7FFFFFFF).rand(256) * 2 - 1

    def __call__(self, x: float) -> float:
        i = math.floor(x)
        f = x - i
        f = f * f * (3 - 2 * f)
        return float(self.v[i % 256] * (1 - f) + self.v[(i + 1) % 256] * f)


def rng(seed: int) -> np.random.RandomState:
    return np.random.RandomState(seed & 0x7FFFFFFF)


def catmull(points: list[Pt], closed: bool = True, n: int = 8) -> list[Pt]:
    """Dense samples of a Catmull-Rom spline through the control points."""
    p = list(points)
    m = len(p)
    if m < 3:
        return p
    out: list[Pt] = []
    count = m if closed else m - 1
    for i in range(count):
        if closed:
            p0, p1, p2, p3 = p[(i - 1) % m], p[i], p[(i + 1) % m], p[(i + 2) % m]
        else:
            p0, p1, p2, p3 = p[max(i - 1, 0)], p[i], p[i + 1], p[min(i + 2, m - 1)]
        for k in range(n):
            t = k / n
            t2, t3 = t * t, t * t * t
            out.append(
                (
                    0.5 * ((2 * p1[0]) + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3),
                    0.5 * ((2 * p1[1]) + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3),
                )
            )
    if not closed:
        out.append(p[-1])
    return out


def path_of(pts: list[Pt], closed: bool = True) -> skia.Path:
    path = skia.Path()
    if not pts:
        return path
    path.moveTo(*pts[0])
    for x, y in pts[1:]:
        path.lineTo(x, y)
    if closed:
        path.close()
    return path


def xform(pts: list[Pt], scale: float = 1.0, tx: float = 0.0, ty: float = 0.0, flip: bool = False) -> list[Pt]:
    f = -1.0 if flip else 1.0
    return [(x * scale * f + tx, y * scale + ty) for x, y in pts]


def lengths(pts: list[Pt]) -> list[float]:
    acc = [0.0]
    for a, b in zip(pts, pts[1:], strict=False):
        acc.append(acc[-1] + math.hypot(b[0] - a[0], b[1] - a[1]))
    return acc


def _smooth(x: float) -> float:
    x = max(0.0, min(1.0, x))
    return x * x * (3 - 2 * x)


def densify(pts: list[Pt], step: float = 8.0, closed: bool = False) -> list[Pt]:
    """Points no further apart than `step`, so width profiles have samples along long straight edges."""
    seq = pts + [pts[0]] if closed else pts
    out: list[Pt] = []
    for a, b in zip(seq, seq[1:], strict=False):
        n = max(1, math.ceil(math.hypot(b[0] - a[0], b[1] - a[1]) / step))
        for k in range(n):
            t = k / n
            out.append((a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t))
    if not closed:
        out.append(seq[-1])
    return out


def tapered(pts: list[Pt], width: float, seed: int, t_in: float = 0.15, t_out: float = 0.3, wobble: float = 1.4, floor: float = 0.06) -> list[Pt]:
    """A variable-width stroke as one filled polygon: tapered ends, pressure that swells and thins, a slight hand wobble."""
    if len(pts) < 2:
        return []
    pts = densify(pts, 8.0)
    noise_w, noise_x, noise_y = Noise(seed), Noise(seed + 1), Noise(seed + 2)
    acc = lengths(pts)
    total = max(acc[-1], 1e-6)
    centre: list[Pt] = []
    for (x, y), d in zip(pts, acc, strict=False):
        centre.append((x + wobble * noise_x(d / 38.0), y + wobble * noise_y(d / 38.0)))
    left: list[Pt] = []
    right: list[Pt] = []
    for i, (x, y) in enumerate(centre):
        a = centre[max(i - 1, 0)]
        b = centre[min(i + 1, len(centre) - 1)]
        dx, dy = b[0] - a[0], b[1] - a[1]
        norm = math.hypot(dx, dy) or 1.0
        nx, ny = -dy / norm, dx / norm
        t = acc[i] / total
        profile = min(_smooth(t / t_in) if t_in > 0 else 1.0, _smooth((1 - t) / t_out) if t_out > 0 else 1.0)
        profile = floor + (1 - floor) * profile ** 0.85
        w = width * profile * (0.72 + 0.28 * (noise_w(acc[i] / 60.0) * 0.5 + 0.5)) * 0.5
        left.append((x + nx * w, y + ny * w))
        right.append((x - nx * w, y - ny * w))
    return left + right[::-1]


def ink_strokes(contour: list[Pt], width: float, seed: int, closed: bool = True) -> list[list[Pt]]:
    """The outline of a shape as several tapered strokes that overlap a little, the way a hand lifts and lands."""
    if not closed:
        return [tapered(contour, width, seed)]
    contour = densify(contour, 8.0, closed=True)
    acc = lengths(contour + [contour[0]])
    total = acc[-1]
    k = max(2, int(total / 300))
    start = int(Noise(seed)(0.5) * 0.5 * len(contour)) % len(contour)
    ring = contour[start:] + contour[:start] + [contour[start]]
    per = (len(ring) - 1) / k
    out: list[list[Pt]] = []
    for i in range(k):
        a = int(i * per)
        b = min(len(ring) - 1, int((i + 1) * per) + 2)
        seg = ring[a : b + 1]
        if len(seg) >= 2:
            out.append(tapered(seg, width, seed + 17 * i, t_in=0.1, t_out=0.4, floor=0.45))
    return out


def blend(a: tuple[int, int, int], b: tuple[int, int, int], t: float) -> tuple[int, int, int]:
    return (round(a[0] + (b[0] - a[0]) * t), round(a[1] + (b[1] - a[1]) * t), round(a[2] + (b[2] - a[2]) * t))


def rgb(h: str) -> tuple[int, int, int]:
    h = h.lstrip("#")
    return int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16)


def col(c: tuple[int, int, int] | str, a: float = 1.0) -> int:
    r, g, b = rgb(c) if isinstance(c, str) else c
    return skia.Color(r, g, b, round(255 * a))
