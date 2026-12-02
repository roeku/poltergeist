"""ElevenLabs text-to-speech, with word-level timing, for a narrated story (design 14.17). The API key comes from the
caller's settings (the Studio reads it from a user's encrypted row and passes it as a trusted step argument, like a brand
kit); it is never a tool argument the model sets, never logged, and never echoed back in a result or an error.

`POST /v1/text-to-speech/{voice_id}/with-timestamps` returns base64 MP3 plus character-level alignment (one start/end
time per character of the *normalized* text ElevenLabs actually spoke). This module decodes the audio, re-encodes it to
AAC the same way `prepare_audio` does, and turns the character alignment into one start time per word, by splitting the
normalized text on whitespace and taking each word's first character's start time.
"""
from __future__ import annotations

import base64
import json
import re
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

from mcp_media.cache import atomic_write_json, canonical_hash, read_json
from mcp_media.errors import MediaError
from mcp_media.ffmpeg import FfmpegFailed, Toolchain, probe
from mcp_media.redact import redact
from mcp_media.settings import Settings

ELEVENLABS_VERSION = 1
API_BASE = "https://api.elevenlabs.io/v1"
MAX_TEXT_CHARS = 5000
TIMEOUT_S = 90
VOICE_ID_RE = re.compile(r"^[A-Za-z0-9]{1,40}$")


def validate_voice_id(voice_id: str) -> str:
    if not VOICE_ID_RE.match(voice_id):
        raise MediaError("INVALID_INPUT", "That does not look like an ElevenLabs voice id", {"fields": [{"field": "voice_id", "reason": "must be 1 to 40 letters or digits"}]})
    return voice_id


def _redact_key(text: str, api_key: str) -> str:
    """The key is never put in an error message, but a defensive scrub in case ElevenLabs ever echoed a header back."""
    return text.replace(api_key, "<redacted>") if api_key else text


def words_from_alignment(text: str, characters: list[str], starts: list[float]) -> list[dict[str, Any]]:
    """One entry per word in `text` (ElevenLabs's own normalized text, split on whitespace), each with the start time of
    its first character. A word with no matching characters (alignment shorter than expected) is dropped, never guessed."""
    if len(characters) != len(starts):
        raise MediaError("INTERNAL_ERROR", "ElevenLabs returned mismatched alignment arrays")
    out: list[dict[str, Any]] = []
    ci = 0
    for word in text.split():
        # Skip whitespace the alignment also skips; a run of non-whitespace characters is this word.
        while ci < len(characters) and characters[ci].isspace():
            ci += 1
        start = ci
        while ci < len(characters) and not characters[ci].isspace():
            ci += 1
        if ci > start:
            out.append({"word": word, "start_s": round(starts[start], 3)})
    return out


def _request(path: str, api_key: str, body: dict[str, Any]) -> dict[str, Any]:
    url = f"{API_BASE}{path}"
    req = urllib.request.Request(url, data=json.dumps(body).encode(), headers={"Content-Type": "application/json", "xi-api-key": api_key}, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=TIMEOUT_S) as resp:  # noqa: S310 - fixed host, no redirects followed by default
            return json.loads(resp.read())
    except urllib.error.HTTPError as e:
        detail = _redact_key(e.read().decode(errors="replace")[:500], api_key)
        if e.code == 401:
            raise MediaError("DEPENDENCY_MISSING", "ElevenLabs rejected the API key. Check it in settings.", {"status": 401}) from None
        if e.code == 404:
            raise MediaError("NOT_FOUND", "That ElevenLabs voice id was not found.", {"status": 404}) from None
        if e.code == 422:
            raise MediaError("INVALID_INPUT", "ElevenLabs could not use this request.", {"status": 422, "detail": detail}) from None
        raise MediaError("DEPENDENCY_MISSING", "ElevenLabs returned an error.", {"status": e.code, "detail": detail}) from None
    except urllib.error.URLError as e:
        raise MediaError("DEPENDENCY_MISSING", "Could not reach ElevenLabs.", {"reason": redact(str(e.reason))}) from None
    except TimeoutError:
        raise MediaError("DEPENDENCY_MISSING", "ElevenLabs did not answer in time.", {"timeout_s": TIMEOUT_S}) from None


def _key_for(text: str, voice_id: str, model_id: str) -> str:
    return canonical_hash({"v": ELEVENLABS_VERSION, "text": text, "voice": voice_id, "model": model_id})


