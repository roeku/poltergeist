from __future__ import annotations

import re

import pytest
from pydantic import ValidationError

from mcp_media.render import captions as c


def words(text: str, start: float = 0.0, step: float = 0.3, dur: float = 0.25):
    out = []
    t = start
    for w in text.split():
        out.append({"w": w, "start": t, "end": t + dur})
        t += step
    return out


def test_every_cue_has_at_most_two_lines_of_42_characters():
    text = "the quick brown fox jumps over the lazy dog while the clever cat watches quietly from the garden wall " * 4
    cues = c.build_cues(words(text, step=0.2, dur=0.15), 0, 100)
    assert cues
    for cue in cues:
        assert 1 <= len(cue.lines) <= 2
        for line in cue.lines:
            assert len(" ".join(w.text for w in line)) <= c.MAX_CHARS


def test_cues_break_on_sentence_ends_pauses_and_length():
    w = words("What if I told you. Here is the truth", step=0.3)
    cues = c.build_cues(w, 0, 10)
    assert [" ".join(x.text for x in cue.words) for cue in cues] == ["What if I told you.", "Here is the truth"]
    gap = words("alpha beta", 0.0) + words("gamma delta", 3.0)
    assert len(c.build_cues(gap, 0, 10)) == 2  # a 2 s pause splits the cue
    long = words("w " * 30, step=0.3, dur=0.2)
    assert all(cue.end - cue.start <= c.MAX_CUE_S + 0.31 for cue in c.build_cues(long, 0, 20))


def test_times_are_relative_to_the_clip_and_words_outside_are_dropped():
    cues = c.build_cues(words("one two three four five six", step=1.0, dur=0.5), 2.0, 5.0)
    flat = [w for cue in cues for w in cue.words]
    assert [w.text for w in flat] == ["three", "four", "five"]
    assert flat[0].start == pytest.approx(0.0) and flat[-1].end <= 3.0 + 1e-9


def test_a_word_straddling_the_clip_edge_is_clamped_not_lost():
    cues = c.build_cues([{"w": "edge", "start": 1.8, "end": 2.4}], 2.0, 5.0)
    w = cues[0].words[0]
    assert w.start == 0.0 and w.end == pytest.approx(0.4)


def test_overlong_words_are_split_so_no_line_exceeds_the_limit():
    cues = c.build_cues([{"w": "x" * 100, "start": 0, "end": 2}], 0, 5)
    assert all(len(w.text) <= c.MAX_CHARS for cue in cues for w in cue.words)
    assert "".join(w.text for cue in cues for w in cue.words) == "x" * 100


def test_cue_windows_never_overlap_and_stay_inside_the_clip():
    cues = c.build_cues(words("a b c. d e f. g h i.", step=0.3), 0, 4)
    times = c.cue_times(cues, 4.0)
    for (a, b), (a2, _) in zip(times, times[1:], strict=False):
        assert a < b <= a2
    assert times[-1][1] <= 4.0


def test_srt_format():
    cues = c.build_cues(words("Hello there world. Second one here", step=0.4), 0, 10)
    srt = c.to_srt(cues, 10.0)
    blocks = srt.strip().split("\n\n")
    assert len(blocks) == len(cues)
    first = blocks[0].splitlines()
    assert first[0] == "1" and re.fullmatch(r"\d\d:\d\d:\d\d,\d{3} --> \d\d:\d\d:\d\d,\d{3}", first[1])
    assert first[2] == "Hello there world."


def test_ass_has_karaoke_tags_correct_playres_and_no_injection():
    nasty = [{"w": "{\\an8}pwn", "start": 0, "end": 0.4}, {"w": "line\nbreak", "start": 0.4, "end": 0.8}]
    ass = c.to_ass(c.build_cues(nasty, 0, 3), 3.0, c.CaptionStyle())
    assert "PlayResX: 1080" in ass and "PlayResY: 1920" in ass
    text = [ln for ln in ass.splitlines() if ln.startswith("Dialogue:")][0]
    assert text.count("{\\kf") == 2
    assert "an8" in text and "{\\an8}" not in text and "\\pwn" not in text  # braces and backslashes were neutralised
    assert "\n" not in text


def test_ass_karaoke_durations_cover_the_cue():
    cues = c.build_cues(words("alpha beta gamma delta", step=0.5, dur=0.4), 0, 5)
    ass = c.to_ass(cues, 5.0, c.CaptionStyle())
    durations = [int(m) for m in re.findall(r"\\kf(\d+)", ass)]
    a, b = c.cue_times(cues, 5.0)[0]
    assert sum(durations) == pytest.approx((b - a) * 100, abs=len(durations))


@pytest.mark.parametrize("pos,align", [("bottom", 2), ("middle", 5), ("top", 8)])
def test_style_position_and_colours(pos, align):
    ass = c.to_ass(c.build_cues(words("hi there"), 0, 3), 3.0, c.CaptionStyle(position=pos, highlight_color="#112233", text_color="#FFFFFF"))
    style = [ln for ln in ass.splitlines() if ln.startswith("Style:")][0].split(",")
    assert style[3] == "&H00332211"  # highlight is Primary, in ASS's BGR order
    assert style[4] == "&H00FFFFFF"
    assert int(style[18]) == align


@pytest.mark.parametrize("bad", [{"font_size": 10}, {"font_size": 500}, {"highlight_color": "red"}, {"highlight_color": "#12"}, {"text_color": "#GGGGGG"}, {"position": "left"}, {"extra": 1}])
def test_style_rejects_bad_values(bad):
    with pytest.raises(ValidationError):
        c.CaptionStyle(**bad)


def test_font_fits_the_safe_width_for_realistic_and_worst_case_lines():
    for line in ["Here is the truth about going viral.", "This sentence is exactly forty two chars!", "W" * 42, "i" * 42, "Hi"]:
        size = c.fit_font_size(line, 72)
        px = c.line_width_em(line) * size / 1.117
        assert px <= c.SAFE_WIDTH_PX or size == c.MIN_FONT, (line, size, px)
    assert c.fit_font_size("Hi", 72) == 72  # short lines keep the requested size
    assert c.fit_font_size("W" * 42, 72) < c.fit_font_size("i" * 42, 72)


def test_cues_that_need_a_smaller_font_get_an_fs_override():
    ass = c.to_ass(c.build_cues(words("This sentence is exactly forty two chars!", step=0.3), 0, 6), 6.0, c.CaptionStyle(font_size=72))
    assert re.search(r"Dialogue:.*,\{\\fs\d+\}\{\\kf", ass)
