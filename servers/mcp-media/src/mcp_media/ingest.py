from __future__ import annotations

from pathlib import Path
from typing import Any

from mcp_media.errors import MediaError
from mcp_media.ffmpeg import Toolchain, parse_fraction, probe
from mcp_media.models import VideoInfo
from mcp_media.paths import resolve_source
from mcp_media.redact import display_path
from mcp_media.settings import Settings


def describe(tc: Toolchain, path: Path) -> dict[str, Any]:
    data = probe(tc, path)
    streams = data.get("streams", [])
    video = next((s for s in streams if s.get("codec_type") == "video"), None)
    audio = next((s for s in streams if s.get("codec_type") == "audio"), None)
    fmt = data.get("format", {})
    try:
        duration = float(fmt.get("duration") or (video or audio or {}).get("duration") or 0)
    except (TypeError, ValueError):
        duration = 0.0
    if not video:
        # Audio files (tracks for a long-form video) are accepted; they have no picture, so render_clip refuses them.
        if audio is None or duration <= 0:
            raise MediaError("UNSUPPORTED_MEDIA", "This file has no video stream", {"file": display_path(path)})
        return {"duration_s": round(duration, 3), "width": 0, "height": 0, "fps": None, "video_codec": None, "audio_codec": audio.get("codec_name"), "has_audio": True, "has_video": False, "is_image": False}
    is_image = duration <= 0 and video.get("codec_name") in ("png", "mjpeg", "webp", "bmp") and audio is None
    if is_image:
        # A still picture (the visual of a long-form video). It has one frame, so it gets a nominal length.
        duration = 0.04
    if duration <= 0:
        raise MediaError("UNSUPPORTED_MEDIA", "Could not determine the video duration", {"file": display_path(path)})
    return {
        "duration_s": round(duration, 3),
        "width": int(video.get("width") or 0),
        "height": int(video.get("height") or 0),
        "fps": parse_fraction(video.get("avg_frame_rate")) or parse_fraction(video.get("r_frame_rate")),
        "video_codec": video.get("codec_name"),
        # A video without sound (a screen recording, for example) is fine: it can be cut and rendered, just not transcribed.
        "audio_codec": audio.get("codec_name") if audio else None,
        "has_audio": audio is not None,
        "has_video": True,
        "is_image": is_image,
    }


def inspect(settings: Settings, tc: Toolchain, registry, raw_path: str) -> VideoInfo:
    path = resolve_source(raw_path, settings)
    info = describe(tc, path)  # validates it is a real video before we spend time hashing
    rec = registry.register(path, info)
    return VideoInfo(video_id=rec["video_id"], sha256=rec["sha256"], filename=path.name, size_bytes=rec["size"], **info)
