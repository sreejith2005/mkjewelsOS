"""Roman letters, English and speakers beside a transcript (readable.py)."""
import asyncio
import json

import httpx
import pytest

from adapters import PrivateGPU
from readable import LINES_PROMPT, Reader
from recorder import Fault
from transcript import build_revision_segments

SESSION = '8c7f1d1e-0000-4000-8000-000000000001'


def segments(*lines):
    return [{'sequence': n, 'text': text, 'started_ms': n * 2000, 'ended_ms': n * 2000 + 1500,
             'utterances': [{'offset_ms': 0, 'end_offset_ms': 1500, 'text': text, 'language': 'hi-IN', 'speaker_role': role, 'speaker_confidence': .6, 'voice': voice}]}
            for n, (text, role, voice) in enumerate(lines)]


class Model:
    def __init__(self, voices=None, lines=None, broken=False):
        self.voices, self.lines, self.broken, self.seen = voices or {}, lines or {}, broken, []

    async def complete(self, system, user):
        self.seen.append(user)
        if self.broken:
            raise Fault(503, 'analyzer_unavailable')
        if system == LINES_PROMPT:
            return '```json\n' + json.dumps({'lines': [{'n': i['n'], **self.lines.get(i['line'], {'roman': 'theek hai', 'english': 'All right.'})} for i in json.loads(user)]}) + '\n```'
        return json.dumps({'voices': self.voices})


def prepared(found, model):
    asyncio.run(Reader(model).prepare(found))
    return build_revision_segments(SESSION, found)


def test_hindi_gets_roman_letters_and_english_and_english_stays_as_it_is():
    found = segments(('मुझे diamond necklace देखना है', 'customer', '0:1'), ('Sure, what is your budget?', 'employee', '0:0'))
    out = prepared(found, Model(lines={'मुझे diamond necklace देखना है': {'roman': 'mujhe diamond necklace dekhna hai', 'english': 'I want to see a diamond necklace.'}}))
    assert out[0]['raw_text'] == 'मुझे diamond necklace देखना है'
    assert (out[0]['display_text'], out[0]['translation_en']) == ('mujhe diamond necklace dekhna hai', 'I want to see a diamond necklace.')
    assert (out[1]['display_text'], out[1]['translation_en']) == (None, None)


def test_the_model_names_the_salesperson_only_when_it_is_sure():
    lines = (('नमस्ते, कैसे help करूँ?', 'employee', '0:0'), ('making charges बहुत हैं', 'customer', '0:1'), ('मम्मी, यह अच्छा है', 'customer', '0:2'))
    out = prepared(segments(*lines), Model(voices={'0:0': {'role': 'employee', 'confidence': .97}, '0:1': {'role': 'customer', 'confidence': .95}, '0:2': {'role': 'customer', 'confidence': .5}}))
    assert [(s['speaker'], s['speaker_source']) for s in out] == [('employee', 'diarization'), ('customer', 'diarization'), ('unknown', 'none')]
    # No recognised salesperson, or only one voice: nothing is taken over.
    assert {s['speaker'] for s in prepared(segments(*lines), Model(voices={'0:0': {'role': 'customer', 'confidence': .99}}))} == {'unknown'}
    single = Model(voices={'0:0': {'role': 'employee', 'confidence': .99}})
    assert prepared(segments(lines[0]), single)[0]['speaker'] == 'unknown' and len(single.seen) == 1


def test_numbers_are_masked_and_a_bad_or_missing_answer_never_stops_the_transcript():
    found = segments(('मेरा नंबर 9876543210 है', 'customer', '0:1'), ('ठीक है', 'employee', '0:0'))
    model = Model(lines={'ठीक है': {'roman': 'ठीक है', 'english': 'OK ' * 200}})
    out = prepared(found, model)
    assert all('9876543210' not in seen for seen in model.seen) and any('[PHONE]' in seen for seen in model.seen)
    assert out[0]['raw_text'] == 'मेरा नंबर 9876543210 है' and out[0]['display_text'] == 'theek hai'
    assert (out[1]['display_text'], out[1]['translation_en']) == (None, None), 'not Roman, and far too long: refused'
    out = prepared(segments(('ठीक है', 'employee', '0:0'), ('हाँ', 'customer', '0:1')), Model(broken=True))
    assert [s['raw_text'] for s in out] == ['ठीक है', 'हाँ'] and {s['display_text'] for s in out} == {None}


def test_long_conversations_go_in_groups_and_each_line_gets_its_own_answer():
    found = segments(*((f'बात {n}', 'customer', '0:1') for n in range(95)))
    model = Model(lines={f'बात {n}': {'roman': f'baat {n}', 'english': f'Talk {n}'} for n in range(95)})
    assert [s['display_text'] for s in prepared(found, model)] == [f'baat {n}' for n in range(95)] and len(model.seen) == 3
    long = segments(*(('यह ' * 400, 'customer', '0:1') for _ in range(9)))
    model = Model()
    prepared(long, model)
    assert len(model.seen) == 3, 'long lines go three at a time: the answer stays under the limit of the model'


@pytest.mark.parametrize('status,body,code', [(503, {'error': 'speech_no_credit'}, 'speech_no_credit'), (503, {'error': 'Words <b>'}, 'processor_unavailable'), (500, {}, 'processor_unavailable')])
def test_the_reason_of_the_speech_service_reaches_the_job(status, body, code):
    client = httpx.AsyncClient(transport=httpx.MockTransport(lambda request: httpx.Response(status, json=body)))
    gpu = PrivateGPU('http://processor:8443/v1/transcribe', 'token', ('processor',), client)
    with pytest.raises(Fault) as refused:
        asyncio.run(gpu.transcribe({'id': 'j', 'kind': 'final', 'session': {'id': 's'}}, []))
    assert refused.value.code == code


def test_gujarati_and_sindhi_get_the_same_two_lines_and_their_own_digits_are_masked():
    gujarati, sindhi, number = 'આ set નો ભાવ શું છે?', 'هي هار ڏاڍو سٺو آهي', 'મારો નંબર ૯૮૭૬૫૪૩૨૧૦ છે'
    model = Model(lines={gujarati: {'roman': 'aa set no bhaav shu chhe?', 'english': 'What is the price of this set?'}, sindhi: {'roman': 'hi haar dadho sutho aahe', 'english': 'This necklace is very nice.'}})
    out = prepared(segments((gujarati, 'customer', '0:1'), (sindhi, 'customer', '0:1'), (number, 'customer', '0:1')), model)
    assert [(s['raw_text'], s['display_text']) for s in out[:2]] == [(gujarati, 'aa set no bhaav shu chhe?'), (sindhi, 'hi haar dadho sutho aahe')]
    assert [s['translation_en'] for s in out[:2]] == ['What is the price of this set?', 'This necklace is very nice.']
    assert '[PHONE]' in model.seen[0] and '૯૮૭૬' not in model.seen[0] and '9876' not in model.seen[0]
    assert out[2]['raw_text'] == number, 'what was said is stored as it was said'
