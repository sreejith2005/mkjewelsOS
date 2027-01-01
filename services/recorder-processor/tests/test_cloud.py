"""The Sarvam engine against a stand-in with the paths, bodies and answers of the official SDK (sarvamai 0.1.52)."""
import importlib.util
import json
import struct
import sys
from pathlib import Path

import httpx
import pytest
from test_processor import CHUNK_BYTES, body, stack, tone, TOKEN

import cloud
from cloud import KEYTERMS, SarvamEngine, public_https
from processor import Fault

STORE = 'https://files.blob.core.windows.net/in/'


class Sarvam:
    """`entries` per file: (text, start, end, speaker)."""
    def __init__(self, *files, states=('Pending', 'Running', 'Completed'), refuse=None, transcript=''):
        self.files, self.states, self.refuse, self.transcript = files, list(states), dict(refuse or {}), transcript
        self.calls, self.uploads, self.parameters = [], {}, None

    def __call__(self, request: httpx.Request) -> httpx.Response:
        path, method = request.url.path, request.method
        if request.url.host == 'files.blob.core.windows.net':
            if self.refuse.get(method):
                return httpx.Response(self.refuse[method].pop(0))
            assert 'api-subscription-key' not in request.headers, 'the key goes to Sarvam only'
            if method == 'PUT':
                data = request.read()
                assert request.headers['content-length'] == str(len(data)) and 'transfer-encoding' not in request.headers
                assert request.headers['x-ms-blob-type'] == 'BlockBlob'
                self.uploads[path.rsplit('/', 1)[-1]] = data
                return httpx.Response(201)
            n = int(path.rsplit('/', 1)[-1].split('.')[0][3:])
            entries = [{'transcript': t, 'start_time_seconds': a, 'end_time_seconds': b, 'speaker_id': s} for t, a, b, s in self.files[n]]
            return httpx.Response(200, json={'transcript': self.transcript, 'language_code': 'hi-IN', 'diarized_transcript': {'entries': entries} if entries else None})
        assert request.headers['api-subscription-key'] == 'sk-test'
        path = path.removeprefix('/speech-to-text/job/v1')
        self.calls.append((method, path))
        if path in self.refuse:
            codes = self.refuse[path]
            if codes:
                status, _, code = str(codes.pop(0)).partition(' ')
                return httpx.Response(int(status), json={'error': {'message': 'words of the provider', **({'code': code} if code else {})}})
        if path == '':
            self.parameters = json.loads(request.read())['job_parameters']
            return httpx.Response(202, json={'job_id': 'job-1', 'storage_container_type': 'Azure', 'job_parameters': self.parameters, 'job_state': 'Accepted'})
        if path in ('/upload-files', '/download-files'):
            asked = json.loads(request.read())
            assert asked['job_id'] == 'job-1'
            key = 'upload_urls' if path == '/upload-files' else 'download_urls'
            return httpx.Response(200, json={'job_id': 'job-1', 'job_state': 'Accepted', 'storage_container_type': 'Azure', key: {name: {'file_url': STORE + name} for name in asked['files']}})
        if path == '/job-1/start':
            return self.status('Pending')
        state = self.states.pop(0) if len(self.states) > 1 else self.states[0]
        return self.status(state)

    def status(self, state):
        done = state == 'Completed'
        return httpx.Response(200, json={
            'job_state': state, 'job_id': 'job-1', 'storage_container_type': 'Azure', 'created_at': '2026-12-29T10:00:00Z', 'updated_at': '2026-12-29T10:00:00Z',
            'total_files': len(self.files), 'successful_files_count': len(self.files) if done else 0, 'failed_files_count': 0, 'error_message': '',
            'job_details': [{'state': 'Success', 'inputs': [{'file_name': f'{n}.wav', 'file_id': str(n)}], 'outputs': [{'file_name': f'out{n}.json', 'file_id': str(n)}]}
                            for n in reversed(range(len(self.files)))] if done else []})


def engine(service, **options):
    clock = [0.0]
    def pause(seconds): clock[0] += seconds
    made = SarvamEngine('sk-test', client=httpx.Client(transport=httpx.MockTransport(service)), pause=pause, now=lambda: clock[0], **options)
    made.clock = clock
    return made


