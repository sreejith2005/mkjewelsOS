"""Keeps a job leased while a long conversation is worked on (recording_worker_ingest lease_extend), and the pause between
two questions for work."""
from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager
from typing import Any, AsyncIterator

from recorder import Boundary


def idle_pause(empty: int) -> float:
    """Seconds to wait after so many empty answers in a row: 2, 4, 8, then 15. Every question is a paid function call."""
    return min(15.0, 2.0 * 2 ** min(empty - 1, 3))


@asynccontextmanager
async def keep_lease(boundary: Boundary, lease: dict[str, Any], queue: str, every_seconds: float) -> AsyncIterator[None]:
    async def beat() -> None:
        while True:
            await asyncio.sleep(every_seconds)
            try:
                await boundary.call('lease_extend', {**lease, 'queue': queue})
            except Exception:
                pass  # Tried again at the next beat. If the lease is truly lost, the database refuses the result.
    task = asyncio.create_task(beat())
    try:
        yield
    finally:
        task.cancel()
