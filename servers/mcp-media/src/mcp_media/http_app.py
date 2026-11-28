"""Streamable HTTP front for hosted mode.

One ASGI app checks Host, Origin, the bearer token and the user header, then hands the request to that
user's own MediaServer. Each user has their own data folder, so caches, registries and clips never mix.
The tool code is the same as over stdio.
"""

from __future__ import annotations

import contextlib
import hashlib
import hmac
import json
import logging
import os
import re
from collections import OrderedDict
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import anyio
from anyio.abc import TaskGroup

from mcp_media.settings import Settings

log = logging.getLogger("mcp_media.http")

USER_HEADER = b"x-poltergeist-user"
WORKSPACE_HEADER = b"x-poltergeist-workspace"
USER_ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
LOCAL_HOSTS = ("127.0.0.1", "localhost")
FILE_TYPES = {".mp4": "video/mp4", ".srt": "application/x-subrip", ".jpg": "image/jpeg"}

Scope = dict[str, Any]
Receive = Callable[[], Awaitable[dict[str, Any]]]
Send = Callable[[dict[str, Any]], Awaitable[None]]
App = Callable[[Scope, Receive, Send], Awaitable[None]]


def token_matches(given: str, expected: str) -> bool:
    """Constant-time comparison that does not leak the token length."""
    a = hashlib.sha256(given.encode()).digest()
    b = hashlib.sha256(expected.encode()).digest()
    return hmac.compare_digest(a, b) and bool(expected)


def user_settings(base_env: dict[str, str], user: str) -> Settings:
    """Settings for one workspace: its own data folder, its uploads as the only source root, shared models."""
    if not USER_ID_RE.match(user):
        raise ValueError("invalid user id")
    base = Path(base_env.get("POLTERGEIST_DATA_DIR") or "./data").expanduser().resolve()
    data = base / "workspaces" / user
    old = base / "users" / user
    if not data.exists() and old.exists():  # a folder from before workspaces: a personal workspace has its user's id
        (base / "workspaces").mkdir(parents=True, exist_ok=True, mode=0o700)
        with contextlib.suppress(OSError):
            old.rename(data)
    uploads = data / "uploads"
    uploads.mkdir(parents=True, exist_ok=True, mode=0o700)
    (data / "imports").mkdir(parents=True, exist_ok=True, mode=0o700)
    roots = [str(uploads)]
    fixtures = base_env.get("POLTERGEIST_FIXTURES_DIR") or str(Path.cwd() / "fixtures")
    if Path(fixtures).is_dir():
        roots.append(fixtures)
    env = {k: v for k, v in base_env.items() if k != "POLTERGEIST_OUTPUT_DIR"}
    env.update(
        POLTERGEIST_DATA_DIR=str(data),
        POLTERGEIST_USER_ID=user,
        POLTERGEIST_ALLOWED_ROOTS=os.pathsep.join(roots),
        POLTERGEIST_MODELS_DIR=base_env.get("POLTERGEIST_MODELS_DIR") or str(base / "cache"),
    )
    return Settings.from_env(env)


async def _reply(send: Send, status: int, body: dict[str, Any]) -> None:
    raw = json.dumps(body).encode()
    await send({"type": "http.response.start", "status": status, "headers": [(b"content-type", b"application/json"), (b"cache-control", b"no-store")]})
    await send({"type": "http.response.body", "body": raw})


@dataclass
class _UserApp:
    app: App
    stop: anyio.Event


