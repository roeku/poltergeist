"""The part library. Characters and props are lists of `Shape`s in local coordinates with a role name; a style pack decides how a
role looks (flat fill, or fill + shadow + highlight + tapered ink line). Nothing here depends on a pack.

Character space: origin at the base of the neck, y up is negative, head about 340 units tall.
Prop space: origin at the middle of the base, y up is negative.
"""
from __future__ import annotations

import math
from dataclasses import dataclass

from .geo import Pt, catmull, rng


@dataclass
class Shape:
    pts: list[Pt]
    role: str
    kind: str = "fill"  # fill | line
    closed: bool = True
    width: float = 6.0  # line width (kind == line) or outline weight multiplier
    outline: bool = True
    smooth: bool = True


def _mirror(pts: list[Pt]) -> list[Pt]:
    return [(-x, y) for x, y in reversed(pts)]


def ellipse(cx: float, cy: float, rx: float, ry: float, n: int = 24, rot: float = 0.0) -> list[Pt]:
    c, s = math.cos(rot), math.sin(rot)
    out = []
    for i in range(n):
        a = 2 * math.pi * i / n
        x, y = rx * math.cos(a), ry * math.sin(a)
        out.append((cx + x * c - y * s, cy + x * s + y * c))
    return out


def limb(a: Pt, b: Pt, c: Pt, w0: float, w1: float, n: int = 10) -> list[Pt]:
    """A sleeve or arm along a bent path a-b-c, as a closed outline of varying width."""
    mid = catmull([a, b, c], closed=False, n=n)
    left: list[Pt] = []
    right: list[Pt] = []
    for i, (x, y) in enumerate(mid):
        p, q = mid[max(i - 1, 0)], mid[min(i + 1, len(mid) - 1)]
        dx, dy = q[0] - p[0], q[1] - p[1]
        d = math.hypot(dx, dy) or 1.0
        nx, ny = -dy / d, dx / d
        w = (w0 + (w1 - w0) * i / (len(mid) - 1)) / 2
        left.append((x + nx * w, y + ny * w))
        right.append((x - nx * w, y - ny * w))
    return left + right[::-1]


# ----------------------------------------------------------------------------------------------------------------------------------
# Characters
# ----------------------------------------------------------------------------------------------------------------------------------
HEADS: dict[str, list[Pt]] = {
    # Clockwise from the top. Long face with a heavy jaw: a keeper who has spent years on a rock.
    "long": [(0, -340), (92, -328), (126, -262), (124, -176), (106, -96), (66, -34), (0, -6), (-66, -34), (-106, -96), (-124, -176), (-126, -262), (-92, -328)],
    "round": [(0, -330), (105, -314), (146, -238), (140, -140), (100, -58), (0, -10), (-100, -58), (-140, -140), (-146, -238), (-105, -314)],
    "square": [(0, -336), (110, -330), (140, -270), (138, -130), (122, -50), (60, -8), (-60, -8), (-122, -50), (-138, -130), (-140, -270), (-110, -330)],
}
BUILDS = {"thin": 0.86, "average": 1.0, "short": 0.95, "huge": 1.32}


def _eye(side: float, expr: str) -> list[Shape]:
    cx, cy = 58 * side, -214
    out: list[Shape] = []
    brow_hair = "hair_dark"
    if expr == "blink":
        out.append(Shape([(cx - 30, cy), (cx, cy + 12), (cx + 30, cy)], "ink_line", "line", False, 6))
        out.append(Shape([(cx - 40, cy - 40), (cx, cy - 50), (cx + 40, cy - 40)], brow_hair, "line", False, 10))
        return out
    if expr == "joy":
        out.append(Shape([(cx - 30, cy + 8), (cx, cy - 12), (cx + 30, cy + 8)], "ink_line", "line", False, 8))
        out.append(Shape([(cx - 40, cy - 44), (cx, cy - 62 + (10 if side > 0 else 0)), (cx + 40, cy - 42)], brow_hair, "line", False, 10))
        return out
    if expr == "shock":
        out.append(Shape([(cx + math.cos(a) * 36, cy + math.sin(a) * 40) for a in [i * math.pi / 8 for i in range(16)]], "eye_white", outline=True, width=0.9))
        out.append(Shape([(cx - side * 4 + math.cos(a) * 8, cy + 2 + math.sin(a) * 8) for a in [i * math.pi / 4 for i in range(8)]], "pupil", outline=False))
        out.append(Shape([(cx - 44, cy - 62), (cx, cy - 92), (cx + 44, cy - 66)], brow_hair, "line", False, 11))
        return out
    if expr == "anger":
        out.append(Shape([(cx + math.cos(a) * 31, cy + 4 + math.sin(a) * 15) for a in [i * math.pi / 8 for i in range(16)]], "eye_white", outline=True, width=0.9))
        out.append(Shape([(cx - side * 2 + math.cos(a) * 9, cy + 5 + math.sin(a) * 9) for a in [i * math.pi / 4 for i in range(8)]], "pupil", outline=False))
        inner, outer = (cx - 34 * side, cy - 22), (cx + 40 * side, cy - 56)
        out.append(Shape([(inner[0], inner[1] + 12), ((inner[0] + outer[0]) / 2, (inner[1] + outer[1]) / 2 - 2), outer], brow_hair, "line", False, 13))
        return out
    # neutral
    out.append(Shape(ellipse(cx, cy, 30, 21, 20), "eye_white", outline=True, width=0.9))
    out.append(Shape(ellipse(cx - side * 3, cy + 2, 11, 11, 12), "pupil", outline=False))
    out.append(Shape([(cx - 38, cy - 40), (cx, cy - 52), (cx + 38, cy - 38)], brow_hair, "line", False, 10))
    return out


