"""Which person said a line: the salesperson and a colleague, Customer 1, Customer 2 ...

`speaker` says on which side somebody is (employee, customer, unknown). This adds a number beside it. Voices are compared
inside one chat only, by the label the speech service gives them, and nothing of a voice is kept.
In doubt a line keeps its side and gets no number: two people are never mixed up, and a noise never becomes a person.
"""
from __future__ import annotations

from collections.abc import Iterable, Mapping
from typing import Any

MIN_TALK_MS = 4000      # A voice is a person once it has said this much, in at least two lines. Less may be noise or a misheard label.
MIN_LINES = 2
MAX_PEOPLE = 9


def _stream(voice: str) -> str:
    """"2-1" is voice 1 of the second stream. After a break the service starts to count again, so the same label may be another person."""
    return voice.split('-')[0] if '-' in voice else ''


def number_people(lines: Iterable[Mapping[str, Any]], known: Mapping[str, int] | None = None, level: Mapping[str, float] | None = None) -> dict[str, int]:
    """The number of each voice: customers 1, 2, ... in the order they first speak; the salesperson 1, colleagues 2.
    `known` are the numbers given so far, which stay. `level` is how loud each voice is: the phone is with the salesperson."""
    heard: dict[str, dict[str, Any]] = {}
    for line in lines:
        voice = line.get('voice')
        if not isinstance(voice, str):
            continue
        entry = heard.setdefault(voice, {'side': line.get('speaker'), 'start': line['start_ms'], 'talk': 0, 'lines': 0})
        entry['side'], entry['start'] = line.get('speaker'), min(entry['start'], line['start_ms'])
        entry['talk'] += max(0, line['end_ms'] - line['start_ms'])
        entry['lines'] += 1
    people = {voice: entry for voice, entry in heard.items() if entry['talk'] >= MIN_TALK_MS and entry['lines'] >= MIN_LINES}
    numbers: dict[str, int] = {}
    streams = sorted({_stream(voice) for voice in people}, key=lambda s: min(e['start'] for v, e in people.items() if _stream(v) == s))
    first: list[str] | None = None
    for stream in streams:
        mine = sorted((v for v in people if _stream(v) == stream), key=lambda v: people[v]['start'])
        staff = [v for v in mine if people[v]['side'] == 'employee']
        if staff:
            main = max(staff, key=lambda v: ((level or {}).get(v, -999.0), people[v]['talk']))
            numbers |= {v: 1 if v == main else 2 for v in staff}
        customers = [v for v in mine if people[v]['side'] == 'customer']
        if not customers:
            continue
        if first is None:
            first = customers
            kept = {v: n for v, n in (known or {}).items() if _stream(v) == stream}
            # Somebody with a number turned out to be from the shop: count again, so that one client is never "Customer 2".
            if any(v not in customers for v in kept):
                kept = {}
            free = [n for n in range(1, MAX_PEOPLE + 1) if n not in kept.values()]
            for v in customers:
                if v in kept:
                    numbers[v] = kept[v]
                elif free:
                    numbers[v] = free.pop(0)
        elif len(first) == 1 and len(customers) == 1:
            numbers[customers[0]] = 1       # One client before the break and one after it.
    return numbers
