"""Follows conversations while they are being recorded: text within seconds, and alerts for the store manager and Directors.

The upload server (recorder.py) hands every two seconds of audio over inside this machine. For each conversation this program
asks JewelOS whether live text is on, has the audio turned into text (hearing.py), reads it (watch.py) and writes lines and
alerts through recorder-ingest. Nothing here can hold up or harm a recording: the audio is stored first, and when this
program is late, broken or off, the finished conversation is transcribed from the stored audio as always.
No audio, text or key is ever logged.
"""
from __future__ import annotations

import asyncio
import hmac
import json
import time
from collections.abc import Callable
from contextlib import asynccontextmanager
from typing import Any
from uuid import UUID

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

from costs import speech, taken
from hearing import Deaf, Ear, Room, Say
from recorder import MAX_CHUNK, SCOPE, Boundary
from watch import Watcher, prompt

LIMIT = 40                  # Conversations at one time.
WAITING = 450               # Pieces of two seconds that may wait: 15 minutes, for a phone that was offline.
QUIET_SECONDS = 15          # Nothing arrives: the recording is paused, or the phone has no internet. A stream is not kept open for that.
SILENT_SECONDS = 3 * 3600   # Nothing arrives for so long: the phone is gone.
STILL_HERE_SECONDS = 300    # JewelOS takes a conversation that does not write for half an hour for a broken one.
ASIDE_SECONDS = 60          # How long a conversation that is not followed is not asked about again.
FAILURES = 30               # So many writes in a row may fail.