def narration_dir(settings: Settings) -> Path:
    return settings.output_dir / "proxies"


def generate(settings: Settings, tc: Toolchain, api_key: str, text: str, voice_id: str, model_id: str = "eleven_multilingual_v2") -> dict[str, Any]:
    """The narration as AAC in the proxies folder (same shape as `prepare_audio`'s output: `audio_<id>.m4a`), plus one
    start time per spoken word. Cached by text + voice + model, so re-running the same narration costs nothing."""
    if not text.strip():
        raise MediaError("INVALID_INPUT", "The narration text is empty", {"fields": [{"field": "text", "reason": "empty"}]})
    if len(text) > MAX_TEXT_CHARS:
        raise MediaError("INVALID_INPUT", f"The narration is up to {MAX_TEXT_CHARS} characters", {"fields": [{"field": "text", "reason": f"{len(text)} characters"}]})
    validate_voice_id(voice_id)
    key = _key_for(text, voice_id, model_id)[:16]
    out_dir = narration_dir(settings)
    out_dir.mkdir(parents=True, exist_ok=True)
    final = out_dir / f"audio_{key}.m4a"
    meta_path = final.with_suffix(".json")
    meta = read_json(meta_path)
    if meta and final.exists() and final.stat().st_size > 0:
        return {**meta, "cached": True}
    data = _request(f"/text-to-speech/{voice_id}/with-timestamps", api_key, {"text": text, "model_id": model_id})
    audio_b64 = data.get("audio_base64")
    alignment = data.get("normalized_alignment") or data.get("alignment")
    if not audio_b64 or not alignment:
        raise MediaError("INTERNAL_ERROR", "ElevenLabs did not return audio and alignment")
    try:
        mp3_bytes = base64.b64decode(audio_b64)
    except (ValueError, TypeError):
        raise MediaError("INTERNAL_ERROR", "ElevenLabs returned audio that could not be decoded") from None
    normalized_text = "".join(alignment.get("characters") or [])
    words = words_from_alignment(normalized_text, alignment.get("characters") or [], alignment.get("character_start_times_seconds") or [])
    tmp_mp3 = out_dir / f"audio_{key}.tmp.mp3"
    tmp_mp3.write_bytes(mp3_bytes)
    tmp_out = out_dir / f"audio_{key}.tmp.m4a"
    try:
        tc.require_ffmpeg()
        _run_ffmpeg_blocking(tc, ["-i", str(tmp_mp3), "-map", "0:a:0", "-vn", "-c:a", "aac", "-b:a", "160k", "-ac", "2", "-ar", "48000", "-movflags", "+faststart", "-f", "mp4", str(tmp_out)], out_dir)
        got = probe(tc, tmp_out)
    except FfmpegFailed as e:
        raise MediaError("RENDER_FAILED", "ffmpeg could not prepare the narration", {"exit_code": e.returncode, "ffmpeg_tail": e.tail}) from e
    finally:
        tmp_mp3.unlink(missing_ok=True)
    tmp_out.replace(final)
    duration_s = round(float(got["format"]["duration"]), 3)
    rec = {
        "type": "generated_narration", "audio_id": f"audio_{key}", "relative_path": f"proxies/{final.name}",
        "duration_s": duration_s, "size_bytes": final.stat().st_size, "voice_id": voice_id, "model_id": model_id,
        "words": [w for w in words if w["start_s"] <= duration_s],
    }
    atomic_write_json(meta_path, rec)
    return {**rec, "cached": False}


def _run_ffmpeg_blocking(tc: Toolchain, args: list[str], cwd: Path) -> None:
    """`generate` is synchronous (its caller runs it in a worker thread, like `transcribe.run_transcription`), so this
    calls ffmpeg with a plain blocking `subprocess.run` instead of the async, progress-streaming `run_ffmpeg`: the
    narration is short enough that a single blocking call needs no progress reporting."""
    import subprocess

    cmd = [tc.require_ffmpeg(), "-nostdin", "-hide_banner", "-v", "error", "-y", *args]
    r = subprocess.run(cmd, cwd=cwd, capture_output=True, text=True, check=False)
    if r.returncode != 0:
        raise FfmpegFailed(r.returncode, [redact(line) for line in r.stderr.splitlines()[-20:]])