def _mouth(expr: str) -> list[Shape]:
    y = -58
    if expr == "shock":
        return [Shape(ellipse(0, y + 6, 24, 30, 16), "mouth_in", width=0.9), Shape(ellipse(0, y + 22, 14, 9, 10), "tongue", outline=False)]
    if expr == "joy":
        grin = [(-52, y - 8), (-26, y + 18), (0, y + 26), (26, y + 18), (52, y - 8), (0, y - 4)]
        return [Shape(grin, "mouth_in", width=0.9), Shape([(-34, y - 6), (34, y - 6), (28, y + 6), (-28, y + 6)], "tooth", outline=False)]
    if expr == "anger":
        return [Shape([(-40, y + 10), (-12, y - 2), (12, y - 2), (40, y + 10)], "ink_line", "line", False, 8)]
    return [Shape([(-30, y), (0, y + 5), (30, y)], "ink_line", "line", False, 7)]


def _moustache(kind: str) -> list[Shape]:
    if kind == "none":
        return []
    big = 1.35 if kind == "walrus" else 1.0
    half = [(0, -118), (34, -126), (84, -116 * 1.0), (122, -86 * big + 6), (106, -66), (66, -80), (28, -88), (0, -84)]
    left = _mirror(half)
    out = [Shape(half + left, "hair", width=0.85)]
    if kind == "beard":
        out.insert(0, Shape([(-112, -150), (-96, -60), (-50, -8), (0, 14), (50, -8), (96, -60), (112, -150), (70, -110), (0, -96), (-70, -110)], "hair", width=0.85))
    return out


def _cap() -> list[Shape]:
    """A peaked keeper's cap that sits high on the head, so the brows and forehead stay in view."""
    up = -34
    crown = [(-150, -300 + up), (-160, -352 + up), (-138, -402 + up), (-60, -420 + up), (60, -420 + up), (138, -402 + up), (160, -352 + up), (150, -300 + up), (0, -312 + up)]
    band = [(-151, -298 + up), (-151, -326 + up), (0, -338 + up), (151, -326 + up), (151, -298 + up), (0, -310 + up)]
    peak = [(-150, -302 + up), (-70, -318 + up), (70, -318 + up), (150, -302 + up), (176, -288 + up), (96, -276 + up), (-96, -276 + up), (-176, -288 + up)]
    return [Shape(crown, "cap", width=1.1), Shape(band, "cap_band", outline=False), Shape(peak, "cap_peak", width=1.0), Shape(ellipse(0, -322 + up, 20, 16, 14), "badge", outline=False)]


def _body(build: str, pose: str, costume: str) -> list[Shape]:
    k = BUILDS.get(build, 1.0)
    coat = "oilskin" if costume == "oilskin" else "coat"
    shoulders = [(-70 * k, -14), (-185 * k, 38), (-215 * k, 160), (-205 * k, 760), (205 * k, 760), (215 * k, 160), (185 * k, 38), (70 * k, -14)]
    out = [Shape([(-52, -70), (52, -70), (60, 10), (-60, 10)], "skin", outline=True, width=0.9), Shape(shoulders, coat, width=1.15, smooth=False)]
    # Lapels, buttons, collar.
    out.append(Shape([(-70 * k, -14), (0, 96), (70 * k, -14), (28 * k, 70), (0, 150), (-28 * k, 70)], "coat_shade", outline=False, smooth=False))
    out.append(Shape([(-72 * k, -16), (-18 * k, -2), (0, 74), (-46 * k, 20)], "collar", width=0.8, smooth=False))
    out.append(Shape([(72 * k, -16), (18 * k, -2), (0, 74), (46 * k, 20)], "collar", width=0.8, smooth=False))
    if costume != "oilskin":
        for i in range(3):
            for sx in (-1, 1):
                out.append(Shape(ellipse(sx * 46 * k, 150 + i * 80, 12, 12, 10), "button", outline=False))
    return out


