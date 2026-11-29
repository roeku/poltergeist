"""One caption layout, two outputs: an .srt deliverable and an .ass file with word-by-word highlight that gets burned in."""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

MAX_CHARS = 42
MAX_LINES = 2
MAX_CUE_S = 4.0
BREAK_GAP_S = 0.8
HOLD_S = 0.1
_SENTENCE_END = re.compile(r"[.!?…]['\")\]]*$")
_HEX = re.compile(r"^#[0-9a-fA-F]{6}$")


class CaptionStyle(BaseModel):
    """Validated style options. Every value is checked here because it ends up inside an ASS file."""

    model_config = ConfigDict(extra="forbid")

    font_size: int = Field(default=72, ge=36, le=140, description="Pixels on a 1080x1920 frame")
    position: Literal["bottom", "middle", "top"] = "bottom"
    highlight_color: str = Field(default="#FFD84D", pattern=_HEX.pattern, description="Colour of the word being spoken, as #RRGGBB")
    text_color: str = Field(default="#FFFFFF", pattern=_HEX.pattern)
    # Brand kit options. The defaults are what every render used before they existed.
    font: str = Field(default="Arial", pattern=r"^[A-Za-z0-9][A-Za-z0-9 ._-]{0,59}$", description="Font family: one of the safe built-in list or a family read from an uploaded font file")
    outline: Literal["outline", "box", "none"] = "outline"
    outline_color: str = Field(default="#000000", pattern=_HEX.pattern)
    highlight_word: bool = True
    def key_dict(self) -> dict[str, object]:
        """Cache-key view: the original four fields always, the brand options only when they differ from the defaults, so old clips keep their keys."""
        d = self.model_dump()
        base = CaptionStyle()
        return {k: v for k, v in d.items() if k in ("font_size", "position", "highlight_color", "text_color") or v != getattr(base, k)}


@dataclass(frozen=True)
class W:
    text: str
    start: float
    end: float


@dataclass
class Cue:
    lines: list[list[W]]

    @property
    def words(self) -> list[W]:
        return [w for line in self.lines for w in line]

    @property
    def start(self) -> float:
        return self.words[0].start

    @property
    def end(self) -> float:
        return self.words[-1].end


def _clip_words(words: list[dict[str, Any]], clip_start: float, clip_end: float) -> list[W]:
    out: list[W] = []
    for w in words:
        if w["end"] <= clip_start or w["start"] >= clip_end:
            continue
        s = max(w["start"], clip_start) - clip_start
        e = min(w["end"], clip_end) - clip_start
        text = re.sub(r"\s+", " ", str(w["w"])).strip()
        if text:
            out.append(W(text, s, max(e, s + 0.05)))
    return out


def _split_long(word: W) -> list[W]:
    if len(word.text) <= MAX_CHARS:
        return [word]
    pieces = [word.text[i : i + MAX_CHARS] for i in range(0, len(word.text), MAX_CHARS)]
    step = (word.end - word.start) / len(pieces)
    return [W(p, word.start + i * step, word.start + (i + 1) * step) for i, p in enumerate(pieces)]


def build_cues(words: list[dict[str, Any]], clip_start: float, clip_end: float) -> list[Cue]:
    """Greedy layout: at most 2 lines of 42 characters per cue, breaking on sentence ends, pauses and 4 s."""
    ws: list[W] = []
    for w in _clip_words(words, clip_start, clip_end):
        ws.extend(_split_long(w))
    cues: list[Cue] = []
    cur: Cue | None = None

    def line_len(line: list[W]) -> int:
        return sum(len(x.text) for x in line) + max(0, len(line) - 1)

    for i, w in enumerate(ws):
        if cur is not None:
            prev = cur.words[-1]
            too_long = w.end - cur.start > MAX_CUE_S
            gap = w.start - prev.end > BREAK_GAP_S
            sentence_done = bool(_SENTENCE_END.search(prev.text)) and prev.end - cur.start >= 1.0
            if too_long or gap or sentence_done:
                cues.append(cur)
                cur = None
        if cur is None:
            cur = Cue(lines=[[w]])
            continue
        last = cur.lines[-1]
        if line_len(last) + 1 + len(w.text) <= MAX_CHARS:
            last.append(w)
        elif len(cur.lines) < MAX_LINES:
            cur.lines.append([w])
        else:
            cues.append(cur)
            cur = Cue(lines=[[w]])
        del i
    if cur is not None:
        cues.append(cur)
    return cues


