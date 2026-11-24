"""Background jobs for the hosted server (design 14.6).

A start tool returns a job id at once. The work runs in the server's task group, one running job per user and at most
`host_cap` at a time across users. State is saved in the user's folder, so `get_job` still answers after a restart
(interrupted jobs report JOB_INTERRUPTED). When a callback URL is given, every state change is POSTed there, signed with
HMAC-SHA256 under a per-job key derived from POLTERGEIST_CALLBACK_KEY, which the Studio also holds.
"""

from __future__ import annotations

import hashlib
import hmac
import json
import logging
import secrets
import time
import urllib.error
import urllib.request
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

import anyio
import anyio.to_thread
from anyio.abc import TaskGroup
from pydantic import BaseModel

from mcp_media.cache import atomic_write_json, read_json
from mcp_media.errors import MediaError
from mcp_media.progress import Progress

log = logging.getLogger("mcp_media.jobs")

JOB_ID_PREFIX = "job_"
ACTIVE = ("queued", "running")
# Jobs one user may have waiting or running. They run one at a time, in order, so one user cannot take every slot.
QUEUE_PER_USER = 50
PROGRESS_EVERY_S = 2.0


def job_key(callback_key: str, job_id: str) -> bytes:
    """Per-job signing key. The Studio derives the same key from the shared secret and the job id."""
    return hmac.new(callback_key.encode(), f"poltergeist-job:{job_id}".encode(), hashlib.sha256).digest()


def sign(callback_key: str, job_id: str, body: bytes) -> str:
    return "sha256=" + hmac.new(job_key(callback_key, job_id), body, hashlib.sha256).hexdigest()


def valid_job_id(value: str) -> str:
    if not (value.startswith(JOB_ID_PREFIX) and len(value) == len(JOB_ID_PREFIX) + 16 and all(c in "0123456789abcdef" for c in value[4:])):
        raise MediaError("INVALID_INPUT", "Invalid job id", {"fields": [{"field": "job_id", "reason": "must look like job_<16 hex>"}]})
    return value


@dataclass
class Job:
    job_id: str
    user: str
    kind: str
    label: str
    folder: Path
    callback_url: str | None
    state: str = "queued"
    pct: float = 0.0
    stage: str | None = None
    created_at: float = field(default_factory=time.time)
    updated_at: float = field(default_factory=time.time)
    result: dict[str, Any] | None = None
    error: dict[str, Any] | None = None
    seq: int = 0
    scope: anyio.CancelScope | None = None
    last_sent: float = 0.0

    def public(self) -> dict[str, Any]:
        return {
            "type": "job", "job_id": self.job_id, "kind": self.kind, "state": self.state, "pct": round(self.pct, 4), "stage": self.stage,
            "created_at": self.created_at, "updated_at": self.updated_at, "result": self.result, "error": self.error,
        }


class _Sink:
    """Stands in for an MCP Context: Progress calls report_progress, and the job records it."""

    def __init__(self, manager: JobManager, job: Job) -> None:
        self.manager = manager
        self.job = job

    async def report_progress(self, progress: float, total: float | None = None, message: str | None = None) -> None:
        job = self.job
        job.pct = max(job.pct, min(1.0, progress / (total or 1.0)))
        job.stage = message or job.stage
        job.updated_at = time.time()
        if time.monotonic() - job.last_sent >= PROGRESS_EVERY_S:
            job.last_sent = time.monotonic()
            self.manager.save(job)
            self.manager.tg.start_soon(self.manager.notify, job, "progress")


