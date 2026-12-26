"""Keeps a job leased while a long conversation is worked on (recording_worker_ingest lease_extend)."""
from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager
from typing import Any, AsyncIterator

from recorder import Boundary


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