def _arms(build: str, pose: str, costume: str) -> list[Shape]:
    """Both arms bend at the elbow. A hanging arm swings out at the elbow and the forearm crosses in over the coat, so it overlaps the body."""
    k = BUILDS.get(build, 1.0)
    sleeve = "oilskin" if costume == "oilskin" else "sleeve"
    out: list[Shape] = []

    def hanging(side: float, elbow: Pt, hand: Pt) -> None:
        out.append(Shape(limb((190 * k * side, 60), (elbow[0] * k * side, elbow[1]), (hand[0] * k * side, hand[1]), 100, 76), sleeve, width=1.1))
        # Cuff across the wrist, then the hand on top of the coat.
        hx, hy = hand[0] * k * side, hand[1]
        out.append(Shape([(hx - 40, hy - 16), (hx + 40, hy - 16), (hx + 38, hy + 6), (hx - 38, hy + 6)], "cuff", outline=False, smooth=False))
        out.append(Shape(ellipse(hx, hy + 42, 38, 44, 14), "skin", width=0.9))

    hanging(-1, (246, 300), (128, 492))
    if pose == "hold_lantern":
        # Raised arm: upper arm out and down to a bent elbow, forearm up and slightly out, fist closed on the lantern ring.
        el, hand = (284 * k, 232), (338 * k, -120)
        out.append(Shape(limb((190 * k, 60), el, hand, 100, 74), sleeve, width=1.1))
        dx, dy = hand[0] - el[0], hand[1] - el[1]
        d = math.hypot(dx, dy) or 1.0
        ux, uy = dx / d, dy / d
        nx, ny = -uy, ux
        cx, cy = hand[0] - ux * 30, hand[1] - uy * 30
        cuff = [(cx + nx * 40 - ux * 10, cy + ny * 40 - uy * 10), (cx + nx * 40 + ux * 10, cy + ny * 40 + uy * 10), (cx - nx * 40 + ux * 10, cy - ny * 40 + uy * 10), (cx - nx * 40 - ux * 10, cy - ny * 40 - uy * 10)]
        out.append(Shape(cuff, "cuff", outline=False, smooth=False))
        out.append(Shape(ellipse(hand[0], hand[1] - 6, 40, 42, 14), "skin", width=0.9))
        out.append(Shape([(hand[0], hand[1] + 30), (hand[0] + 34 * k, -84)], "ink_line", "line", False, 5))  # bail
    else:
        hanging(1, (252, 296), (136, 500))
    return out


def lantern_parts(cx: float, cy: float, s: float = 1.0) -> list[Shape]:
    """A brass hurricane lantern: ring, cap, glass that glows, base. Origin is the top ring."""
    def p(x: float, y: float) -> Pt:
        return (cx + x * s, cy + y * s)

    return [
        Shape(ellipse(*p(0, 10), 16 * s, 16 * s, 12), "brass", "line", True, 6, outline=False),
        Shape([p(-26, 40), p(-14, 24), p(14, 24), p(26, 40)], "brass", width=0.8, smooth=False),
        Shape([p(-30, 40), p(30, 40), p(36, 150), p(-36, 150)], "lantern_glass", width=0.9, smooth=False),
        Shape([p(-3, 40), p(3, 40), p(3, 150), p(-3, 150)], "brass", outline=False, smooth=False),
        Shape([p(-40, 150), p(40, 150), p(34, 176), p(-34, 176)], "brass", width=0.8, smooth=False),
    ]


