import asyncio
from uuid import uuid4

import pytest

from worker import Worker, critical_signal


TEXT = 'Confirmed critical customer safety evidence in this conversation.'


def segment(**signal):
    return dict(sequence=0, text=TEXT, started_ms=0, ended_ms=100,
                critical_signal=dict(code='critical_customer_safety', confidence=.995,
                                     unambiguous=True, evidence_text=TEXT, **signal))


@pytest.mark.parametrize('patch', [
    {'confidence': .98}, {'confidence': float('nan')}, {'confidence': True},
    {'unambiguous': False}, {'code': 'sale_lost'}, {'evidence_text': 'invented context'},
])
def test_uncertain_or_ungrounded_signal_fails_closed(patch):
    item = segment()
    item['critical_signal'].update(patch)
    assert critical_signal(item) is None


@pytest.mark.parametrize('kind,enabled,opt_in,complete,expected', [
    ('final', True, True, True, 1), ('provisional', True, True, True, 0),
    ('final', False, True, True, 0), ('final', True, False, True, 0),
    ('final', True, True, False, 0),
])
def test_only_complete_final_opted_in_jobs_emit_alerts(kind, enabled, opt_in, complete, expected):
    session = {key: str(uuid4()) for key in ('id','device_id','employee_id','branch_id','tenant_id')}
    from recorder import object_key, scope_from_session
    digest = 'a' * 64
    chunks = [dict(sequence=0, sha256=digest, object_key=object_key(scope_from_session(session), 0, digest))]
    if not complete:
        chunks.append(dict(sequence=1, sha256=digest, object_key=object_key(scope_from_session(session), 1, digest)))
    job = dict(id=str(uuid4()), lease_token=str(uuid4()), session=session, kind=kind,
               sequence=0, chunks=chunks, coaching_enabled=opt_in)

    class Boundary:
        calls = []
        async def call(self, action, payload):
            self.calls.append((action, payload))
            return {'job': job} if action == 'claim_job' else {'accepted': True}

    class Objects:
        async def signed_read(self, key): return 'https://private.invalid/object'

    class Processor:
        async def transcribe(self, job, manifest): return [segment()]

    boundary = Boundary()
    asyncio.run(Worker(boundary, Objects(), Processor(), coaching_enabled=enabled).once())
    assert len([a for a, _ in boundary.calls if a == 'alert']) == expected
    assert boundary.calls[-1][1]['success'] is complete


def test_worker_reconciles_before_claiming():
    class Boundary:
        calls = []
        async def call(self, action, payload):
            self.calls.append(action)
            if action == 'claim_job': raise asyncio.CancelledError()
            return {'session_id': None}
    boundary = Boundary()
    with pytest.raises(asyncio.CancelledError):
        asyncio.run(Worker(boundary, None, None).run())
    assert boundary.calls == ['reconcile', 'purge_claim', 'claim_job']


def test_a_finished_conversation_is_sent_in_batches_and_without_live_text_only_it_is_claimed():
    from recorder import object_key, scope_from_session
    from worker import batches, final_deadline
    session = {key: str(uuid4()) for key in ('id','device_id','employee_id','branch_id','tenant_id')}
    digest = 'a' * 64
    chunks = [dict(sequence=n, sha256=digest, object_key=object_key(scope_from_session(session), n, digest)) for n in range(450)]
    job = dict(id=str(uuid4()), lease_token=str(uuid4()), session=session, kind='final', sequence=-1, chunks=chunks)

    class Boundary:
        calls = []
        async def call(self, action, payload):
            self.calls.append((action, payload))
            return {'job': job} if action == 'claim_final' else {}

    class Objects:
        async def signed_read(self, key): return 'https://private.invalid/object'

    class Processor:
        async def transcribe(self, job, manifest): return [dict(sequence=c['sequence'], text='x', started_ms=0, ended_ms=1) for c in manifest]

    boundary = Boundary()
    asyncio.run(Worker(boundary, Objects(), Processor(), live_text=False).once())
    assert [action for action, _ in boundary.calls] == ['claim_final', 'event_batch', 'event_batch', 'event_batch', 'finish_job']
    assert [len(payload['events']) for action, payload in boundary.calls if action == 'event_batch'] == [200, 200, 50]
    assert boundary.calls[-1][1]['success'] is True
    assert [len(batch) for batch in batches([{'text': 'x' * 600_000}] * 3)] == [1, 1, 1]
    assert (final_deadline(0), final_deadline(900), final_deadline(7200)) == (1200, 2160, 4200)


def test_deleted_audio_is_reported_only_after_storage_confirmed():
    from recorder import Fault

    class Boundary:
        def __init__(self): self.calls = []
        async def call(self, action, payload):
            self.calls.append(action)
            return {'session_id': 's', 'keys': ['recordings/a']} if action == 'purge_claim' else {}

    class Objects:
        def __init__(self, fails): self.fails = fails
        async def delete(self, keys):
            assert keys == ['recordings/a']
            if self.fails: raise Fault(503, 'object_not_erased')

    boundary = Boundary()
    assert asyncio.run(Worker(boundary, Objects(False), None).purge_once()) is True
    assert boundary.calls == ['purge_claim', 'purge_done']
    boundary = Boundary()
    with pytest.raises(Fault): asyncio.run(Worker(boundary, Objects(True), None).purge_once())
    assert boundary.calls == ['purge_claim']


def test_an_idle_worker_asks_less_and_less_often_and_at_once_again_after_work(monkeypatch):
    import worker as module
    answers, waits = iter([False] * 6 + [True, False, False]), []

    class Boundary:
        async def call(self, action, payload): return {'session_id': None}

    async def sleep(seconds):
        waits.append(seconds)
        if len(waits) == 8:
            raise asyncio.CancelledError()
    monkeypatch.setattr(module.asyncio, 'sleep', sleep)

    async def once(self): return next(answers)
    monkeypatch.setattr(Worker, 'once', once)
    with pytest.raises(asyncio.CancelledError):
        asyncio.run(Worker(Boundary(), None, None, live_text=False).run())
    assert waits == [2, 4, 8, 15, 15, 15, 2, 4]
