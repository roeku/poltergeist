"""Background jobs: lifecycle, signed callbacks, per-user and host caps, cancel, restart, and the MCP tools."""

from __future__ import annotations

import hmac
import json
import threading
import time
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

import anyio
import pytest
from mcp import Client
from pydantic import BaseModel

from mcp_media import jobs
from mcp_media.errors import MediaError
from mcp_media.server import build_server

from .conftest import SAMPLE, needs_ffmpeg

KEY = "k" * 40


class Done(BaseModel):
    type: str = "fake"
    value: int


class Receiver:
    """A local HTTP endpoint that records signed callbacks."""

    def __init__(self) -> None:
        self.events: list[dict] = []
        self.bad_signatures = 0
        outer = self

        class H(BaseHTTPRequestHandler):
            def do_POST(self) -> None:  # noqa: N802
                body = self.rfile.read(int(self.headers["content-length"]))
                job_id = self.headers["x-poltergeist-job"]
                expected = jobs.sign(KEY, job_id, body)
                if not hmac.compare_digest(expected, self.headers["x-poltergeist-signature"]):
                    outer.bad_signatures += 1
                outer.events.append(json.loads(body))
                self.send_response(204)
                self.end_headers()

            def log_message(self, *a) -> None:  # silence
                pass

        self.httpd = HTTPServer(("127.0.0.1", 0), H)
        self.url = f"http://127.0.0.1:{self.httpd.server_address[1]}/api/jobs/callback"
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()

    def close(self) -> None:
        self.httpd.shutdown()


@pytest.fixture
def receiver():
    r = Receiver()
    yield r
    r.close()


async def _wait(m: jobs.JobManager, folder: Path, user: str, job_id: str, states: tuple[str, ...] = ("done", "failed", "cancelled"), limit_s: float = 20.0) -> dict:
    with anyio.fail_after(limit_s):
        while True:
            rec = m.get(folder, user, job_id)
            if rec["state"] in states:
                return rec
            await anyio.sleep(0.05)


@pytest.mark.anyio
async def test_lifecycle_and_signed_callbacks(tmp_path, receiver):
    async with anyio.create_task_group() as tg:
        m = jobs.JobManager(tg, host_cap=2, callback_key=KEY, callback_hosts=set())

        async def runner(p):
            for i in range(5):
                await p.report(i / 5, f"step {i}")
                await anyio.sleep(0.6)
            return Done(value=7)

        rec = await m.start(user="alice", folder=tmp_path, kind="transcription", label="t", callback_url=receiver.url, runner=runner)
        assert rec["type"] == "job" and rec["state"] == "queued" and rec["job_id"].startswith("job_")
        done = await _wait(m, tmp_path, "alice", rec["job_id"])
        assert done["state"] == "done" and done["result"] == {"type": "fake", "value": 7} and done["pct"] == 1.0
        await anyio.sleep(0.3)
        tg.cancel_scope.cancel()
    kinds = [e["event"] for e in receiver.events]
    assert kinds[0] == "running" and kinds[-1] == "done" and "progress" in kinds
    seqs = [e["seq"] for e in receiver.events]
    assert seqs == sorted(seqs) and len(set(seqs)) == len(seqs)
    assert receiver.bad_signatures == 0
    assert "secret" not in json.dumps(receiver.events).lower()
    # The record on disk survives the manager.
    assert json.loads((tmp_path / f"{rec['job_id']}.json").read_text())["state"] == "done"


