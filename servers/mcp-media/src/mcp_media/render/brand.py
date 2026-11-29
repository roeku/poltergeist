"""Brand kit for a render (item 1): caption look, logo or watermark, intro and outro clips.

The Studio resolves a channel's kit into a `BrandSpec` and passes it to `start_render`. Nothing here trusts it: every value is
validated, files are only read from the user's own brand folder (hosted) or an allowed root (local), and a font family reaches
the ASS file only after it is reduced to letters, digits, spaces and a few marks.
"""
from __future__ import annotations

import hashlib
import os
import re
import struct
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Literal
from urllib.parse import unquote, urlsplit

import anyio
from pydantic import BaseModel, ConfigDict, Field

from mcp_media.cache import canonical_hash
from mcp_media.errors import MediaError
from mcp_media.render.captions import CaptionStyle
from mcp_media.settings import Settings

# Families that ship with macOS and Windows. Anything else has to come from an uploaded font file.
SAFE_FONTS = ("Arial", "Helvetica", "Georgia", "Impact", "Verdana", "Trebuchet MS", "Tahoma", "Times New Roman", "Courier New")
MAX_LOGO_BYTES = 2 * 1024 * 1024
MAX_FONT_BYTES = 4 * 1024 * 1024
MAX_BRAND_CLIP_S = 15.0
_HEX = r"^#[0-9a-fA-F]{6}$"
LOGO_POSITIONS = ("top-left", "top-right", "bottom-left", "bottom-right")
class _In(BaseModel):
    model_config = ConfigDict(extra="forbid")
class BrandCaption(_In):
    """Any field left out keeps the caption default (or what the caller set explicitly)."""
    font: Literal["Arial", "Helvetica", "Georgia", "Impact", "Verdana", "Trebuchet MS", "Tahoma", "Times New Roman", "Courier New"] | None = None
    font_ref: str | None = Field(default=None, max_length=2048, description="An uploaded font file; wins over `font`")
    font_size: int | None = Field(default=None, ge=36, le=140)
    position: Literal["bottom", "middle", "top"] | None = None
    text_color: str | None = Field(default=None, pattern=_HEX)
    highlight_color: str | None = Field(default=None, pattern=_HEX)
    outline: Literal["outline", "box", "none"] | None = None
    outline_color: str | None = Field(default=None, pattern=_HEX)
    highlight_word: bool | None = None
class BrandLogo(_In):
    ref: str = Field(max_length=2048)
    position: Literal["top-left", "top-right", "bottom-left", "bottom-right"] = "top-right"
    opacity: float = Field(default=0.9, ge=0.1, le=1.0)
    width_pct: float = Field(default=16, ge=5, le=40, description="Width as a share of the frame width")
class BrandSpec(_In):
    caption: BrandCaption | None = None
    logo: BrandLogo | None = None
    intro_video_id: str | None = Field(default=None, pattern=r"^[0-9a-f]{16}$")
    outro_video_id: str | None = Field(default=None, pattern=r"^[0-9a-f]{16}$")
@dataclass
class Brand:
    """A BrandSpec with its files fetched and checked. `caption_defaults` is applied under whatever the caller set explicitly."""
    caption_defaults: dict[str, Any] = field(default_factory=dict)
    font_path: Path | None = None
    logo_path: Path | None = None
    logo: BrandLogo | None = None
    intro: dict[str, Any] | None = None
    outro: dict[str, Any] | None = None
    def fingerprint(self) -> dict[str, Any] | None:
        fp: dict[str, Any] = {}
        if self.font_path:
            fp["font"] = _sha(self.font_path)
        if self.logo_path and self.logo:
            fp["logo"] = {"sha": _sha(self.logo_path), "pos": self.logo.position, "op": round(self.logo.opacity, 3), "w": round(self.logo.width_pct, 2)}
        if self.intro:
            fp["intro"] = self.intro["sha256"]
        if self.outro:
            fp["outro"] = self.outro["sha256"]
        return fp or None
def _head(p: Path) -> bytes:
    with open(p, "rb") as f:
        return f.read(16)
def _sha(p: Path) -> str:
    h = hashlib.sha256()
    with open(p, "rb") as f:
        while chunk := f.read(1 << 20):
            h.update(chunk)
    return h.hexdigest()[:16]
def _bad(field_name: str, reason: str, message: str) -> MediaError:
    return MediaError("INVALID_INPUT", message, {"fields": [{"field": field_name, "reason": reason}]})
# ---- file checks ---------------------------------------------------------------------------------
def sniff_image(head: bytes) -> str | None:
    if head.startswith(b"\x89PNG\r\n\x1a\n"):
        return ".png"
    if head.startswith(b"\xff\xd8\xff"):
        return ".jpg"
    if head[:4] == b"RIFF" and head[8:12] == b"WEBP":
        return ".webp"
    return None
