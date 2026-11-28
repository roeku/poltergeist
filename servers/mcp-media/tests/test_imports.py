"""The imports folder: the owner's files come in; nothing outside the folder does."""
from __future__ import annotations

import dataclasses
import os
import time
from pathlib import Path

import pytest
from mcp import Client

from mcp_media import http_app, imports

from .conftest import make_media, needs_ffmpeg

pytestmark = [pytest.mark.anyio, needs_ffmpeg]
def sc(r):
    return r.structured_content
def old(path: Path, age_s: float = 600) -> Path:
    t = time.time() - age_s
    os.utime(path, (t, t))
    return path
@pytest.fixture
def folder(settings) -> Path:
    settings.imports_dir.mkdir(parents=True, exist_ok=True)
    return settings.imports_dir
async def test_a_dropped_file_is_listed_and_imported(settings, server, folder):
    old(make_media(folder / "episode 12.mp4", seconds=2))
    (folder / "sub").mkdir()
    old(make_media(folder / "sub" / "clip.mov", seconds=2))
    (folder / "notes.txt").write_text("not a video")
    (folder / ".hidden.mp4").write_bytes(b"x")
    (folder / "big.mp4.part").write_bytes(b"x")
    async with Client(server) as c:
        listing = sc(await c.call_tool("list_imports", {}))
        assert listing["type"] == "import_list"
        assert sorted(f["name"] for f in listing["files"]) == ["episode 12.mp4", "sub/clip.mov"]
        assert {f["status"] for f in listing["files"]} == {"ready"}
        r = await c.call_tool("import_file", {"name": "episode 12.mp4"})
        assert not r.is_error, sc(r)
        info = sc(r)
        assert info["type"] == "video_info" and info["filename"] == "episode 12.mp4" and info["has_video"]
        again = sc(await c.call_tool("inspect_video", {"path": str(folder / "episode 12.mp4")}))  # the folder is a normal source root
        assert again["video_id"] == info["video_id"]
async def test_a_file_still_being_copied_is_not_imported(settings, server, folder):
    make_media(folder / "fresh.mp4", seconds=2)  # modified just now
    async with Client(server) as c:
        listing = sc(await c.call_tool("list_imports", {}))
        assert listing["files"][0]["status"] == "still_copying"
        r = await c.call_tool("import_file", {"name": "fresh.mp4"})
    assert r.is_error and sc(r)["error"]["details"]["reason"] == "still_copying"
async def test_links_and_paths_cannot_leave_the_folder(settings, server, folder, work):
    secret = old(make_media(work / "videos" / "secret.mp4", seconds=2))
    (folder / "link.mp4").symlink_to(secret)
    outside_dir = work / "videos" / "dir"
    outside_dir.mkdir()
    old(make_media(outside_dir / "inner.mp4", seconds=2))
    (folder / "dirlink").symlink_to(outside_dir, target_is_directory=True)
    async with Client(server) as c:
        listing = sc(await c.call_tool("list_imports", {}))
        assert listing["files"] == [] and listing["skipped_links"] == 1
        for name in ("link.mp4", "dirlink/inner.mp4", "../videos/secret.mp4", "/etc/passwd", "~/x.mp4", "a\\..\\b.mp4", "sub/../../x.mp4"):
            r = await c.call_tool("import_file", {"name": name})
            assert r.is_error, name
            assert sc(r)["error"]["code"] in {"INVALID_INPUT", "FILE_NOT_FOUND"}, (name, sc(r))
            assert str(secret) not in str(sc(r))
async def test_size_limit_and_unknown_names(settings, folder):
    small = dataclasses.replace(settings, import_max_bytes=1000)
    old(make_media(folder / "huge.mp4", seconds=2))
    listing = imports.list_imports(small)
    assert listing["files"][0]["status"] == "too_large"
    from mcp_media.cache import VideoRegistry
    from mcp_media.errors import MediaError
    from mcp_media.ffmpeg import Toolchain
    with pytest.raises(MediaError) as e:
        imports.import_file(small, Toolchain(small), VideoRegistry(small), "huge.mp4")
    assert e.value.code == "LIMIT_EXCEEDED"
    with pytest.raises(MediaError) as e2:
        imports.import_file(settings, Toolchain(settings), VideoRegistry(settings), "nothing.mp4")
    assert e2.value.code == "FILE_NOT_FOUND" and e2.value.details["available"] == ["huge.mp4"]
def test_each_workspace_has_its_own_imports_folder(tmp_path):
    env = {"POLTERGEIST_DATA_DIR": str(tmp_path)}
    a, b = http_app.user_settings(env, "wsA"), http_app.user_settings(env, "wsB")
    assert a.imports_dir == tmp_path.resolve() / "workspaces" / "wsA" / "imports" and a.imports_dir.is_dir()
    assert b.imports_dir != a.imports_dir and a.imports_dir in a.allowed_roots and a.imports_dir not in b.allowed_roots
    (a.imports_dir / "x.mp4").write_bytes(b"x")
    assert imports.list_imports(b)["files"] == []
async def test_the_import_tools_are_in_the_listing(server):
    async with Client(server) as c:
        names = {t.name for t in (await c.list_tools()).tools}
    assert {"list_imports", "import_file"} <= names
