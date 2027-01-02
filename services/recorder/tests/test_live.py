"""Live text and alerts (hearing.py, watch.py, live.py), with a local stand-in for each paid service."""
import asyncio
import functools
import json
import math
import random
from array import array

import httpx
import pytest
from fastapi.testclient import TestClient
from websockets.asyncio.server import serve

import adapters
from costs import Meter, speech
from hearing import Deaf, Room, SarvamEar, SonioxEar
from live import Conversation, Desk, create_live
from recorder import Fault, Ingestion, Settings, object_key
from transcript import build_revision_segments
from watch import KINDS, Watcher, live_segments, prompt

def runs(test):
    @functools.wraps(test)
    def run(*args, **kwargs):
        asyncio.run(asyncio.wait_for(test(*args, **kwargs), 30))
    return run


SCOPE = {k: f'00000000-0000-4000-8000-00000000000{n}' for n, k in enumerate(('session_id', 'device_id', 'employee_id', 'branch_id', 'tenant_id'), 1)}


def sound(seconds, talk=True, loud=6000):
    """A voice (a tone that swells and fades like syllables), or the quiet hiss of a room."""
    noise = random.Random(1)
    values = []
    for i in range(int(seconds * 16000)):
        value = noise.randint(-60, 60)
        if talk:
            value += int(loud * abs(math.sin(i / 16000 * 2 * math.pi * 2)) * math.sin(i / 16000 * 2 * math.pi * 220))
        values.append(value)
    return array('h', values).tobytes()


def pieces(pcm):
    return [pcm[at:at + 64000] for at in range(0, len(pcm), 64000)]


def test_talk_is_told_from_the_noise_of_the_room():
    room = Room()
    quiet = room.speaking(sound(2, False))
    assert not any(quiet)
    assert sum(room.speaking(sound(2))) > 12 and room.level > -25
    assert not any(room.speaking(sound(2, False)))
    loud_room = Room()          # Music from the first moment: everything is heard, nothing is thrown away.
    assert sum(loud_room.speaking(sound(2, loud=9000))) > 12


# --- Soniox ------------------------------------------------------------------------------------------------------------

