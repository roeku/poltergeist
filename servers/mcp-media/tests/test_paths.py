from __future__ import annotations

import os
from pathlib import Path

import pytest

from mcp_media.errors import MediaError
from mcp_media.paths import resolve_source, valid_cache_id, valid_video_id
from mcp_media.settings import Settings


def code(fn, *a):
    with pytest.raises(MediaError) as e:
        fn(*a)
    return e.value.code


def test_accepts_a_file_inside_the_root(settings: Settings, work: Path):
    f = work / "videos" / "a.mp4"
    f.write_bytes(b"x")
    assert resolve_source(str(f), settings) == f.resolve()


def test_rejects_null_byte_paths(settings: Settings):
    assert code(resolve_source, "/tmp/a\x00.mp4", settings) == "INVALID_INPUT"
    assert code(resolve_source, "a\x00.mp4", settings) == "INVALID_INPUT"


def test_relative_paths_are_found_under_the_allowed_folders(settings: Settings, work: Path):
    f = work / "videos" / "sub" / "a.mp4"
    f.parent.mkdir()
    f.write_bytes(b"x")
    assert resolve_source("sub/a.mp4", settings) == f.resolve()
    assert resolve_source("./sub/a.mp4", settings) == f.resolve()


def test_a_relative_path_that_is_not_there_says_where_it_looked(settings: Settings):
    with pytest.raises(MediaError) as e:
        resolve_source("nope/a.mp4", settings)
    assert e.value.code == "FILE_NOT_FOUND" and e.value.details["allowed_roots"]


def test_relative_paths_cannot_climb_out_and_do_not_reveal_what_is_outside(settings: Settings, work: Path):
    (work / "secret.mp4").write_bytes(b"x")
    outside = pytest.raises(MediaError, resolve_source, "../secret.mp4", settings).value
    missing = pytest.raises(MediaError, resolve_source, "../missing.mp4", settings).value
    assert outside.code == "FILE_NOT_FOUND" and (outside.code, outside.message) == (missing.code, missing.message)


def test_a_relative_symlink_to_outside_is_not_followed(settings: Settings, work: Path):
    (work / "secret.mp4").write_bytes(b"x")
    (work / "videos" / "link.mp4").symlink_to(work / "secret.mp4")
    assert code(resolve_source, "link.mp4", settings) == "FILE_NOT_FOUND"


def test_a_folder_is_explained_and_its_videos_are_listed(settings: Settings, work: Path):
    d = work / "videos" / "clips"
    d.mkdir()
    for n in ("b.mp4", "a.mov", "notes.txt"):
        (d / n).write_bytes(b"x")
    for raw in (str(d), "clips"):
        with pytest.raises(MediaError) as e:
            resolve_source(raw, settings)
        assert e.value.code == "FILE_NOT_FOUND" and "folder" in e.value.message
        assert e.value.details["video_files"] == ["a.mov", "b.mp4"]  # names only, sorted, no other files
        assert str(Path.home()) not in str(e.value.details)


def test_a_folder_outside_the_allowed_roots_is_not_listed(settings: Settings, work: Path):
    (work / "private").mkdir()
    (work / "private" / "x.mp4").write_bytes(b"x")
    e = pytest.raises(MediaError, resolve_source, str(work / "private"), settings).value
    assert e.code == "INVALID_INPUT" and "video_files" not in e.details


def test_rejects_dot_dot_escape(settings: Settings, work: Path):
    (work / "secret.mp4").write_bytes(b"x")
    assert code(resolve_source, str(work / "videos" / ".." / "secret.mp4"), settings) == "INVALID_INPUT"


def test_rejects_symlink_pointing_outside(settings: Settings, work: Path):
    (work / "secret.mp4").write_bytes(b"x")
    link = work / "videos" / "link.mp4"
    link.symlink_to(work / "secret.mp4")
    assert code(resolve_source, str(link), settings) == "INVALID_INPUT"


def test_rejects_sibling_directory_with_same_prefix(settings: Settings, work: Path):
    evil = work / "videos-evil"
    evil.mkdir()
    (evil / "a.mp4").write_bytes(b"x")
    assert code(resolve_source, str(evil / "a.mp4"), settings) == "INVALID_INPUT"


def test_outside_error_does_not_reveal_whether_the_file_exists(settings: Settings, work: Path):
    (work / "exists.mp4").write_bytes(b"x")
    a = pytest.raises(MediaError, resolve_source, str(work / "exists.mp4"), settings).value
    b = pytest.raises(MediaError, resolve_source, str(work / "missing.mp4"), settings).value
    assert (a.code, a.message) == (b.code, b.message)


def test_missing_inside_root_is_file_not_found_and_directory_is_rejected(settings: Settings, work: Path):
    assert code(resolve_source, str(work / "videos" / "nope.mp4"), settings) == "FILE_NOT_FOUND"
    (work / "videos" / "dir").mkdir()
    assert code(resolve_source, str(work / "videos" / "dir"), settings) == "FILE_NOT_FOUND"


@pytest.mark.skipif(os.geteuid() == 0, reason="root can read anything")
def test_unreadable_file_is_file_not_found(settings: Settings, work: Path):
    f = work / "videos" / "locked.mp4"
    f.write_bytes(b"x")
    f.chmod(0)
    try:
        assert code(resolve_source, str(f), settings) == "FILE_NOT_FOUND"
    finally:
        f.chmod(0o600)


def test_error_hides_the_home_directory(settings: Settings):
    e = pytest.raises(MediaError, resolve_source, "/nonexistent/x.mp4", settings).value
    assert str(Path.home()) not in str(e.details)


def test_id_validation_blocks_traversal():
    assert valid_cache_id("tr_0123456789abcdef", "tr")
    for bad in ["tr_../../etc/passwd", "tr_0123", "xx_0123456789abcdef", "tr_0123456789ABCDEF", ""]:
        assert code(valid_cache_id, bad, "tr") == "INVALID_INPUT"
    assert valid_video_id("0123456789abcdef")
    assert code(valid_video_id, "../x") == "INVALID_INPUT"