def character(head: str, build: str, hair: str, facial: str, costume: str, expression: str, pose: str, style: str = "ink", era: str = "1900") -> list[Shape]:
    """A cast member, back to front. Facing the camera; the pack and the placement flip and light it.
    `style` picks the drawing: "ink" is the detailed face, "flat" is geometric shapes with dot eyes. Same rig, same pose, same placement.
    `era` ("1900" or "modern") and `costume` ("work", "oilskin", "civilian") together pick the clothing; only the peaked cap is
    era-specific (worn with "work" clothes in "1900")."""
    if style == "flat":
        return character_flat(head, build, hair, facial, costume, expression, pose, era)
    shapes: list[Shape] = []
    shapes += _body(build, pose, costume)
    shapes += _arms(build, pose, costume)
    h = HEADS.get(head, HEADS["long"])
    # Ears, then the head, so the head overlaps them.
    for side in (-1, 1):
        shapes.append(Shape(ellipse(side * 128, -190, 24, 38, 12), "skin", width=0.8))
    shapes.append(Shape(h, "skin", width=1.1))
    if hair != "none":
        for side in (-1, 1):
            shapes.append(Shape([(side * 118, -290), (side * 134, -250), (side * 128, -170), (side * 108, -196), (side * 104, -262)], "hair", width=0.7, smooth=False))
    # Face: nose first (it sits under the brows and the moustache).
    shapes.append(Shape([(-6, -170), (6, -170), (24, -150), (54, -132), (42, -112), (0, -120), (-42, -112), (-54, -132), (-24, -150)], "skin_nose", width=0.6))
    shapes.append(Shape([(-30, -128), (-18, -118)], "ink_line", "line", False, 5))
    shapes.append(Shape([(30, -128), (18, -118)], "ink_line", "line", False, 5))
    # Eye bags and cheek lines add age.
    for side in (-1, 1):
        shapes.append(Shape([(58 * side - 32, -186), (58 * side, -178), (58 * side + 32, -186)], "wrinkle", "line", False, 4))
    shapes += _mouth(expression)
    shapes += _moustache(facial)
    for side in (-1, 1):
        shapes += _eye(side, expression)
    if expression in ("shock", "anger"):
        for dy in (-306, -286):
            shapes.append(Shape([(-52, dy), (0, dy - 8), (52, dy)], "wrinkle", "line", False, 4))
    if era == "1900" and costume == "work":
        shapes += _cap()
    if pose == "hold_lantern":
        k = BUILDS.get(build, 1.0)
        shapes += lantern_parts(364 * k, -92, 1.0)
    return shapes


def character_flat(head: str, build: str, hair: str, facial: str, costume: str, expression: str, pose: str, era: str = "1900") -> list[Shape]:
    """The same cast member for the flat vector look: geometric shapes, dot eyes, a simple moustache, no line work on the face."""
    k = BUILDS.get(build, 1.0)
    s: list[Shape] = []
    s += _body(build, pose, costume)
    s += _arms(build, pose, costume)
    rx, ry, cy = {"long": (118, 166, -176), "round": (140, 152, -178), "square": (130, 158, -170)}.get(head, (118, 166, -176))
    for side in (-1, 1):
        s.append(Shape(ellipse(side * (rx + 4), -176, 22, 32, 12), "skin", outline=False))
    s.append(Shape(ellipse(0, cy, rx, ry, 32), "skin", outline=False))
    if hair != "none":
        for side in (-1, 1):
            s.append(Shape(ellipse(side * (rx - 4), -206, 17, 46, 14), "hair", outline=False))
    s.append(Shape(ellipse(0, -146, 24, 30, 14), "skin_nose", outline=False))
    shock = expression == "shock"
    for side in (-1, 1):
        ex, ey = 54 * side, -206
        if expression == "blink":
            s.append(Shape([(ex - 18, ey), (ex, ey + 8), (ex + 18, ey)], "pupil", "line", False, 7))
        elif expression == "joy":
            s.append(Shape([(ex - 18, ey + 6), (ex, ey - 8), (ex + 18, ey + 6)], "pupil", "line", False, 7))
        else:
            s.append(Shape(ellipse(ex, ey, 19 if shock else 13, 21 if shock else 13, 14), "pupil", outline=False))
        lift = -62 if shock else -44
        tilt = (-10 * side) if expression == "anger" else 0
        s.append(Shape([(ex - 30, ey + lift + 10 + tilt), (ex, ey + lift - (8 if shock else 0)), (ex + 30, ey + lift + 10 - tilt)], "hair_dark", "line", False, 9))
    if shock:
        s.append(Shape(ellipse(0, -44, 17, 24, 14), "mouth_in", outline=False))
    elif expression == "joy":
        s.append(Shape([(-34, -62), (34, -62), (22, -30), (0, -22), (-22, -30)], "mouth_in", outline=False))
    elif expression != "none":
        s.append(Shape([(-24, -50), (0, -44), (24, -50)], "mouth_in", "line", False, 7))
    if facial in ("walrus", "moustache"):
        wide, tall = (68, 36) if facial == "walrus" else (54, 22)
        s.append(Shape(ellipse(0, -108, 34, 24, 14), "hair", outline=False))
        for side in (-1, 1):
            s.append(Shape(ellipse(side * wide * 0.78, -100, wide, tall, 18), "hair", outline=False))
            if facial == "walrus":
                s.append(Shape(ellipse(side * (wide * 1.35), -70, 22, 34, 12), "hair", outline=False))
    elif facial == "beard":
        s.append(Shape([(-112, -140), (-96, -50), (-50, -6), (0, 12), (50, -6), (96, -50), (112, -140), (60, -100), (0, -90), (-60, -100)], "hair", outline=False))
    if era == "1900" and costume == "work":
        s += _cap()
    if pose == "hold_lantern":
        s += lantern_parts(364 * k, -92, 1.0)
    return s