class HostedMedia:
    """ASGI app. Starts one MediaServer per user on demand and keeps at most `max_users` alive."""

    def __init__(self, token: str, env: dict[str, str], allowed_hosts: list[str], build: Callable[[Settings], Any], max_users: int = 32, studio_token: str | None = None) -> None:
        if len(token) < 32:
            raise ValueError("POLTERGEIST_AGENT_TOKEN missing or shorter than 32 characters")
        self.token = token
        # Clip and frame files are for the Studio's own routes only, so they take the studio-role token, not the agent's.
        self.studio_token = studio_token if studio_token and len(studio_token) >= 32 else None
        self.env = env
        self.allowed_hosts = {h.lower() for h in (*LOCAL_HOSTS, *allowed_hosts) if h}
        self.build = build
        self.max_users = max_users
        self.users: OrderedDict[str, _UserApp] = OrderedDict()
        self.lock = anyio.Lock()
        self.tg: TaskGroup | None = None

    async def _keep(self, server: Any, stop: anyio.Event, task_status: Any = anyio.TASK_STATUS_IGNORED) -> None:
        # The session manager's task group must be entered and left in one task, so it lives here.
        async with server.session_manager.run():
            task_status.started()
            await stop.wait()

    async def _app_for(self, user: str) -> App:
        async with self.lock:
            entry = self.users.get(user)
            if entry:
                self.users.move_to_end(user)
                return entry.app
            from mcp.server.transport_security import TransportSecuritySettings

            server = self.build(user_settings(self.env, user))
            # Host and Origin are already checked above, against the tunnel's hostname.
            app = server.streamable_http_app(
                transport_security=TransportSecuritySettings(enable_dns_rebinding_protection=False),
                stateless_http=True,
            )
            stop = anyio.Event()
            assert self.tg is not None
            await self.tg.start(self._keep, server, stop)
            self.users[user] = _UserApp(app=app, stop=stop)
            while len(self.users) > self.max_users:
                _, old = self.users.popitem(last=False)
                old.stop.set()
            return app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] == "lifespan":
            return await self._lifespan(receive, send)
        if scope["type"] != "http":
            return
        path = scope.get("path", "")
        if path == "/healthz" and scope.get("method") == "GET":
            return await _reply(send, 200, {"ok": True})
        is_files = path.startswith("/files/")
        if path.rstrip("/") != "/mcp" and not is_files:
            return await _reply(send, 404, {"error": "not found"})
        headers = {k.lower(): v for k, v in scope.get("headers", [])}
        host = headers.get(b"host", b"").decode("latin-1").rsplit(":", 1)[0].lower()
        if host not in self.allowed_hosts:
            return await _reply(send, 403, {"error": "host not allowed"})
        if b"origin" in headers:
            return await _reply(send, 403, {"error": "browser requests are not accepted"})
        auth = headers.get(b"authorization", b"").decode("latin-1")
        given = auth[7:] if auth.startswith("Bearer ") else ""
        expected = self.studio_token if is_files else self.token
        if not given or not expected or not token_matches(given, expected):
            return await _reply(send, 401, {"error": "unauthorized"})
        user = (headers.get(WORKSPACE_HEADER) or headers.get(USER_HEADER, b"")).decode("latin-1")
        if not USER_ID_RE.match(user):
            return await _reply(send, 401, {"error": "user required"})
        if is_files:
            return await self._file(scope, receive, send, user, path[len("/files/"):])
        try:
            app = await self._app_for(user)
        except Exception:
            log.exception("could not start the media server for a user")
            return await _reply(send, 500, {"error": "internal error"})
        await app(scope, receive, send)

    async def _file(self, scope: Scope, receive: Receive, send: Send, user: str, rel: str) -> None:
        """A clip, caption file or frame from this user's clips folder, with Range support. Nothing else is reachable."""
        from urllib.parse import unquote

        from starlette.responses import FileResponse

        if scope.get("method") not in ("GET", "HEAD"):
            return await _reply(send, 405, {"error": "method not allowed"})
        rel = unquote(rel)
        parts = rel.split("/")
        if not rel or "\x00" in rel or any(p in ("", ".", "..") for p in parts) or Path(rel).suffix.lower() not in FILE_TYPES:
            return await _reply(send, 404, {"error": "not found"})
        root = user_settings(self.env, user).output_dir.resolve()
        target = (root / rel).resolve()
        if not target.is_relative_to(root) or not target.is_file():
            return await _reply(send, 404, {"error": "not found"})
        response = FileResponse(target, media_type=FILE_TYPES[target.suffix.lower()], headers={"cache-control": "private, max-age=3600", "x-content-type-options": "nosniff"})
        await response(scope, receive, send)

    async def _sweeper(self) -> None:
        """Applies the disk caps to every workspace at start and every few hours."""
        from mcp_media import housekeeping
        while True:
            try:
                await anyio.to_thread.run_sync(housekeeping.sweep_all, self.env, user_settings)
            except Exception:
                log.exception("storage sweep failed")
            await anyio.sleep(housekeeping.SWEEP_EVERY_S)

    async def _lifespan(self, receive: Receive, send: Send) -> None:
        from mcp_media import jobs

        async with anyio.create_task_group() as tg:
            self.tg = tg
            jobs.install(jobs.JobManager(
                tg,
                host_cap=int(self.env.get("POLTERGEIST_MAX_JOBS") or 2),
                callback_key=self.env.get("POLTERGEIST_CALLBACK_KEY") or None,
                callback_hosts={h.strip() for h in (self.env.get("POLTERGEIST_CALLBACK_HOSTS") or "").split(",")},
            ))
            tg.start_soon(self._sweeper)
            while True:
                msg = await receive()
                if msg["type"] == "lifespan.startup":
                    await send({"type": "lifespan.startup.complete"})
                elif msg["type"] == "lifespan.shutdown":
                    for entry in self.users.values():
                        entry.stop.set()
                    jobs.install(None)
                    tg.cancel_scope.cancel()
                    await send({"type": "lifespan.shutdown.complete"})
                    return


def serve_http(port: int, build: Callable[[Settings], Any]) -> None:
    import uvicorn

    env = dict(os.environ)
    app = HostedMedia(
        token=env.get("POLTERGEIST_AGENT_TOKEN", ""),
        env=env,
        allowed_hosts=[h.strip() for h in env.get("POLTERGEIST_ALLOWED_HOSTS", "").split(",")],
        build=build,
        studio_token=env.get("POLTERGEIST_STUDIO_TOKEN"),
    )
    log.info("mcp-media listening on 127.0.0.1:%d/mcp", port)
    # log_config=None keeps uvicorn on our stderr logging; access logs would include query strings.
    uvicorn.run(app, host="127.0.0.1", port=port, log_config=None, access_log=False, lifespan="on")