@pytest.mark.anyio
async def test_a_users_jobs_queue_and_run_one_at_a_time_in_order(tmp_path, monkeypatch):
    monkeypatch.setattr(jobs, "QUEUE_PER_USER", 3)
    gates = [anyio.Event() for _ in range(3)]
    order: list[int] = []
    def runner(i):
        async def run(p):
            order.append(i)
            await gates[i].wait()
            return Done(value=i)
        return run
    async with anyio.create_task_group() as tg:
        m = jobs.JobManager(tg, host_cap=4, callback_key=None, callback_hosts=set())
        fa = tmp_path / "a"
        a = [await m.start(user="alice", folder=fa, kind="render", label="r", callback_url=None, runner=runner(i)) for i in range(3)]
        assert a[2]["stage"] == "Waiting for 2 earlier jobs"
        # A full queue is refused with how many are waiting.
        with pytest.raises(MediaError) as e:
            await m.start(user="alice", folder=fa, kind="render", label="r", callback_url=None, runner=runner(0))
        assert e.value.code == "RATE_LIMITED" and e.value.details["waiting"] == 3
        await anyio.sleep(0.2)
        assert [m.get(fa, "alice", j["job_id"])["state"] for j in a] == ["running", "queued", "queued"]
        # Cancelling a waiting job removes it without running it.
        m.cancel(fa, "alice", a[1]["job_id"])
        await _wait(m, fa, "alice", a[1]["job_id"])
        assert m.get(fa, "alice", a[1]["job_id"])["state"] == "cancelled"
        gates[0].set()
        await _wait(m, fa, "alice", a[0]["job_id"])
        await anyio.sleep(0.2)
        assert m.get(fa, "alice", a[2]["job_id"])["state"] == "running"
        gates[2].set()
        await _wait(m, fa, "alice", a[2]["job_id"])
        assert order == [0, 2]
        assert m.active == {} and m.turns == {}
        tg.cancel_scope.cancel()
@pytest.mark.anyio
async def test_the_host_cap_is_shared_and_users_cannot_see_each_others_jobs(tmp_path):
    gate = anyio.Event()
    async def slow(p):
        await gate.wait()
        return Done(value=1)
    async with anyio.create_task_group() as tg:
        m = jobs.JobManager(tg, host_cap=1, callback_key=None, callback_hosts=set())
        a = await m.start(user="alice", folder=tmp_path / "a", kind="transcription", label="t", callback_url=None, runner=slow)
        b = await m.start(user="bob", folder=tmp_path / "b", kind="transcription", label="t", callback_url=None, runner=slow)
        await anyio.sleep(0.2)
        assert m.get(tmp_path / "a", "alice", a["job_id"])["state"] == "running"
        assert m.get(tmp_path / "b", "bob", b["job_id"])["state"] == "queued"  # host cap of 1
        with pytest.raises(MediaError) as e:
            m.get(tmp_path / "b", "bob", a["job_id"])
        assert e.value.code == "NOT_FOUND"
        gate.set()
        await _wait(m, tmp_path / "a", "alice", a["job_id"])
        await _wait(m, tmp_path / "b", "bob", b["job_id"])
        tg.cancel_scope.cancel()
@pytest.mark.anyio
async def test_cancel_and_failure(tmp_path, receiver):
    cleaned = anyio.Event()

    async def forever(p):
        try:
            await anyio.sleep(60)
        finally:
            cleaned.set()
        return Done(value=0)

    async def broken(p):
        raise MediaError("NO_SPEECH_DETECTED", "No speech", {"x": 1})

    async def crash(p):
        raise RuntimeError("boom /Users/someone/secret")

    async with anyio.create_task_group() as tg:
        m = jobs.JobManager(tg, host_cap=2, callback_key=KEY, callback_hosts=set())
        a = await m.start(user="alice", folder=tmp_path, kind="transcription", label="t", callback_url=receiver.url, runner=forever)
        await anyio.sleep(0.2)
        m.cancel(tmp_path, "alice", a["job_id"])
        rec = await _wait(m, tmp_path, "alice", a["job_id"])
        assert rec["state"] == "cancelled" and cleaned.is_set()

        b = await m.start(user="alice", folder=tmp_path, kind="transcription", label="t", callback_url=None, runner=broken)
        rec = await _wait(m, tmp_path, "alice", b["job_id"])
        assert rec["state"] == "failed" and rec["error"]["code"] == "NO_SPEECH_DETECTED"

        c = await m.start(user="alice", folder=tmp_path, kind="transcription", label="t", callback_url=None, runner=crash)
        rec = await _wait(m, tmp_path, "alice", c["job_id"])
        assert rec["error"] == {"code": "INTERNAL_ERROR", "message": "Unexpected error", "details": {}}
        await anyio.sleep(0.3)
        tg.cancel_scope.cancel()
    assert receiver.events[-1]["event"] == "cancelled" or any(e["event"] == "cancelled" for e in receiver.events)