class JobManager:
    def __init__(self, tg: TaskGroup, *, host_cap: int, callback_key: str | None, callback_hosts: set[str]) -> None:
        self.tg = tg
        self.slots = anyio.Semaphore(max(1, host_cap))
        self.callback_key = callback_key
        self.callback_hosts = {h.lower() for h in callback_hosts if h}
        self.jobs: dict[str, Job] = {}
        self.active: dict[str, list[str]] = {}  # user -> job ids waiting or running, oldest first
        self.turns: dict[str, anyio.Lock] = {}  # user -> one job at a time, first come first served

    # ----- storage
    def _file(self, folder: Path, job_id: str) -> Path:
        return folder / f"{job_id}.json"

    def save(self, job: Job) -> None:
        atomic_write_json(self._file(job.folder, job.job_id), job.public())

    def get(self, folder: Path, user: str, job_id: str) -> dict[str, Any]:
        valid_job_id(job_id)
        job = self.jobs.get(job_id)
        if job and job.user == user:
            return job.public()
        rec = read_json(self._file(folder, job_id))
        if not rec:
            raise MediaError("NOT_FOUND", "Unknown job id", {"job_id": job_id})
        if rec["state"] in ACTIVE:  # it was running when this server stopped
            rec.update(state="failed", error={"code": "JOB_INTERRUPTED", "message": "The server restarted while this job ran. Start it again.", "details": {}}, updated_at=time.time())
            atomic_write_json(self._file(folder, job_id), rec)
        return rec

    # ----- callbacks
    def check_callback(self, url: str | None) -> str | None:
        if url is None:
            return None
        parts = urlsplit(url)
        host = (parts.hostname or "").lower()
        loopback = host in ("127.0.0.1", "localhost")
        if not self.callback_key:
            raise MediaError("DEPENDENCY_MISSING", "Job callbacks are not configured on this server", {"reason": "no_callback_key"})
        if parts.scheme not in ("https", "http") or (parts.scheme == "http" and not loopback) or parts.username or parts.password or parts.fragment:
            raise MediaError("INVALID_INPUT", "The callback must be an https URL", {"fields": [{"field": "callback_url", "reason": "https only"}]})
        if not loopback and host not in self.callback_hosts:
            raise MediaError("INVALID_INPUT", "That callback host is not allowed", {"fields": [{"field": "callback_url", "reason": "host not allowed"}]})
        return url

    def _post(self, url: str, body: bytes, signature: str, job_id: str) -> int:
        req = urllib.request.Request(url, data=body, method="POST", headers={
            "content-type": "application/json", "x-poltergeist-job": job_id, "x-poltergeist-signature": signature,
        })
        # No redirects: a signed body must only ever reach the configured host.
        opener = urllib.request.build_opener(_NoRedirect())
        try:
            with opener.open(req, timeout=10) as resp:  # noqa: S310 - host checked in check_callback
                return resp.status
        except urllib.error.HTTPError as e:
            return e.code

    async def notify(self, job: Job, event: str) -> None:
        if not job.callback_url or not self.callback_key:
            return
        job.seq += 1
        body = json.dumps({**job.public(), "event": event, "seq": job.seq, "sent_at": time.time()}).encode()
        signature = sign(self.callback_key, job.job_id, body)
        attempts = 4 if event in ("done", "failed", "cancelled") else 1
        for i in range(attempts):
            try:
                status = await anyio.to_thread.run_sync(self._post, job.callback_url, body, signature, job.job_id)
                if 200 <= status < 300:
                    return
                log.warning("job callback answered %s (job %s, %s)", status, job.job_id, event)
            except (urllib.error.URLError, OSError) as e:
                log.warning("job callback failed (job %s, %s): %s", job.job_id, event, type(e).__name__)
            if i + 1 < attempts:
                await anyio.sleep(2**i)

    # ----- lifecycle
    async def start(
        self, *, user: str, folder: Path, kind: str, label: str, callback_url: str | None,
        runner: Callable[[Progress], Awaitable[BaseModel]],
    ) -> dict[str, Any]:
        url = self.check_callback(callback_url)
        mine = self.active.setdefault(user, [])
        if len(mine) >= QUEUE_PER_USER:
            raise MediaError("RATE_LIMITED", f"You already have {len(mine)} jobs waiting or running. Wait for some to finish, or cancel some.", {"waiting": len(mine), "retry_after_s": 30})
        folder.mkdir(parents=True, exist_ok=True, mode=0o700)
        job = Job(job_id=JOB_ID_PREFIX + secrets.token_hex(8), user=user, kind=kind, label=label, folder=folder, callback_url=url)
        if mine:
            job.stage = f"Waiting for {len(mine)} earlier job{'s' if len(mine) > 1 else ''}"
        self.jobs[job.job_id] = job
        mine.append(job.job_id)
        self.save(job)
        self.tg.start_soon(self._run, job, runner)
        return job.public()

    async def _run(self, job: Job, runner: Callable[[Progress], Awaitable[BaseModel]]) -> None:
        with anyio.CancelScope() as scope:
            job.scope = scope
            try:
                async with self.turns.setdefault(job.user, anyio.Lock()), self.slots:
                    job.stage = None
                    job.state, job.updated_at = "running", time.time()
                    self.save(job)
                    await self.notify(job, "running")
                    result = await runner(Progress(_Sink(self, job), job.label))  # type: ignore[arg-type]
                job.state, job.pct, job.result = "done", 1.0, result.model_dump(mode="json")
            except MediaError as e:
                job.state, job.error = "failed", {"code": e.code, "message": e.message, "details": e.details}
            except Exception:  # noqa: BLE001 - reported as a generic failure; the stack goes to stderr only
                log.exception("job %s failed", job.job_id)
                job.state, job.error = "failed", {"code": "INTERNAL_ERROR", "message": "Unexpected error", "details": {}}
        if scope.cancelled_caught:
            job.state = "cancelled"
        job.updated_at = time.time()
        mine = self.active.get(job.user, [])
        if job.job_id in mine:
            mine.remove(job.job_id)
        if not mine:
            self.active.pop(job.user, None)
            self.turns.pop(job.user, None)
        job.scope = None
        self.save(job)
        with anyio.CancelScope(shield=True):
            await self.notify(job, job.state)

    def cancel(self, folder: Path, user: str, job_id: str) -> dict[str, Any]:
        valid_job_id(job_id)
        job = self.jobs.get(job_id)
        if not job or job.user != user:
            return self.get(folder, user, job_id)  # finished earlier, or unknown (NOT_FOUND)
        if job.scope is not None:
            job.scope.cancel()
        return job.public()


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args: Any, **kwargs: Any) -> None:  # noqa: ARG002
        return None


_MANAGER: JobManager | None = None


def install(manager: JobManager | None) -> None:
    global _MANAGER
    _MANAGER = manager


def manager() -> JobManager:
    if _MANAGER is None:
        raise MediaError("DEPENDENCY_MISSING", "Jobs run only on the hosted server (--transport=http). Over stdio, call the tool directly.", {"reason": "jobs_need_http"})
    return _MANAGER
