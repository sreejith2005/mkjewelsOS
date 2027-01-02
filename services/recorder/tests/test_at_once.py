"""Alerts before the AI has looked, and Sarvam writing the turns that Soniox heard (invented words only)."""
import asyncio
import json

import pytest

from hearing import BothEar, Deaf
from live import Conversation
from test_live import SCOPE, Database, TalkingEar, answer, sent, sound
from watch import KINDS, Watcher


class Checker:
    """The AI, which says what it thinks of an alert that the words made."""
    meter = None

    def __init__(self, verdict, alerts=()):
        self.verdict, self.alerts, self.questions = verdict, list(alerts), []

    async def complete(self, system, user):
        question = json.loads(user)
        self.questions.append(question)
        return answer(lines=[{'n': line['n'], 'lang': 'hi', 'english': 'In English'} for line in question['new']], checks={c['id']: self.verdict for c in question.get('check', [])}, alerts=self.alerts)


def talk(lines, model, quick=True, kinds=tuple(KINDS)):
    database = Database(quick=quick, kinds=list(kinds))
    real, count = database.call, [0]

    async def call(action, payload):
        if action != 'live_alert':
            return await real(action, payload)
        assert 'n' not in payload or payload['n'] in database.lines, 'the line is there before its alert'
        database.calls.append((action, {k: v for k, v in payload.items() if k not in SCOPE}))
        count[0] += 1
        return {'accepted': True, 'alert_id': payload.get('alert_id') or f'id{count[0]}'}
    database.call = call

    async def run():
        chat = Conversation(SCOPE, database, lambda say: TalkingEar(say, lines), model, beat=.01)
        chat.watcher.CHECKING = 0
        chat.put((0, sound(.1)))
        await asyncio.sleep(.1)
        for n in range(1, len(lines)):
            chat.put((n, sound(.1)))
        chat.put(len(lines) - 1)
        await chat.run()
    runner = asyncio.new_event_loop()
    try:
        runner.run_until_complete(run())
    finally:
        runner.close()
    return sent(database)


def test_plain_words_make_the_alert_and_the_ai_completes_the_same_one():
    first, second = talk(['Yeh bahut mehenga hai'], Checker({'ok': True, 'do': 'Show a lighter set now.'}))
    assert first == {'kind': 'price', 'n': 1, 'advice': 'Go over and explain what makes the price.', 'quick': True}
    assert second == {'alert_id': 'id1', 'n': 1, 'advice': 'Show a lighter set now.'}


def test_the_ai_takes_back_what_was_ordinary_talk():
    assert talk(['We will think about it'], Checker({'ok': False}))[1:] == [{'alert_id': 'id1', 'withdraw': True}]


def test_an_alert_the_ai_finds_itself_is_not_made_twice():
    found = talk(['Yeh bahut mehenga hai'], Checker({}, [{'kind': 'price', 'n': 1, 'do': 'Show a lighter set now.'}]))
    assert len(found) == 2 and found[1] == {'alert_id': 'id1', 'n': 1, 'advice': 'Show a lighter set now.'}


@pytest.mark.parametrize('verdict', [{}, {'ok': True}, {'ok': True, 'do': 'अभी जाइए'}, 'yes', None])
def test_without_a_clear_answer_the_alert_stays_as_it_is(verdict):
    assert len(talk(['Yeh bahut mehenga hai'], Checker(verdict))) == 1


def test_an_older_database_and_a_kind_that_is_off_get_none():
    assert talk(['Yeh bahut mehenga hai'], Checker({'ok': True, 'do': 'Go now please.'}), quick=False) == []
    assert talk(['Yeh bahut mehenga hai'], Checker({'ok': True, 'do': 'Go now please.'}), kinds=['leaving']) == []


SAID = {'leaving': ['We will come back later', 'Hum soch ke batate hain', 'हम सोचेंगे', 'पछी नाही, नंतर येतो', 'અમે પછી આવશું'], 'price': ['This is too expensive', 'बहुत महंगा है', 'खूप महाग आहे', 'બહુ મોંઘું છે', 'It is over our budget'],
        'competitor': ['The other shop gives it for less', 'दूसरी दुकान में सस्ता है', 'Tanishq de raha hai kam mein']}
ORDINARY = ['What is the price?', 'Is there a discount?', 'Budget kitna hai?', 'I was thinking of a choker', 'Tanishq se liya tha pehle', 'Yeh itna bhari hai', 'Come back to the first one', 'Shaadi baad mein hai', 'This necklace is very beautiful', 'The manager will be here tomorrow']


def test_which_sentences_ring():
    for kind, lines in SAID.items():
        for text in lines:
            watcher = Watcher()
            found = watcher.quick(watcher.add(0, 1000, text, None, None, -30), list(KINDS))
            assert found and found['kind'] == kind, text
    for text in ORDINARY:
        watcher = Watcher()
        assert watcher.quick(watcher.add(0, 1000, text, None, None, -30), list(KINDS)) is None, text