# ----------------------------------------------------------------------------------------------------------------------------------
# Props: generic kinds. A pack never sees a prop's name, only the shape roles below (tower, house, roof, rock, hull...), so a
# lighthouse and a chimney, or a cottage and a cabin, draw with the same palette entries. `PARAM_SCHEMA` lists each kind's
# parameters for the agent's catalogue; a `Prop.params` key outside this schema is rejected, a key with no choices listed is
# any short string the pack may ignore.
# ----------------------------------------------------------------------------------------------------------------------------------
PARAM_SCHEMA: dict[str, dict[str, set[str] | None]] = {
    "tower": {"top": {"lantern", "plain", "chimney"}},
    "building": {"roof": {"pitched", "flat"}, "windows": None},
    "boat": {"size": {"small", "medium", "large"}, "masts": None},
    "rock": {},
    "cliff": {},
    "path": {"flights": None},
    "pole": {"finial": {"true", "false"}},
    "jetty": {},
    "door": {},
    "bed": {},
    "clock": {},
    "coat_hook": {},
    "lamp": {},
    "table": {},
    "chair": {},
}
def _p_int(params: dict, key: str, default: int) -> int:
    v = params.get(key, default)
    try:
        return int(v)
    except (TypeError, ValueError):
        return default
def tower(seed: int, params: dict | None = None) -> list[Shape]:
    """A tower about 700 units tall: a lighthouse is `top="lantern"` (gallery, glazed lamp room, dome). `top="plain"` stops at
    the gallery with no lamp room (a watchtower). `top="chimney"` adds a narrow stack instead of a gallery. Right third in shade."""
    params = params or {}
    top = params.get("top", "lantern")
    w0, w1, h = 150, 96, 640
    tower = [(-w0, 0), (-w1, -h), (w1, -h), (w0, 0)]
    shade = [(w0 * 0.30, 0), (w1 * 0.30, -h), (w1, -h), (w0, 0)]
    s: list[Shape] = [Shape(tower, "tower", width=1.2, smooth=False), Shape(shade, "tower_shade", outline=False, smooth=False)]
    for y0 in (-250, -520):
        wl = w0 + (w1 - w0) * (-y0 / h)
        s.append(Shape([(-wl, y0), (wl, y0), (wl * 0.98, y0 - 26), (-wl * 0.98, y0 - 26)], "tower_band", outline=False, smooth=False))
    for y in (-110, -330, -500):
        wl = w0 + (w1 - w0) * (-y / h)
        s.append(Shape([(-wl * 0.12, y), (wl * 0.12, y), (wl * 0.12, y - 50), (-wl * 0.12, y - 50)], "window", outline=False, smooth=False))
    s.append(Shape([(-30, 0), (30, 0), (30, -76), (0, -96), (-30, -76)], "door", outline=False))
    if top == "chimney":
        s.append(Shape([(-28, -h), (28, -h), (24, -h - 110), (-24, -h - 110)], "dome", width=0.9, smooth=False))
        return s
    # Gallery: a slab that overhangs the tower, balusters and a top rail.
    gw = w1 + 40
    s.append(Shape([(-gw, -h), (gw, -h), (gw - 6, -h - 24), (-gw + 6, -h - 24)], "gallery", width=1.0, smooth=False))
    n = 9
    for i in range(n):
        x = -gw + 10 + (2 * gw - 20) * i / (n - 1)
        s.append(Shape([(x, -h - 24), (x, -h - 78)], "gallery_rail", "line", False, 4))
    s.append(Shape([(-gw + 4, -h - 78), (gw - 4, -h - 78)], "gallery_rail", "line", False, 6))
    if top == "plain":
        gl_ = w1 - 20
        s.append(Shape([(-gl_, -h - 90), (gl_, -h - 90), (gl_ * 0.7, -h - 150), (-gl_ * 0.7, -h - 150)], "dome", width=0.9, smooth=False))
        return s
    # Lamp room: glass, glazing bars, lit from inside, then a domed top with a vent and a finial.
    gl, gt, gb = w1 - 20, -h - 134, -h - 22
    s.append(Shape([(-gl, gb), (gl, gb), (gl, gt), (-gl, gt)], "lamp_glass", width=0.9, smooth=False))
    for fx in (-0.5, 0.0, 0.5):
        s.append(Shape([(gl * fx, gb), (gl * fx, gt)], "glaze", "line", False, 5))
    s.append(Shape([(-gl, (gb + gt) / 2), (gl, (gb + gt) / 2)], "glaze", "line", False, 4))
    dome = [(-gl - 12, gt), (-gl, gt - 26), (-gl * 0.7, gt - 56), (0, gt - 72), (gl * 0.7, gt - 56), (gl, gt - 26), (gl + 12, gt)]
    s.append(Shape(dome, "dome", width=1.0))
    s.append(Shape([(-gl - 16, gt + 4), (gl + 16, gt + 4), (gl + 16, gt - 10), (-gl - 16, gt - 10)], "gallery", width=0.9, smooth=False))
    s.append(Shape([(-12, gt - 70), (12, gt - 70), (10, gt - 96), (-10, gt - 96)], "dome", width=0.8, smooth=False))
    s.append(Shape(ellipse(0, gt - 104, 8, 8, 10), "brass", outline=False))
    s.append(Shape([(0, gt - 110), (0, gt - 132)], "gallery_rail", "line", False, 4))
    return s


