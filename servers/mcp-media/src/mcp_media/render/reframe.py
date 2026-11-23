from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class Target:
    width: int
    height: int


DEFAULT = Target(1080, 1920)
X_PROFILE = Target(720, 1280)


def even(v: float) -> int:
    return max(2, int(v) // 2 * 2)


def crop_width(src_h: int) -> int:
    """Width of a 9:16 window that is as tall as the source."""
    return even(src_h * 9 / 16)


def can_pan(src_w: int, src_h: int) -> bool:
    return src_w > crop_width(src_h) + 2


def center_chain(t: Target) -> str:
    return f"crop='min(iw,ih*9/16)':'min(ih,iw*16/9)',scale={t.width}:{t.height}:flags=lanczos,setsar=1"


def face_chain(src_h: int, t: Target) -> str:
    cw = crop_width(src_h)
    return f"sendcmd=f=cmds.txt,crop=w={cw}:h={even(src_h)}:x=0:y=0,scale={t.width}:{t.height}:flags=lanczos,setsar=1"


def blur_graph(t: Target, subs: bool, final_fps: float | None) -> str:
    """Sharp video fitted inside the frame over a heavily blurred, enlarged copy of itself. The blur is computed on a small copy for speed."""
    tail = ",ass=filename=subs.ass" if subs else ""
    fps = f",fps={final_fps:g}" if final_fps else ""
    return (
        f"[0:v]split=2[bg][fg];"
        f"[bg]scale=270:480:force_original_aspect_ratio=increase,crop=270:480,gblur=sigma=8,scale={t.width}:{t.height},setsar=1[bgb];"
        f"[fg]scale={t.width}:{t.height}:force_original_aspect_ratio=decrease[fgs];"
        f"[bgb][fgs]overlay=(W-w)/2:(H-h)/2,setsar=1{fps}{tail}[v]"
    )


def simple_chain(chain: str, subs: bool, final_fps: float | None) -> str:
    out = chain
    if final_fps:
        out += f",fps={final_fps:g}"
    if subs:
        out += ",ass=filename=subs.ass"
    return out