class FakeSoniox:
    """Speaks the live protocol: one word per second of audio; every word is final once two more seconds are in."""
    def __init__(self, words, drop_after=None, refuse=None):
        self.words, self.drop_after, self.refuse = list(words), drop_after, refuse
        self.configs, self.keys, self.streams, self.heard = [], [], 0, b''

    async def handle(self, ws):
        self.keys.append(ws.request.headers['Authorization'])
        self.configs.append(json.loads(await ws.recv()))
        self.streams += 1
        if self.refuse:
            await ws.send(json.dumps({'error_code': self.refuse, 'error_message': 'no'}))
            return
        received, done = 0, 0
        async for message in ws:
            if message == '':
                done = await self.say(ws, done, received // 32000)
                await ws.send(json.dumps({'tokens': [{'text': '<end>', 'is_final': True}], 'final_audio_proc_ms': received // 32, 'finished': True}))
                return
            received += len(message)
            self.heard += message
            done = await self.say(ws, done, received // 32000 - 2)
            if self.drop_after and received >= self.drop_after:
                self.drop_after = None
                ws.transport.abort()
                return

    async def say(self, ws, done, until):
        while done < until:
            if self.words:
                voice, word = self.words.pop(0)
                await ws.send(json.dumps({'tokens': [{'text': ' ' + word, 'is_final': False, 'speaker': voice},
                                                     {'text': ' ' + word, 'is_final': True, 'speaker': voice, 'language': 'hi', 'start_ms': done * 1000, 'end_ms': done * 1000 + 800, 'translation_status': 'none'}],
                                          'final_audio_proc_ms': (done + 1) * 1000}))
            done += 1
        return done


async def with_soniox(fake, work, **options):
    async with serve(fake.handle, '127.0.0.1', 0) as server:
        port = server.sockets[0].getsockname()[1]
        said = []
        ear = SonioxEar('a-key', lambda *line: said.append(line), pause=lambda _: asyncio.sleep(0), **options)
        ear.url = f'ws://127.0.0.1:{port}/transcribe-websocket'
        await work(ear, said)
        return ear, said


@runs
async def test_soniox_lines_follow_the_voices_and_the_clock_of_the_recording():
    fake = FakeSoniox([('1', 'Namaste'), ('1', 'aaiye'), ('2', 'necklace'), ('2', 'dikhaiye'), ('2', 'please')])

    async def work(ear, said):
        room = Room()
        for n, pcm in enumerate(pieces(sound(2, False) + sound(6))):
            await ear.hear(pcm, 10_000 + n * 2000, room.speaking(pcm))
        await ear.close()
    ear, said = await with_soniox(fake, work)
    assert [(text, voice, language) for _, _, text, voice, language in said] == [('Namaste aaiye', '1-1', 'hi'), ('necklace dikhaiye please', '1-2', 'hi')]
    # The stream began with the piece before the first word, which is second 10 of the recording.
    assert said[0][:2] == (10_000, 11_800) and said[1][0] == 12_000
    assert fake.keys == ['Bearer a-key'] and fake.configs[0]['audio_format'] == 'pcm_s16le' and fake.configs[0]['enable_speaker_diarization'] is True
    assert 'sd' not in fake.configs[0]['language_hints'] and not ear.lost and ear.paid() > 0 and ear.paid() == 0


@runs
async def test_a_broken_line_loses_no_word_and_repeats_none():
    fake = FakeSoniox([('1', w) for w in 'ek do teen char paanch chhe saat aath'.split()], drop_after=160_000)

    async def work(ear, said):
        room = Room()
        for n, pcm in enumerate(pieces(sound(8))):
            await ear.hear(pcm, n * 2000, room.speaking(pcm))
            await asyncio.sleep(.02)
        await ear.close()
    ear, said = await with_soniox(fake, work)
    assert fake.streams == 2 and not ear.lost
    assert ' '.join(line[2] for line in said) == 'ek do teen char paanch chhe saat aath'
    starts = [line[0] for line in said]
    assert starts == sorted(starts) and starts[1] >= 3000


@pytest.mark.parametrize('code,why', [(401, 'speech_key_refused'), (402, 'speech_no_credit')])
@runs
async def test_a_refusal_ends_it_with_the_reason(code, why):
    fake = FakeSoniox([], refuse=code)

    async def work(ear, said):
        room = Room()
        with pytest.raises(Deaf) as caught:
            for n, pcm in enumerate(pieces(sound(12))):
                await ear.hear(pcm, n * 2000, room.speaking(pcm))
                await asyncio.sleep(.02)
        assert caught.value.code == why
    await with_soniox(fake, work)
    assert fake.streams == 1


@runs
async def test_the_stream_is_closed_in_a_long_silence_because_it_is_paid_by_the_minute():
    fake = FakeSoniox([('1', f'w{n}') for n in range(70)])

    async def work(ear, said):
        room, at = Room(), 0
        for part in (sound(2), *[sound(2, False)] * 32, sound(2)):
            await ear.hear(part, at, room.speaking(part))
            if at == 62_000:
                assert ear.ws is None
            at += 2000
        await ear.close()
    ear, said = await with_soniox(fake, work)
    assert fake.streams == 2 and said[-1][0] >= 64_000 and said[-1][3].startswith('2-')


# --- Sarvam ------------------------------------------------------------------------------------------------------------

def sarvam(answers, said, requests):
    async def reply(request):
        body = request.content
        requests.append(body)
        status, answer = answers.pop(0) if len(answers) > 1 else answers[0]
        return httpx.Response(status, json=answer)
    return SarvamEar('sk_key', lambda *line: said.append(line), client=httpx.AsyncClient(transport=httpx.MockTransport(reply)), pause=lambda _: asyncio.sleep(0))


@runs
async def test_sarvam_gets_one_clip_for_each_sentence_and_no_silence():
    said, requests = [], []
    ear = sarvam([(200, {'transcript': 'मुझे necklace चाहिए', 'language_code': 'hi-IN'})], said, requests)
    room = Room()
    for n, pcm in enumerate(pieces(sound(2, False) + sound(4) + sound(4, False) + sound(4) + sound(2, False))):
        await ear.hear(pcm, n * 2000, room.speaking(pcm))
    await ear.close()
    assert len(requests) == len(said) == 2 and not ear.lost
    assert abs(said[0][0] - 2000) <= 400 and abs(said[1][0] - 10_000) <= 400 and said[0][2:] == ('मुझे necklace चाहिए', None, 'hi-IN')
    assert 7.5 < ear.paid() < 10        # Eight seconds of talk out of sixteen.
    assert b'codemix' in requests[0] and b'RIFF' in requests[0] and b'keyterms' in requests[0]


@runs
async def test_nobody_waits_for_a_speaker_who_never_pauses():
    said, requests = [], []
    ear = sarvam([(200, {'transcript': 'aur yeh bhi'})], said, requests)
    for n, pcm in enumerate(pieces(sound(40))):
        await ear.hear(pcm, n * 2000, [True] * 20)
    await ear.close()
    assert len(said) == 3 and all(end - start <= 14_000 for start, end, *_ in said) and sum(end - start for start, end, *_ in said) == 40_000


@runs
async def test_sarvam_busy_is_tried_again_and_a_wrong_key_ends_it():
    said, requests = [], []
    ear = sarvam([(429, {}), (200, {'transcript': 'haan ji'})], said, requests)
    await ear.hear(sound(2), 0, [True] * 20)
    await ear.close()
    assert [s[2] for s in said] == ['haan ji'] and not ear.lost
    ear = sarvam([(403, {'error': {'code': 'invalid_api_key_error'}})], said, requests)
    await ear.hear(sound(2), 0, [True] * 10 + [False] * 10)
    await ear.hear(sound(2, False), 2000, [False] * 20)
    await asyncio.sleep(.05)
    with pytest.raises(Deaf, match='speech_key_refused'):
        await ear.hear(sound(2), 4000, [True] * 20)
    await ear.close()
    assert ear.lost


# --- Reading and alerts ------------------------------------------------------------------------------------------------

def answer(**parts):
    return json.dumps({'voices': {}, 'who': {}, 'lines': [], 'unclear': False, 'alerts': [], **parts}, ensure_ascii=False)


def test_the_question_hides_numbers_and_asks_only_for_what_is_switched_on():
    watcher = Watcher()
    watcher.add(0, 1000, 'mera number 98765 43210 hai, yeh mehenga hai', '1-2', 'hi', -40)
    assert watcher.due(6, False) and not watcher.due(5, True)           # "mehenga" is not left waiting,
    ask, question = watcher.question()
    watcher.add(1000, 2000, 'bahut mehenga hai', '1-2', 'hi', -40)
    assert not watcher.due(11, False) and watcher.due(12, False)        # but the same again does not cost a question every six seconds.
    watcher.question()
    watcher.add(2000, 3000, 'aapka budget kya hai', '1-1', 'hi', -40)
    assert not watcher.due(20, False) and watcher.due(15, True) and watcher.due(60, False)
    watcher.question()
    assert ask == [1] and '43210' not in question and '[PHONE]' in question and not watcher.due(99, True)
    asked = prompt(['price'], ['No refund.'])
    assert '"price":' in asked and '"rude":' not in asked and 'No refund' not in asked and 'always []' in prompt([])
    assert 'No refund' in prompt(['wrong_info'], ['No refund.', 'x' * 2000]) and 'xxx' not in prompt(['wrong_info'], ['No refund.', 'x' * 2000])


def test_lines_get_english_and_names_and_an_alert_has_to_point_at_a_line():
    watcher = Watcher()
    watcher.add(0, 3000, 'Welcome to MK Jewels, aapka budget kitna hai?', '1-1', 'hi', -20)
    watcher.add(3000, 6000, 'यह बहुत महंगा है, हम सोचेंगे', '1-2', 'hi', -32)
    ask, _ = watcher.question()
    alert = watcher.answer(ask, 'Sure: ' + answer(voices={'1-1': 'salesperson', '1-2': 'customer'},
        lines=[{'n': 1, 'lang': 'hi', 'english': 'Welcome to MK Jewels, what is your budget?'}, {'n': 2, 'lang': 'hi', 'english': 'This is very expensive, we will think about it.', 'roman': 'Yeh bahut mehenga hai, hum sochenge'}],
        alerts=[{'kind': 'leaving', 'n': 2, 'do': 'Go over now and show a lighter set.'}]), ['leaving'])
    assert alert == {'kind': 'leaving', 'n': 2, 'advice': 'Go over now and show a lighter set.'}
    assert [(l['speaker'], l['language'], bool(l['translation_en'])) for l in watcher.lines.values()] == [('employee', 'hi-IN', True), ('customer', 'hi-IN', True)]
    later = watcher.add(6000, 7000, 'Ji haan', '1-1', 'hi', -20)
    assert watcher.lines.pop(later)['speaker'] == 'employee', 'a known voice has its name at once'
    watcher.dirty.discard(later)
    assert watcher.lines[2]['display_text'].startswith('Yeh') and watcher.dirty == {1, 2} and watcher.told == ['leaving (line 2)']
    for wrong in ({'kind': 'leaving', 'n': 99, 'do': 'Go now please'}, {'kind': 'price', 'n': 2, 'do': 'Go now please'}, {'kind': 'leaving', 'n': 2, 'do': 'अभी जाइए'}, {'kind': 'leaving', 'n': 2}, 'go'):
        assert watcher.answer([2], answer(alerts=[wrong]), ['leaving']) is None


def test_without_voices_the_words_of_each_line_say_who_it_is():
    watcher = Watcher()
    for text in ('Yeh 22 karat hai', 'Kitne ka hai?'):
        watcher.add(0, 1000, text, None, 'hi-IN', -30)
    ask, _ = watcher.question()
    watcher.answer(ask, answer(who={'1': 's', '2': 'c', '7': 's', 'x': 'c'}), [])
    assert [l['speaker'] for l in watcher.lines.values()] == ['employee', 'customer']


def test_garbled_text_or_a_language_the_service_does_not_know_is_not_good_enough_for_the_final_transcript():
    watcher = Watcher()
    for n in range(10):
        watcher.add(n, n + 1, 'kya hai', '1-1', 'hi', -30)
    ask, _ = watcher.question()
    watcher.answer(ask, answer(lines=[{'n': n, 'lang': 'sd' if n < 3 else 'hi', 'english': 'what is it'} for n in range(1, 11)]), [])
    assert watcher.trustworthy(sindhi=True) and not watcher.trustworthy(sindhi=False)
    watcher.answer([1], answer(unclear=True), [])
    assert not watcher.trustworthy(sindhi=True)


def test_live_lines_become_the_same_transcript_as_listening_again():
    lines = [{'n': 1, 'start_ms': 2500, 'end_ms': 9000, 'voice': '1-2', 'speaker': 'customer', 'language': 'hi-IN', 'raw_text': 'महंगा है', 'display_text': 'mehenga hai', 'translation_en': 'It is expensive'},
             {'n': 2, 'start_ms': 9000, 'end_ms': 9900, 'voice': '1-1', 'speaker': 'unknown', 'language': None, 'raw_text': 'Haan', 'display_text': None, 'translation_en': None}]
    found = live_segments(lines, [0, 1, 2, 3, 4])
    assert [s['sequence'] for s in found] == [0, 1, 2, 3, 4] and all(s['ended_ms'] >= s['started_ms'] for s in found)
    built = build_revision_segments(SCOPE['session_id'], found)
    assert [(b['start_ms'], b['end_ms'], b['speaker'], b['voice'], b['translation_en'], b['display_text']) for b in built] == [(2500, 9000, 'customer', '1', 'It is expensive', 'mehenga hai'), (9000, 9900, 'unknown', '2', None, None)]
    assert live_segments([], [0])[0]['text'] == ''


# --- One conversation from start to end --------------------------------------------------------------------------------

class Database:
    def __init__(self, **start):
        self.start, self.calls, self.lines, self.fail = {'live': True, 'alerts': True, 'kinds': list(KINDS), 'final': True, 'next_line': 1, 'rules': [], **start}, [], {}, 0
        self.watched = True

    async def call(self, action, payload):
        assert {k: payload[k] for k in SCOPE} == SCOPE
        self.calls.append((action, {k: v for k, v in payload.items() if k not in SCOPE}))
        if action == 'live_start':
            return self.start
        if action == 'live_lines':
            if self.fail:
                self.fail -= 1
                raise Fault(503, 'boundary_unavailable')
            self.lines |= {line['n']: dict(line) for line in payload['lines']}
            return {'live': True, 'alerts': True, 'kinds': list(KINDS), 'watched': self.watched}
        if action == 'live_alert':
            assert self.lines[payload['n']]['translation_en'], 'the line is there before its alert'
            return {'accepted': True}
        return {'ended': True}

    def of(self, action):
        return [payload for name, payload in self.calls if name == action]


class TalkingEar:
    """Says one line for every piece of audio."""
    provider, model = 'soniox', 'stt-rt-v6'

    def __init__(self, say, lines, stop=None):
        self.say, self.lines, self.stop, self.lost, self.closed = say, lines, stop, False, False

    async def hear(self, pcm, at_ms, speaking):
        if self.stop is not None and at_ms // 2000 == self.stop:
            raise Deaf('speech_no_credit')
        if at_ms // 2000 < len(self.lines):
            self.say(at_ms, at_ms + 1500, self.lines[at_ms // 2000], f'1-{at_ms // 2000 % 2 + 1}', 'hi')

    async def close(self):
        self.closed = True

    def bills(self):
        return [(self.provider, self.model, 6.0)]


def sent(database):
    """The alerts without their times, which are a number each."""
    return [{k: v for k, v in alert.items() if k not in ('heard_ms', 'text_ms')} for alert in database.of('live_alert') if alert['heard_ms'] >= alert['text_ms'] >= 0]


class Model:
    provider, model = 'amazon-bedrock', 'openai.gpt-oss-120b-1:0'

    def __init__(self, fail=0):
        self.meter, self.fail, self.questions = Meter(self.provider, self.model), fail, []

    async def complete(self, system, user):
        if self.fail:
            self.fail -= 1
            raise Fault(503, 'analyzer_unavailable')
        question = json.loads(user)
        self.questions.append(question)
        self.meter.add(1000, 200)
        return answer(voices={'1-1': 'salesperson', '1-2': 'customer'}, lines=[{'n': line['n'], 'lang': 'hi', 'english': 'In English'} for line in question['new']],
                      alerts=[{'kind': 'price', 'n': line['n'], 'do': 'Offer a lighter piece now.'} for line in question['new'] if 'mehenga' in line['t']])


async def follow(database, lines, model=None, stop=None, sequences=None, last=None, end=True):
    made = []

    def ear(say):
        made.append(TalkingEar(say, lines, stop))
        return made[0]
    talk = Conversation(SCOPE, database, ear, model or Model(), beat=.01)
    talk.watcher.SOON = 0
    for n in sequences if sequences is not None else range(len(lines)):
        talk.put((n, sound(.1)))
    if end:
        talk.put(len(lines) - 1 if last is None else last)
    assert await talk.run() is (database.start['live'] is True)
    return talk


@runs
async def test_a_followed_conversation_is_written_read_alerted_and_ended():
    database = Database()
    model = Model()
    await follow(database, ['Aapka budget kya hai', 'Yeh bahut mehenga hai', 'Theek hai dekhte hain'], model)
    assert len(database.lines) == 3 and all(line['translation_en'] for line in database.lines.values())
    assert [database.lines[n]['speaker'] for n in (1, 2, 3)] == ['employee', 'customer', 'employee']
    assert sent(database) == [{'kind': 'price', 'n': 2, 'advice': 'Offer a lighter piece now.'}]
    ended = database.of('live_end')[-1]
    assert ended['complete'] is True and ended['last_sequence'] == 2 and ended['error_reason'] is None and database.calls[-1][0] == 'live_end'
    usage = [row for payload in database.of('live_lines') + database.of('live_end') for row in payload['usage']]
    assert sum(row['input_tokens'] for row in usage if row['stage'] == 'watch') == 1000 * len(model.questions)
    assert [row['cost_inr'] for row in usage if row['stage'] == 'live'] == [round(6 / 60 * .12 / 60 * 95, 4)]


@pytest.mark.parametrize('case', [
    dict(sequences=[0, 2], last=2),         # Two seconds never arrived.
    dict(last=5),                           # The end was not heard.
    dict(stop=1),                           # The service refused on the way.
    dict(model=Model(fail=99)),             # No English.
])
@runs
async def test_an_incomplete_live_text_never_stands_in_for_the_transcript(case):
    database = Database()
    await follow(database, ['Namaste', 'Yeh kitne ka hai', 'Theek hai'], **case)
    ended = database.of('live_end')[-1]
    assert ended['complete'] is False and ended['error_reason'] == ('speech_no_credit' if 'stop' in case else None)


@runs
async def test_a_piece_sent_twice_is_heard_once_and_a_slow_database_loses_nothing():
    database = Database()
    database.fail = 3
    await follow(database, ['Namaste ji', 'Kaise hain', 'Aaiye'], sequences=[0, 1, 1, 0, 2])
    assert sorted(database.lines) == [1, 2, 3] and database.of('live_end')[-1]['complete'] is True


@runs
async def test_what_can_wait_is_asked_at_half_the_price_and_never_holds_up_what_cannot():
    class Slow(Model):
        async def complete(self, system, user):
            await asyncio.sleep(.3)
            return await super().complete(system, user)
    quick, calm, database = Model(), Slow(), Database()
    database.watched = False
    talk = Conversation(SCOPE, database, lambda say: TalkingEar(say, []), quick, calm, beat=.01)
    talk.watcher.SOON = talk.watcher.UNWATCHED = talk.watcher.ALERTING = 0
    talk.on, talk.kinds = True, list(KINDS)
    beating = asyncio.create_task(talk._beating())
    talk._say(0, 1000, 'Yeh 22 karat hai', '1-1', 'hi')
    await asyncio.sleep(.08)
    talk._say(1000, 2000, 'Yeh bahut mehenga hai', '1-2', 'hi')
    await asyncio.sleep(.1)
    assert [line['t'] for line in quick.questions[0]['new']] == ['Yeh bahut mehenga hai'] and database.of('live_alert') and not calm.questions
    await asyncio.sleep(.3)
    assert [line['t'] for line in calm.questions[0]['new']] == ['Yeh 22 karat hai'] and talk.watcher.lines[1]['translation_en']
    beating.cancel()


@runs
async def test_a_pause_costs_nothing_and_the_rest_still_belongs_to_the_same_chat():
    database, closed = Database(), []

    class Ear(TalkingEar):
        async def close(self): closed.append(len(talk.watcher.lines))
    talk = Conversation(SCOPE, database, lambda say: Ear(say, ['Namaste ji', 'Kaise hain']), Model(), beat=.01)
    talk.QUIET = .05
    running = asyncio.create_task(talk.run())
    talk.put((0, sound(.1)))
    await asyncio.sleep(.12)
    assert closed and closed[0] == 1 and not running.done()
    talk.put((1, sound(.1)))
    talk.put(1)
    assert await running is True
    assert sorted(database.lines) == [1, 2] and database.of('live_end')[-1]['complete'] is True


@runs
async def test_when_live_text_is_off_nothing_is_heard_or_paid():
    database = Database(live=False)
    await follow(database, ['Namaste'])
    assert [name for name, _ in database.calls] == ['live_start']


@runs
async def test_a_restart_goes_on_with_the_next_line():
    database = Database(next_line=40)
    await follow(database, ['Namaste', 'Ji'], sequences=[0, 1])
    assert sorted(database.lines) == [40, 41] and database.of('live_end')[-1]['complete'] is False


def test_the_door_takes_only_audio_from_this_machine():
    taken = []

    class Counter(Desk):
        def take(self, scope, item): taken.append((scope, item))
    with TestClient(create_live('secret', Counter(None, None, None))) as client:
        header = {'authorization': 'Bearer secret', 'x-recording': json.dumps({**SCOPE, 'sequence': 3})}
        assert client.post('/v1/live', headers={**header, 'authorization': 'Bearer no'}, content=b'12').status_code == 401
        for bad in ({**SCOPE, 'sequence': 7200}, {**SCOPE, 'sequence': True}, {**SCOPE, 'session_id': 'x', 'sequence': 1}, {'sequence': 1}):
            assert client.post('/v1/live', headers={**header, 'x-recording': json.dumps(bad)}, content=b'12').status_code == 422
        assert client.post('/v1/live', headers=header, content=b'123').status_code == client.post('/v1/live', headers=header, content=b'1' * 64002).status_code == 422
        assert client.post('/v1/live', headers=header, content=b'12').status_code == 202
        assert client.post('/v1/live', headers={**header, 'x-recording': json.dumps({**SCOPE, 'sequence': 3, 'end': True})}).status_code == 202
    assert taken == [(SCOPE, (3, b'12')), (SCOPE, 3)]


@runs
async def test_a_refused_conversation_is_not_started_again_with_every_piece():
    database = Database()
    desk = Desk(database, lambda say: TalkingEar(say, ['Namaste'], stop=0), Model(), beat=.01)
    desk.take(SCOPE, (0, sound(.1)))
    await asyncio.gather(*desk.tasks)
    desk.take(SCOPE, (1, sound(.1)))
    assert not desk.open and len(database.of('live_start')) == 1
    desk.take({**SCOPE, 'session_id': SCOPE['tenant_id']}, 3)       # The end of one that was never followed.
    assert not desk.open


# --- The way there -----------------------------------------------------------------------------------------------------

@runs
async def test_audio_is_handed_over_only_after_it_is_stored_and_trouble_there_never_reaches_the_phone():
    import base64
    import hashlib
    order = []

    class Boundary:
        async def call(self, action, payload):
            order.append(action)
            if action == 'redeem':
                return {'session': {'id': SCOPE['session_id'], **{k: v for k, v in SCOPE.items() if k != 'session_id'}}, 'next_sequence': 0}
            return {'type': 'ack'}

    class Objects:
        async def put(self, key, data, sha): order.append('stored')

    class Live:
        def piece(self, claims, sequence, data): order.append(('live', sequence, len(data)))
        def end(self, claims, last): order.append(('end', last))
    service = Ingestion(Settings(), Boundary(), Objects(), Live())
    token = (await service.connect({'ticket': 'a' * 64}))['ingest_token']
    data = b'\0\0' * 100
    await service.operation(token, 'chunk', {**SCOPE, 'sequence': 0, 'sha256': hashlib.sha256(data).hexdigest(), 'data': base64.b64encode(data).decode()})
    await service.operation(token, 'commit', {'last_sequence': 0})
    assert order == ['redeem', 'check_chunk', 'stored', 'chunk', ('live', 0, 200), 'commit', ('end', 0)]

    seen = []

    def reply(request):
        seen.append(json.loads(request.headers['x-recording']))
        if len(seen) == 1:
            raise httpx.ConnectError('not running')
        return httpx.Response(202)
    line = adapters.LiveLine('http://live:8090/v1/live', 'secret', httpx.AsyncClient(transport=httpx.MockTransport(reply)), rest=0)
    line.piece(SCOPE, 0, b'12')
    await asyncio.sleep(.02)
    line.piece(SCOPE, 1, b'12')
    line.end(SCOPE, 1)
    await asyncio.sleep(.02)
    assert [item['sequence'] for item in seen] == [0, 1, 1] and seen[-1]['end'] is True
    with pytest.raises(ValueError):
        adapters.LiveLine('https://example.com/v1/live', 'secret')


@runs
async def test_a_model_that_takes_no_effort_is_asked_without_it():
    asked = []

    class Client:
        def converse(self, **request):
            asked.append(request.get('additionalModelRequestFields'))
            if asked[-1]:
                raise adapters.ClientError({'Error': {'Code': 'ValidationException'}}, 'Converse')
            return {'stopReason': 'end_turn', 'output': {'message': {'content': [{'text': '{}'}]}}, 'usage': {}}
    model = adapters.BedrockAnalyzer('ap-south-1', 'openai.gpt-oss-120b-1:0', 'low', client=Client(), tier='default')
    assert await model.complete('s', 'u') == '{}' and await model.complete('s', 'u') == '{}'
    assert asked == [{'reasoning_effort': 'low'}, None, None]


def test_live_prices(monkeypatch):
    assert speech('sarvam', 'saaras:v4', 3600, 'live')[0]['cost_inr'] == 29.4 and speech('soniox', 'x', 3600, 'live')[0]['cost_inr'] == 11.4
    assert speech('sarvam', 'saaras:v4', 3600)[0]['cost_inr'] == 35.4 and speech('other', 'x', 60, 'live')[0]['cost_inr'] is None
    monkeypatch.setenv('RECORDER_LIVE_PRICE', '1')
    assert speech('soniox', 'x', 60, 'live')[0]['cost_inr'] == 1


def test_a_chat_that_was_followed_live_is_not_listened_to_again():
    from worker import Worker
    session = {'id' if k == 'session_id' else k: v for k, v in SCOPE.items()}
    chunks = [dict(sequence=n, sha256='a' * 64, object_key=object_key(SCOPE, n, 'a' * 64)) for n in range(3)]
    line = {'n': 1, 'start_ms': 2100, 'end_ms': 3900, 'voice': '1-1', 'speaker': 'employee', 'language': 'hi-IN', 'raw_text': 'नमस्ते', 'display_text': 'Namaste', 'translation_en': 'Hello'}
    job = dict(id='j', lease_token='t', session=session, kind='final', sequence=-1, chunks=chunks, live={'provider': 'soniox', 'model': 'stt-rt-v6', 'lines': [line]})
    calls = []

    class Boundary:
        async def call(self, action, payload):
            calls.append((action, payload))
            return {'job': job} if action == 'claim_final' else {'voices': True}

    class Objects:
        async def signed_read(self, key): return 'https://private.invalid/object'

    class Nobody:
        model = None
        async def transcribe(self, job, manifest): raise AssertionError('paid for twice')
        async def prepare(self, segments): raise AssertionError('read twice')
    asyncio.run(Worker(Boundary(), Objects(), Nobody(), finalize_transcripts=True, live_text=False, reader=Nobody()).once())
    final = next(payload for action, payload in calls if action == 'transcript_finalize')
    assert final['stt_provider'] == 'soniox' and final['usage'] == [] and calls[-1][1]['success'] is True
    assert [(s['raw_text'], s['translation_en'], s['display_text'], s['speaker'], s['voice'], s['start_ms']) for s in final['segments']] == [('नमस्ते', 'Hello', 'Namaste', 'employee', '1', 2100)]
    assert len(next(payload for action, payload in calls if action == 'event_batch')['events']) == 3, 'every two seconds have their row'
