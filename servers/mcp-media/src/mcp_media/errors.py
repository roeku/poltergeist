from __future__ import annotations

from typing import Any


class MediaError(Exception):
    """A domain failure that becomes a Structured_Error result. The message is shown to the model, so keep it free of secrets."""

    def __init__(self, code: str, message: str, details: dict[str, Any] | None = None) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.details = details or {}
