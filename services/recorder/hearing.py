"""Speech to text while people are still talking, by Soniox, Sarvam or both. live.py gives them the audio two seconds at a time.

soniox  A live stream that also tells the voices apart. The cheapest. No Sindhi. A stream is paid for as long as it is open,
        so it is closed when nobody has spoken for a minute and opened again with the next word.
both    Soniox says who speaks and when, Sarvam writes the words of each turn. One line is one person, in the words of the service
        that knows Indian languages better, Sindhi too. Costs both. When Soniox will not go on, Sarvam carries on alone.
sarvam  The key that already turns finished chats into text. Each sentence is cut out at a pause and sent as a short clip,
        so silence costs nothing. It does not tell voices apart; the words decide then (watch.py).
Formats follow the official libraries (soniox 2.13.0, sarvamai 0.1.52). Audio, text and keys are never logged.
"""
from __future__ import annotations

import asyncio
import json
import math
import sys
import time
from array import array
from bisect import bisect_right
from collections import Counter, deque
from collections.abc import Callable
from operator import mul, sub
from typing import Any, Protocol

import httpx
from websockets.asyncio.client import connect
from websockets.exceptions import InvalidStatus, WebSocketException

from recorder import wav

BYTES_PER_MS = 32
FRAME_MS = 100
FRAME = FRAME_MS * BYTES_PER_MS
ABOVE_DB = 5.0          # A voice rises this much above the steady noise of the room.
LOUD_ROOM_DB = -40.0    # Noise is never taken to be louder than this, or a talk that starts at once would pass for noise.
MUTE_DB = -75.0
TERMS = ('MK Jewels', 'polki', 'kundan', 'jadau', 'meenakari', 'temple jewellery', 'bridal set', 'mangalsutra', 'choker', 'rani haar', 'bangles', 'kada', 'jhumka', 'chandbali',
         'maang tikka', 'nath', 'solitaire', 'rose gold', 'platinum', 'lab grown', 'emerald', 'hallmark', 'HUID', 'BIS', 'IGI', 'GIA', 'certificate', 'making charges', 'wastage', 'tunch',
         '22 karat', '18 karat', 'carat', 'tola', 'gold rate', 'buyback', 'old gold exchange', 'discount', 'lakh', 'GST')
REFUSED = {400: 'speech_request_refused', 401: 'speech_key_refused', 402: 'speech_no_credit', 403: 'speech_key_refused'}


class Deaf(Exception):
    """The service will not go on, whatever is sent. `code` says why in the words of check.py."""
    def __init__(self, code: str):
        self.code = code
        super().__init__(code)


# start and end in ms of the recording, the words, the voice (None: not told apart) and the language.
Say = Callable[[int, int, str, str | None, str | None], None]


class Ear(Protocol):
    provider: str
    model: str
    lost: bool                                  # Something was said that no text was returned for.
    async def hear(self, pcm: bytes, at_ms: int, speaking: list[bool]) -> None: ...
    async def close(self) -> None: ...          # Everything heard so far has been said after this.
    def bills(self) -> list[tuple[str, str, float]]: ...    # Service, model and seconds to pay for since the last time it was asked.


