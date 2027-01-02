"""Who said what: the same people before and after a break, and no person made of noise (invented words only)."""
import asyncio
import json

from live import Conversation
from people import number_people
from transcript import build_revision_segments
from watch import Watcher, live_segments


def line(voice, side, at, seconds=3, **more):
    return {'voice': voice, 'speaker': side, 'start_ms': at * 1000, 'end_ms': (at + seconds) * 1000, **more}


def talk(*voices, start=0, turns=2):
    """Everybody says something, `turns` times."""
    return [line(voice, side, start + 4 * (turn * len(voices) + i)) for turn in range(turns) for i, (voice, side) in enumerate(voices)]


def test_customers_are_counted_in_the_order_they_first_speak():
    assert number_people(talk(('1-2', 'employee'), ('1-3', 'customer'), ('1-1', 'customer'))) == {'1-2': 1, '1-3': 1, '1-1': 2}
    assert number_people([line(None, 'customer', 0), line('1-1', 'unknown', 3)]) == {}


def test_noise_is_nobody():
    lines = talk(('1-1', 'employee'), ('1-2', 'customer'))
    assert number_people([line('1-7', 'customer', 0, 1), *lines, line('1-8', 'customer', 30, 9)]) == {'1-1': 1, '1-2': 1}, 'one short word, or one line alone'


def test_a_number_stays_when_an_earlier_voice_becomes_clear_later():
    lines = [line('1-3', 'customer', 0), *talk(('1-2', 'customer'), start=4)]
    known = number_people(lines)
    assert known == {'1-2': 1}
    assert number_people([*lines, line('1-3', 'customer', 40)], known) == {'1-2': 1, '1-3': 2}


def test_one_client_is_never_customer_two_when_customer_one_was_the_salesperson():
    assert number_people(talk(('1-1', 'employee'), ('1-2', 'customer')), {'1-1': 1, '1-2': 2}) == {'1-1': 1, '1-2': 1}


def test_after_a_break_one_client_stays_and_two_are_not_mixed_up():
    one = talk(('1-1', 'employee'), ('1-2', 'customer'))
    assert number_people([*one, *talk(('2-2', 'employee'), ('2-1', 'customer'), start=100)]) == {'1-1': 1, '1-2': 1, '2-2': 1, '2-1': 1}
    both = talk(('2-1', 'customer'), ('2-3', 'customer'), start=100)
    assert number_people([*one, *both]) == {'1-1': 1, '1-2': 1}, 'which of the two was here before is not known'
    two = talk(('1-1', 'employee'), ('1-2', 'customer'), ('1-3', 'customer'))
    assert number_people([*two, *talk(('2-1', 'customer'), start=100)]) == {'1-1': 1, '1-2': 1, '1-3': 2}


def test_the_louder_of_two_from_the_shop_is_the_salesperson():
    lines = talk(('1-1', 'employee'), ('1-4', 'employee'), ('1-2', 'customer'))
    assert number_people(lines, level={'1-1': -35, '1-4': -20}) == {'1-4': 1, '1-1': 2, '1-2': 1}


def answer(**parts):
    return json.dumps({'voices': {}, 'who': {}, 'lines': [], 'unclear': False, 'alerts': [], **parts})


def family():
    watcher = Watcher()
    for n, (voice, text) in enumerate([('1-1', 'Welcome to MK Jewels'), ('1-2', 'I am Ramesh and we want a choker'), ('1-3', 'The budget is four lakh, not more'),
                                       ('1-1', 'Let me show you two pieces'), ('1-2', 'Meena, do you like it?'), ('1-3', 'Yes, this one is fine')]):
        watcher.add(n * 4000, n * 4000 + 3500, text, voice, 'en', -20 if voice == '1-1' else -32)
    return watcher, watcher.question()[0]


VOICES = {'1-1': 'salesperson', '1-2': 'customer', '1-3': 'customer'}


def test_a_name_and_who_decides_come_only_with_the_line_that_shows_them():
    watcher, ask = family()
    watcher.answer(ask, answer(voices=VOICES, names={'1-2': {'n': 2, 'name': 'Ramesh'}, '1-3': {'n': 5, 'name': 'Meena'}}, decides={'who': '1-3', 'n': 3}), [])
    assert [l['person'] for l in watcher.lines.values()] == [1, 1, 2, 1, 1, 2]
    assert watcher.seen() == {'names': [{'voice': '1-2', 'name': 'Ramesh', 'n': 2}, {'voice': '1-3', 'name': 'Meena', 'n': 5}], 'decides': {'who': '1-3', 'n': 3}}


def test_a_name_nobody_said_or_a_wrong_line_is_refused():
    for names in ({'1-2': {'n': 2, 'name': 'Suresh'}}, {'1-2': {'n': 99, 'name': 'Ramesh'}}, {'1-1': {'n': 2, 'name': 'Ramesh'}}, {'1-2': {'n': 2, 'name': 'MK'}}, {'1-2': 'Ramesh'}, ['Ramesh'], None):
        for decides in ({'who': '1-1', 'n': 3}, {'who': '1-3', 'n': 99}, {'who': 'the husband', 'n': 3}, 'absent', None):
            watcher, ask = family()
            watcher.answer(ask, answer(voices=VOICES, names=names, decides=decides), [])
            assert watcher.seen() == {'names': [], 'decides': None} and not watcher.news, (names, decides)


def test_without_voices_somebody_who_is_not_there_can_still_decide_and_plain_sentences_tell_the_side():
    watcher = Watcher()
    for text in ('Welcome to MK Jewels', 'It is too expensive', 'My husband will decide', 'Haan'):
        watcher.add(0, 3000, text, None, 'en', -30)
    ask, _ = watcher.question()
    watcher.answer(ask, answer(decides={'who': 'absent', 'n': 3}), [])
    assert [l['speaker'] for l in watcher.lines.values()][:2] == ['employee', 'customer'] and watcher.lines[4]['speaker'] == 'unknown'
    assert watcher.decides == {'who': 'absent', 'n': 3} and all(l['person'] is None for l in watcher.lines.values())


def test_the_finished_chat_has_the_people_of_the_live_page():
    watcher, ask = family()
    watcher.answer(ask, answer(voices=VOICES), [])
    built = build_revision_segments('11111111-1111-4111-8111-111111111111', live_segments(list(watcher.lines.values()), range(12)))
    assert [(b['speaker'], b['person']) for b in built] == [(l['speaker'], l['person']) for l in watcher.lines.values()]


def test_news_is_told_once_and_again_after_a_failure():
    told = []

    class Boundary:
        fail = True

        async def call(self, action, payload):
            if self.fail:
                raise OSError
            told.append(payload.get('people'))
            return {'live': True}

    async def run():
        boundary = Boundary()
        talk = Conversation({'session_id': 's'}, boundary, lambda say: None, None)
        talk.on = True
        talk.watcher, ask = family()
        talk.watcher.answer(ask, answer(voices=VOICES, decides={'who': '1-3', 'n': 3}), [])
        await talk._write()
        boundary.fail = False
        await talk._write()
        talk.watcher.dirty.add(1)
        await talk._write()
    asyncio.run(run())
    assert told == [{'names': [], 'decides': {'who': '1-3', 'n': 3}}, None]
