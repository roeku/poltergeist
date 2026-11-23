from __future__ import annotations

import json
import os
import sys
import textwrap
from pathlib import Path

import anyio
import pytest
from mcp import Client

from mcp_media.server import build_server
from mcp_media.settings import Settings

from .conftest import FFMPEG_FULL, SAMPLE, needs_libass

pytestmark = [pytest.mark.anyio, needs_libass]

STUB = textwrap.dedent('''
    """Stand-in for tools/tribe-worker. Speaks the same protocol; fakes the model."""
    import argparse, json, os, subprocess, sys, time
    from pathlib import Path
    import numpy as np

    mode = os.environ.get("STUB_MODE", "ok")
    log = os.environ.get("STUB_LOG")

    def emit(o): print(json.dumps(o), flush=True)

    cmd = sys.argv[1]
    if cmd == "check":
        info = {"tribe_installed": True, "version": "stub-1", "cuda": True, "hf_token": True, "uv": True}
        info.update(json.loads(os.environ.get("STUB_INFO", "{}")))
        emit(info); sys.exit(0)

    p = argparse.ArgumentParser()
    p.add_argument("cmd"); p.add_argument("--video"); p.add_argument("--out"); p.add_argument("--ffmpeg")
    p.add_argument("--chunk-seconds"); p.add_argument("--overlap-seconds")
    a = p.parse_args()
    if log:
        with open(log, "a") as f: f.write(Path(a.video).name + "\\n")
    out = Path(a.out); out.mkdir(parents=True, exist_ok=True)
    (out / "chunk_0000.mp4").write_bytes(b"junk")
    if mode == "gated":
        emit({"type": "error", "reason": "tribe_gated_model_access", "message": "401 gated repo meta-llama at " + os.path.expanduser("~") + "/.cache/hf"}); sys.exit(3)
    if mode == "crash":
        print("some library printed this", flush=True); sys.stderr.write("Traceback: segfault in " + os.path.expanduser("~") + "/x\\n"); sys.exit(1)
    if mode == "slow":
        child = subprocess.Popen(["sleep", "60"])
        Path(os.environ["STUB_PIDS"]).write_text(f"{os.getpid()} {child.pid}")
        time.sleep(60)
    if mode == "noisy":
        print("garbage line", flush=True); print("[1,2,3]", flush=True); print("{not json", flush=True)
    emit({"type": "progress", "chunk": 0, "of": 2}); emit({"type": "progress", "chunk": 1, "of": 2})
    calibration = "calibration" in Path(a.video).name
    dur = 20 if calibration else int(os.environ.get("STUB_DURATION", "20"))
    stim_onset = 10 if calibration else int(os.environ.get("STUB_ONSET", "6"))
    response_lag = int(os.environ.get("STUB_RESPONSE_LAG", "5"))
    rng = np.random.default_rng(1)
    preds = rng.normal(0, 0.3, (dur + response_lag + 5, 60)).astype(np.float16)
    pattern = rng.normal(0, 1, 60)
    preds[stim_onset + response_lag:] += (3 * pattern).astype(np.float16)
    np.save(out / "preds.npy", preds)
    (out / "times.json").write_text(json.dumps([float(t) for t in range(len(preds))]))
    emit({"type": "result", "preds": "preds.npy", "times": "times.json"})
''')


@pytest.fixture
def stub(tmp_path_factory, monkeypatch):
    d = tmp_path_factory.mktemp("stub")
    pkg = d / "poltergeist_tribe_worker"
    pkg.mkdir()
    (pkg / "__init__.py").write_text("")
    (pkg / "__main__.py").write_text(STUB)
    monkeypatch.setenv("PYTHONPATH", str(d) + os.pathsep + os.environ.get("PYTHONPATH", ""))
    log = d / "calls.log"
    monkeypatch.setenv("STUB_LOG", str(log))
    return SimpleStub(log)


class SimpleStub:
    def __init__(self, log: Path):
        self.log = log

    def calls(self) -> list[str]:
        return self.log.read_text().split() if self.log.exists() else []


def tribe_settings(work: Path) -> Settings:
    (work / "videos").mkdir(exist_ok=True)
    return Settings.from_env({
        "POLTERGEIST_DATA_DIR": str(work / "data"), "POLTERGEIST_ALLOWED_ROOTS": str(work / "videos"),
        "FFMPEG_BIN": FFMPEG_FULL, "TRIBE_WORKER_PYTHON": sys.executable,
    })


def sc(r):
    return r.structured_content


async def analyze(c: Client, vid: str, **kw):
    r = await c.call_tool("analyze_signals", {"video_id": vid, "face": False, "tribe_enabled": True, **kw})
    assert not r.is_error, sc(r)
    return sc(r)