def test_the_salespersons_own_words_never_ring_and_the_same_worry_rings_once_in_ten_minutes():
    watcher = Watcher()
    watcher.roles['1-1'] = 'employee'
    assert watcher.quick(watcher.add(0, 1000, 'Is it too expensive for you?', '1-1', 'en', -20), list(KINDS)) is None
    assert watcher.quick(watcher.add(0, 1000, 'Call the manager', None, 'en', -20), list(KINDS)) is None, 'who said it is not known'
    watcher.roles['1-2'] = 'customer'
    assert watcher.quick(watcher.add(0, 1000, 'Call the manager', '1-2', 'en', -20), list(KINDS))['kind'] == 'asks_manager'
    rings = [bool(watcher.quick(watcher.add(at, at + 1000, 'too expensive', '1-2', 'en', -20), list(KINDS))) for at in (0, 300_000, 600_000)]
    assert rings == [True, False, True]


# --- Both services --------------------------------------------------------------------------------------------------

class Turns:
    """Soniox, as far as it matters here: says its turns when the audio after them has come."""
    provider, model, lost, at = 'soniox', 'stt-rt-v6', False, 0

    def __init__(self, say, turns, fail_at=None):
        self.say, self.turns, self.fail_at = say, list(turns), fail_at

    async def hear(self, pcm, at_ms, speaking):
        self.at = at_ms
        if self.fail_at is not None and at_ms >= self.fail_at:
            raise Deaf('speech_no_credit')
        while self.turns and self.turns[0][1] <= at_ms:
            self.say(*self.turns.pop(0))

    def open_from(self):
        return self.turns[0][0] if self.turns and self.turns[0][0] < self.at else None

    async def close(self):
        for turn in self.turns:
            self.say(*turn)
        self.turns = []

    def bills(self): return [('soniox', 'stt-rt-v6', 60.0)]


class Words:
    """Sarvam: answers with the length of the clip, the first one slowest."""
    provider, model, lost, refused, seconds = 'sarvam', 'saaras:v4', False, None, 0.0

    def __init__(self, say, fail=None):
        self.say, self.fail, self.clips, self.heard = say, fail, [], []

    async def _ask(self, clip):
        self.clips.append(len(clip) // 32)
        await asyncio.sleep(.03 / len(self.clips))
        if self.fail:
            raise Deaf(self.fail)
        return {'transcript': f'words {len(self.clips)}' if len(self.clips) < 2 else f'words of {len(clip) // 32}', 'language_code': 'hi-IN'}

    async def hear(self, pcm, at_ms, speaking): self.heard.append(at_ms)
    async def close(self): pass
    def bills(self): return [('sarvam', 'saaras:v4', self.seconds)]


def both(turns, pieces=10, silent=(), fail_at=None, fail=None):
    said = []

    async def run():
        ear = BothEar(lambda say: Turns(say, turns, fail_at), lambda say: Words(say, fail), lambda *line: said.append(line))
        for n in range(pieces):
            await ear.hear(bytes(64000), n * 2000, [n not in silent] * 20)
        await ear.close()
        return ear
    return asyncio.run(run()), said


def test_one_line_is_one_person_in_the_words_of_sarvam():
    ear, said = both([(0, 3000, 'soniox one', '1-1', 'hi'), (3000, 7000, 'soniox two', '1-2', 'hi')], 4, silent=(3,))
    assert [(s, e, v, l) for s, e, _, v, l in said] == [(0, 3000, '1-1', 'hi-IN'), (3000, 7000, '1-2', 'hi-IN')], 'in order, though the first came last'
    assert ear.words.clips == [3150, 4150], 'each turn is its own clip, and no sound is in two of them' 
    assert not ear.lost and ear.bills() == [('soniox', 'stt-rt-v6', 60.0), ('sarvam', 'saaras:v4', pytest.approx(7.3))]


def test_when_sarvam_does_not_answer_the_words_of_soniox_stay():
    for why in ('speech_unavailable', 'speech_no_credit'):
        ear, said = both([(0, 3000, 'soniox one', '1-1', 'hi'), (3000, 7000, 'soniox two', '1-2', 'hi')], 4, silent=(3,), fail=why)
        assert [(t, v) for _, _, t, v, _ in said] == [('soniox one', '1-1'), ('soniox two', '1-2')] and not ear.lost


def test_talk_that_soniox_did_not_understand_is_not_lost():
    _, said = both([(0, 2000, 'soniox one', '1-1', 'hi')], 9, silent=(1, 5, 6, 7, 8))
    assert [(s, e, v) for s, e, _, v, _ in said] == [(0, 2000, '1-1'), (4000, 10000, None)]


def test_a_very_short_or_very_long_turn_keeps_the_words_of_soniox():
    ear, said = both([(0, 50, 'haan', '1-1', 'hi'), (2000, 34000, 'a long speech', '1-2', 'hi')], 18, silent=(0, 17))
    assert [t for _, _, t, _, _ in said] == ['haan', 'a long speech'] and ear.words.clips == []


def test_when_soniox_stops_sarvam_goes_on_alone_and_nothing_is_missing():
    ear, said = both([(0, 2000, 'soniox one', '1-1', 'hi')], 6, fail_at=6000)
    assert ear.alone and ear.words.heard == [8000, 10000] and [(s, e, v) for s, e, _, v, _ in said] == [(0, 2000, '1-1'), (2300, 8000, None)] and not ear.lost
