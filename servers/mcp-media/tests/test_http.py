"""Hosted mode: Streamable HTTP front, per-user isolation, and the upload, peaks and frame tools."""

from __future__ import annotations

import os
import random
import secrets
import shutil
import subprocess
import sys
import time
from pathlib import Path

import httpx2
import pytest
from mcp import Client
from mcp.client.streamable_http import streamable_http_client

from mcp_media import extras
from mcp_media.errors import MediaError
from mcp_media.http_app import user_settings

from .conftest import FFMPEG_FULL, SAMPLE, needs_ffmpeg

BLOB_HOST = "store.private.blob.vercel-storage.com"
TOKEN = secrets.token_hex(32)
STUDIO_TOKEN = secrets.token_hex(32)
INIT = b'{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"t","version":"0"}}}'


@pytest.fixture(scope="module")
def hosted(tmp_path_factory: pytest.TempPathFactory):
    data = tmp_path_factory.mktemp("hosted")
    port = random.randint(30000, 45000)
    env = {
        **os.environ,
        "POLTERGEIST_DATA_DIR": str(data),
        "POLTERGEIST_AGENT_TOKEN": TOKEN,
        "POLTERGEIST_STUDIO_TOKEN": STUDIO_TOKEN,
        "POLTERGEIST_BLOB_HOST": BLOB_HOST,
        "POLTERGEIST_FIXTURES_DIR": str(SAMPLE.parent),
        "POLTERGEIST_ALLOWED_HOSTS": "media.example.ts.net",
    }
    if os.path.exists(FFMPEG_FULL):
        env["FFMPEG_BIN"] = FFMPEG_FULL
    proc = subprocess.Popen([sys.executable, "-m", "mcp_media.server", "--transport=http", f"--port={port}"], env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    base = f"http://127.0.0.1:{port}"
    for _ in range(100):
        try:
            if httpx2.get(f"{base}/healthz", timeout=1).status_code == 200:
                break
        except httpx2.HTTPError:
            time.sleep(0.1)
    else:
        proc.kill()
        pytest.fail("mcp-media did not start in HTTP mode")
    yield {"base": base, "data": data}
    proc.terminate()
    proc.wait(timeout=10)


def _post(base: str, **headers: str) -> int:
    h = {"content-type": "application/json", "accept": "application/json, text/event-stream", **headers}
    return httpx2.post(f"{base}/mcp", content=INIT, headers=h, timeout=10).status_code


def test_rejects_bad_requests(hosted):
    base = hosted["base"]
    ok = {"authorization": f"Bearer {TOKEN}", "x-poltergeist-user": "alice"}
    assert _post(base, **ok) == 200
    assert _post(base, **{"x-poltergeist-user": "alice"}) == 401
    assert _post(base, **{**ok, "authorization": "Bearer wrong"}) == 401
    assert _post(base, authorization=f"Bearer {TOKEN}") == 401
    assert _post(base, **{**ok, "x-poltergeist-user": "../alice"}) == 401
    assert _post(base, **{**ok, "origin": "https://evil.example"}) == 403
    assert _post(base, **{**ok, "host": "evil.example"}) == 403
    assert _post(base, **{**ok, "host": "media.example.ts.net:8443"}) == 200
    assert httpx2.get(f"{base}/other", timeout=5).status_code == 404


async def _call(base: str, user: str, tool: str, args: dict):
    async with httpx2.AsyncClient(headers={"authorization": f"Bearer {TOKEN}", "x-poltergeist-user": user}, timeout=httpx2.Timeout(30.0, read=300.0)) as http:
        async with Client(streamable_http_client(f"{base}/mcp", http_client=http)) as c:
            if tool == "__list__":
                return [t.name for t in (await c.list_tools()).tools]
            r = await c.call_tool(tool, args)
            return r.structured_content, bool(r.is_error)


@pytest.mark.anyio
async def test_lists_new_tools(hosted):
    names = await _call(hosted["base"], "alice", "__list__", {})
    assert {"ingest_upload", "get_waveform_peaks", "extract_frame", "inspect_video"} <= set(names)


@needs_ffmpeg
@pytest.mark.anyio
async def test_users_are_isolated(hosted):
    base, data = hosted["base"], hosted["data"]
    info, err = await _call(base, "alice", "inspect_video", {"path": str(SAMPLE)})
    assert not err and info["type"] == "video_info"
    vid = info["video_id"]
    assert (data / "workspaces" / "alice" / "cache" / "videos" / f"{vid}.json").exists()

    # Bob cannot use Alice's video id, even though the file is the same fixture.
    out, err = await _call(base, "bob", "get_waveform_peaks", {"video_id": vid})
    assert err and out["error"]["code"] == "NOT_FOUND"

    # Bob cannot read a file from Alice's upload folder.
    secret = data / "workspaces" / "alice" / "uploads" / "mine.mp4"
    shutil.copy(SAMPLE, secret)
    out, err = await _call(base, "bob", "inspect_video", {"path": str(secret)})
    assert err and out["error"]["code"] == "INVALID_INPUT"

    peaks, err = await _call(base, "alice", "get_waveform_peaks", {"video_id": vid, "samples": 500})
    assert not err and peaks["samples"] == 500 and len(peaks["peaks"]) == 500
    assert all(0.0 <= p <= 1.0 for p in peaks["peaks"]) and max(peaks["peaks"]) > 0.01

    frame, err = await _call(base, "alice", "extract_frame", {"video_id": vid, "t_s": 1.0, "width": 320})
    assert not err and frame["path"].startswith("frames/") and frame["width"] == 320
    assert (data / "workspaces" / "alice" / "clips" / frame["path"]).stat().st_size > 1000

    out, err = await _call(base, "alice", "extract_frame", {"video_id": vid, "t_s": 99999})
    assert err and out["error"]["code"] == "INVALID_INPUT"


def _settings(tmp_path: Path, user: str = "alice"):
    return user_settings({"POLTERGEIST_DATA_DIR": str(tmp_path), "POLTERGEIST_BLOB_HOST": BLOB_HOST, "POLTERGEIST_FIXTURES_DIR": str(SAMPLE.parent)}, user)


@pytest.mark.parametrize(
    "url",
    [
        f"http://{BLOB_HOST}/uploads/alice/a.mp4",
        "https://evil.example/uploads/alice/a.mp4",
        f"https://{BLOB_HOST}.evil.example/uploads/alice/a.mp4",
        f"https://{BLOB_HOST}/uploads/bob/a.mp4",
        f"https://{BLOB_HOST}/uploads/alice/../bob/a.mp4",
        f"https://{BLOB_HOST}/uploads/alice/%2e%2e/bob/a.mp4",
        f"https://{BLOB_HOST}/uploads/alice/a.mp4?x=1",
        f"https://user:pw@{BLOB_HOST}/uploads/alice/a.mp4",
        f"https://{BLOB_HOST}:8443/uploads/alice/a.mp4",
        f"https://{BLOB_HOST}/other/alice/a.mp4",
    ],
)
def test_upload_url_rejected(tmp_path, url):
    with pytest.raises(MediaError) as e:
        extras.check_upload_url(_settings(tmp_path), url)
    assert e.value.code == "INVALID_INPUT"


def test_upload_url_accepted_and_name_sanitized(tmp_path):
    url, name = extras.check_upload_url(_settings(tmp_path), f"https://{BLOB_HOST}/uploads/alice/My%20Talk%20(final)-AbC123.mp4")
    assert name == "My_Talk_final_-AbC123.mp4"


def test_uploads_disabled_without_blob_host(tmp_path):
    s = user_settings({"POLTERGEIST_DATA_DIR": str(tmp_path)}, "alice")
    with pytest.raises(MediaError) as e:
        extras.check_upload_url(s, f"https://{BLOB_HOST}/uploads/alice/a.mp4")
    assert e.value.code == "DEPENDENCY_MISSING"


@needs_ffmpeg
@pytest.mark.anyio
async def test_ingest_upload_downloads_and_inspects(tmp_path, monkeypatch):
    from mcp_media.cache import VideoRegistry
    from mcp_media.ffmpeg import Toolchain

    s = _settings(tmp_path)
    if os.path.exists(FFMPEG_FULL):
        s = s.__class__(**{**s.__dict__, "ffmpeg_bin": FFMPEG_FULL})

    def fake_download(url: str, dest: Path, token: str | None) -> int:
        shutil.copy(SAMPLE, dest)
        return dest.stat().st_size

    monkeypatch.setattr(extras, "_download", fake_download)
    # The store is private: without its token the server says so instead of trying a download that gets a 403.
    monkeypatch.delenv("BLOB_READ_WRITE_TOKEN", raising=False)
    with pytest.raises(MediaError) as missing:
        await extras.ingest_upload(s, Toolchain(s), VideoRegistry(s), f"https://{BLOB_HOST}/uploads/alice/talk.mp4")
    assert missing.value.code == "DEPENDENCY_MISSING"
    monkeypatch.setenv("BLOB_READ_WRITE_TOKEN", "vercel_blob_rw_test_token")
    info = await extras.ingest_upload(s, Toolchain(s), VideoRegistry(s), f"https://{BLOB_HOST}/uploads/alice/talk.mp4")
    assert info.type == "video_info"
    assert (s.data_dir / "uploads" / "talk.mp4").exists()
    assert not list((s.data_dir / "uploads").glob(".*.partial"))

    def bad_download(url: str, dest: Path, token: str | None) -> int:
        dest.write_bytes(b"not a video")
        return 11

    monkeypatch.setattr(extras, "_download", bad_download)
    with pytest.raises(MediaError):
        await extras.ingest_upload(s, Toolchain(s), VideoRegistry(s), f"https://{BLOB_HOST}/uploads/alice/junk.mp4")
    assert not (s.data_dir / "uploads" / "junk.mp4").exists()


def test_a_folder_from_before_workspaces_moves_once(tmp_path):
    old = tmp_path / "users" / "dave" / "uploads"
    old.mkdir(parents=True)
    (old / "a.mp4").write_bytes(b"x")
    s = user_settings({"POLTERGEIST_DATA_DIR": str(tmp_path)}, "dave")
    assert s.data_dir == (tmp_path / "workspaces" / "dave").resolve()
    assert (tmp_path / "workspaces" / "dave" / "uploads" / "a.mp4").read_bytes() == b"x"
    assert not (tmp_path / "users" / "dave").exists()


def test_user_settings_are_scoped(tmp_path):
    s = _settings(tmp_path, "carol")
    assert s.data_dir == (tmp_path / "workspaces" / "carol").resolve()
    assert s.output_dir == s.data_dir / "clips"
    assert s.models_dir == (tmp_path / "cache").resolve()
    assert s.allowed_roots[0] == s.data_dir / "uploads"
    with pytest.raises(ValueError):
        user_settings({"POLTERGEIST_DATA_DIR": str(tmp_path)}, "../x")


def _get(base: str, path: str, token: str, user: str, **extra: str):
    return httpx2.get(f"{base}{path}", headers={"authorization": f"Bearer {token}", "x-poltergeist-user": user, **extra}, timeout=10)


def test_files_are_per_user_and_studio_only(hosted):
    base, data = hosted["base"], hosted["data"]
    clips = data / "workspaces" / "alice" / "clips"
    clips.mkdir(parents=True, exist_ok=True)
    shutil.copy(SAMPLE, clips / "c1.mp4")
    (clips / "c1.srt").write_text("1\n00:00:00,000 --> 00:00:01,000\nhi\n")
    (clips / "notes.txt").write_text("nope")

    ok = _get(base, "/files/c1.mp4", STUDIO_TOKEN, "alice")
    assert ok.status_code == 200 and ok.headers["content-type"] == "video/mp4"
    assert ok.headers["x-content-type-options"] == "nosniff"
    part = _get(base, "/files/c1.mp4", STUDIO_TOKEN, "alice", range="bytes=0-99")
    assert part.status_code == 206 and len(part.content) == 100 and part.headers["content-range"].startswith("bytes 0-99/")
    assert _get(base, "/files/c1.srt", STUDIO_TOKEN, "alice").status_code == 200

    assert _get(base, "/files/c1.mp4", TOKEN, "alice").status_code == 401  # the agent token does not open files
    assert _get(base, "/files/c1.mp4", STUDIO_TOKEN, "bob").status_code == 404  # another user's clip
    assert _get(base, "/files/notes.txt", STUDIO_TOKEN, "alice").status_code == 404  # only clip, caption and frame types
    # "./" and plain "../" are normalized by the client before sending; the encoded form reaches the server raw.
    for bad in ("/files/../alice/clips/c1.mp4", "/files/%2e%2e/c1.mp4", "/files/a/%2e%2e/%2e%2e/secret.mp4", "/files/"):
        assert _get(base, bad, STUDIO_TOKEN, "alice").status_code == 404, bad
    outside = data / "workspaces" / "alice" / "secret.mp4"
    shutil.copy(SAMPLE, outside)
    (clips / "link.mp4").symlink_to(outside)
    assert _get(base, "/files/link.mp4", STUDIO_TOKEN, "alice").status_code == 404  # a symlink out of the folder


def test_download_that_stops_early_is_reported(tmp_path):
    """A connection that closes before Content-Length bytes arrived is a failed download, not a broken video."""
    import socket
    import threading

    srv = socket.socket()
    srv.bind(("127.0.0.1", 0))
    srv.listen(1)
    port = srv.getsockname()[1]

    def serve() -> None:
        conn, _ = srv.accept()
        conn.recv(65536)
        conn.sendall(b"HTTP/1.1 200 OK\r\nContent-Type: video/quicktime\r\nContent-Length: 1000\r\n\r\n" + b"x" * 100)
        conn.close()
        srv.close()

    threading.Thread(target=serve, daemon=True).start()
    with pytest.raises(MediaError) as e:
        extras._download(f"http://127.0.0.1:{port}/uploads/u/a.mov", tmp_path / "a.mov", "tok")
    assert e.value.code == "FILE_NOT_FOUND"
    assert e.value.details["reason"] == "short_download"
def _range_server(payload: bytes, cut_first_at: int | None, honour_range: bool):
    import threading
    from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
    calls: list[str | None] = []
    class H(BaseHTTPRequestHandler):
        def log_message(self, *a): ...
        def do_GET(self):  # noqa: N802
            rng = self.headers.get("Range")
            calls.append(rng)
            start = int(rng.split("=")[1].rstrip("-")) if rng and honour_range else 0
            body = payload[start:]
            self.send_response(206 if rng and honour_range else 200)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            if len(calls) == 1 and cut_first_at is not None:
                self.wfile.write(body[:cut_first_at])
                self.wfile.flush()
                self.connection.close()
                return
            self.wfile.write(body)
    srv = ThreadingHTTPServer(("127.0.0.1", 0), H)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv, calls
def test_download_resumes_with_range(tmp_path):
    payload = bytes(range(256)) * 400
    srv, calls = _range_server(payload, 5000, True)
    try:
        n = extras._download(f"http://127.0.0.1:{srv.server_address[1]}/uploads/u/a.mov", tmp_path / "a.mov", "tok")
    finally:
        srv.shutdown()
    assert n == len(payload) and (tmp_path / "a.mov").read_bytes() == payload
    assert calls[0] is None and calls[1] == "bytes=5000-"
def test_download_restarts_when_the_store_ignores_range(tmp_path):
    payload = b"abcdefgh" * 2000
    srv, calls = _range_server(payload, 3000, False)
    try:
        n = extras._download(f"http://127.0.0.1:{srv.server_address[1]}/uploads/u/a.mov", tmp_path / "a.mov", "tok")
    finally:
        srv.shutdown()
    assert n == len(payload) and (tmp_path / "a.mov").read_bytes() == payload
def test_moov_error_tells_what_to_do(tmp_path):
    """A recording cut off before its index was written gets advice, not an ffprobe dump."""
    import subprocess

    from mcp_media.ffmpeg import Toolchain, probe
    from mcp_media.settings import Settings
    tc = Toolchain(Settings.from_env())
    whole = tmp_path / "whole.mov"
    subprocess.run([tc.require_ffmpeg(), "-nostdin", "-v", "error", "-i", str(SAMPLE), "-c", "copy", "-f", "mov", str(whole)], check=True)
    cut = tmp_path / "cut.mov"
    cut.write_bytes(whole.read_bytes()[: whole.stat().st_size * 6 // 10])
    with pytest.raises(MediaError) as e:
        probe(tc, cut)
    assert e.value.details["reason"] == "moov_atom_missing"
    assert "plays to the end" in e.value.message