def reasons(d):
    return {u["signal"]: (u["reason"], u["detail"]) for u in d["unavailable_signals"]}


@pytest.fixture
def prepared(work: Path):
    f = work / "videos" / "sample.mp4"
    f.write_bytes(SAMPLE.read_bytes())
    return f


async def video_id(c: Client, f: Path) -> str:
    return sc(await c.call_tool("inspect_video", {"path": str(f)}))["video_id"]


async def test_full_path_adds_neural_tracks_and_keeps_the_rest(work, stub, prepared, monkeypatch):
    monkeypatch.setenv("STUB_ONSET", "6")
    async with Client(build_server(tribe_settings(work))) as c:
        d = await analyze(c, await video_id(c, prepared))
    names = {t["name"] for t in d["tracks"]}
    assert {"loudness", "scene_cuts", "neural_engagement", "neural_novelty"} <= names
    assert "neural_engagement" not in reasons(d)
    nov = next(t for t in d["tracks"] if t["name"] == "neural_novelty")
    assert abs(nov["peak_t_s"] - 6.0) <= 1.1  # stimulus onset at 6 s, response 5 s later, mapped back by lag_seconds
    assert any("brain-response proxy" in n and "not measured audience retention" in n and "CC BY-NC" in n for n in d["notes"])
    assert any("lag_seconds=5" in n for n in d["notes"])
    assert stub.calls() == ["calibration.mp4", "sample.mp4"]


async def test_changing_the_lag_reuses_the_cached_predictions(work, stub, prepared, monkeypatch):
    async with Client(build_server(tribe_settings(work))) as c:
        vid = await video_id(c, prepared)
        a = await analyze(c, vid)
        b = await analyze(c, vid, tribe_lag_seconds=4.0)
    assert len(stub.calls()) == 2  # nothing re-ran for the new lag
    peak = lambda d: next(t for t in d["tracks"] if t["name"] == "neural_novelty")["peak_t_s"]  # noqa: E731
    assert a["analysis_id"] != b["analysis_id"] and peak(b) == pytest.approx(peak(a) + 1.0, abs=1.1)


async def test_a_wrong_lag_fails_calibration_and_says_so(work, stub, prepared, monkeypatch):
    monkeypatch.setenv("STUB_RESPONSE_LAG", "12")  # the "model" responds 12 s late, but we assume 5
    async with Client(build_server(tribe_settings(work))) as c:
        d = await analyze(c, await video_id(c, prepared))
    reason, detail = reasons(d)["neural_engagement"]
    assert reason == "tribe_alignment_failed" and "off by" in detail
    assert {"loudness", "scene_cuts"} <= {t["name"] for t in d["tracks"]}  # the rest of the analysis still completes
    assert stub.calls() == ["calibration.mp4"]  # the real video was never run


@pytest.mark.parametrize("info,reason", [
    ({"tribe_installed": False}, "tribe_not_installed"),
    ({"hf_token": False}, "tribe_no_hf_token"),
    ({"uv": False}, "tribe_uv_missing"),
])
async def test_preflight_problems_become_reasons_without_running_the_worker(work, stub, prepared, monkeypatch, info, reason):
    monkeypatch.setenv("STUB_INFO", json.dumps(info))
    async with Client(build_server(tribe_settings(work))) as c:
        d = await analyze(c, await video_id(c, prepared))
    assert reasons(d)["neural_engagement"][0] == reason and reasons(d)["neural_novelty"][0] == reason
    assert stub.calls() == []


async def test_without_a_gpu_it_asks_for_confirmation_with_an_estimate_then_runs_when_allowed(work, stub, prepared, monkeypatch):
    monkeypatch.setenv("STUB_INFO", json.dumps({"cuda": False}))
    async with Client(build_server(tribe_settings(work))) as c:
        vid = await video_id(c, prepared)
        d = await analyze(c, vid)
        reason, detail = reasons(d)["neural_engagement"]
        assert reason == "tribe_needs_confirmation" and "real time" in detail and "minutes" in detail and "Ask the user" in detail
        assert stub.calls() == []
        ok = await analyze(c, vid, tribe_allow_cpu=True)
    assert "neural_engagement" in {t["name"] for t in ok["tracks"]} and len(stub.calls()) == 2