@pytest.mark.anyio
async def test_interrupted_after_restart(tmp_path):
    jid = "job_" + "a" * 16
    (tmp_path / f"{jid}.json").write_text(json.dumps({"type": "job", "job_id": jid, "kind": "transcription", "state": "running", "pct": 0.4, "stage": "x",
                                                      "created_at": time.time(), "updated_at": time.time(), "result": None, "error": None}))
    async with anyio.create_task_group() as tg:
        m = jobs.JobManager(tg, host_cap=1, callback_key=None, callback_hosts=set())
        rec = m.get(tmp_path, "alice", jid)
        assert rec["state"] == "failed" and rec["error"]["code"] == "JOB_INTERRUPTED"
        with pytest.raises(MediaError):
            m.get(tmp_path, "alice", "job_nothex")
        tg.cancel_scope.cancel()


@pytest.mark.anyio
@pytest.mark.parametrize(
    ("url", "code"),
    [
        ("http://studio.example.com/api/jobs/callback", "INVALID_INPUT"),
        ("https://evil.example.com/api/jobs/callback", "INVALID_INPUT"),
        ("https://user:pw@studio.example.com/x", "INVALID_INPUT"),
        ("ftp://studio.example.com/x", "INVALID_INPUT"),
    ],
)
async def test_callback_url_rules(tmp_path, url, code):
    async with anyio.create_task_group() as tg:
        m = jobs.JobManager(tg, host_cap=1, callback_key=KEY, callback_hosts={"studio.example.com"})
        assert m.check_callback("https://studio.example.com/api/jobs/callback")
        with pytest.raises(MediaError) as e:
            m.check_callback(url)
        assert e.value.code == code
        no_key = jobs.JobManager(tg, host_cap=1, callback_key=None, callback_hosts={"studio.example.com"})
        with pytest.raises(MediaError) as e:
            no_key.check_callback("https://studio.example.com/api/jobs/callback")
        assert e.value.code == "DEPENDENCY_MISSING"
        tg.cancel_scope.cancel()


def _sc(r) -> dict:
    return r.structured_content


@pytest.mark.anyio
async def test_tools_need_the_hosted_server(settings):
    jobs.install(None)
    async with Client(build_server(settings)) as c:
        r = await c.call_tool("start_transcription", {"video_id": "0" * 16})
        assert r.is_error and _sc(r)["error"]["code"] == "DEPENDENCY_MISSING"


@needs_ffmpeg
@pytest.mark.anyio
async def test_signal_analysis_job_end_to_end(settings):
    async with anyio.create_task_group() as tg:
        jobs.install(jobs.JobManager(tg, host_cap=1, callback_key=None, callback_hosts=set()))
        try:
            async with Client(build_server(settings)) as c:
                r = await c.call_tool("start_signal_analysis", {"video_id": "0" * 16})
                assert r.is_error and _sc(r)["error"]["code"] == "NOT_FOUND"  # bad input fails at start
                import shutil

                src = settings.allowed_roots[0] / "sample.mp4"
                shutil.copy(SAMPLE, src)
                vid = _sc(await c.call_tool("inspect_video", {"path": str(src)}))["video_id"]
                job = _sc(await c.call_tool("start_signal_analysis", {"video_id": vid, "face": False}))
                assert job["state"] in ("queued", "running")
                with anyio.fail_after(120):
                    while True:
                        rec = _sc(await c.call_tool("get_job", {"job_id": job["job_id"]}))
                        if rec["state"] not in ("queued", "running"):
                            break
                        await anyio.sleep(0.2)
                assert rec["state"] == "done", rec
                assert rec["result"]["type"] == "signal_analysis" and rec["result"]["video_id"] == vid
        finally:
            jobs.install(None)
            tg.cancel_scope.cancel()
