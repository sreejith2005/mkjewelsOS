"""Speech to text and speakers by Sarvam (Indian company, Indian languages), for a server without a GPU.

One finished conversation becomes one Batch job: create, upload, start, wait, download. `codemix` writes Hindi in
Devanagari and English words in English letters, and `keyterms` tells the model the words of a jewellery shop.
Sarvam is paid for every second it hears, so long silences are left out before the upload and the times are put right afterwards.
The interface follows the official SDK (sarvamai 0.1.52). Audio, text, links and the key are never logged; a refusal
is reported as one of the speech_* codes, which services/recorder/check.py explains in words.
"""
from __future__ import annotations

import json
import math
import re
import struct
import sys
import time
from array import array
from collections.abc import Callable, Iterator, Sequence
from ipaddress import ip_address
from operator import mul, sub
from typing import Any
from urllib.parse import urlsplit

import httpx

from processor import SAMPLE_RATE, Fault, Piece, Turn

API = 'https://api.sarvam.ai/speech-to-text/job/v1'
BYTES_PER_SECOND = SAMPLE_RATE * 2
PART_BYTES = 6600 * BYTES_PER_SECOND    # Sarvam takes files up to 2 hours.
SLICE = 1024 * 1024
LINE = 240     # Characters. A longer turn becomes several lines, each with its own time.
MAX_RESULT = 16 * 1024 * 1024
FRAME = BYTES_PER_SECOND // 10     # Silence is judged in tenths of a second.
ABOVE_DB = 4.0        # Speech rises and falls by far more than this above the noise of the room; an air conditioner does not.
MUTE_DB = -80.0       # Below this there is nothing to hear, whatever the room sounds like.
QUIET_FRAMES = 25     # Only a silence of 2.5 seconds or more is left out,
EDGE_FRAMES = 5       # and half a second of it stays on each side, so no word is clipped.
WORTH = 0.05          # Less than this share is not worth a cut.
REFUSALS = {401: 'speech_key_refused', 402: 'speech_no_credit', 403: 'speech_key_refused', 429: 'speech_busy'}
# At most 50, each up to 64 characters. PROCESSOR_KEYTERMS replaces them.
KEYTERMS = ('MK Jewels', 'gold', 'diamond', 'polki', 'kundan', 'jadau', 'meenakari', 'antique', 'temple jewellery', 'bridal set', 'mangalsutra', 'necklace', 'choker',
            'rani haar', 'bangles', 'kada', 'jhumka', 'chandbali', 'maang tikka', 'nath', 'pendant', 'solitaire', 'engagement ring', 'rose gold', 'white gold', 'platinum',
            'lab grown', 'emerald', 'ruby', 'hallmark', 'HUID', 'BIS', 'IGI', 'GIA', 'certificate', 'making charges', 'wastage', 'tunch', 'karat', '22 karat', '18 karat',
            'carat', 'tola', 'gram', 'gold rate', 'buyback', 'old gold exchange', 'discount', 'lakh', 'GST')


def wav_header(size: int) -> bytes:
    return b'RIFF' + struct.pack('<I', 36 + size) + b'WAVEfmt ' + struct.pack('<IHHIIHH', 16, 1, 1, SAMPLE_RATE, BYTES_PER_SECOND, 2, 16) + b'data' + struct.pack('<I', size)


