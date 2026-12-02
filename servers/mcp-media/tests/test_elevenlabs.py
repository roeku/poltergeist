"""ElevenLabs narration (design 14.17): word timing from character alignment, the key never reaching an error, and a
real render against a fake HTTP response (so the test needs no network and no real API key)."""
from __future__ import annotations

import base64
import io
import json
import subprocess
import urllib.error
from pathlib import Path
from typing import Any

import pytest

from mcp_media import elevenlabs as el
from mcp_media.errors import MediaError
from mcp_media.ffmpeg import Toolchain
from mcp_media.settings import Settings

from .conftest import ffmpeg_bin, needs_ffmpeg

pytestmark = [needs_ffmpeg]


def test_words_from_alignment_takes_each_words_first_character_time() -> None:
    text = "Hi there"
    chars = list(text)
    starts = [0.0, 0.1, 0.3, 0.3, 0.4, 0.5, 0.6, 0.7]
    words = el.words_from_alignment(text, chars, starts)
    assert words == [{"word": "Hi", "start_s": 0.0}, {"word": "there", "start_s": 0.3}]


def test_words_from_alignment_skips_a_word_with_no_matching_characters() -> None:
    # A truncated alignment (fewer characters than the text) drops the word it cannot time, never guesses one.
    words = el.words_from_alignment("one two three", list("one two"), [0.0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6])
    assert [w["word"] for w in words] == ["one", "two"]


def test_words_from_alignment_rejects_mismatched_array_lengths() -> None:
    with pytest.raises(MediaError) as ei:
        el.words_from_alignment("hi", ["h", "i"], [0.0])
    assert ei.value.code == "INTERNAL_ERROR"


def test_validate_voice_id_rejects_unusual_characters() -> None:
    el.validate_voice_id("21m00Tcm4TlvDq8ikWAM")  # a real-shaped id passes
    for bad in ("", "has spaces", "semi;colon", "x" * 41):
        with pytest.raises(MediaError) as ei:
            el.validate_voice_id(bad)
        assert ei.value.code == "INVALID_INPUT"


def _fake_mp3_base64(ffmpeg: str, tmp_path: Path, seconds: float = 1.0) -> str:
    """A tiny real MP3, so the ffmpeg re-encode step in `generate` has real bytes to read."""
    tmp = tmp_path / "elevenlabs-fake.mp3"
    subprocess.run([ffmpeg, "-nostdin", "-v", "error", "-y", "-f", "lavfi", "-i", f"sine=f=440:r=22050:d={seconds}", "-c:a", "libmp3lame", str(tmp)], check=True)
    return base64.b64encode(tmp.read_bytes()).decode()


class _FakeResponse(io.BytesIO):
    def __enter__(self) -> _FakeResponse:
        return self

    def __exit__(self, *a: object) -> None:
        self.close()

    def geturl(self) -> str:
        return "https://api.elevenlabs.io/v1/text-to-speech/voice123/with-timestamps"


def test_generate_turns_a_fake_elevenlabs_response_into_aac_and_word_times(settings: Settings, monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    tc = Toolchain(settings)
    text = "Hello there"
    chars = list(text)
    starts = [round(i * 0.1, 3) for i in range(len(chars))]
    body = {"audio_base64": _fake_mp3_base64(ffmpeg_bin(), tmp_path), "normalized_alignment": {"characters": chars, "character_start_times_seconds": starts, "character_end_times_seconds": [s + 0.1 for s in starts]}}

    captured: dict[str, Any] = {}

    def fake_urlopen(req, timeout=None):  # noqa: ANN001, ARG001
        captured["headers"] = dict(req.headers)
        captured["url"] = req.full_url
        return _FakeResponse(json.dumps(body).encode())

    monkeypatch.setattr("urllib.request.urlopen", fake_urlopen)
    rec = el.generate(settings, tc, "sk_test_key", text, "voice123")
    assert rec["voice_id"] == "voice123" and rec["duration_s"] > 0
    assert Path(settings.output_dir / "proxies" / f"{rec['audio_id']}.m4a").exists()
    assert rec["words"][0]["word"] == "Hello"
    assert rec["words"][1]["word"] == "there"
    assert captured["headers"]["Xi-api-key"] == "sk_test_key"  # urllib title-cases header names
    # A second call with the same text/voice/model is cached, not re-requested.
    monkeypatch.setattr("urllib.request.urlopen", lambda *a, **k: (_ for _ in ()).throw(AssertionError("should not call the network again")))
    rec2 = el.generate(settings, tc, "sk_test_key", text, "voice123")
    assert rec2["cached"] is True and rec2["audio_id"] == rec["audio_id"]


def test_generate_rejects_empty_or_oversized_text(settings: Settings) -> None:
    tc = Toolchain(settings)
    with pytest.raises(MediaError) as ei:
        el.generate(settings, tc, "k", "   ", "voice123")
    assert ei.value.code == "INVALID_INPUT"
    with pytest.raises(MediaError) as ei:
        el.generate(settings, tc, "k", "x" * (el.MAX_TEXT_CHARS + 1), "voice123")
    assert ei.value.code == "INVALID_INPUT"


def test_generate_rejects_a_bad_voice_id_before_any_request(settings: Settings, monkeypatch: pytest.MonkeyPatch) -> None:
    tc = Toolchain(settings)

    def fail(*a: object, **k: object) -> None:
        raise AssertionError("should not reach the network with a bad voice id")

    monkeypatch.setattr("urllib.request.urlopen", fail)
    with pytest.raises(MediaError) as ei:
        el.generate(settings, tc, "k", "hello", "not a valid id!")
    assert ei.value.code == "INVALID_INPUT"


def test_the_api_key_never_appears_in_an_error(settings: Settings, monkeypatch: pytest.MonkeyPatch) -> None:
    tc = Toolchain(settings)
    secret = "sk_super_secret_value_12345"

    def fake_urlopen(req, timeout=None):  # noqa: ANN001, ARG001
        raise urllib.error.HTTPError(req.full_url, 401, "Unauthorized", {}, io.BytesIO(f"bad key: {secret}".encode()))

    monkeypatch.setattr("urllib.request.urlopen", fake_urlopen)
    with pytest.raises(MediaError) as ei:
        el.generate(settings, tc, secret, "hello", "voice123")
    assert secret not in str(ei.value.details)
    assert secret not in ei.value.message


def test_a_404_voice_id_is_reported_clearly(settings: Settings, monkeypatch: pytest.MonkeyPatch) -> None:
    tc = Toolchain(settings)

    def fake_urlopen(req, timeout=None):  # noqa: ANN001, ARG001
        raise urllib.error.HTTPError(req.full_url, 404, "Not Found", {}, io.BytesIO(b"{}"))

    monkeypatch.setattr("urllib.request.urlopen", fake_urlopen)
    with pytest.raises(MediaError) as ei:
        el.generate(settings, tc, "k", "hello", "voice123")
    assert ei.value.code == "NOT_FOUND"