class Room:
    """Tells talking from the noise of the shop, a tenth of a second at a time."""
    def __init__(self) -> None:
        self.sound: deque[float] = deque(maxlen=600)
        self.change: deque[float] = deque(maxlen=600)
        self.level = MUTE_DB                    # Loudness of the last piece, for who is nearer to the phone.

    def speaking(self, pcm: bytes) -> list[bool]:
        def decibel(values: Any) -> float:
            return 10 * math.log10(sum(map(mul, values, values)) / max(len(values), 1) / 32768.0 ** 2 + 1e-12)
        frames = []
        for at in range(0, len(pcm) - 1, FRAME):
            part = array('h', pcm[at:at + FRAME])
            if sys.byteorder == 'big':
                part.byteswap()
            frames.append((decibel(part[::8]), decibel(list(map(sub, part[1::8], part[::8])) or [0])))
        for sound, change in frames:
            if sound > -119:                    # Pure zeros are a pause in the recording and say nothing about the room.
                self.sound.append(sound)
                self.change.append(change)
        floors = [min(LOUD_ROOM_DB - lower, sorted(seen)[len(seen) // 10]) if seen else LOUD_ROOM_DB for seen, lower in ((self.sound, 0), (self.change, 6))]
        found = [(sound > floors[0] + ABOVE_DB or change > floors[1] + ABOVE_DB) and sound > MUTE_DB for sound, change in frames]
        loud = [sound for (sound, _), spoken in zip(frames, found) if spoken]
        self.level = sum(loud) / len(loud) if loud else MUTE_DB
        return found


class SonioxEar:
    provider = 'soniox'
    IDLE_MS = 60_000
    TRIES = 6

    def __init__(self, key: str, say: Say, host: str = 'stt-rt.in.soniox.com', model: str = 'stt-rt-v6', languages: tuple[str, ...] = ('en', 'hi', 'mr', 'gu'), terms: tuple[str, ...] = TERMS,
                 opener: Callable[..., Any] = connect, pause: Callable[[float], Any] = asyncio.sleep, now: Callable[[], float] = time.monotonic):
        if not key or not model or not host or '/' in host:
            raise ValueError('Soniox key, model and host required')
        self.key, self.say, self.url, self.model, self.languages, self.terms = key, say, f'wss://{host}/transcribe-websocket', model, languages, terms
        self.opener, self.pause, self.now = opener, pause, now
        self.lost = False
        self.ws: Any = None
        self.reading: asyncio.Task[None] | None = None
        self.before: tuple[bytes, int] | None = None
        self.quiet = self.stream = 0
        self.failed = 0
        self.seconds, self.since = 0.0, None
        self.run: dict[str, Any] | None = None
        self._fresh()

    def _fresh(self) -> None:
        self.anchors: list[tuple[int, int]] = []                # (ms of the stream, ms of the recording)
        self.kept: deque[tuple[int, bytes, int]] = deque()      # Sent, but its words are not final yet: sent again after a break.
        self.sent = self.final = 0
        self.ended: str | None = None

    async def hear(self, pcm: bytes, at_ms: int, speaking: list[bool]) -> None:
        self.quiet = 0 if any(speaking) else self.quiet + len(pcm) // BYTES_PER_MS
        if self.ws is None:
            if self.quiet:
                self.before = (pcm, at_ms)
                return
            await self._open([*([self.before] if self.before else []), (pcm, at_ms)])
            self.before = None
        elif self.quiet >= self.IDLE_MS:
            await self.close()
        else:
            await self._send(pcm, at_ms)

    async def _open(self, audio: list[tuple[bytes, int]]) -> None:
        while True:
            self._fresh()
            self.stream += 1
            try:
                self.ws = await self.opener(self.url, additional_headers={'Authorization': 'Bearer ' + self.key}, open_timeout=10, max_size=4 * 1024 * 1024)
                self.since = self.now()
                await self.ws.send(json.dumps({
                    'model': self.model, 'audio_format': 'pcm_s16le', 'sample_rate': 16000, 'num_channels': 1, 'language_hints': list(self.languages),
                    'enable_speaker_diarization': True, 'enable_language_identification': True, 'enable_endpoint_detection': True,
                    'context': {'general': [{'key': 'domain', 'value': 'Jewellery shop in India'}, {'key': 'topic', 'value': 'A salesperson and a customer, often Hindi mixed with English'}],
                                'terms': list(self.terms)}}))
                self.reading = asyncio.create_task(self._read(self.ws))
                for pcm, at_ms in audio:
                    await self._raw(pcm, at_ms)
                return
            except InvalidStatus as exc:
                await self._drop()
                code = REFUSED.get(exc.response.status_code)
                if code and exc.response.status_code != 400:
                    raise Deaf(code) from None
            except (OSError, TimeoutError, WebSocketException):
                await self._drop()
            await self._again()

    async def _again(self) -> None:
        self.failed += 1
        if self.failed >= self.TRIES:
            raise Deaf('speech_unavailable')
        await self.pause(min(20, 2 ** self.failed))

    async def _raw(self, pcm: bytes, at_ms: int) -> None:
        self.anchors.append((self.sent, at_ms))
        self.sent += len(pcm) // BYTES_PER_MS
        self.kept.append((self.sent, pcm, at_ms))
        await self.ws.send(pcm)

    async def _send(self, pcm: bytes, at_ms: int) -> None:
        try:
            if self.reading is None or self.reading.done():
                raise ConnectionError
            await self._raw(pcm, at_ms)
        except (OSError, WebSocketException):
            if not self.kept or self.kept[-1][2] != at_ms:
                self.kept.append((self.sent + len(pcm) // BYTES_PER_MS, pcm, at_ms))
            await self._resume()

    def _rest(self) -> list[tuple[bytes, int]]:
        """What was sent and is not final, without the part of the first piece that is."""
        rest = []
        for end, pcm, at_ms in self.kept:
            done = max(0, self.final - (end - len(pcm) // BYTES_PER_MS))
            if done * BYTES_PER_MS < len(pcm):
                rest.append((pcm[done * BYTES_PER_MS:], at_ms + done))
        return rest

    async def _resume(self) -> None:
        rest, why = self._rest(), self.ended
        await self._drop()
        if why in REFUSED.values():
            raise Deaf(why)
        self._flush()
        await self._again()
        await self._open(rest)

    async def _read(self, ws: Any) -> None:
        async for raw in ws:
            event = json.loads(raw)
            if event.get('error_code'):
                self.ended = REFUSED.get(event['error_code'], 'speech_unavailable')
                return
            for token in event.get('tokens') or []:
                self._token(token)
            if type(event.get('final_audio_proc_ms')) is int:
                self.failed = 0
                self.final = max(self.final, event['final_audio_proc_ms'])
                while self.kept and self.kept[0][0] <= self.final:
                    self.kept.popleft()
            if event.get('finished'):
                self.ended = 'finished'
                return

    def _token(self, token: dict[str, Any]) -> None:
        text = token.get('text')
        if not token.get('is_final') or not isinstance(text, str) or token.get('translation_status') == 'translation':
            return
        if text in ('<end>', '<fin>'):
            self._flush()
            return
        voice, start, end = token.get('speaker'), token.get('start_ms'), token.get('end_ms')
        run = self.run
        if run and (run['voice'] != voice or (len(run['text']) >= 200 and text[:1].isspace()) or (type(start) is int and start - run['end'] > 4000)):
            self._flush()
            run = None
        if run is None:
            start = start if type(start) is int else self.final
            run = self.run = {'voice': voice, 'start': start, 'end': start, 'text': '', 'languages': Counter()}
        run['text'] += text
        run['end'] = max(run['end'], end if type(end) is int else run['end'])
        if isinstance(token.get('language'), str):
            run['languages'][token['language']] += len(text)

    def _flush(self) -> None:
        run, self.run = self.run, None
        text = ' '.join(run['text'].split()) if run else ''
        if not any(c.isalnum() for c in text):
            return
        language = run['languages'].most_common(1)
        self.say(self._time(run['start']), self._time(run['end']), text, f"{self.stream}-{run['voice']}"[:20] if run['voice'] else None, language[0][0] if language else None)

    def open_from(self) -> int | None:
        """Where the turn began that is being written at this moment."""
        return self._time(self.run['start']) if self.run else None

    def _time(self, ms: int) -> int:
        """Milliseconds of this stream as milliseconds of the recording."""
        if not self.anchors:
            return ms
        stream, record = self.anchors[max(0, bisect_right(self.anchors, (ms, 1 << 60)) - 1)]
        return record + ms - stream

    async def close(self) -> None:
        if self.ws is None:
            return
        try:
            await self.ws.send('')              # An empty text frame: no more audio. The last words follow, then "finished".
            async with asyncio.timeout(15):
                await asyncio.shield(self.reading)
        except (OSError, TimeoutError, WebSocketException):
            pass
        if self.ended != 'finished':
            self.lost = self.lost or bool(self._rest())
        await self._drop()
        self._flush()

    async def _drop(self) -> None:
        if self.reading is not None:
            self.reading.cancel()
            await asyncio.gather(self.reading, return_exceptions=True)
            self.reading = None
        ws, self.ws = self.ws, None
        if self.since is not None:
            self.seconds, self.since = self.seconds + self.now() - self.since, None
        if ws is not None:
            try:
                await ws.close()
            except Exception:
                pass

    def paid(self) -> float:
        if self.since is not None:
            now = self.now()
            self.seconds, self.since = self.seconds + now - self.since, now
        seconds, self.seconds = self.seconds, 0.0
        return seconds

    def bills(self) -> list[tuple[str, str, float]]:
        return [(self.provider, self.model, self.paid())]


class SarvamEar:
    provider = 'sarvam'
    URL = 'https://api.sarvam.ai/speech-to-text'
    PAUSE, SHORT_PAUSE = 5, 12          # Tenths of a second of quiet that end a sentence: after 2.5 seconds of talk, and before.
    ENOUGH, LONGEST = 25, 140           # Sarvam takes clips up to 30 seconds; nobody should wait that long for the words.

    def __init__(self, key: str, say: Say, model: str = 'saaras:v4', language: str = 'unknown', keyterms: tuple[str, ...] = TERMS,
                 client: httpx.AsyncClient | None = None, pause: Callable[[float], Any] = asyncio.sleep):
        if not key or not model:
            raise ValueError('Sarvam key and model required')
        self.key, self.say, self.model, self.pause = key, say, model, pause
        self.fields = {'model': model, 'mode': 'codemix', 'language_code': language, **({'keyterms': json.dumps(list(keyterms)[:50])} if keyterms else {})}
        self.client = client or httpx.AsyncClient(timeout=httpx.Timeout(10, read=30), follow_redirects=False)
        self.lost = False
        self.seconds = 0.0
        self.refused: str | None = None
        self.clips: asyncio.Queue[tuple[int, bytes] | None] = asyncio.Queue()
        self.writing: asyncio.Task[None] | None = None
        self.near: deque[bytes] = deque(maxlen=3)   # The 0.3 seconds before the first word.
        self.next_ms = 0
        self._new()

    def _new(self) -> None:
        self.clip, self.start, self.talk, self.still, self.levels = bytearray(), 0, 0, 0, []

    async def hear(self, pcm: bytes, at_ms: int, speaking: list[bool]) -> None:
        if self.refused:
            raise Deaf(self.refused)
        if abs(at_ms - self.next_ms) > FRAME_MS:    # The recording was paused here.
            self._cut()
            self.near.clear()
        self.next_ms = at_ms + len(pcm) // BYTES_PER_MS
        for index, spoken in enumerate(speaking):
            frame = pcm[index * FRAME:(index + 1) * FRAME]
            if not self.clip:
                if not spoken:
                    self.near.append(frame)
                    continue
                self.start = at_ms + index * FRAME_MS - sum(map(len, self.near)) // BYTES_PER_MS
                self.clip = bytearray(b''.join(self.near))
                self.near.clear()
            self.clip += frame
            self.talk, self.still = self.talk + spoken, 0 if spoken else self.still + 1
            self.levels.append(spoken)
            if self.still >= (self.PAUSE if self.talk >= self.ENOUGH else self.SHORT_PAUSE):
                self._cut()
            elif len(self.levels) >= self.LONGEST:
                # Nobody paused: cut at the last short gap, or right here.
                gap = next((at for at in range(len(self.levels) - 1, self.LONGEST // 2, -1) if not self.levels[at]), None)
                self._cut(None if gap is None else len(self.clip) - (len(self.levels) - gap) * FRAME)

    def _cut(self, at: int | None = None) -> None:
        clip, start = bytes(self.clip), self.start
        if at is None and self.still > 3:
            clip = clip[:len(clip) - (self.still - 3) * FRAME]      # Quiet is paid for too.
        rest = clip[at:] if at is not None and 0 < at < len(clip) else b''
        enough = self.talk >= 3
        levels = self.levels[len(self.levels) - len(rest) // FRAME:] if rest else []
        self._new()
        if rest:
            clip = clip[:len(clip) - len(rest)]
            self.clip, self.start, self.talk, self.levels = bytearray(rest), start + len(clip) // BYTES_PER_MS, sum(levels), levels
        if clip and enough:
            self.clips.put_nowait((start, clip))
            if self.writing is None:
                self.writing = asyncio.create_task(self._write())

    async def _write(self) -> None:
        """One clip after the other, so the lines stay in order."""
        while (item := await self.clips.get()) is not None:
            if self.refused:
                continue
            start, clip = item
            try:
                answer = await self._ask(clip)
            except Deaf as exc:
                self.lost = True
                if exc.code not in ('speech_unavailable', 'speech_request_refused'):    # Those are about this one clip.
                    self.refused = exc.code
                continue
            self.seconds += len(clip) / BYTES_PER_MS / 1000
            text = ' '.join(str(answer.get('transcript') or '').split())
            if any(c.isalnum() for c in text):
                language = answer.get('language_code')
                self.say(start, start + len(clip) // BYTES_PER_MS, text, None, language if isinstance(language, str) else None)

    async def _ask(self, clip: bytes) -> dict[str, Any]:
        for wait in (1, 3, 8, None):
            try:
                response = await self.client.post(self.URL, headers={'api-subscription-key': self.key}, data=self.fields, files={'file': ('clip.wav', wav(clip), 'audio/wav')})
                if response.status_code == 200 and isinstance(answer := response.json(), dict):
                    return answer
                if response.status_code in REFUSED:
                    raise Deaf(REFUSED[response.status_code] if b'invalid_api_key' in response.content or response.status_code != 403 else 'speech_not_allowed')
            except (httpx.HTTPError, ValueError):
                pass
            if wait is None:
                break
            await self.pause(wait)
        raise Deaf('speech_unavailable')

    async def close(self) -> None:
        self._cut()
        if self.writing is not None:
            self.clips.put_nowait(None)
            try:
                async with asyncio.timeout(60):
                    await self.writing
            except TimeoutError:
                self.lost = True
            self.writing = None

    def paid(self) -> float:
        seconds, self.seconds = self.seconds, 0.0
        return seconds

    def bills(self) -> list[tuple[str, str, float]]:
        return [(self.provider, self.model, self.paid())]


class BothEar:
    """Soniox cuts the talk into turns, Sarvam writes them down."""
    provider = 'soniox+sarvam'
    EDGE_MS = 150           # A little before and after a turn, or its first sound is lost.
    SHORTEST_MS, LONGEST_MS = 400, 28_000
    KEPT_MS = 90_000        # So much audio is at hand for turns that are still to come.
    MISSED_MS, MISSED_TALK = 8_000, 10      # Talk of a second that Soniox said nothing about for so long, such as Sindhi, goes to Sarvam without a voice.
    STRETCH_MS = 14_000
    AT_ONCE = 4

    def __init__(self, soniox: Callable[[Say], SonioxEar], sarvam: Callable[[Say], SarvamEar], say: Say):
        self.say, self.turns, self.words = say, soniox(self._turn), sarvam(say)
        self.model = f'{self.turns.model}+{self.words.model}'
        self.alone = self.lost = False
        self.audio: deque[tuple[int, bytes]] = deque()
        self.talk: deque[int] = deque()         # Tenths of a second with talk that no turn has covered yet, in ms.
        self.until = 0                          # The end of the last turn.
        self.gate = asyncio.Semaphore(self.AT_ONCE)
        self.order: asyncio.Queue[asyncio.Task[Callable[[], None] | None] | None] = asyncio.Queue()
        self.writing: asyncio.Task[None] | None = None

    async def hear(self, pcm: bytes, at_ms: int, speaking: list[bool]) -> None:
        if self.alone:
            await self.words.hear(pcm, at_ms, speaking)
            return
        self.audio.append((at_ms, pcm))
        while self.audio and self.audio[0][0] < at_ms - self.KEPT_MS:
            self.audio.popleft()
        self.talk.extend(at_ms + i * FRAME_MS for i, spoken in enumerate(speaking) if spoken)
        try:
            await self.turns.hear(pcm, at_ms, speaking)
        except Deaf:
            # What Soniox had not finished is written by Sarvam, and so is the rest of the chat.
            self.alone = True
            self._missed(at_ms + self.MISSED_MS + 2000, 1)
            return
        self._missed(at_ms)

    def _missed(self, now: int, least: int | None = None) -> None:
        """Talk without a turn, one stretch at a time. What Soniox is writing at this moment is not missed."""
        open_from = self.turns.open_from()
        until = now - self.MISSED_MS if open_from is None else min(now - self.MISSED_MS, open_from)
        while self.talk and self.talk[0] < until:
            count, start = 1, self.talk[0]
            while count < len(self.talk) and self.talk[count] - self.talk[count - 1] <= 1500 and self.talk[count] - start < self.STRETCH_MS:
                count += 1
            last = self.talk[count - 1]
            if last >= until and last - start < self.STRETCH_MS - 2 * FRAME_MS:
                return                  # It is still going on.
            for _ in range(count):
                self.talk.popleft()
            if count >= (least or self.MISSED_TALK):
                self._write_down(start, last + FRAME_MS, '', None, None)

    def _turn(self, start: int, end: int, text: str, voice: str | None, language: str | None) -> None:
        before = [ms for ms in self.talk if ms < start - 500]
        self.talk = deque([*before, *(ms for ms in self.talk if ms >= end + 300)])
        self._write_down(start, end, text, voice, language)

    def _write_down(self, start: int, end: int, text: str, voice: str | None, language: str | None) -> None:
        clip = self._clip(max(start - self.EDGE_MS, min(self.until, start)), end + self.EDGE_MS)
        self.until = max(self.until, end)
        self.order.put_nowait(asyncio.create_task(self._words(clip, start, end, text, voice, language)))
        if self.writing is None or self.writing.done():
            self.writing = asyncio.create_task(self._in_order())

    def _clip(self, start: int, end: int) -> bytes:
        out = bytearray()
        for at_ms, pcm in self.audio:
            a, z = max(0, start - at_ms) * BYTES_PER_MS, min(len(pcm), (end - at_ms) * BYTES_PER_MS)
            if z > a:
                out += pcm[a:z]
        return bytes(out)

    async def _words(self, clip: bytes, start: int, end: int, text: str, voice: str | None, language: str | None) -> Callable[[], None] | None:
        if self.SHORTEST_MS * BYTES_PER_MS <= len(clip) <= self.LONGEST_MS * BYTES_PER_MS and not self.words.refused:
            try:
                async with self.gate:
                    answer = await self.words._ask(clip)
                self.words.seconds += len(clip) / BYTES_PER_MS / 1000
                written = ' '.join(str(answer.get('transcript') or '').split())
                if any(c.isalnum() for c in written):
                    code = answer.get('language_code')
                    text, language = written, code if isinstance(code, str) else language
            except Deaf as exc:
                if exc.code not in ('speech_unavailable', 'speech_request_refused'):
                    self.words.refused = exc.code       # Soniox's own words from now on.
                self.lost = self.lost or not text
        return (lambda: self.say(start, end, text, voice, language)) if text else None

    async def _in_order(self) -> None:
        while (task := await self.order.get()) is not None:
            if say := await task:
                say()

    async def close(self) -> None:
        if not self.alone:
            await self.turns.close()
            self._missed(1 << 40)
        if self.writing is not None:
            self.order.put_nowait(None)
            try:
                async with asyncio.timeout(60):
                    await self.writing
            except TimeoutError:
                self.lost = True
            self.writing = None
        if self.alone:
            await self.words.close()
        self.lost = self.lost or self.turns.lost and not self.alone or self.words.lost

    def bills(self) -> list[tuple[str, str, float]]:
        return [*self.turns.bills(), *self.words.bills()]