def sniff_font(head: bytes) -> str | None:
    if head[:4] in (b"\x00\x01\x00\x00", b"true"):
        return ".ttf"
    if head[:4] == b"OTTO":
        return ".otf"
    return None
def font_family(path: Path) -> str:
    """The family name from a font's `name` table (TrueType or OpenType, first face of a collection). Reduced to a safe string."""
    data = path.read_bytes()
    base = 0
    if data[:4] == b"ttcf":
        base = struct.unpack(">I", data[12:16])[0]
    try:
        num = struct.unpack(">H", data[base + 4 : base + 6])[0]
        table = None
        for i in range(num):
            tag, _cs, off, ln = struct.unpack(">4sIII", data[base + 12 + 16 * i : base + 28 + 16 * i])
            if tag == b"name":
                table = data[off : off + ln]
                break
        if table is None:
            raise ValueError("no name table")
        count, string_off = struct.unpack(">HH", table[2:6])
        best: tuple[int, str] | None = None
        for i in range(min(count, 400)):
            plat, enc, _lang, name_id, length, offset = struct.unpack(">6H", table[6 + 12 * i : 18 + 12 * i])
            if name_id not in (1, 16):
                continue
            raw = table[string_off + offset : string_off + offset + length]
            text = raw.decode("utf-16-be", "ignore") if plat in (0, 3) else raw.decode("mac_roman", "ignore")
            rank = (2 if name_id == 16 else 1) * 2 + (1 if plat == 3 else 0)
            if text.strip() and (best is None or rank > best[0]):
                best = (rank, text)
        if best is None:
            raise ValueError("no family name")
        name = re.sub(r"[^A-Za-z0-9 ._-]", "", best[1]).strip()
    except (struct.error, ValueError, IndexError) as e:
        raise _bad("font_ref", "unreadable font", "That font file could not be read") from e
    if not name:
        raise _bad("font_ref", "no usable family name", "That font file has no usable family name")
    return name[:59]
# ---- fetching ------------------------------------------------------------------------------------
def check_brand_url(settings: Settings, url: str) -> str:
    """Hosted: the URL must be on our Blob host under this workspace's brand folder, with nothing extra in it."""
    if not settings.blob_host or not settings.user_id:
        raise MediaError("DEPENDENCY_MISSING", "Brand files are not configured on this server", {"reason": "uploads_disabled"})
    parts = urlsplit(url)
    if parts.scheme != "https" or (parts.hostname or "").lower() != settings.blob_host or parts.port not in (None, 443):
        raise _bad("brand_ref", "not the Studio's storage", "That brand file is not stored by Poltergeist")
    if parts.username or parts.password or parts.query or parts.fragment:
        raise _bad("brand_ref", "unexpected URL parts", "That brand file is not stored by Poltergeist")
    path = unquote(parts.path)
    if not path.startswith(f"/brand/{settings.user_id}/") or ".." in path.split("/") or "\x00" in path:
        raise _bad("brand_ref", "not this workspace's brand file", "That brand file belongs to another workspace")
    return url
async def fetch_file(settings: Settings, ref: str, kind: Literal["logo", "font"]) -> Path:
    """Returns a local, checked copy of a brand file. Cached by reference: a reference never changes its content (uploads get new ones)."""
    from mcp_media import extras  # local import: extras pulls in numpy and the download code
    limit = MAX_LOGO_BYTES if kind == "logo" else MAX_FONT_BYTES
    sniff = sniff_image if kind == "logo" else sniff_font
    folder = settings.cache_dir / "brand"
    folder.mkdir(parents=True, exist_ok=True, mode=0o700)
    if ref.startswith("https://"):
        check_brand_url(settings, ref)
        key = hashlib.sha256(ref.encode()).hexdigest()[:20]
        hit = next(iter(folder.glob(f"{key}.*")), None)
        if hit is None:
            token = os.environ.get("BLOB_READ_WRITE_TOKEN") or None
            if not token:
                raise MediaError("DEPENDENCY_MISSING", "Brand files cannot be read on this server: BLOB_READ_WRITE_TOKEN is not set on the server host", {"reason": "blob_token_missing"})
            partial = folder / f".{key}.partial"
            try:
                await anyio.to_thread.run_sync(extras._download, ref, partial, token, abandon_on_cancel=True)
                size = partial.stat().st_size
                ext = sniff(_head(partial))
                if size > limit or ext is None:
                    raise _bad("brand_ref", "wrong type or too large", f"That {kind} file is not a valid {kind}")
                hit = folder / f"{key}{ext}"
                os.replace(partial, hit)
            finally:
                partial.unlink(missing_ok=True)
        return hit
    if settings.user_id is not None:
        raise _bad("brand_ref", "must be a stored brand file", "Brand files must come from the Studio")
    from mcp_media.paths import resolve_source  # local development: any readable file in an allowed folder
    p = resolve_source(ref, settings)
    if p.stat().st_size > limit:
        raise _bad("brand_ref", "too large", f"That {kind} file is too large")
    if sniff(_head(p)) is None:
        raise _bad("brand_ref", "wrong type", f"That file is not a valid {kind}")
    return p