def cue_times(cues: list[Cue], clip_duration: float) -> list[tuple[float, float]]:
    """Display window per cue: first word start to last word end plus a short hold, never overlapping the next cue."""
    out: list[tuple[float, float]] = []
    for i, c in enumerate(cues):
        end = c.end + HOLD_S
        if i + 1 < len(cues):
            end = min(end, cues[i + 1].start)
        out.append((c.start, min(max(end, c.start + 0.2), clip_duration)))
    return out


# ---- SRT ------------------------------------------------------------------------------------------

def _srt_time(t: float) -> str:
    ms = round(max(t, 0) * 1000)
    h, ms = divmod(ms, 3_600_000)
    m, ms = divmod(ms, 60_000)
    s, ms = divmod(ms, 1000)
    return f"{h:02d}:{m:02d}:{s:02d},{ms:03d}"


def to_srt(cues: list[Cue], clip_duration: float, offset_s: float = 0.0) -> str:
    blocks = []
    for n, (c, (a, b)) in enumerate(zip(cues, cue_times(cues, clip_duration), strict=True), start=1):
        text = "\n".join(" ".join(w.text for w in line) for line in c.lines)
        blocks.append(f"{n}\n{_srt_time(a + offset_s)} --> {_srt_time(b + offset_s)}\n{text}\n")
    return "\n".join(blocks)


# ---- ASS ------------------------------------------------------------------------------------------

def _ass_time(t: float) -> str:
    cs = round(max(t, 0) * 100)
    h, cs = divmod(cs, 360_000)
    m, cs = divmod(cs, 6000)
    s, cs = divmod(cs, 100)
    return f"{h}:{m:02d}:{s:02d}.{cs:02d}"


def _ass_color(hex_rgb: str) -> str:
    if not _HEX.match(hex_rgb):
        raise ValueError("colour must be #RRGGBB")
    r, g, b = hex_rgb[1:3], hex_rgb[3:5], hex_rgb[5:7]
    return f"&H00{b}{g}{r}".upper()


def _ass_text(t: str) -> str:
    # Braces open override blocks and backslashes start tags, so neither may come from the transcript.
    return t.replace("\\", "").replace("{", "(").replace("}", ")").replace("\n", " ").replace("\r", " ")


SAFE_WIDTH_PX = 960  # 1080 minus 60 px margins each side
MIN_FONT = 24  # only reached by pathological lines such as 42 capital W's; real captions stay far above it
# Arial Bold shares its advance widths (per 1000 em) with Helvetica Bold. libass sizes ASS text by line height,
# and for Arial one em is size / 1.117 pixels. Checked against a rendered frame: predicted 1049 px, measured about 1044 px.
_ASCENT_PLUS_DESCENT = 1.117
_AFM = {
    " ": 278, "!": 333, '"': 474, "#": 556, "$": 556, "%": 889, "&": 722, "'": 238, "(": 333, ")": 333, "*": 389, "+": 584, ",": 278,
    "-": 333, ".": 278, "/": 278, ":": 333, ";": 333, "<": 584, "=": 584, ">": 584, "?": 611, "@": 975, "[": 333, "\\": 278, "]": 333,
    "_": 556, "`": 333, "{": 389, "|": 280, "}": 389, "~": 584, "’": 278, "‘": 278, "“": 500, "”": 500, "…": 1000, "—": 1000, "–": 556,
    "A": 722, "B": 722, "C": 722, "D": 722, "E": 667, "F": 611, "G": 778, "H": 722, "I": 278, "J": 556, "K": 722, "L": 611, "M": 833,
    "N": 722, "O": 778, "P": 667, "Q": 778, "R": 722, "S": 667, "T": 611, "U": 722, "V": 667, "W": 944, "X": 667, "Y": 667, "Z": 611,
    "a": 556, "b": 611, "c": 556, "d": 611, "e": 556, "f": 333, "g": 611, "h": 611, "i": 278, "j": 278, "k": 556, "l": 278, "m": 889,
    "n": 611, "o": 611, "p": 611, "q": 611, "r": 389, "s": 556, "t": 333, "u": 611, "v": 556, "w": 778, "x": 556, "y": 556, "z": 500,
}
_AFM.update({d: 556 for d in "0123456789"})
_AFM_DEFAULT = 700  # accented letters and anything unlisted
_AFM_WIDE = 1000  # CJK and other full-width scripts


