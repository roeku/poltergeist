"""Disk caps per workspace: old files go, files a draft still needs stay, nothing outside the three areas is touched."""
from __future__ import annotations

import dataclasses
import json
import os
import sqlite3
import time
from pathlib import Path

import pytest
from mcp import Client

from mcp_media import housekeeping, http_app
from mcp_media.errors import MediaError

pytestmark = pytest.mark.anyio
DAY = 86400.0
MB = 1024 * 1024


def put(path: Path, size: int = 1000, age_s: float = 3600) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(b"x" * size)
    t = time.time() - age_s
    os.utime(path, (t, t))
    return path


def drafts_db(data: Path, rows: list[tuple[str, str, float]]) -> None:
    """rows: (clip_path, state, age in seconds since the draft last changed)"""
    con = sqlite3.connect(data / "social.db")
    con.execute("CREATE TABLE drafts (id TEXT PRIMARY KEY, clip_path TEXT NOT NULL, state TEXT NOT NULL, updated_at INTEGER NOT NULL)")
    for i, (clip, state, age) in enumerate(rows):
        con.execute("INSERT INTO drafts VALUES (?,?,?,?)", (f"d_{i}", clip, state, int((time.time() - age) * 1000)))
    con.commit()
    con.close()


def small(settings, **kw):
    return dataclasses.replace(settings, **kw)


def test_old_uploads_and_cache_are_removed_and_recent_or_busy_ones_stay(settings):
    up = settings.data_dir / "uploads"
    old, fresh, busy = put(up / "old.mp4", age_s=40 * DAY), put(up / "fresh.mp4", age_s=2 * DAY), put(up / "busy.mp4", age_s=60)
    cache_old, cache_new = put(settings.cache_dir / "transcripts" / "a.json", age_s=20 * DAY), put(settings.cache_dir / "transcripts" / "b.json", age_s=DAY)
    mine = put(settings.imports_dir / "mine.mov", age_s=400 * DAY)
    r = housekeeping.sweep(settings)
    assert not old.exists() and not cache_old.exists()
    assert fresh.exists() and busy.exists() and cache_new.exists()
    assert mine.exists(), "the owner's imports folder is never touched"
    assert {a["area"]: a["removed_files"] for a in r["areas"]} == {"clips": 0, "uploads": 1, "cache": 1}


def test_clips_a_draft_needs_are_kept_even_over_the_cap(settings):
    clips = settings.output_dir
    pending = put(clips / "clip_aaa.mp4", 600, age_s=5 * DAY)
    pending_srt = put(clips / "clip_aaa.srt", 100, age_s=5 * DAY)
    published_old = put(clips / "clip_bbb.mp4", 600, age_s=9 * DAY)
    published_new = put(clips / "clip_ccc.mp4", 600, age_s=3 * DAY)
    nobody = put(clips / "clip_ddd.mp4", 600, age_s=2 * DAY)
    drafts_db(settings.data_dir, [
        (str(pending), "PENDING_APPROVAL", 5 * DAY),
        (str(published_old), "PUBLISHED", 9 * DAY),
        (str(published_new), "PUBLISHED", 2 * DAY),
    ])
    tight = small(settings, clips_cap_bytes=900)
    housekeeping.sweep(tight)
    assert pending.exists() and pending_srt.exists(), "a draft waiting for approval keeps its clip and caption file"
    assert not published_old.exists() and not nobody.exists()
    assert published_new.exists(), "published less than 7 days ago: kept for now"
    approved = put(clips / "clip_eee.mp4", 5000, age_s=DAY)
    drafts_db_add(settings.data_dir, str(approved), "APPROVED")
    housekeeping.sweep(small(settings, clips_cap_bytes=10))
    assert approved.exists() and pending.exists() and published_new.exists(), "protected files stay however small the cap is"


def drafts_db_add(data: Path, clip: str, state: str) -> None:
    con = sqlite3.connect(data / "social.db")
    con.execute("INSERT INTO drafts VALUES (?,?,?,?)", (f"d_x{abs(hash(clip)) % 10000}", clip, state, int(time.time() * 1000)))
    con.commit()
    con.close()


def test_oldest_unneeded_files_go_first_until_the_cap_fits(settings):
    up = settings.data_dir / "uploads"
    a, b, c = put(up / "a.mp4", 400, age_s=3 * DAY), put(up / "b.mp4", 400, age_s=2 * DAY), put(up / "c.mp4", 400, age_s=1 * DAY)
    housekeeping.sweep(small(settings, uploads_cap_bytes=900))
    assert not a.exists() and b.exists() and c.exists()