def building(seed: int, params: dict | None = None) -> list[Shape]:
    """A small building: a pitched or flat roof, 0 to 4 windows, a door. A cottage is `roof="pitched"`."""
    params = params or {}
    flat = params.get("roof") == "flat"
    windows = max(0, min(4, _p_int(params, "windows", 2)))
    s: list[Shape] = [Shape([(-100, 0), (100, 0), (100, -92), (-100, -92)], "house", width=1.0, smooth=False)]
    if flat:
        s.append(Shape([(-108, -92), (108, -92), (108, -108), (-108, -108)], "roof", width=0.9, smooth=False))
    else:
        s.append(Shape([(-116, -92), (0, -168), (116, -92)], "roof", width=1.0, smooth=False))
        s.append(Shape([(52, -168), (76, -168), (76, -126), (52, -118)], "roof", outline=False, smooth=False))
    slots = [(-64, -62, -30, -30), (30, -62, 64, -30), (-64, -20, -30, 10), (30, -20, 64, 10)]
    for i in range(windows):
        x0, y0, x1, y1 = slots[i % 4]
        s.append(Shape([(x0, y0), (x1, y0), (x1, y1), (x0, y1)], "window", outline=False, smooth=False))
    return s


def rock(seed: int, params: dict | None = None) -> list[Shape]:
    """A faceted rock or small island, wide at its base. Facets get slightly different tones."""
    r = rng(seed)
    base = [(-520, 0), (-400, -110), (-250, -190), (-60, -250), (120, -270), (300, -200), (460, -110), (560, 0)]
    out = [Shape(base, "rock", width=1.0, smooth=False)]
    facets = [
        [(-250, -190), (-60, -250), (-40, -90), (-210, -60)],
        [(-60, -250), (120, -270), (140, -110), (-40, -90)],
        [(120, -270), (300, -200), (330, -70), (140, -110)],
        [(-400, -110), (-250, -190), (-210, -60), (-420, -20)],
    ]
    for i, f in enumerate(facets):
        j = [(x + float(r.uniform(-6, 6)), y + float(r.uniform(-6, 6))) for x, y in f]
        out.append(Shape(j, "rock_light" if i % 2 == 0 else "rock_dark", outline=False, smooth=False))
    return out


def boat(seed: int, params: dict | None = None) -> list[Shape]:
    """A small steamer, side on. Origin at the waterline middle. `size` scales the hull; `masts` (0-2) picks how many it has."""
    params = params or {}
    k = {"small": 0.75, "medium": 1.0, "large": 1.3}.get(params.get("size", "medium"), 1.0)
    masts = max(0, min(2, _p_int(params, "masts", 2)))

    def sx(x: float) -> float:
        return x * k

    out = [
        Shape([(sx(-170), -6), (sx(170), -6), (sx(140), 34), (sx(-150), 34)], "hull", width=1.0, smooth=False),
        Shape([(sx(-170), -6), (sx(170), -6), (sx(166), 4), (sx(-168), 4)], "hull_stripe", outline=False, smooth=False),
        Shape([(sx(-70), -6), (sx(70), -6), (sx(70), -58), (sx(-70), -58)], "cabin", width=0.9, smooth=False),
        Shape([(sx(-18), -58), (sx(28), -58), (sx(28), -120), (sx(-18), -120)], "funnel", width=0.9, smooth=False),
        Shape([(sx(-18), -96), (sx(28), -96), (sx(28), -112), (sx(-18), -112)], "funnel_band", outline=False, smooth=False),
    ]
    mast_pts = [(sx(-130), -6, -150), (sx(112), -6, -130)][:masts]
    for mx, y0, y1 in mast_pts:
        out.append(Shape([(mx, y0), (mx, y1)], "mast", "line", False, 10))
    if masts >= 1:
        out.append(Shape([(sx(-130), -140), (sx(-18), -62)], "mast", "line", False, 5.5))
        out.append(Shape([(sx(-130), -140), (sx(-166), -6)], "mast", "line", False, 5.5))
    if masts >= 2:
        out.append(Shape([(sx(112), -122), (sx(28), -62)], "mast", "line", False, 5.5))
        out.append(Shape([(sx(112), -122), (sx(160), -6)], "mast", "line", False, 5.5))
    for i in range(3):
        out.append(Shape([(sx(-52 + i * 40), -46), (sx(-30 + i * 40), -46), (sx(-30 + i * 40), -22), (sx(-52 + i * 40), -22)], "light_window", outline=False, smooth=False))
    if masts >= 1:
        out.append(Shape(ellipse(sx(-130), -156, 9, 9, 10), "light_window", outline=False))
    return out


