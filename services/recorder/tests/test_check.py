"""The self-check of the server (check.py): what it says when everything works, and when a part does not."""
import asyncio
import json
import re
import sys
import wave

import check
import pytest
from recorder import Fault
from test_analysis import NO, response

ENV = {'RECORDER_EDGE_URL': 'https://edge.example', 'RECORDER_BACKEND_SECRET': 'edge-secret', 'RECORDER_GPU_URL': 'http://processor:8443/v1/transcribe',
       'RECORDER_GPU_TOKEN': 'gpu-secret', 'RECORDER_GPU_HOSTS': 'processor'}


class Model:
    provider, model = 'bedrock', 'in.example-model'

    async def complete(self, system, user):
        said = [{'segment_id': re.search(r'\n\[(\d+)\] 0:00 ', user).group(1), 'quote': 'MK Jewels'}]
        out = json.loads(response())['output']
        out |= {'customer': {'visit': None, 'buying_for': None, 'occasion': None, 'how_found': None}, 'checks': [], 'next_best_actions': [],
                'key_points': [{'text': f'Point {n}', 'evidence': said} for n in range(3)],
                'coaching_interventions': [{'text': 'Ask the budget early', 'reason': 'It was not asked.', 'evidence': said}],
                'customer_requirements': {'budget': None, 'occasion': None, 'requirements': []},
                'signals': {k: NO for k in out['signals'] if k != 'sales_outcome'} | {'sales_outcome': {'value': 'unknown', 'confidence': .5, 'reason': 'Not said.', 'evidence': []}}}
        return json.dumps({'status_hint': 'scored', 'output': out, 'dimensions': [
            {'key': d['key'], 'status': 'assessed', 'rating': 7, 'reason': 'Seen.', 'evidence': said} for d in check.RUBRIC]})


class Objects:
    def __init__(self, broken=False):
        self.kept, self.broken = {}, broken

    async def put(self, key, data, digest):
        if self.broken:
            raise Fault(503, 'object_unavailable')
        self.kept[key] = data

    async def get(self, key, maximum):
        return self.kept[key]

    async def signed_read(self, key):
        return 'https://bucket.example/' + key

    async def delete(self, keys):
        for key in keys:
            self.kept.pop(key)


@pytest.fixture
def server(monkeypatch):
    objects = Objects()

    class Edge:
        def __init__(self, *_): pass
        async def call(self, action, body): assert action == 'health'

    class GPU:
        def __init__(self, *_): pass
        async def transcribe(self, job, manifest):
            assert job['kind'] == 'final' and [c['sequence'] for c in manifest] == list(range(len(manifest)))
            words = 'Namaste, welcome to MK Jewels, what are you looking for today? A gold chain for my mother please, around one lakh rupees.'
            return {'model': 'large-v3', 'diarization_provider': 'pyannote', 'segments': [
                {'sequence': c['sequence'], 'started_ms': c['sequence'] * 2000, 'ended_ms': c['sequence'] * 2000 + 2000, 'text': words if c['sequence'] == 0 and len(manifest) > 1 else '', 'speaker_role': 'employee',
                 'utterances': [{'offset_ms': 0, 'end_offset_ms': 2000, 'text': words, 'speaker_role': 'employee', 'speaker_confidence': .9}] if c['sequence'] < 2 and len(manifest) > 1 else []} for c in manifest]}
    for name, value in ENV.items():
        monkeypatch.setenv(name, value)
    monkeypatch.setattr(check, 'EdgeBoundary', Edge)
    monkeypatch.setattr(check, 'PrivateGPU', GPU)
    monkeypatch.setattr(check, 'dependencies', lambda: (None, objects))
    monkeypatch.setattr(check, '_analyzer', lambda prefix: Model())
    monkeypatch.setattr(check, 'failed', False)
    monkeypatch.setattr(sys, 'argv', ['check.py'])
    return objects


def test_everything_works_and_nothing_stays_behind(server, capsys):
    assert asyncio.run(check.main()) == 0
    said = capsys.readouterr().out
    assert said.count('  OK ') == 5 and 'Everything works.' in said
    assert not server.kept, 'the test audio is erased'
    assert 'secret' not in said


def test_own_recording_is_transcribed_and_reviewed(server, capsys, monkeypatch, tmp_path):
    path = tmp_path / 'test.wav'
    with wave.open(str(path), 'wb') as audio:
        audio.setnchannels(1); audio.setsampwidth(2); audio.setframerate(16000); audio.writeframes(b'\1\0' * 16000 * 5)
    monkeypatch.setattr(sys, 'argv', ['check.py', '--audio', str(path)])
    assert asyncio.run(check.main()) == 0
    said = capsys.readouterr().out
    assert 'employee' in said and 'A gold chain' in said and 'Review and score' in said and not server.kept