def test_the_upload_a_protected_clip_was_cut_from_is_kept(settings):
    up = settings.data_dir / "uploads"
    source = put(up / "source.mp4", 400, age_s=60 * DAY)
    other = put(up / "other.mp4", 400, age_s=60 * DAY)
    clip = put(settings.output_dir / "clip_fff.mp4", 100, age_s=DAY)
    (settings.output_dir / "clip_fff.json").write_text(json.dumps({"video_id": "0123456789abcdef", "second_video_id": None}))
    videos = settings.cache_dir / "videos"
    videos.mkdir(parents=True, exist_ok=True)
    (videos / "0123456789abcdef.json").write_text(json.dumps({"path": str(source)}))
    drafts_db(settings.data_dir, [(str(clip), "PENDING_APPROVAL", DAY)])
    os.utime(settings.output_dir / "clip_fff.json", (time.time() - DAY, time.time() - DAY))
    housekeeping.sweep(settings)
    assert source.exists() and not other.exists()


def test_when_the_drafts_cannot_be_read_no_clip_is_removed(settings):
    clip = put(settings.output_dir / "clip_ggg.mp4", 600, age_s=30 * DAY)
    (settings.data_dir / "social.db").write_bytes(b"this is not a database")
    r = housekeeping.sweep(small(settings, clips_cap_bytes=1))
    assert clip.exists() and r["clips_note"]


def test_dry_run_removes_nothing_and_status_reports_usage(settings):
    old = put(settings.data_dir / "uploads" / "old.mp4", 2000, age_s=40 * DAY)
    put(settings.imports_dir / "mine.mov", 3000)
    st = housekeeping.status(settings)
    assert old.exists()
    up = next(a for a in st["areas"] if a["area"] == "uploads")
    assert (up["used_bytes"], up["would_remove_files"], up["would_remove_bytes"]) == (2000, 1, 2000)
    assert st["imports_bytes"] == 3000


def test_make_room_cleans_up_and_then_refuses_with_advice_when_only_protected_files_fill_the_cap(settings):
    clip = put(settings.output_dir / "clip_hhh.mp4", 5000, age_s=DAY)
    drafts_db(settings.data_dir, [(str(clip), "PENDING_APPROVAL", DAY)])
    stale = put(settings.output_dir / "clip_old.mp4", 5000, age_s=3 * DAY)
    tight = small(settings, clips_cap_bytes=6000)
    with pytest.raises(MediaError) as e:
        housekeeping.make_room(tight, "clips", 3000)
    assert e.value.code == "LIMIT_EXCEEDED" and "POLTERGEIST_CLIPS_CAP_GB" in e.value.message
    assert clip.exists() and not stale.exists(), "it freed what it could before refusing"
    housekeeping.make_room(small(settings, clips_cap_bytes=0), "clips", 10**12)  # 0 = no cap


def test_caps_and_ages_come_from_the_environment(tmp_path):
    from mcp_media.settings import Settings
    s = Settings.from_env({"POLTERGEIST_DATA_DIR": str(tmp_path), "POLTERGEIST_UPLOADS_CAP_GB": "1.5", "POLTERGEIST_CLIPS_CAP_GB": "0", "POLTERGEIST_CACHE_MAX_AGE_DAYS": "bad", "POLTERGEIST_KEEP_PUBLISHED_DAYS": "-3"})
    assert s.uploads_cap_bytes == int(1.5 * 1024**3) and s.clips_cap_bytes == 0
    assert s.cache_max_age_days == 14 and s.keep_published_days == 7 and s.uploads_max_age_days == 30


def test_sweep_all_visits_each_workspace_and_only_that_workspace(tmp_path):
    env = {"POLTERGEIST_DATA_DIR": str(tmp_path)}
    a, b = http_app.user_settings(env, "wsA"), http_app.user_settings(env, "wsB")
    put(a.data_dir / "uploads" / "old.mp4", 100, age_s=40 * DAY)
    keep = put(b.data_dir / "uploads" / "recent.mp4", 100, age_s=DAY)
    assert housekeeping.sweep_all(env, http_app.user_settings) == 1
    assert keep.exists() and not (a.data_dir / "uploads" / "old.mp4").exists()


async def test_storage_status_is_a_tool(server):
    async with Client(server) as c:
        names = {t.name for t in (await c.list_tools()).tools}
        assert "storage_status" in names
        r = await c.call_tool("storage_status", {})
        assert r.structured_content["type"] == "storage_status"
        assert {a["area"] for a in r.structured_content["areas"]} == {"clips", "uploads", "cache"}