async def resolve(settings: Settings, registry: Any, spec: BrandSpec | None) -> Brand | None:
    if spec is None:
        return None
    b = Brand()
    if spec.caption:
        cap = spec.caption
        defaults = {k: v for k, v in cap.model_dump().items() if v is not None and k not in ("font_ref",)}
        if cap.font_ref:
            b.font_path = await fetch_file(settings, cap.font_ref, "font")
            defaults["font"] = font_family(b.font_path)
        b.caption_defaults = defaults
    if spec.logo:
        b.logo_path = await fetch_file(settings, spec.logo.ref, "logo")
        b.logo = spec.logo
    for attr, vid in (("intro", spec.intro_video_id), ("outro", spec.outro_video_id)):
        if vid:
            rec = registry.get(vid)  # raises NOT_FOUND for a video this workspace does not have
            info = rec["info"]
            if not info.get("has_video", True) or not info.get("width"):
                raise _bad(f"{attr}_video_id", "no picture", f"The {attr} has no picture")
            setattr(b, attr, rec)
    return b
def apply_caption(brand: Brand | None, explicit: CaptionStyle | None) -> CaptionStyle:
    """Brand defaults under the options the caller set on purpose: asking for a style in one render beats the kit for that render."""
    base = explicit or CaptionStyle()
    if brand is None or not brand.caption_defaults:
        return base
    merged = {**brand.caption_defaults, **{k: getattr(base, k) for k in base.model_fields_set}}
    return CaptionStyle(**merged)
# ---- ffmpeg pieces -------------------------------------------------------------------------------
def logo_xy(position: str, scale: float) -> tuple[str, str]:
    """Overlay position. Top corners clear the platform header, bottom corners sit above the caption and button area."""
    margin = round(48 * scale)
    top = round(140 * scale)
    bottom = round(420 * scale)
    x = str(margin) if position.endswith("left") else f"W-w-{margin}"
    y = str(top) if position.startswith("top") else f"H-h-{bottom}"
    return x, y
def add_logo(graph: str, logo_input: int, brand: Brand, target_width: int) -> str:
    """Appends the logo to a filter_complex whose last output is [v]. Returns the new graph, still ending in [v]."""
    assert brand.logo is not None
    scale = target_width / 1080
    w = max(16, round(target_width * brand.logo.width_pct / 100) // 2 * 2)
    x, y = logo_xy(brand.logo.position, scale)
    head, sep, tail = graph.rpartition("[v]")
    if sep == "" or tail:
        raise MediaError("INTERNAL_ERROR", "The video filter graph has no [v] output to put the logo on")
    return (
        f"{head}[vb];[{logo_input}:v]format=rgba,scale={w}:-2,colorchannelmixer=aa={brand.logo.opacity:.3f}[lg];"
        f"[vb][lg]overlay={x}:{y}:format=auto,setsar=1[v]"
    )
def with_fonts_dir(graph: str) -> str:
    return graph.replace("ass=filename=subs.ass", "ass=filename=subs.ass:fontsdir=fonts")
def concat_args(parts: list[tuple[Path, dict[str, Any] | None, bool]], width: int, height: int, fps: float) -> tuple[list[str], str]:
    """Inputs and filter graph that join intro, main and outro into one file. Each part is (path, registry record or None, has_audio)."""
    args: list[str] = []
    chains: list[str] = []
    labels = ""
    n_in = 0
    for i, (path, rec, has_audio) in enumerate(parts):
        limit = ["-t", f"{MAX_BRAND_CLIP_S:g}"] if rec is not None else []
        args += [*limit, "-i", str(path)]
        v_idx = n_in
        n_in += 1
        chains.append(f"[{v_idx}:v]fps={fps:g},scale={width}:{height}:force_original_aspect_ratio=increase:flags=lanczos,crop={width}:{height},setsar=1,format=yuv420p[v{i}]")
        if has_audio:
            chains.append(f"[{v_idx}:a]aresample=48000,aformat=channel_layouts=stereo[a{i}]")
        else:
            dur = min(MAX_BRAND_CLIP_S, float(rec["info"]["duration_s"])) if rec is not None else 1.0
            args += ["-f", "lavfi", "-t", f"{dur:.3f}", "-i", "anullsrc=r=48000:cl=stereo"]
            chains.append(f"[{n_in}:a]aresample=48000,aformat=channel_layouts=stereo[a{i}]")
            n_in += 1
        labels += f"[v{i}][a{i}]"
    return args, ";".join(chains) + f";{labels}concat=n={len(parts)}:v=1:a=1[v][a]"
def key_part(brand: Brand | None) -> dict[str, Any] | None:
    return brand.fingerprint() if brand else None
__all__ = ["Brand", "BrandSpec", "BrandCaption", "BrandLogo", "SAFE_FONTS", "apply_caption", "resolve", "canonical_hash"]
