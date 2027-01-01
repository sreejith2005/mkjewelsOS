"""Speech to text and speakers by Sarvam (Indian company, Indian languages), for a server without a GPU.

One finished conversation becomes one Batch job: create, upload, start, wait, download. `codemix` writes Hindi in
Devanagari and English words in English letters, and `keyterms` tells the model the words of a jewellery shop.
The interface follows the official SDK (sarvamai 0.1.52). Audio, text, links and the key are never logged; a refusal
is reported as one of the speech_* codes, which services/recorder/check.py explains in words.
"""
from __future__ import annotations

import json
import re
import struct
import time
from collections.abc import Callable, Iterator, Sequence
from ipaddress import ip_address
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
REFUSALS = {401: 'speech_key_refused', 402: 'speech_no_credit', 403: 'speech_key_refused', 429: 'speech_busy'}
# At most 50, each up to 64 characters. PROCESSOR_KEYTERMS replaces them.
KEYTERMS = ('MK Jewels', 'gold', 'diamond', 'polki', 'kundan', 'jadau', 'meenakari', 'antique', 'temple jewellery', 'bridal set', 'mangalsutra', 'necklace', 'choker',
            'rani haar', 'bangles', 'kada', 'jhumka', 'chandbali', 'maang tikka', 'nath', 'pendant', 'solitaire', 'engagement ring', 'rose gold', 'white gold', 'platinum',
            'lab grown', 'emerald', 'ruby', 'hallmark', 'HUID', 'BIS', 'IGI', 'GIA', 'certificate', 'making charges', 'wastage', 'tunch', 'karat', '22 karat', '18 karat',
            'carat', 'tola', 'gram', 'gold rate', 'buyback', 'old gold exchange', 'discount', 'lakh', 'GST')


def wav_header(size: int) -> bytes:
    return b'RIFF' + struct.pack('<I', 36 + size) + b'WAVEfmt ' + struct.pack('<IHHIIHH', 16, 1, 1, SAMPLE_RATE, BYTES_PER_SECOND, 2, 16) + b'data' + struct.pack('<I', size)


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

    def recognise(self, pcm: bytes | bytearray, seconds: float) -> tuple[list[Piece], list[Turn]]:
        until = self.now() + seconds
        names = {f'{n}.wav': at for n, at in enumerate(range(0, len(pcm), PART_BYTES))}
        parameters: dict[str, Any] = {'model': self.model, 'mode': 'codemix', 'language_code': self.language, 'with_diarization': True}
        if self.keyterms:
            parameters['keyterms'] = self.keyterms
        job = self._id(self._call('POST', '', {'job_parameters': parameters}))
        links = self._call('POST', '/upload-files', {'job_id': job, 'files': list(names)}).get('upload_urls')
        for name, at in names.items():
            self._upload(self._link(links, name), memoryview(pcm)[at:at + PART_BYTES])
        self._call('POST', f'/{job}/start')
        outputs = self._wait(job, list(names), until)
        links = self._call('POST', '/download-files', {'job_id': job, 'files': list(outputs.values())}).get('download_urls')
        pieces: list[Piece] = []
        turns: list[Turn] = []
        for part, (name, at) in enumerate(names.items()):
            result = self._json(self._store('GET', self._link(links, outputs[name])))
            self._read(result, part, at / BYTES_PER_SECOND, min(PART_BYTES, len(pcm) - at) / BYTES_PER_SECOND, pieces, turns)
        return pieces, turns

    def _read(self, result: dict[str, Any], part: int, offset: float, length: float, pieces: list[Piece], turns: list[Turn]) -> None:
        language = result.get('language_code')
        entries = (result.get('diarized_transcript') or {}).get('entries') or []
        for entry in entries:
            text, start, end = entry.get('transcript'), entry.get('start_time_seconds'), entry.get('end_time_seconds')
            if not isinstance(text, str) or not text.strip() or type(start) not in (int, float) or type(end) not in (int, float):
                continue
            start = offset + min(max(0.0, start), length)
            end = max(start, offset + min(end, length))
            pieces.extend(Piece(a, b, line, None, language) for a, b, line in lines_of(text, start, end))
            turns.append(Turn(start, end, f"{part}:{str(entry.get('speaker_id'))[:20]}", part))
        text = result.get('transcript')
        if not entries and isinstance(text, str) and text.strip():
            pieces.extend(Piece(a, b, line, None, language) for a, b, line in lines_of(text, offset, offset + length))   # Words without speakers are still words.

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

    def _upload(self, url: str, audio: memoryview) -> None:
        def body() -> Iterator[bytes]:
            yield wav_header(len(audio))
            for at in range(0, len(audio), SLICE):
                yield bytes(audio[at:at + SLICE])
        headers = {'Content-Type': 'audio/wav', 'Content-Length': str(44 + len(audio))}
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