def test_a_conversation_keeps_its_speakers_languages_and_times():
    # The salesperson's voice is much louder: near the phone.
    chunks = {0: tone(2, 9000), 1: tone(2, 700)}
    service = Sarvam([('नमस्ते, welcome to MK Jewels', 0.1, 1.9, '0'), ('मुझे diamond necklace देखना है', 2.1, 3.9, '1')])
    with stack(chunks, engine(service)) as client:
        answer = client.post('/v1/transcribe', json=body(chunks), headers={'Authorization': 'Bearer ' + TOKEN})
    assert answer.status_code == 200, answer.text
    result = answer.json()
    assert (result['provider'], result['model'], result['diarization_provider']) == ('sarvam', 'saaras:v4', 'sarvam')
    first, second = (s['utterances'][0] for s in result['segments'])
    assert first['text'] == 'नमस्ते, welcome to MK Jewels' and first['language'] == 'hi-IN' and first['speaker_role'] == 'employee' and first['speaker_confidence'] >= .85
    assert second['speaker_role'] == 'customer' and second['offset_ms'] == 100 and (first['voice'], second['voice']) == ('0:0', '0:1')
    assert service.parameters == {'model': 'saaras:v4', 'mode': 'codemix', 'language_code': 'unknown', 'with_diarization': True, 'keyterms': list(KEYTERMS)}
    wav = service.uploads['0.wav']
    assert wav[:4] == b'RIFF' and struct.unpack('<I', wav[40:44])[0] == 2 * CHUNK_BYTES and wav[44:] == chunks[0] + chunks[1]
    assert [c for c in service.calls if c[0] == 'POST'] == [('POST', ''), ('POST', '/upload-files'), ('POST', '/job-1/start'), ('POST', '/download-files')]


def test_a_very_long_recording_goes_in_parts_and_speakers_are_judged_per_part(monkeypatch):
    monkeypatch.setattr(cloud, 'PART_BYTES', 2 * CHUNK_BYTES)
    # In the second part Sarvam numbers the same two people the other way round.
    chunks = {0: tone(2, 9000), 1: tone(2, 700), 2: tone(2, 700), 3: tone(2, 9000)}
    service = Sarvam([('a b', 0, 2, '0'), ('c d', 2, 4, '1')], [('e f', 0, 2, '0'), ('g h', 2, 4, '1')])
    with stack(chunks, engine(service)) as client:
        result = client.post('/v1/transcribe', json=body(chunks), headers={'Authorization': 'Bearer ' + TOKEN}).json()
    assert sorted(service.uploads) == ['0.wav', '1.wav']
    assert [s['utterances'][0]['speaker_role'] for s in result['segments']] == ['employee', 'customer', 'customer', 'employee']
    assert [s['utterances'][0]['text'] for s in result['segments']] == ['a b', 'c d', 'e f', 'g h']


def test_silence_and_text_without_speakers():
    pcm = bytes(CHUNK_BYTES)
    assert engine(Sarvam([])).recognise(pcm, 600) == ([], [])
    pieces, turns = engine(Sarvam([], transcript='bas itna hi')).recognise(pcm, 600)
    assert [(p.start_s, p.end_s, p.text) for p in pieces] == [(0, 2, 'bas itna hi')] and turns == []


@pytest.mark.parametrize('service,code', [
    (dict(refuse={'': [403]}), 'speech_key_refused'),
    (dict(refuse={'': ['403 invalid_api_key_error']}), 'speech_key_refused'),
    (dict(refuse={'': ['403 forbidden_error']}), 'speech_not_allowed'),
    (dict(refuse={'': [402]}), 'speech_no_credit'),
    (dict(refuse={'': [400]}), 'speech_request_refused'),
    (dict(refuse={'': [429, 429, 429]}), 'speech_busy'),
    (dict(refuse={'PUT': [403]}), 'speech_storage_refused'),
    (dict(refuse={'GET': [404]}), 'speech_storage_refused'),
    (dict(refuse={'PUT': [500]}), 'speech_unavailable'),
    (dict(states=['Failed']), 'speech_job_failed'),
    (dict(states=['Running']), 'speech_timeout'),
])
def test_what_went_wrong_has_a_name_and_never_the_words_of_the_provider(service, code):
    chunks = {0: tone(2, 5000)}
    with stack(chunks, engine(Sarvam([], **service))) as client:
        answer = client.post('/v1/transcribe', json=body(chunks), headers={'Authorization': 'Bearer ' + TOKEN})
    assert answer.status_code == 503 and answer.json() == {'error': code}


