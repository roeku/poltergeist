from __future__ import annotations

import logging
import sys

# Logging must go to stderr before anything else is imported. stdout belongs to the MCP protocol.
logging.basicConfig(stream=sys.stderr, level=logging.INFO, format='{"t":"%(asctime)s","level":"%(levelname)s","msg":"%(message)s","logger":"%(name)s"}')

import json  # noqa: E402
from dataclasses import dataclass  # noqa: E402
from typing import Any  # noqa: E402

from mcp.server import MCPServer  # noqa: E402
from mcp.server.mcpserver.exceptions import ToolError, UnexpectedToolError  # noqa: E402
from mcp.types import CallToolResult, TextContent  # noqa: E402
from pydantic import ValidationError  # noqa: E402

from mcp_media import __version__  # noqa: E402
from mcp_media.cache import VideoRegistry  # noqa: E402
from mcp_media.errors import MediaError  # noqa: E402
from mcp_media.ffmpeg import Toolchain  # noqa: E402
from mcp_media.settings import Settings  # noqa: E402

log = logging.getLogger("mcp_media")


def error_result(code: str, message: str, details: dict[str, Any] | None = None) -> CallToolResult:
    body = {"type": "error", "error": {"code": code, "message": message, "details": details or {}}}
    return CallToolResult(content=[TextContent(type="text", text=json.dumps(body))], structured_content=body, is_error=True)


@dataclass
class Deps:
    settings: Settings
    toolchain: Toolchain
    registry: VideoRegistry
    # Optional TRIBE v2 runner. None means "not configured"; tests inject a stub.
    tribe_runner: Any = None


class MediaServer(MCPServer):
    """MCPServer that turns every failure into our Structured_Error shape and rejects unknown arguments."""

    _allowed_args: dict[str, set[str]] | None = None

    async def _arg_names(self, name: str) -> set[str] | None:
        if self._allowed_args is None:
            self._allowed_args = {t.name: set((t.input_schema or {}).get("properties", {})) for t in await self.list_tools()}
        return self._allowed_args.get(name)

    async def call_tool(self, name: str, arguments: dict[str, Any], context: Any = None) -> Any:
        known = await self._arg_names(name)
        if known is not None:
            extra = sorted(set(arguments or {}) - known)
            if extra:
                return error_result("INVALID_INPUT", "Invalid tool input", {"fields": [{"field": k, "reason": "unknown field", "type": "extra_forbidden"} for k in extra]})
        try:
            return await super().call_tool(name, arguments, context)
        except ToolError as e:
            cause = e.__cause__
            if isinstance(cause, ValidationError):
                fields = [
                    {"field": ".".join(map(str, x["loc"])), "reason": x["msg"], "type": x["type"]}
                    for x in cause.errors(include_url=False, include_input=False)
                ]
                return error_result("INVALID_INPUT", "Invalid tool input", {"fields": fields})
            if isinstance(cause, MediaError):
                return error_result(cause.code, cause.message, cause.details)
            if isinstance(e, UnexpectedToolError):
                log.error("tool %s crashed", name, exc_info=cause or e)
                return error_result("INTERNAL_ERROR", "Unexpected error")
            raise


def build_server(settings: Settings | None = None) -> MediaServer:
    from mcp_media.tools import register_tools

    settings = settings or Settings.from_env()
    deps = Deps(settings=settings, toolchain=Toolchain(settings), registry=VideoRegistry(settings))
    if settings.tribe_python:

        from mcp_media.signals import tribe_client

        deps.tribe_runner = lambda video, interval, n, opts, cb: tribe_client.run(settings, deps.toolchain, video, interval, n, opts, cb)
    server = MediaServer(name="mcp-media", version=__version__)
    register_tools(server, deps)
    return server


def _arg(name: str) -> str | None:
    prefix = f"--{name}="
    return next((a[len(prefix):] for a in sys.argv[1:] if a.startswith(prefix)), None)


def main() -> None:
    transport = _arg("transport") or "stdio"
    if transport == "stdio":
        server = build_server()
        log.info("mcp-media starting")
        server.run("stdio")
        return
    port = _arg("port")
    if transport != "http" or not port or not port.isdigit():
        sys.stderr.write("usage: mcp-media [--transport=stdio|http --port=N]\n")
        raise SystemExit(2)
    from mcp_media.http_app import serve_http

    log.info("mcp-media starting (transport=http)")
    serve_http(int(port), build_server)


if __name__ == "__main__":
    main()
