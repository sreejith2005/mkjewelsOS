"""Bounded worker; DB owns leases, retry/backoff/dead-letter and final reconciliation."""
from __future__ import annotations
import asyncio
import math
import time
from contextlib import nullcontext
from typing import Any, Iterator, Protocol
from uuid import uuid4, uuid5
from costs import speech, taken
from lease import idle_pause, keep_lease
from recorder import Boundary, Objects, Fault, integer, object_key, scope_from_session
from transcript import SEGMENT_NAMESPACE, build_revision_segments, processor_metadata
from watch import live_segments


def critical_signal(segment: dict[str, Any]) -> str | None:
    """Fail closed: provider must ground one supported critical signal in full final text."""
    signal = segment.get('critical_signal')
    text = segment.get('text')
    if not isinstance(signal, dict) or not isinstance(text, str) or len(text.strip()) < 20:
        return None
    confidence = signal.get('confidence')
    if (signal.get('code') not in ('critical_compliance', 'critical_customer_safety')
            or signal.get('unambiguous') is not True
            or type(confidence) not in (int, float) or not math.isfinite(confidence) or not .99 <= confidence <= 1
            or signal.get('evidence_text') != text.strip()):
        return None
    return signal['code']


CHUNK_SECONDS = 2
EVENT_BATCH = 200
EVENT_BATCH_BYTES = 1_000_000


def final_deadline(chunks: int) -> int:
    """Time for a whole conversation: its own length and seven minutes (five are for readable.py), at least 20 minutes (a cloud service may queue)."""
    return min(4200, max(1200, 420 + chunks * CHUNK_SECONDS))


class Reader(Protocol):
    model: Any
    async def prepare(self, segments: list[dict[str, Any]]) -> None: ...


class Processor(Protocol):
    # A list of per-chunk segments, or {segments, provider, model, diarization_provider}.
    async def transcribe(self, job: dict[str, Any], manifest: list[dict[str, Any]]) -> list[dict[str, Any]] | dict[str, Any]: ...


def batches(events: list[dict[str, Any]]) -> Iterator[list[dict[str, Any]]]:
    """Split by count and size, so each call stays far below the boundary's body limit."""
    batch: list[dict[str, Any]] = []
    size = 0
    for event in events:
        length = len(event['text'].encode())+300
        if batch and (len(batch)>=EVENT_BATCH or size+length>EVENT_BATCH_BYTES):
            yield batch
            batch, size = [], 0
        batch.append(event)
        size += length
    if batch:
        yield batch