def levels(pcm: bytes | bytearray) -> tuple[list[float], list[float]]:
    """Loudness of every tenth of a second in dB (every eighth sample is enough), measured twice: on the sound itself, and on its
    change from sample to sample, where the rumble of an air conditioner no longer covers a soft voice."""
    def decibel(values: Sequence[int]) -> float:
        return 10 * math.log10(sum(map(mul, values, values)) / max(len(values), 1) / 32768.0 ** 2 + 1e-12)
    samples = memoryview(pcm)[:len(pcm) // 2 * 2].cast('h')
    sound, change = [], []
    for at in range(0, len(samples), FRAME // 2):
        frame = array('h', samples[at:at + FRAME // 2])
        if sys.byteorder == 'big':
            frame.byteswap()
        sound.append(decibel(frame[::8]))
        change.append(decibel(list(map(sub, frame[1::8], frame[::8]))))
    return sound, change


def steady(loud: list[float]) -> list[bool]:
    """Which tenths of a second do not rise above the steady noise around them."""
    found: list[bool] = []
    for block in range(0, len(loud), 100):      # The noise of the room, judged anew every ten seconds from the minute around it.
        # A pause in the recording is pure zeros (-120) and says nothing about the room.
        near = sorted(max(level, MUTE_DB) for level in loud[max(0, block - 250):block + 350] if level > -119)
        floor = near[len(near) // 10] + ABOVE_DB if near else MUTE_DB
        found.extend(level <= floor for level in loud[block:block + 100])
    return found


def spoken(pcm: bytes | bytearray) -> list[tuple[int, int]]:
    """The parts of the recording worth sending, as byte ranges. Everything when there is little silence; nothing when there is only silence.

    A stretch counts as silence only when for 2.5 seconds not one tenth of a second rises above the steady noise around it.
    """
    quiet = [a and b for a, b in zip(*map(steady, levels(pcm)))]
    cuts: list[tuple[int, int]] = []
    start = 0
    for at in range(len(quiet) + 1):
        if at < len(quiet) and quiet[at]:
            continue
        if at - start >= QUIET_FRAMES:
            cuts.append((0 if start == 0 else start + EDGE_FRAMES, at if at == len(quiet) else at - EDGE_FRAMES))
        start = at + 1
    if sum(b - a for a, b in cuts) < WORTH * len(quiet):
        return [(0, len(pcm))]
    edges = [0, *(edge * FRAME for cut in cuts for edge in cut), len(pcm)]
    return [(a, b) for a, b in zip(edges[::2], edges[1::2]) if b > a]


class Clock:
    """Turns seconds of the shortened audio back into seconds of the recording."""
    def __init__(self, kept: Sequence[tuple[int, int]]):
        self.kept = [(a / BYTES_PER_SECOND, b / BYTES_PER_SECOND) for a, b in kept]

    def __call__(self, second: float, end: bool = False) -> float:
        for a, b in self.kept:
            if second < b - a or (end and second <= b - a):     # An end on a cut belongs to what came before the silence.
                return a + second
            second -= b - a
        return self.kept[-1][1] if self.kept else 0.0


def slices(kept: Sequence[tuple[int, int]], start: int, size: int) -> list[tuple[int, int]]:
    """`size` bytes of the kept audio from byte `start` of it, as ranges of the recording."""
    found = []
    for a, b in kept:
        first, last = a + max(0, start), min(b, a + start + size)
        if last > first:
            found.append((first, last))
        start -= b - a
        if start + size <= 0:
            break
    return found


def lines_of(text: str, start: float, end: float) -> Iterator[tuple[float, float, str]]:
    """A long turn cut at sentence ends (at a space when a sentence never ends), its time shared out by length."""
    parts = re.split(r'(?<=[।?!.])\s+', ' '.join(text.split()))
    lines: list[str] = []
    for part in parts:
        if lines and len(lines[-1]) + len(part) < LINE:
            lines[-1] += ' ' + part
            continue
        while len(part) > 2 * LINE:
            cut = part.rfind(' ', LINE, 2 * LINE)
            cut = cut if cut > 0 else 2 * LINE
            lines.append(part[:cut])
            part = part[cut:].strip()
        lines.append(part)
    total, done = sum(map(len, lines)) or 1, 0
    for line in lines:
        yield start + (end - start) * done / total, start + (end - start) * (done + len(line)) / total, line
        done += len(line)


def public_https(url: Any) -> str:
    """The storage links come from Sarvam. They must lead to a public https host, never into this server's own network."""
    parts = urlsplit(url if isinstance(url, str) and len(url) <= 8192 else '')
    host = parts.hostname or ''
    try:
        ip_address(host)
        numeric = True
    except ValueError:
        numeric = False
    if parts.scheme != 'https' or '.' not in host or numeric or parts.username or parts.password:
        raise Fault(503, 'speech_unavailable')
    return url


class SarvamEngine:
    provider = 'sarvam'

    def __init__(self, key: str, model: str = 'saaras:v4', language: str = 'unknown', keyterms: Sequence[str] = KEYTERMS,
                 client: httpx.Client | None = None, pause: Callable[[float], None] = time.sleep, now: Callable[[], float] = time.monotonic):
        terms = [term.strip() for term in keyterms if term.strip()]
        if not key or not model or len(terms) > 50 or any(len(term) > 64 for term in terms):
            raise ValueError('Sarvam key and model required; at most 50 key terms of 64 characters')
        self.key, self.model, self.language, self.keyterms = key, model, language, terms
        self.client = client or httpx.Client(timeout=httpx.Timeout(30, read=120, write=300), follow_redirects=False)
        self.pause, self.now = pause, now

    def recognise(self, pcm: bytes | bytearray, seconds: float) -> tuple[list[Piece], list[Turn], float]:
        """The words, who spoke when, and how many seconds Sarvam was given."""
        until = self.now() + seconds
        kept = spoken(pcm)
        length = sum(b - a for a, b in kept)
        if not length:
            return [], [], 0.0      # Nobody spoke: nothing to send and nothing to pay.
        clock = Clock(kept)
        names = {f'{n}.wav': at for n, at in enumerate(range(0, length, PART_BYTES))}
        parameters: dict[str, Any] = {'model': self.model, 'mode': 'codemix', 'language_code': self.language, 'with_diarization': True}
        if self.keyterms:
            parameters['keyterms'] = self.keyterms
        job = self._id(self._call('POST', '', {'job_parameters': parameters}))
        links = self._call('POST', '/upload-files', {'job_id': job, 'files': list(names)}).get('upload_urls')
        for name, at in names.items():
            self._upload(self._link(links, name), pcm, slices(kept, at, PART_BYTES))
        self._call('POST', f'/{job}/start')
        outputs = self._wait(job, list(names), until)
        links = self._call('POST', '/download-files', {'job_id': job, 'files': list(outputs.values())}).get('download_urls')
        pieces: list[Piece] = []
        turns: list[Turn] = []
        for part, (name, at) in enumerate(names.items()):
            result = self._json(self._store('GET', self._link(links, outputs[name])))
            self._read(result, part, at / BYTES_PER_SECOND, min(PART_BYTES, length - at) / BYTES_PER_SECOND, clock, pieces, turns)
        return pieces, turns, length / BYTES_PER_SECOND

    def _read(self, result: dict[str, Any], part: int, offset: float, length: float, clock: Clock, pieces: list[Piece], turns: list[Turn]) -> None:
        def put(text: str, start: float, end: float) -> None:
            pieces.extend(Piece(clock(a), max(clock(a), clock(b, end=True)), line, None, language) for a, b, line in lines_of(text, start, end))

        language = result.get('language_code')
        entries = (result.get('diarized_transcript') or {}).get('entries') or []
        for entry in entries:
            text, start, end = entry.get('transcript'), entry.get('start_time_seconds'), entry.get('end_time_seconds')
            if not isinstance(text, str) or not text.strip() or type(start) not in (int, float) or type(end) not in (int, float):
                continue
            start = offset + min(max(0.0, start), length)
            end = max(start, offset + min(end, length))
            put(text, start, end)
            turns.append(Turn(clock(start), max(clock(start), clock(end, end=True)), f"{part}:{str(entry.get('speaker_id'))[:20]}", part))
        text = result.get('transcript')
        if not entries and isinstance(text, str) and text.strip():
            put(text, offset, offset + length)   # Words without speakers are still words.

    def _wait(self, job: str, names: list[str], until: float) -> dict[str, str]:
        tries = 0
        while True:
            status = self._call('GET', f'/{job}/status')
            state = status.get('job_state')
            if state == 'Completed':
                outputs = {d['inputs'][0]['file_name']: d['outputs'][0]['file_name'] for d in status.get('job_details') or [] if d.get('inputs') and d.get('outputs')}
                if not set(names) <= set(outputs):
                    raise Fault(503, 'speech_job_failed')
                return outputs
            if state == 'Failed':
                raise Fault(503, 'speech_job_failed')
            tries += 1
            wait = 3 if tries < 20 else 10
            if self.now() + wait > until:
                raise Fault(503, 'speech_timeout')
            self.pause(wait)

    def _upload(self, url: str, pcm: bytes | bytearray, parts: list[tuple[int, int]]) -> None:
        size = sum(b - a for a, b in parts)

        def body() -> Iterator[bytes]:
            yield wav_header(size)
            for a, b in parts:
                for at in range(a, b, SLICE):
                    yield bytes(memoryview(pcm)[at:min(at + SLICE, b)])
        headers = {'Content-Type': 'audio/wav', 'Content-Length': str(44 + size)}
        if (urlsplit(url).hostname or '').endswith('.blob.core.windows.net'):
            headers['x-ms-blob-type'] = 'BlockBlob'
        self._store('PUT', url, headers=headers, content=body())

    def _call(self, method: str, path: str, body: dict[str, Any] | None = None) -> dict[str, Any]:
        # Creating a job is billed only once it runs, so a short wait and a second try are safe for every call here.
        for wait in (5, 20, None):
            try:
                return self._json(self._send(method, API + path, headers={'api-subscription-key': self.key}, **({'json': body} if body is not None else {})))
            except Fault as fault:
                if fault.code not in ('speech_busy', 'speech_unavailable') or wait is None:
                    raise
                self.pause(wait)
        raise AssertionError

    def _store(self, method: str, url: str, **options: Any) -> httpx.Response:
        """The file storage behind Sarvam's links. It never sees the key, so its refusal says nothing about the key."""
        try:
            return self._send(method, url, **options)
        except Fault as fault:
            raise Fault(503, fault.code if fault.code == 'speech_unavailable' else 'speech_storage_refused') from None

    def _send(self, method: str, url: str, **options: Any) -> httpx.Response:
        try:
            response = self.client.request(method, url, **options)
        except httpx.HTTPError:
            raise Fault(503, 'speech_unavailable') from None
        if not 200 <= response.status_code < 300:
            # Sarvam's 403 is an unknown key or a known key that may not use this service; only its error code tells them apart.
            if response.status_code == 403 and b'"code"' in response.content and b'invalid_api_key' not in response.content:
                raise Fault(503, 'speech_not_allowed')
            raise Fault(503, REFUSALS.get(response.status_code, 'speech_unavailable' if response.status_code >= 500 else 'speech_request_refused'))
        return response

    @staticmethod
    def _json(response: httpx.Response) -> dict[str, Any]:
        try:
            value = json.loads(response.content) if len(response.content) <= MAX_RESULT else None
        except ValueError:
            value = None
        if not isinstance(value, dict):
            raise Fault(503, 'speech_unavailable')
        return value

    @staticmethod
    def _id(value: dict[str, Any]) -> str:
        job = value.get('job_id')
        if not isinstance(job, str) or not 1 <= len(job) <= 80 or not all(c.isalnum() or c in '-_' for c in job):
            raise Fault(503, 'speech_unavailable')
        return job

    @staticmethod
    def _link(links: Any, name: str) -> str:
        entry = links.get(name) if isinstance(links, dict) else None
        return public_https(entry.get('file_url') if isinstance(entry, dict) else None)
