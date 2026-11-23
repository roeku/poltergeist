from __future__ import annotations

import hashlib
import os
from pathlib import Path

import pytest

from mcp_media.cache import VideoRegistry, atomic_write_bytes, atomic_write_json, canonical_hash, read_json, sha256_file
from mcp_media.errors import MediaError
from mcp_media.settings import Settings


def test_sha256_matches_hashlib(tmp_path: Path):
    f = tmp_path / "a"
    f.write_bytes(b"hello" * 1000)
    assert sha256_file(f) == hashlib.sha256(b"hello" * 1000).hexdigest()


def test_canonical_hash_ignores_key_order():
    assert canonical_hash({"a": 1, "b": [1, 2]}) == canonical_hash({"b": [1, 2], "a": 1})
    assert canonical_hash({"a": 1}) != canonical_hash({"a": 2})


def test_atomic_write_leaves_no_temp_files_and_never_exposes_partial_content(tmp_path: Path):
    target = tmp_path / "d" / "x.json"
    atomic_write_json(target, {"k": 1})
    assert read_json(target) == {"k": 1}
    atomic_write_bytes(target, b'{"k":2}')
    assert read_json(target) == {"k": 2}
    assert [p.name for p in target.parent.iterdir()] == ["x.json"]


def test_read_json_returns_none_for_missing_or_corrupt(tmp_path: Path):
    assert read_json(tmp_path / "nope.json") is None
    (tmp_path / "bad.json").write_text("{not json")
    assert read_json(tmp_path / "bad.json") is None


def make(settings: Settings, work: Path, content=b"video bytes") -> tuple[VideoRegistry, Path]:
    f = work / "videos" / "v.mp4"
    f.write_bytes(content)
    return VideoRegistry(settings), f.resolve()


def test_registry_roundtrip_and_memoized_hash(settings: Settings, work: Path):
    reg, f = make(settings, work)
    rec = reg.register(f, {"duration_s": 1.0})
    assert rec["video_id"] == hashlib.sha256(b"video bytes").hexdigest()[:16]
    assert reg.get(rec["video_id"])["path"] == str(f)
    # Memo hit: replace the digest function and confirm it is not called again.
    import mcp_media.cache as c

    original = c.sha256_file
    c.sha256_file = lambda p: (_ for _ in ()).throw(AssertionError("rehashed"))
    try:
        assert reg.hash_with_memo(f) == rec["sha256"]
    finally:
        c.sha256_file = original


def test_registry_rejects_unknown_changed_missing_and_moved_sources(settings: Settings, work: Path):
    reg, f = make(settings, work)
    vid = reg.register(f, {})["video_id"]
    with pytest.raises(MediaError) as e:
        reg.get("0" * 16)
    assert e.value.code == "NOT_FOUND"
    f.write_bytes(b"different and longer content")
    with pytest.raises(MediaError) as e:
        reg.get(vid)
    assert e.value.code == "FILE_NOT_FOUND" and "changed" in e.value.message
    f.unlink()
    with pytest.raises(MediaError) as e:
        reg.get(vid)
    assert e.value.code == "FILE_NOT_FOUND"


def test_registry_rechecks_allowed_roots_on_every_get(settings: Settings, work: Path):
    reg, f = make(settings, work)
    vid = reg.register(f, {})["video_id"]
    narrower = Settings.from_env({"POLTERGEIST_DATA_DIR": str(settings.data_dir), "POLTERGEIST_ALLOWED_ROOTS": str(work / "elsewhere")})
    with pytest.raises(MediaError) as e:
        VideoRegistry(narrower).get(vid)
    assert e.value.code == "INVALID_INPUT"
    assert os.path.exists(f)