def test_a_broken_part_is_named_in_words(server, capsys, monkeypatch):
    server.broken = True
    monkeypatch.delenv('RECORDER_BACKEND_SECRET')
    assert asyncio.run(check.main()) == 1
    said = capsys.readouterr().out
    assert 'RECORDER_BACKEND_SECRET is missing' in said and 'The bucket refused' in said and 'Everything works' not in said


def test_the_readable_step_is_tried_too(server, capsys, monkeypatch):
    monkeypatch.setenv('RECORDER_READABLE', 'true')

    class Reading(Model):
        answer = json.dumps({'voices': {'V1': {'role': 'salesperson', 'sure': True}, 'V2': {'role': 'customer', 'sure': True}}, 'lines': [
            {'n': 1, 'lang': 'hi', 'english': 'Hello, welcome to MK Jewels.'}, {'n': 2, 'lang': 'gu', 'english': 'I want a necklace for a wedding.'}, {'n': 3, 'lang': 'mr', 'english': 'We have antique sets.'},
            {'n': 4, 'lang': 'sd', 'english': 'This necklace is very nice.'}, {'n': 5, 'lang': 'hi', 'english': 'How much is this one?'}]})
        async def complete(self, system, user):
            return await super().complete(system, user) if 'Greeting' in system + user else self.answer
    monkeypatch.setattr(check, '_analyzer', lambda prefix: Reading())
    assert asyncio.run(check.main()) == 0
    said = capsys.readouterr().out
    assert 'told apart' in said and 'hi  Yeh wala kitne ka hai?  =  How much is this one?' in said
    right = Reading.answer
    Reading.answer = right.replace('"V1": {"role": "salesperson"', '"V1": {"role": "customer"').replace('"V2": {"role": "customer"', '"V2": {"role": "salesperson"')
    assert asyncio.run(check.main()) == 1 and 'did not tell the salesperson from the customer' in capsys.readouterr().out
    Reading.answer = right.replace('This necklace is very nice.', 'هي هار')
    assert asyncio.run(check.main()) == 1, 'every language counts'
    capsys.readouterr()
    Reading.answer = 'Sorry.'
    assert asyncio.run(check.main()) == 1
    assert 'NOT OK  English and who is who: in.example-model answered, but not in the form' in capsys.readouterr().out


def test_silence_that_sarvam_cannot_transcribe_still_proves_the_key(server, capsys, monkeypatch):
    class GPU:
        def __init__(self, *_): pass
        async def transcribe(self, job, manifest): raise Fault(503, self.code)
    monkeypatch.setattr(check, 'PrivateGPU', GPU)
    GPU.code = 'speech_job_failed'
    assert asyncio.run(check.main()) == 0 and 'accepts the key' in capsys.readouterr().out
    GPU.code = 'speech_key_refused'
    assert asyncio.run(check.main()) == 1 and 'Sarvam does not know the key' in capsys.readouterr().out


def test_the_live_part_is_tried_with_its_own_service_and_its_reasons(server, capsys, monkeypatch):
    from hearing import Deaf
    monkeypatch.setenv('RECORDER_LIVE_ENGINE', 'soniox')

    class Ear:
        provider, model, url, ended, refuse = 'soniox', 'stt-rt-v6', 'wss://stt-rt.in.soniox.com/x', 'finished', None
        async def hear(self, pcm, at, speaking):
            if self.refuse: raise Deaf(self.refuse)
        async def close(self): pass

    class Watching(Model):
        async def complete(self, system, user):
            if 'going on right now' not in system: return await super().complete(system, user)
            return json.dumps({'voices': {'1-1': 'salesperson', '1-2': 'customer'}, 'who': {}, 'unclear': False, 'alerts': [{'kind': 'leaving', 'n': 2, 'do': 'Show a lighter set now.'}],
                               'lines': [{'n': n, 'lang': 'hi', 'english': f'Line {n}'} for n in (1, 2, 3)]})
    monkeypatch.setattr(check, 'ear', lambda say: Ear())
    monkeypatch.setattr(check, '_analyzer', lambda prefix: Watching())
    assert asyncio.run(check.main()) == 0
    said = capsys.readouterr().out
    assert 'Live text' in said and 'in India' in said and 'alert “leaving”: Show a lighter set now.' in said
    Ear.refuse = 'speech_key_refused'
    assert asyncio.run(check.main()) == 1 and 'NOT OK  Live text: Soniox does not know the key' in capsys.readouterr().out