def pole(seed: int, params: dict | None = None) -> list[Shape]:
    """A bare pole: a flagpole without a flag, a lamp post, a sign post. `finial` adds a ball at the top."""
    params = params or {}
    out = [Shape([(0, 0), (0, -300)], "pole", "line", False, 7)]
    if str(params.get("finial", "true")).lower() != "false":
        out.append(Shape(ellipse(0, -306, 9, 9, 8), "pole", outline=False))
    return out


def jetty(seed: int, params: dict | None = None) -> list[Shape]:
    """A landing stage with a rail, over water or on land."""
    return [
        Shape([(-210, 0), (210, 0), (210, -36), (-210, -36)], "wood", width=1.0, smooth=False),
        Shape([(-200, -36), (-200, -140)], "rail", "line", False, 7),
        Shape([(200, -36), (200, -140)], "rail", "line", False, 7),
        Shape([(-200, -140), (200, -140)], "rail", "line", False, 7),
        Shape([(-200, -90), (200, -90)], "rail", "line", False, 5),
    ]


def _flight(a: Pt, b: Pt) -> list[Shape]:
    """One flight of steps from a up to b: a stepped slab with a stringer below it, light treads, posts and a hand rail."""
    dx, dy = b[0] - a[0], b[1] - a[1]
    n = max(6, int(abs(dy) / 22))
    top: list[Pt] = []
    for i in range(n):
        x0, y0 = a[0] + dx * i / n, a[1] + dy * i / n
        x1, y1 = a[0] + dx * (i + 1) / n, a[1] + dy * (i + 1) / n
        top += [(x0, y0), (x1, y0)] if dy < 0 else [(x0, y0), (x0, y1)]
    top.append(b)
    drop = 40
    slab = top + [(b[0], b[1] + drop), (a[0], a[1] + drop)]
    out = [
        # The cut the stair makes in the rock: a dark band under the stringer, so it reads as built into the cliff.
        Shape([(a[0], a[1] + drop - 4), (b[0], b[1] + drop - 4), (b[0], b[1] + drop + 30), (a[0], a[1] + drop + 30)], "stair_cut", outline=False, smooth=False),
        Shape(slab, "stair", width=0.6, smooth=False),
    ]
    for i in range(n):
        x0, y0 = a[0] + dx * i / n, a[1] + dy * i / n
        x1 = a[0] + dx * (i + 1) / n
        out.append(Shape([(x0 + 2, y0 + 2), (x1, y0 + 2)] if dy < 0 else [(x0, y0 + 2), (x0 + 2, y0 + 2)], "tread", "line", False, 5))
    for i in range(0, n + 1, 3):
        px, py = a[0] + dx * i / n, a[1] + dy * i / n
        out.append(Shape([(px, py), (px, py - 74)], "rail", "line", False, 5))
    out.append(Shape([(a[0], a[1] - 74), (b[0], b[1] - 74)], "rail", "line", False, 7))
    return out


def path(seed: int, params: dict | None = None) -> list[Shape]:
    """A path or stair with switchback flights: a figure can climb it. `flights` (1-5, default 4) picks how many."""
    params = params or {}
    flights = max(1, min(5, _p_int(params, "flights", 4)))
    all_pts = [(0, 0), (-330, -170), (240, -360), (-330, -560), (200, -760), (-330, -960)]
    pts = all_pts[: flights + 1]
    out: list[Shape] = []
    for a, b in zip(pts, pts[1:], strict=False):
        out += _flight(a, b)
        out.append(Shape([(b[0] - 44, b[1] - 6), (b[0] + 44, b[1] - 6), (b[0] + 44, b[1] + 36), (b[0] - 44, b[1] + 36)], "wood", width=0.6, smooth=False))
    return out


def cliff(seed: int, params: dict | None = None) -> list[Shape]:
    """A cliff as five broad overlapping ridges, far to near. A pack fills them with soft graded tones: no facets. 1520 wide, tops from -1450 to -430."""
    r = rng(seed)
    out: list[Shape] = []
    for j, top in enumerate((-1450, -1200, -950, -700, -430)):
        n = 9
        ridge = [(-760 + i * 190, top + float(r.uniform(-70, 70)) * (1.0 if 0 < i < n - 1 else 0.4)) for i in range(n)]
        out.append(Shape(ridge + [(760, 60), (-760, 60)], f"cliff{j}", outline=False, smooth=False))
    return out


