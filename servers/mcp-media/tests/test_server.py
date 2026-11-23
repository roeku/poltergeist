from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

import pytest
from mcp import Client

from mcp_media.errors import MediaError
from mcp_media.ffmpeg import Toolchain
from mcp_media.settings import Settings

from .conftest import needs_libass

pytestmark = pytest.mark.anyio


def sc(r):
    return r.structured_content


async def test_lists_media_health_with_an_output_schema(server):
    async with Client(server) as c:
        tools = (await c.list_tools()).tools
        health = next(t for t in tools if t.name == "media_health")
        assert health.output_schema


@needs_libass
async def test_media_health_reports_libass(server):
    async with Client(server) as c:
        r = await c.call_tool("media_health", {})
    assert not r.is_error
    assert sc(r)["type"] == "media_health"
    assert sc(r)["ffmpeg"]["libass"] is True
    assert sc(r)["ok"] is True
    assert str(Path.home()) not in json.dumps(sc(r))


async def test_unknown_arguments_are_rejected(server):
    async with Client(server) as c:
        r = await c.call_tool("media_health", {"surprise": 1})
    assert r.is_error
    assert sc(r)["error"]["code"] == "INVALID_INPUT"
    assert sc(r)["error"]["details"]["fields"][0]["field"] == "surprise"


async def test_validation_errors_become_structured_invalid_input(server):
    @server.tool()
    def needs_range(start: float, model: str = "tiny") -> dict:
        return {}

    server._allowed_args = None
    async with Client(server) as c:
        r = await c.call_tool("needs_range", {"start": "abc"})
    assert r.is_error
    e = sc(r)["error"]
    assert e["code"] == "INVALID_INPUT"
    assert e["details"]["fields"][0]["field"] == "start"
    assert "abc" not in json.dumps(sc(r))  # the user's value is not echoed back


async def test_domain_errors_keep_their_code_and_details(server):
    @server.tool()
    def fails() -> dict:
        raise MediaError("INVALID_RANGE", "bad range", {"end_s": 99})

    server._allowed_args = None
    async with Client(server) as c:
        r = await c.call_tool("fails", {})
    assert sc(r) == {"type": "error", "error": {"code": "INVALID_RANGE", "message": "bad range", "details": {"end_s": 99}}}


async def test_unexpected_exceptions_do_not_leak_and_the_server_survives(server, caplog):
    @server.tool()
    def crashes() -> dict:
        raise RuntimeError("secret sk-abcdefghijklmnop path /Users/someone")

    server._allowed_args = None
    async with Client(server) as c:
        r = await c.call_tool("crashes", {})
        assert sc(r)["error"]["code"] == "INTERNAL_ERROR"
        assert "secret" not in json.dumps(sc(r)) and "/Users" not in json.dumps(sc(r))
        again = await c.call_tool("media_health", {})
        assert not again.is_error
    assert "crashes" in caplog.text  # the traceback is logged to stderr


def test_missing_ffmpeg_is_dependency_missing(work: Path):
    s = Settings.from_env({"POLTERGEIST_DATA_DIR": str(work), "FFMPEG_BIN": "/nonexistent/ffmpeg"})
    tc = Toolchain(s)
    assert tc.ffmpeg is None
    with pytest.raises(MediaError) as e:
        tc.require_ffmpeg()
    assert e.value.code == "DEPENDENCY_MISSING" and e.value.details["missing"] == "ffmpeg"


def test_ffmpeg_without_libass_is_dependency_missing(work: Path):
    fake = work / "ffmpeg"
    fake.write_text(
        "#!/bin/sh\n"
        'case "$1" in\n'
        "  -version) echo 'ffmpeg version 9.9';;\n"
        "  -hide_banner) echo 'Filters:'; echo ' T.. crop             V->V       Crop'; echo ' ... scale            V->V       Scale';;\n"
        "esac\n"
    )
    fake.chmod(0o755)
    tc = Toolchain(Settings.from_env({"POLTERGEIST_DATA_DIR": str(work), "FFMPEG_BIN": str(fake)}))
    assert tc.ffmpeg == str(fake)
    assert tc.has_libass is False
    with pytest.raises(MediaError) as e:
        tc.require_libass()
    assert e.value.code == "DEPENDENCY_MISSING"
    assert "libass" in e.value.details["missing"] and "FFMPEG_BIN" in e.value.details["hint"]


@needs_libass
def test_discovery_finds_a_libass_build_without_configuration(work: Path):
    tc = Toolchain(Settings.from_env({"POLTERGEIST_DATA_DIR": str(work)}))
    assert tc.has_libass is True


# --- stdout purity over a real stdio process ---------------------------------------------------

def _raw(env: dict[str, str], messages: list[dict], settle_s: float = 0.3, deadline_s: float = 30.0) -> list[str]:
    """Drive the server with raw JSON-RPC. Keep stdin open until every request has an answer (EOF shuts it down).
    Waiting for answers instead of a fixed sleep keeps this reliable on a busy machine."""
    import threading
    import time

    p = subprocess.Popen([sys.executable, "-m", "mcp_media"], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True, env=env)
    assert p.stdin is not None and p.stdout is not None
    lines: list[str] = []
    reader = threading.Thread(target=lambda: lines.extend(iter(p.stdout.readline, "")), daemon=True)  # type: ignore[union-attr]
    reader.start()
    p.stdin.write("".join(json.dumps(m) + "\n" for m in messages))
    p.stdin.flush()
    wanted = {m["id"] for m in messages if "id" in m}

    def answered() -> set:
        got = set()
        for line in list(lines):
            try:
                got.add(json.loads(line).get("id"))
            except ValueError:
                pass
        return got

    end = time.monotonic() + deadline_s
    while time.monotonic() < end and not wanted <= answered():
        time.sleep(0.05)
    time.sleep(settle_s)  # anything written right after the last answer still counts
    p.stdin.close()
    p.wait(timeout=30)
    reader.join(timeout=5)
    return [line for line in lines if line.strip()]


def test_stdout_contains_only_json_rpc(work: Path):
    import os

    env = {**os.environ, "POLTERGEIST_DATA_DIR": str(work / "data"), "POLTERGEIST_ALLOWED_ROOTS": str(work / "videos")}
    msgs = [
        {"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": "2025-11-25", "capabilities": {}, "clientInfo": {"name": "t", "version": "0"}}},
        {"jsonrpc": "2.0", "method": "notifications/initialized"},
        {"jsonrpc": "2.0", "id": 2, "method": "tools/list"},
        {"jsonrpc": "2.0", "id": 3, "method": "tools/call", "params": {"name": "media_health", "arguments": {}}},
        {"jsonrpc": "2.0", "id": 4, "method": "tools/call", "params": {"name": "media_health", "arguments": {"bad": 1}}},
    ]
    lines = _raw(env, msgs)
    assert len(lines) >= 4  # initialize, tools/list, and both tool calls were answered
    for line in lines:
        assert json.loads(line)["jsonrpc"] == "2.0", line
