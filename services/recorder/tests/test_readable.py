"""Who is who, English, Roman letters and the language beside a transcript (readable.py)."""
import asyncio
import json

import httpx
import pytest

from adapters import PrivateGPU
from readable import PROMPT, Reader
from recorder import Fault
from transcript import build_revision_segments

SESSION = '8c7f1d1e-0000-4000-8000-000000000001'


def segments(*lines, role=None, sure=.6):
    """(words, voice) or (words, voice, role by loudness, its confidence)."""
    return [{'sequence': n, 'text': line[0], 'started_ms': n * 2000, 'ended_ms': n * 2000 + 1500,
             'utterances': [{'offset_ms': 0, 'end_offset_ms': 1500, 'text': line[0], 'language': 'en-IN', 'speaker_role': line[2] if len(line) > 2 else role,
                             'speaker_confidence': line[3] if len(line) > 3 else sure, 'voice': line[1]}]}
            for n, line in enumerate(lines)]


class Model:
    """Answers like the real one: `voices` by V number, `lines` by their words. Lines it has no answer for are left out."""
    def __init__(self, voices=None, lines=None, who=None, broken=0):
        self.voices, self.lines, self.who, self.broken, self.seen = voices or {}, lines or {}, who or {}, broken, []

    async def complete(self, system, user):
        assert system == PROMPT
        self.seen.append(json.loads(user))
        if self.broken:
            self.broken -= 1
            raise Fault(503, 'analyzer_unavailable')
        said = [{'n': i['n'], **self.lines[i['t']]} for i in self.seen[-1] if i['t'] in self.lines]
        return 'Sure:\n```json\n' + json.dumps({'voices': {v: {'role': role, 'sure': sure} for v, (role, sure) in self.voices.items()}, 'who': self.who, 'lines': said}) + '\n```'


def prepared(found, model):
    asyncio.run(Reader(model).prepare(found))
    return build_revision_segments(SESSION, found)


def speakers(out):
    return [s['speaker'] for s in out]


# The owner's own test chat (1 January 2027): equally loud voices, and not one line had a name.
CHAT = [('Hello Sir.', 'a'), ('Ah.', 'b'), ('Welcome to MK Jewels.', 'a'), ("Hi, I'm looking for necklace.", 'b'), ('Necklace, which kind of necklace? Gold or like a diamond necklace?', 'a'), ('Lab grown diamond.', 'b'),
        ('uh, can I ask your price range or like a budget?', 'a'), ("I don't have a price range yet, like I'm just looking currently, but it should be under one crore.", 'b'),
        ('Okay, so can I know your purpose like a bridal or occasion or something like that?', 'a'), ("Yeah, I'm looking for my cousin's wedding to gift him a necklace.", 'b'), ('Okay.', 'a'), ('Today.', 'b')]
NAMES = ['employee', 'customer'] * 6


@pytest.mark.parametrize('voices', [
    {'V1': ('salesperson', True), 'V2': ('customer', True)},
    {'V1': ('salesperson', False), 'V2': ('customer', False)},      # Unsure about both is enough when there are only two.
    {'V1': ('salesperson', True)}, {'V2': ('customer', True)},      # One name gives the other.
    {},                                                             # No answer about voices: the sentences themselves decide.
    {'V1': ('unknown', False), 'V2': ('unknown', False)},
])
def test_two_equally_loud_voices_get_their_names(voices):
    out = prepared(segments(*CHAT), Model(voices=voices))
    assert speakers(out) == NAMES and {s['speaker_source'] for s in out} == {'diarization'} and min(s['speaker_confidence'] for s in out) >= .85
    assert [s['voice'] for s in out] == ['1', '2'] * 6 and {s['language'] for s in out} == {'en-IN'}


def test_names_even_while_the_model_is_down():
    model = Model(broken=99)
    assert speakers(prepared(segments(*CHAT), model)) == NAMES and len(model.seen) == 2, 'asked twice, then the words decide'


def test_what_was_said_outweighs_which_voice_is_louder():
    # The phone lay beside the customer.
    loud = [(text, voice, 'customer' if voice == 'a' else 'employee', .95) for text, voice in CHAT]
    assert speakers(prepared(segments(*loud), Model(voices={'V1': ('salesperson', True), 'V2': ('customer', True)}))) == NAMES


def test_loudness_alone_still_names_and_a_weak_guess_does_not():
    plain = [('Haan ji.', 'a', 'employee', .95), ('Theek.', 'b', 'customer', .95)]
    assert speakers(prepared(segments(*plain), Model())) == ['employee', 'customer']
    assert speakers(prepared(segments(('Haan ji.', 'a', 'employee', .6), ('Theek.', 'b', 'customer', .6)), Model())) == ['unknown', 'unknown']


def test_a_family_and_two_salespeople():
    lines = [('नमस्ते, कैसे help करूँ?', 'a'), ('making charges बहुत हैं', 'b'), ('मम्मी, यह अच्छा है', 'c'), ('Sir, yeh naya design hai', 'd'), ('Hmm', 'e')]
    out = prepared(segments(*lines), Model(voices={'V1': ('salesperson', True), 'V2': ('customer', True), 'V3': ('customer', True), 'V4': ('salesperson', True), 'V5': ('unknown', False)}))
    assert speakers(out) == ['employee', 'customer', 'customer', 'employee', 'unknown'] and [s['voice'] for s in out] == list('12345')


