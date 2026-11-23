from __future__ import annotations

import time

import anyio
from mcp.server.mcpserver import Context


class Progress:
    """Strictly increasing progress (0..1) plus a heartbeat so a silent step still reports at least every few seconds.

    MCP requires `progress` to increase on every notification, so the heartbeat nudges the value by a tiny amount.
    """

    def __init__(self, ctx: Context | None, label: str = "working") -> None:
        self.ctx = ctx
        self.label = label
        self.value = 0.0
        self.started = time.monotonic()
        self.last_sent = 0.0

    async def report(self, fraction: float | None = None, message: str | None = None) -> None:
        if self.ctx is None:
            return
        now = time.monotonic()
        # Fractional updates can arrive per audio chunk. Send at most ~4 per second unless the value moved by 2%.
        if fraction is not None and fraction < 1.0 and now - self.last_sent < 0.25 and fraction - self.value < 0.02:
            return
        target = self.value + 1e-6 if fraction is None else max(fraction, self.value + 1e-6)
        self.value = min(target, 1.0 + 1e-3)
        self.last_sent = time.monotonic()
        elapsed = int(self.last_sent - self.started)
        await self.ctx.report_progress(self.value, 1.0, message or f"{self.label} ({elapsed}s)")

    async def heartbeat(self, every_s: float = 5.0) -> None:
        """Run inside a task group; cancelled with it."""
        while True:
            await anyio.sleep(every_s)
            if time.monotonic() - self.last_sent >= every_s - 0.01:
                await self.report()


async def run_in_thread(progress: Progress, fn):
    """Run blocking `fn` in a worker thread with a heartbeat alongside it.

    Exceptions are re-raised after the task group closes. Raising inside the group would wrap them in an ExceptionGroup,
    and the server's error conversion would then no longer recognise a MediaError.
    """
    import anyio.to_thread

    outcome: dict[str, object] = {}
    async with anyio.create_task_group() as tg:
        tg.start_soon(progress.heartbeat)
        try:
            outcome["value"] = await anyio.to_thread.run_sync(fn)
        except Exception as e:  # noqa: BLE001 - re-raised below; cancellation is a BaseException and still propagates
            outcome["error"] = e
        finally:
            tg.cancel_scope.cancel()
    if "error" in outcome:
        raise outcome["error"]  # type: ignore[misc]
    return outcome["value"]