class Worker:
    def __init__(self, boundary: Boundary, objects: Objects, processor: Processor, worker_id: str | None = None, coaching_enabled: bool = False,
                 finalize_transcripts: bool = False, live_text: bool = True, reader: Reader | None = None):
        self.boundary,self.objects,self.processor=boundary,objects,processor
        self.worker_id = worker_id or str(uuid4())
        self.coaching_enabled = coaching_enabled
        # Off until migration 0379 and the matching recorder-ingest are deployed.
        self.finalize_transcripts = finalize_transcripts
        # Without live text the GPU works only on finished conversations.
        self.live_text = live_text
        self.names_voices = False  # Set once the database says that it keeps the voices (migration 0681).
        self.numbers_people = False     # The same for Customer 1, Customer 2 (migration 0684).
        self.reader = reader  # Roman letters, English and speakers (readable.py).

    async def once(self) -> bool:
        job = (await self.boundary.call('claim_job' if self.live_text else 'claim_final', {'worker_id':self.worker_id})).get('job')
        if not job:
            return False
        success = False
        reason = 'processing_failed'
        lease = {'job_id':job['id'],'worker_id':self.worker_id,'lease_token':job['lease_token']}
        try:
            # Live text stays under the two-minute lease. A finished conversation takes as long as it needs, with its lease kept.
            final = job['kind']=='final'
            async with (keep_lease(self.boundary,lease,'recording',45) if final else nullcontext()), asyncio.timeout(final_deadline(len(job.get('chunks') or [])) if final else 100):
                claims = scope_from_session(job['session'])
                chunks = job['chunks']
                if not isinstance(chunks,list) or len(chunks)>7200:
                    raise Fault(422,'invalid_manifest')
                manifest=[]
                for chunk in chunks:
                    seq=integer(chunk['sequence'],0,7199)
                    if chunk['object_key'] != object_key(claims,seq,chunk['sha256']):
                        raise Fault(403,'object_scope_mismatch')
                    # Context overlap supplied to model only; never inserted as canonical samples.
                    if job['kind']=='provisional' and seq not in (job['sequence']-1,job['sequence']):
                        continue
                    manifest.append({**chunk,'url':await self.objects.signed_read(chunk['object_key'])})
                # Followed live from the first to the last second, and the owner chose to use that text: nothing is listened to again.
                live = job.get('live') if final and isinstance(job.get('live'),dict) and manifest else None
                raw = {'segments':live_segments(live['lines'],[c['sequence'] for c in manifest]),'provider':live.get('provider'),'model':live.get('model')} if live else await self.processor.transcribe(job,manifest)
                result, stt_meta = processor_metadata(raw)
                if not isinstance(result,list) or len(result)>7200:
                    raise Fault(422,'invalid_processor_response')
                if final and not live and self.reader and self.finalize_transcripts:
                    taken('read', self.reader.model)  # What an earlier, broken-off conversation left behind.
                    await self.reader.prepare(result)
                seen=set()
                events=[]
                for segment in result:
                    seq=integer(segment.get('sequence'),0,7199)
                    if seq in seen or seq not in {c['sequence'] for c in manifest}:
                        raise Fault(422,'invalid_processor_sequence')
                    seen.add(seq)
                    if job['kind']=='provisional' and seq!=job['sequence']:
                        continue  # Ignore overlap text; previous segment retains its identity.
                    text=segment.get('text')
                    if not isinstance(text,str) or len(text)>12000:
                        raise Fault(422,'invalid_processor_text')
                    start=integer(segment.get('started_ms'),0,14400000)
                    end=integer(segment.get('ended_ms'),start,14400000)
                    event={'segment_id':str(uuid5(SEGMENT_NAMESPACE,f"{claims['session_id']}:{seq}")),'sequence':seq,'revision':2 if final else 1,'is_final':final,'text':text,'started_ms':start,'ended_ms':end}
                    if final:
                        events.append(event)
                    else:
                        await self.boundary.call('event',{**claims,**lease,**event})
                for batch in batches(events):
                    await self.boundary.call('event_batch',{**claims,**lease,'events':batch})
                expected={c['sequence'] for c in manifest} if job['kind']=='final' else {job['sequence']}
                if not expected.issubset(seen):
                    raise Fault(422,'incomplete_processor_result')
                if job['kind']=='final' and self.finalize_transcripts:
                    # Immutable machine revision with speakers, offsets and confidence;
                    # idempotent on identical content, so a retried job is safe.
                    usage = speech(stt_meta['stt_provider'],stt_meta['stt_model'],raw.get('billed_seconds') if isinstance(raw,dict) else None)
                    await self.boundary.call('transcript_finalize',{**claims,**lease,**stt_meta,'usage':usage+(taken('read',self.reader.model) if self.reader and not live else []),
                        'segments':await self._with_voices(build_revision_segments(claims['session_id'],result))})
                # No alerts until the complete final result and canonical event writes
                # have succeeded. SQL independently checks opt-in, final evidence,
                # job lease, rate limit and deduplication.
                if job['kind']=='final' and self.coaching_enabled and job.get('coaching_enabled') is True:
                    for segment in result:
                        code = critical_signal(segment)
                        if code is not None:
                            await self.boundary.call('alert', {**claims,**lease,'segment_id':str(uuid5(SEGMENT_NAMESPACE,f"{claims['session_id']}:{segment['sequence']}")),'code':code,'unambiguous':True,'confidence':segment['critical_signal']['confidence'],'evidence_text':segment['text'].strip()})
                success=True
        except Fault as exc:
            reason=exc.code
        except Exception:
            pass
        await self.boundary.call('finish_job',{**lease,'success':success,'error_reason':None if success else reason})
        return True

    async def _with_voices(self, segments: list[dict[str, Any]]) -> list[dict[str, Any]]:
        """A database from before migrations 0681 and 0684 refuses a transcript with voices or people, and the audio would be paid for again."""
        new = {'voice': self.names_voices, 'person': self.numbers_people}
        if any(segment.get(key) and not known for segment in segments for key, known in new.items()):
            health = await self.boundary.call('analysis_health', {})
            self.names_voices, self.numbers_people = health.get('voices') is True, health.get('people') is True
            new = {'voice': self.names_voices, 'person': self.numbers_people}
        return [{k: v for k, v in segment.items() if new.get(k, True)} for segment in segments]

    async def purge_once(self) -> bool:
        """Erases the audio of one deleted conversation. The receipt is sent only after storage confirmed."""
        claim = await self.boundary.call('purge_claim', {})
        if not claim.get('session_id'):
            return False
        await self.objects.delete(claim.get('keys') or [])
        await self.boundary.call('purge_done', {'session_id': claim['session_id']})
        return True

    async def run(self) -> None:
        next_reconcile, empty = 0.0, 0
        while True:
            try:
                if time.monotonic() >= next_reconcile:
                    await self.boundary.call('reconcile', {})
                    next_reconcile = time.monotonic() + 60
                    await self.purge_once()
                worked=await self.once()
            except Exception:
                # DB lease recovery handles failures; do not log sensitive dependency exceptions.
                worked=False
            empty = 0 if worked else empty + 1
            if empty:
                await asyncio.sleep(2 if self.live_text else idle_pause(empty))  # Live text cannot wait.