class Conversation:
    QUIET = QUIET_SECONDS

    def __init__(self, scope: dict[str, str], boundary: Boundary, ear: Callable[[Say], Ear], model: Any, calm: Any = None, now: Callable[[], float] = time.monotonic, beat: float = 1.0):
        self.scope, self.boundary, self.make, self.now, self.beat = scope, boundary, ear, now, beat
        self.model, self.calm = model, calm or model    # The second is the same model at half the price, for questions that can wait.
        self.queue: asyncio.Queue[tuple[int, bytes] | int] = asyncio.Queue(maxsize=WAITING)
        self.room, self.watcher = Room(), Watcher()
        self.on = self.alerts = self.watched = self.roman = self.words = False
        self.came: dict[int, float] = {}        # piece -> when it arrived
        self.quick: set[asyncio.Task[None]] = set()
        self.kinds: list[str] = []
        self.rules: list[str] = []
        self.whole = True           # Every second has been heard so far.
        self.expected = 0
        self.last: int | None = None
        self.trouble: str | None = None
        self.usage: list[dict[str, Any]] = []
        self.asked_at = self.paid_at = self.wrote_at = self.now()
        self.failures = 0
        self.reading: dict[bool, asyncio.Task[None]] = {}       # The question that is being answered: True for one in a hurry.

    def put(self, item: tuple[int, bytes] | int) -> None:
        try:
            self.queue.put_nowait(item)
        except asyncio.QueueFull:
            self.whole = False

    async def call(self, action: str, payload: dict[str, Any]) -> dict[str, Any]:
        return await self.boundary.call(action, {**self.scope, **payload})

    async def run(self) -> bool:
        """Follows the conversation to its end. False when it is not to be followed."""
        self.ear = self.make(self._say)
        started = await self.call('live_start', {'provider': self.ear.provider, 'model': self.ear.model})
        if started.get('live') is not True:
            return False
        self.on = True
        self._settings(started)
        self.words = started.get('quick') is True       # The database can change an alert afterwards (migration 0686).
        self.roman, self.rules = started.get('final') is True, [r for r in started.get('rules') or [] if isinstance(r, str)]
        self.watcher.next = int(started.get('next_line') or 1)
        self.whole = self.watcher.next == 1
        beating = asyncio.create_task(self._beating())
        try:
            await self._listen()
        except TimeoutError:
            self.whole = False
        except Deaf as exc:
            self.whole, self.trouble = False, exc.code
        finally:
            await self._finish(beating)
        return True

    async def _listen(self) -> None:
        while self.on:
            item = await self._next()
            if isinstance(item, int):
                self.last = item
                self.whole = self.whole and item == self.expected - 1
                return
            sequence, pcm = item
            if sequence < self.expected:
                continue                    # Sent twice by the phone.
            self.whole = self.whole and sequence == self.expected
            self.expected = sequence + 1
            self.came[sequence] = self.now()
            speaking = self.room.speaking(pcm)
            await self.ear.hear(pcm, sequence * 2000, speaking)
        self.whole = False                  # Switched off on the way.

    async def _next(self) -> tuple[int, bytes] | int:
        since = self.now()
        while True:
            try:
                async with asyncio.timeout(self.QUIET):
                    return await self.queue.get()
            except TimeoutError:
                if not self.on or self.now() - since >= SILENT_SECONDS:
                    raise
                await self.ear.close()      # The last words before the pause come now, and nothing is paid for while it lasts.

    def _say(self, start: int, end: int, text: str, voice: str | None, language: str | None) -> None:
        n = self.watcher.add(start, end, text, voice, language, self.room.level)
        now = self.now()
        self.watcher.at[n] = (self.came.get(max(0, end - 1) // 2000, now), now)
        alert = self.watcher.quick(n, self.kinds) if self.alerts and self.words else None
        if alert:
            task = asyncio.create_task(self._at_once(alert))
            self.quick.add(task)
            task.add_done_callback(self.quick.discard)

    async def _at_once(self, alert: dict[str, Any]) -> None:
        alert_id = await self._alert(alert)
        if alert_id:
            self.watcher.to_check(alert, alert_id)

    async def _alert(self, alert: dict[str, Any]) -> str | None:
        """Makes an alert, or changes one. The line has to be there before the alert that quotes it."""
        await self._write()
        heard, text = self.watcher.at.get(alert.get('n') or 0, (self.now(), self.now()))
        try:
            answer = await self.call('live_alert', {**alert, 'heard_ms': round((self.now() - heard) * 1000), 'text_ms': round((self.now() - text) * 1000)})
            return answer.get('alert_id') if answer.get('accepted') is True else None
        except Exception:
            return None

    def _settings(self, answer: dict[str, Any]) -> None:
        self.alerts, self.watched = answer.get('alerts') is True, answer.get('watched') is True
        self.kinds = [k for k in answer.get('kinds') or [] if isinstance(k, str)] if self.alerts else []
        if answer.get('live') is False:
            self.on = False

    async def _beating(self) -> None:
        while True:
            await asyncio.sleep(self.beat)
            await self._write()
            hurry = self.watcher.hot or self.watched or bool(self.watcher.checks)
            # A question at half the price may take a minute. One that cannot wait goes out beside it.
            busy = [task for quick, task in self.reading.items() if not task.done() and (quick or not hurry)]
            # The AI is asked about an alert of the words once that alert is there, or it would make a second one.
            if not busy and not self.quick and self.watcher.due(self.now() - self.asked_at, self.watched, self.alerts):
                self.reading[hurry] = asyncio.create_task(self._read(hurry))

    async def _write(self) -> None:
        """Tells the database what is new. What could not be written is written next time."""
        watcher, batch = self.watcher, sorted(self.watcher.dirty)[:200]
        if self.now() - self.paid_at >= 60:
            self._pay()
        if not batch and not self.usage and not watcher.news and self.now() - self.wrote_at < STILL_HERE_SECONDS:
            return
        self.wrote_at = self.now()
        usage, self.usage = self.usage, []
        watcher.dirty -= set(batch)
        news, watcher.news = watcher.news, False
        try:
            self._settings(await self.call('live_lines', {'lines': [watcher.lines[n] for n in batch], 'usage': usage[:10], **({'people': watcher.seen()} if news else {})}))
            self.usage = usage[10:] + self.usage
            self.failures = 0
        except Exception:
            watcher.dirty |= set(batch)
            watcher.news = watcher.news or news
            self.usage = usage + self.usage
            self.failures += 1
            if self.failures >= FAILURES:
                self.on = False

    def _pay(self) -> None:
        self.paid_at = self.now()
        for provider, model, seconds in self.ear.bills():
            self.usage += speech(provider, model, seconds, 'live')

    async def _read(self, hurry: bool = True) -> None:
        self.asked_at = self.now()
        model = self.model if hurry else self.calm
        ask, question = self.watcher.question()
        alert, verdicts = None, []
        for last in (False, True):
            try:
                answer = await model.complete(prompt(self.kinds, self.rules, self.roman), question)
                alert = self.watcher.answer(ask, answer, self.kinds)
                verdicts = self.watcher.verdicts(answer)
                break
            except Exception:
                if last:                    # These lines go into the next question. Provider words are never logged.
                    self.watcher.again(ask)
                    self.watcher.checks.clear()     # Those alerts stay as the words made them.
            finally:
                self.usage += taken('watch', model)
        for change in [*verdicts, *([alert] if alert else [])]:
            await self._alert(change)

    async def _finish(self, beating: asyncio.Task[None]) -> None:
        beating.cancel()
        await asyncio.gather(beating, *self.quick, *self.reading.values(), return_exceptions=True)
        try:
            await self.ear.close()
        except Exception:
            self.whole = False
        await asyncio.gather(*self.quick, return_exceptions=True)
        self.whole = self.whole and not self.ear.lost and self.last is not None
        for _ in range(5):
            if not self.watcher.unread and not self.watcher.checks:
                break
            await self._read()
        # Lines without English would be worse than listening again.
        complete = self.whole and not self.watcher.unread and self.watcher.trustworthy(sindhi=self.ear.provider != 'soniox')
        self._pay()
        for _ in range(8):
            if self.watcher.dirty or self.watcher.news:
                await self._write()
        for wait in (1, 3, 8, None):
            try:
                await self.call('live_end', {'complete': complete and not self.watcher.dirty, 'last_sequence': self.last, 'error_reason': self.trouble, 'usage': self.usage[:10]})
                return
            except Exception:
                if wait is None:
                    return                  # The database closes it by itself after a while.
                await asyncio.sleep(wait * self.beat)


class Desk:
    """All conversations that are going on."""
    def __init__(self, boundary: Boundary, ear: Callable[[Say], Ear], model: Any, calm: Any = None, **options: Any):
        self.boundary, self.ear, self.model, self.calm, self.options = boundary, ear, model, calm, options
        self.open: dict[str, Conversation] = {}
        self.tasks: set[asyncio.Task[None]] = set()
        self.aside: dict[str, float] = {}

    def take(self, scope: dict[str, str], item: tuple[int, bytes] | int) -> None:
        key, now = scope['session_id'], time.monotonic()
        if key not in self.open:
            self.aside = {k: until for k, until in self.aside.items() if until > now}
            if isinstance(item, int) or key in self.aside or len(self.open) >= LIMIT:
                return
            self.open[key] = Conversation(scope, self.boundary, self.ear, self.model, self.calm, **self.options)
            task = asyncio.create_task(self._follow(key))
            self.tasks.add(task)
            task.add_done_callback(self.tasks.discard)
        self.open[key].put(item)

    async def _follow(self, key: str) -> None:
        conversation = self.open[key]
        wait = ASIDE_SECONDS
        try:
            if await conversation.run() and conversation.trouble:
                wait = 600                  # The speech service refused: not again with every two seconds.
        except Exception:
            pass
        finally:
            if self.open.get(key) is conversation:
                del self.open[key]
            self.aside[key] = time.monotonic() + wait

    async def stop(self) -> None:
        for conversation in self.open.values():
            conversation.on = False
            conversation.whole = False
        for task in self.tasks:
            task.cancel()
        await asyncio.gather(*self.tasks, return_exceptions=True)


def create_live(token: str, desk: Desk) -> FastAPI:
    if not token:
        raise ValueError('Token required')

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        yield
        await desk.stop()
    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None, lifespan=lifespan)

    @app.get('/healthz')
    async def health():
        return {'status': 'alive', 'open': len(desk.open)}

    @app.post('/v1/live')
    async def piece(request: Request):
        """Two seconds of audio (the body, with its number in the header), or the end of a recording (no body, the last number)."""
        if not hmac.compare_digest(request.headers.get('authorization', ''), 'Bearer ' + token):
            return JSONResponse({'error': 'unauthorized'}, status_code=401)
        try:
            header = json.loads(request.headers.get('x-recording', ''))
            scope = {key: str(UUID(header[key])) for key in SCOPE}
            number, end = header['sequence'], header.get('end') is True
            body = b''
            async for part in request.stream():
                body += part
                if len(body) > MAX_CHUNK:
                    raise ValueError
            if type(number) is not int or not (-1 if end else 0) <= number < 7200 or (not end and (not body or len(body) % 2)):
                raise ValueError
        except (ValueError, KeyError, TypeError, AttributeError):
            return JSONResponse({'error': 'invalid_piece'}, status_code=422)
        desk.take(scope, number if end else (number, body))
        return JSONResponse({'taken': True}, status_code=202)
    return app