# ----------------------------------------------------------------------------------------------------------------------------------
# Interior objects (design 42.5 §3): small furnishings for a `place="interior"` shot. Plain and low-fidelity on purpose.
# ----------------------------------------------------------------------------------------------------------------------------------
def door(seed: int, params: dict | None = None) -> list[Shape]:
    """A closed door in a frame, standing on the floor. About 300 units tall."""
    return [
        Shape([(-90, 0), (90, 0), (90, -280), (-90, -280)], "door_frame", width=1.0, smooth=False),
        Shape([(-72, -14), (72, -14), (72, -260), (-72, -260)], "door", width=0.8, smooth=False),
        Shape(ellipse(50, -140, 7, 7, 10), "brass", outline=False),
    ]


def bed(seed: int, params: dict | None = None) -> list[Shape]:
    """An unmade bed, seen from the side. About 420 wide."""
    return [
        Shape([(-210, 0), (210, 0), (210, -70), (-210, -70)], "bed_frame", width=1.0, smooth=False),
        Shape([(-190, -70), (190, -70), (190, -130), (-150, -140), (-190, -118)], "bed_linen", width=0.8, smooth=False),
        Shape([(-190, -118), (-150, -140), (-110, -128), (-150, -108)], "bed_linen", outline=False, smooth=False),
        Shape(ellipse(-165, -140, 30, 18, 12), "bed_pillow", outline=False),
    ]


def clock(seed: int, params: dict | None = None) -> list[Shape]:
    """A wall clock, its hands stopped. About 90 units across."""
    s: list[Shape] = [Shape(ellipse(0, 0, 60, 60, 20), "clock_face", width=1.0)]
    for a in range(12):
        ang = a * math.pi / 6
        s.append(Shape([(52 * math.cos(ang), 52 * math.sin(ang)), (58 * math.cos(ang), 58 * math.sin(ang))], "ink_line", "line", False, 3))
    s.append(Shape([(0, 0), (0, -34)], "ink_line", "line", False, 5))  # hour hand, stopped
    s.append(Shape([(0, 0), (40, 10)], "ink_line", "line", False, 4))  # minute hand, stopped
    return s


def coat_hook(seed: int, params: dict | None = None) -> list[Shape]:
    """A coat on a wall hook, hanging empty. About 220 units tall."""
    return [
        Shape([(-4, 0), (4, 0), (4, -16), (-4, -16)], "brass", outline=False),
        Shape([(-80, -16), (80, -16), (96, -40), (60, -120), (40, -200), (-40, -200), (-60, -120), (-96, -40)], "oilskin", width=0.9),
        Shape([(-40, -200), (0, -214), (40, -200)], "collar", width=0.7, smooth=False),
    ]


def lamp(seed: int, params: dict | None = None) -> list[Shape]:
    """A table lamp, lit. About 200 units tall; add a `Light` of kind "window" near its top for the glow."""
    return [
        Shape([(-50, 0), (50, 0), (40, -10), (-40, -10)], "wood", width=0.8, smooth=False),
        Shape([(-6, -10), (6, -10), (6, -150), (-6, -150)], "brass", outline=False),
        Shape([(-56, -150), (56, -150), (40, -220), (-40, -220)], "lamp_glass", width=0.9, smooth=False),
    ]


def table(seed: int, params: dict | None = None) -> list[Shape]:
    """A plain table, side on. About 320 wide, 180 tall."""
    return [
        Shape([(-160, -160), (160, -160), (160, -180), (-160, -180)], "wood", width=0.9, smooth=False),
        Shape([(-150, -160), (-134, 0)], "wood", "line", False, 14),
        Shape([(150, -160), (134, 0)], "wood", "line", False, 14),
    ]


def chair(seed: int, params: dict | None = None) -> list[Shape]:
    """A plain chair, side on. About 140 wide, 260 tall."""
    return [
        Shape([(-70, -220), (-58, -220), (-58, -100), (-70, -100)], "wood", "line", False, 12),
        Shape([(-64, -100), (64, -100), (64, -116), (-64, -116)], "wood", width=0.8, smooth=False),
        Shape([(-58, -116), (-46, -260)], "wood", "line", False, 8),
        Shape([(58, -116), (70, 0)], "wood", "line", False, 10),
        Shape([(-58, -116), (-70, 0)], "wood", "line", False, 10),
    ]


PROPS = {
    "tower": tower,
    "building": building,
    "boat": boat,
    "rock": rock,
    "cliff": cliff,
    "path": path,
    "pole": pole,
    "jetty": jetty,
    "door": door,
    "bed": bed,
    "clock": clock,
    "coat_hook": coat_hook,
    "lamp": lamp,
    "table": table,
    "chair": chair,
}