def test_one_voice_that_holds_two_people_is_named_line_by_line():
    lines = [(text, 'a') for text, _ in CHAT[:5]]
    out = prepared(segments(*lines), Model(voices={'V1': ('both', True)}, who={'1': 's', '3': 's', '4': 'c', '5': 's', '99': 's', '2': 'x'}))
    assert speakers(out) == ['employee', 'unknown', 'employee', 'customer', 'employee']
    # Line names count only for a voice the model called mixed.
    assert speakers(prepared(segments(*CHAT[:2]), Model(voices={'V1': ('salesperson', True), 'V2': ('customer', True)}, who={'1': 'c'}))) == ['employee', 'customer']


SPOKEN = {
    'मुझे diamond necklace देखना है': ('hi', 'I want to see a diamond necklace.', 'mujhe diamond necklace dekhna hai'),
    'આ set નો ભાવ શું છે?': ('gu', 'What is the price of this set?', 'aa set no bhaav shu chhe?'),
    'هي هار ڏاڍو سٺو آهي': ('sd', 'This necklace is very nice.', 'hi haar dadho sutho aahe'),
    'मला हा हार आवडला': ('mr', 'I liked this necklace.', 'mala ha haar aavadla'),
    'Yeh wala kitne ka hai?': ('hi', 'How much is this one?', None),
}


def test_every_language_gets_english_and_its_name_and_the_words_stay():
    out = prepared(segments(*((text, 'b') for text in SPOKEN), ('This one is four lakh.', 'a')), Model(lines={t: {'lang': l, 'english': e, 'roman': r} for t, (l, e, r) in SPOKEN.items()}))
    assert [(s['raw_text'], s['language'], s['translation_en'], s['display_text']) for s in out[:5]] == [(t, l + '-IN', e, r) for t, (l, e, r) in SPOKEN.items()]
    assert (out[5]['language'], out[5]['translation_en'], out[5]['display_text']) == ('en-IN', None, None), 'English is not written a second time'


def test_a_forgotten_line_is_asked_for_once_more_and_keeps_the_language_of_its_letters():
    model = Model(lines={'मुझे diamond necklace देखना है': {'lang': 'hi', 'english': 'I want to see a diamond necklace.', 'roman': None}})
    out = prepared(segments(('मुझे diamond necklace देखना है', 'b'), ('Yeh wala kitne ka hai?', 'b'), ('આ હાર', 'b'), ('Okay.', 'a')), model)
    assert [[line['t'] for line in asked] for asked in model.seen] == [['मुझे diamond necklace देखना है', 'Yeh wala kitne ka hai?', 'આ હાર', 'Okay.'], ['Yeh wala kitne ka hai?', 'આ હાર']]
    assert out[2]['language'] == 'gu-IN' and out[2]['translation_en'] is None


def test_numbers_are_masked_and_a_bad_or_missing_answer_never_stops_the_transcript():
    found = segments(('मेरा नंबर 9876543210 है', 'b'), ('ठीक है', 'a'), ('મારો નંબર ૯૮૭૬૫૪૩૨૧૦ છે', 'b'))
    model = Model(lines={'ठीक है': {'lang': 'hi', 'roman': 'ठीक है', 'english': 'OK ' * 200}})
    out = prepared(found, model)
    assert '9876543210' not in str(model.seen) and '૯૮૭૬' not in str(model.seen) and str(model.seen[0]).count('[PHONE]') == 2
    assert out[0]['raw_text'] == 'मेरा नंबर 9876543210 है' and (out[1]['display_text'], out[1]['translation_en']) == (None, None), 'not Roman, and far too long: refused'
    out = prepared(segments(('ठीक है', 'a'), ('हाँ', 'b')), Model(broken=99))
    assert [s['raw_text'] for s in out] == ['ठीक है', 'हाँ'] and {s['translation_en'] for s in out} == {None} and {s['language'] for s in out} == {'hi-IN'}
    for nonsense in ('[]', '{"voices":[1],"who":[2],"lines":[{"n":"1"},3,{"n":true}]}', '{"voices":{"V1":"salesperson","V9":{"role":"customer"}},"lines":null}', 'Sorry.'):
        class Odd:
            async def complete(self, system, user): return nonsense
        assert [s['raw_text'] for s in prepared(segments(('ठीक है', 'a'), ('Fine.', None)), Odd())] == ['ठीक है', 'Fine.']


def test_long_conversations_go_in_groups_and_each_line_gets_its_own_answer():
    lines = {f'बात {n}': {'lang': 'hi', 'roman': f'baat {n}', 'english': f'Talk {n}'} for n in range(95)}
    model = Model(lines=lines, voices={'V1': ('customer', False)})
    out = prepared(segments(*((text, 'b') for text in lines)), model)
    assert [s['display_text'] for s in out] == [f'baat {n}' for n in range(95)] and len(model.seen) == 3
    assert set(speakers(out)) == {'customer'}, 'three groups that lean the same way are as good as one that is sure'
    model = Model(lines={('यह ' * 400).strip(): {'lang': 'hi', 'english': 'This.', 'roman': 'yeh'}})
    prepared(segments(*((('यह ' * 400).strip(), 'b') for _ in range(9))), model)
    assert len(model.seen) == 3, 'long lines go three at a time: the answer stays under the limit of the model'


@pytest.mark.parametrize('status,body,code', [(503, {'error': 'speech_no_credit'}, 'speech_no_credit'), (503, {'error': 'Words <b>'}, 'processor_unavailable'), (500, {}, 'processor_unavailable')])
def test_the_reason_of_the_speech_service_reaches_the_job(status, body, code):
    client = httpx.AsyncClient(transport=httpx.MockTransport(lambda request: httpx.Response(status, json=body)))
    gpu = PrivateGPU('http://processor:8443/v1/transcribe', 'token', ('processor',), client)
    with pytest.raises(Fault) as refused:
        asyncio.run(gpu.transcribe({'id': 'j', 'kind': 'final', 'session': {'id': 's'}}, []))
    assert refused.value.code == code