async def test_worker_errors_map_to_reason_codes_are_redacted_and_not_cached(work, stub, prepared, monkeypatch):
    async with Client(build_server(tribe_settings(work))) as c:
        vid = await video_id(c, prepared)
        monkeypatch.setenv("STUB_MODE", "gated")
        d = await analyze(c, vid)
        assert reasons(d)["neural_engagement"][0] == "tribe_gated_model_access"
        gated_detail = reasons(d)["neural_engagement"][1]
        assert "gated repo" in gated_detail and str(Path.home()) not in gated_detail and "~/.cache/hf" in gated_detail
        monkeypatch.setenv("STUB_MODE", "crash")
        d = await analyze(c, vid)
        reason, detail = reasons(d)["neural_engagement"]
        assert reason == "tribe_worker_crashed" and "segfault" in detail and str(Path.home()) not in detail
        monkeypatch.setenv("STUB_MODE", "ok")
        fixed = await analyze(c, vid)  # a transient failure must not stick
    assert "neural_engagement" in {t["name"] for t in fixed["tracks"]} and fixed["cached"] is False
    assert not list((work / "data" / "cache" / "tribe").glob("*.partial"))


async def test_stray_stdout_from_the_worker_is_ignored(work, stub, prepared, monkeypatch):
    monkeypatch.setenv("STUB_MODE", "noisy")
    async with Client(build_server(tribe_settings(work))) as c:
        d = await analyze(c, await video_id(c, prepared))
    assert "neural_engagement" in {t["name"] for t in d["tracks"]}


async def test_leftover_chunk_files_are_not_kept_in_the_cache(work, stub, prepared):
    async with Client(build_server(tribe_settings(work))) as c:
        await analyze(c, await video_id(c, prepared))
    assert not list((work / "data" / "cache" / "tribe").rglob("chunk_*.mp4"))
    assert len(list((work / "data" / "cache" / "tribe").glob("*/preds.npy"))) == 2  # calibration clip + the video


async def test_not_configured_or_unreachable_degrades_to_a_reason(work, prepared, monkeypatch):
    s = tribe_settings(work)
    async with Client(build_server(Settings.from_env({**{"POLTERGEIST_DATA_DIR": str(s.data_dir), "POLTERGEIST_ALLOWED_ROOTS": str(work / "videos"), "FFMPEG_BIN": FFMPEG_FULL}}))) as c:
        d = await analyze(c, await video_id(c, prepared))
    assert reasons(d)["neural_engagement"][0] == "tribe_not_installed" and "TRIBE_WORKER_PYTHON" in reasons(d)["neural_engagement"][1]
    broken = Settings.from_env({"POLTERGEIST_DATA_DIR": str(s.data_dir), "POLTERGEIST_ALLOWED_ROOTS": str(work / "videos"), "FFMPEG_BIN": FFMPEG_FULL, "TRIBE_WORKER_PYTHON": "/nonexistent/python"})
    async with Client(build_server(broken)) as c:
        d = await analyze(c, await video_id(c, prepared))
    assert reasons(d)["neural_engagement"][0] == "tribe_worker_unreachable"


async def test_the_fast_tier_is_reported_as_unavailable_not_faked(work, stub, prepared):
    async with Client(build_server(tribe_settings(work))) as c:
        d = await analyze(c, await video_id(c, prepared), tribe_tier="fast")
    assert reasons(d)["neural_engagement"][0] == "tribe_fast_tier_unavailable"


async def test_cancelling_kills_the_worker_and_its_children_and_removes_partial_results(work, stub, prepared, monkeypatch):
    pids = work / "pids"
    monkeypatch.setenv("STUB_MODE", "slow")
    monkeypatch.setenv("STUB_PIDS", str(pids))
    s = tribe_settings(work)
    async with Client(build_server(s)) as c:
        vid = await video_id(c, prepared)
        # Cancel once the worker is really running (it writes its pids), not after a fixed time.
        async with anyio.create_task_group() as tg:
            tg.start_soon(c.call_tool, "analyze_signals", {"video_id": vid, "face": False, "tribe_enabled": True})
            with anyio.fail_after(60):
                while not (pids.exists() and pids.read_text().split()):  # noqa: ASYNC110 - polls a file another process writes
                    await anyio.sleep(0.05)
            tg.cancel_scope.cancel()

        def alive(pid: int) -> bool:
            try:
                os.kill(pid, 0)
            except ProcessLookupError:
                return False
            return True

        started = list(map(int, pids.read_text().split()))
        with anyio.fail_after(20):
            while any(alive(pid) for pid in started):  # noqa: ASYNC110 - polls other processes
                await anyio.sleep(0.1)
        assert not list((s.cache_dir / "tribe").glob("*.partial"))
        assert not list((s.cache_dir / "tribe").glob("*/preds.npy"))
        assert not sc(await c.call_tool("media_health", {})).get("error")
