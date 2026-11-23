from __future__ import annotations

from pathlib import Path


def redact(text: str) -> str:
    """Replace the home directory with ~ so paths in errors do not reveal the user name."""
    home = str(Path.home())
    return text.replace(home, "~") if home and home != "/" else text


def display_path(p: Path | str) -> str:
    return redact(str(p))