def _glyph(ch: str) -> int:
    if ch in _AFM:
        return _AFM[ch]
    return _AFM_WIDE if ord(ch) >= 0x2E80 else _AFM_DEFAULT


def line_width_em(text: str) -> float:
    return sum(_glyph(c) for c in text) / 1000


# Widths relative to Arial Bold for the safe fonts. A font that is not listed (an uploaded one) is assumed to be wide, so a line still fits.
FONT_WIDTH = {"Arial": 1.0, "Helvetica": 1.0, "Impact": 0.88, "Times New Roman": 0.92, "Georgia": 1.08, "Verdana": 1.15, "Trebuchet MS": 1.02, "Tahoma": 0.98, "Courier New": 1.12}
UNKNOWN_FONT_WIDTH = 1.15
def fit_font_size(longest_line: str, requested: int, font: str = "Arial") -> int:
    """Largest size up to `requested` at which the line fits the safe width. WrapStyle 2 never wraps, so this matters."""
    factor = FONT_WIDTH.get(font, UNKNOWN_FONT_WIDTH)
    fit = int(SAFE_WIDTH_PX * _ASCENT_PLUS_DESCENT / max(line_width_em(longest_line) * factor, 0.01) * 0.97)
    return max(MIN_FONT, min(requested, fit))


_ALIGN = {"bottom": (2, 420), "middle": (5, 0), "top": (8, 300)}


def to_ass(cues: list[Cue], clip_duration: float, style: CaptionStyle, seam_y: int | None = None) -> str:
    """`seam_y` centres every cue on that row (a split-screen's seam) and overrides the position setting."""
    align, margin_v = _ALIGN[style.position]
    outline = max(3, style.font_size // 14) if style.outline != "none" else 0
    border_style = 3 if style.outline == "box" else 1
    if style.outline == "box":
        outline = max(6, style.font_size // 8)  # the padding of the box
    # With the highlight off the sung and unsung colours are the same, so the word does not change as it is spoken.
    primary = _ass_color(style.highlight_color if style.highlight_word else style.text_color)
    font = re.sub(r"[^A-Za-z0-9 ._-]", "", style.font) or "Arial"  # the style line is comma separated: nothing else may reach it
    header = (
        "[Script Info]\nScriptType: v4.00+\nPlayResX: 1080\nPlayResY: 1920\nWrapStyle: 2\nScaledBorderAndShadow: yes\n\n"
        "[V4+ Styles]\n"
        "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, "
        "ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\n"
        # Primary is the colour AFTER a word is sung, Secondary before it, so the highlight colour goes in Primary.
        f"Style: Default,{font},{style.font_size},{primary},{_ass_color(style.text_color)},{_ass_color(style.outline_color)},&H64000000,"
        f"-1,0,0,0,100,100,0,0,{border_style},{outline},0,{align},60,60,{margin_v},1\n\n"
        "[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n"
    )
    lines = []
    for c, (a, b) in zip(cues, cue_times(cues, clip_duration), strict=True):
        ws = c.words
        parts: dict[int, str] = {}
        for idx, w in enumerate(ws):
            nxt = ws[idx + 1].start if idx + 1 < len(ws) else b
            cs = max(1, round((nxt - w.start) * 100))
            parts[id(w)] = f"{{\\kf{cs}}}{_ass_text(w.text)}"
        text = "\\N".join(" ".join(parts[id(w)] for w in line) for line in c.lines)
        longest = max((" ".join(w.text for w in line) for line in c.lines), key=line_width_em)
        size = fit_font_size(longest, style.font_size, font)
        tags = (f"\\an5\\pos(540,{int(seam_y)})" if seam_y is not None else "") + (f"\\fs{size}" if size != style.font_size else "")
        prefix = f"{{{tags}}}" if tags else ""
        lines.append(f"Dialogue: 0,{_ass_time(a)},{_ass_time(b)},Default,,0,0,0,,{prefix}{text}")
    return header + "\n".join(lines) + "\n"