def test_a_short_limit_is_waited_out():
    service = Sarvam([('hello ji', 0, 1, '0')], refuse={'': [429], '/job-1/status': [503]})
    made = engine(service)
    assert made.recognise(bytes(CHUNK_BYTES), 600)[0][0].text == 'hello ji' and made.clock[0] >= 10


def test_live_text_is_refused_and_settings_are_checked():
    chunks = {0: tone(2, 5000)}
    with stack(chunks, engine(Sarvam([]))) as client:
        assert client.post('/v1/transcribe', json=body(chunks, kind='provisional'), headers={'Authorization': 'Bearer ' + TOKEN}).json() == {'error': 'live_text_unsupported'}
    assert len(KEYTERMS) <= 50
    for bad in (dict(key=''), dict(key='k', keyterms=['x'] * 51), dict(key='k', keyterms=['x' * 65])):
        with pytest.raises(ValueError):
            SarvamEngine(**bad)
    for url in ('http://files.example/x', 'https://169.254.169.254/x', 'https://processor/x', 'https://a:b@files.example/x', None):
        with pytest.raises(Fault):
            public_https(url)


def test_the_production_entry_starts_from_settings_alone(monkeypatch):
    # By path: the recorder service beside it has a production.py of its own.
    spec = importlib.util.spec_from_file_location('speech_production', Path(__file__).resolve().parents[1] / 'production.py')
    production = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(production)
    monkeypatch.setenv('PROCESSOR_ENGINE', 'sarvam')
    monkeypatch.setenv('PROCESSOR_TOKEN', TOKEN)
    monkeypatch.setenv('PROCESSOR_AUDIO_HOSTS', 'bucket.s3.ap-south-1.amazonaws.com')
    monkeypatch.setenv('PROCESSOR_SARVAM_KEY', 'sk-test')
    monkeypatch.setenv('PROCESSOR_PARALLEL', '2')
    monkeypatch.setenv('PROCESSOR_KEYTERMS', 'Navratna set, polki')
    monkeypatch.setitem(sys.modules, 'engines', None)     # The small image has no GPU libraries.
    made, diarizer = production.engines()
    assert (made.model, made.language, made.keyterms, diarizer) == ('saaras:v4', 'unknown', ['Navratna set', 'polki'], None)
    assert production.app() is not None


def test_the_comparison_script_measures_it_too():
    from bench import bench_file
    pcm = tone(2, 9000) + tone(2, 700)
    row = bench_file(pcm, engine(Sarvam([('namaste ji', 0, 2, '0'), ('ring dikhao', 2, 4, '1')])), None, {'text': 'namaste ji ring dikhao', 'language': 'hi'})
    assert row['wer'] == 0 and row['unknown_speaker_share'] == 0 and row['provisional_lag_p50_s'] is None


def test_a_long_turn_becomes_lines_with_their_own_times():
    text = 'यह देखिए sir, सोना 22 karat है। ' * 30 + 'कोई sentence end नहीं ' * 40
    lines = list(cloud.lines_of(text, 10, 110))
    assert ' '.join(line for _, _, line in lines) == ' '.join(text.split())
    assert len(lines) > 5 and max(len(line) for _, _, line in lines) <= 2 * cloud.LINE and lines[0][0] == 10 and round(lines[-1][1], 6) == 110
    assert all(a[1] == b[0] for a, b in zip(lines, lines[1:]))
    assert list(cloud.lines_of('ठीक है।', 1, 2)) == [(1, 2, 'ठीक है।')]
