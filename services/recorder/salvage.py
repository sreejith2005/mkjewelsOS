"""Makes a nearly right review valid by taking away, never by adding.

Language models get one of some forty quotes or fields wrong now and then. Asking for the whole review again costs time and
often moves the mistake elsewhere. What can be settled from the transcript alone is settled here: a quote is pointed to the
segment it stands in, a part that nothing supports is left out, a text that is too long is cut. Nothing is made up, and
analysis.validate_response still has the last word.
"""
from __future__ import annotations

import json
import re
from typing import Any

from pydantic import ValidationError

from contracts import ModelResponse
from redact import plain_spaces, quote_in

LOOKALIKES = str.maketrans({'\u2018': "'", '\u2019': "'", '\u201c': '"', '\u201d': '"', **{chr(c): '-' for c in range(0x2010, 0x2016)}})
NOT_SEEN = {'detected': False, 'confidence': 0.0, 'reason': 'Not clear from the recording.', 'evidence': []}
NO_OUTCOME = {'value': 'unknown', 'confidence': 0.0, 'reason': 'Not clear from the recording.', 'evidence': []}


def json_object(text: str) -> Any:
    """The JSON of an answer, also with a sentence or a code fence around it."""
    text = plain_spaces(text)
    start, end = text.find('{'), text.rfind('}')
    try:
        return json.loads(text[start:end + 1]) if 0 <= start < end else None
    except ValueError:
        return None


def _texts(segment: dict[str, Any]) -> tuple[str | None, ...]:
    return segment.get('raw_text'), segment.get('display_text'), segment.get('translation_en')


def _grounded(ref: Any, segments: dict[str, dict[str, Any]]) -> dict[str, str] | None:
    """The reference with words that stand in the transcript, or None."""
    if not isinstance(ref, dict) or not isinstance(ref.get('quote'), str):
        return None
    quote = ref['quote'].strip()
    plain = quote.translate(LOOKALIKES)
    parts = sorted((part.strip() for part in re.split(r'\u2026|\.\.\.', plain)), key=len, reverse=True)
    named = segments.get(str(ref.get('segment_id')))
    for words in dict.fromkeys((quote[:500], plain[:500], *(part for part in parts if len(part) >= 8))):
        if named and quote_in(words, *_texts(named)):
            return {'segment_id': named['segment_id'], 'quote': words}
        found = [s for s in segments.values() if len(words) >= 8 and quote_in(words, *_texts(s))]
        if len(found) == 1:
            return {'segment_id': found[0]['segment_id'], 'quote': words}
    return None


def _ground(value: Any, segments: dict[str, dict[str, Any]]) -> None:
    if isinstance(value, dict):
        if isinstance(value.get('evidence'), list):
            value['evidence'] = [ref for item in value['evidence'] if (ref := _grounded(item, segments))]
        for item in value.values():
            _ground(item, segments)
    elif isinstance(value, list):
        for item in value:
            _ground(item, segments)


def _drop(root: Any, loc: tuple[Any, ...]) -> bool:
    """Leaves out the smallest optional part around a fault: an item of a list, or one fact that may be empty."""
    for depth in range(len(loc), 1, -1):
        parent = root
        for key in loc[:depth - 1]:
            parent = parent[key]
        last = loc[depth - 1]
        if isinstance(last, int) and loc[:1] != ('dimensions',):
            del parent[last]
            return True
        if isinstance(last, int) and depth > 2:   # Evidence of a dimension; never the dimension itself.
            del parent[last]
            return True
        if isinstance(last, str) and (loc[:depth - 1] == ('output', 'customer') or loc[:depth] in (('output', 'customer_requirements', 'budget'), ('output', 'customer_requirements', 'occasion'))) and parent.get(last) is not None:
            parent[last] = None
            return True
    return False


def _mend(root: Any, error: Any) -> str | None:
    """Settles one fault. Returns None when it cannot, '' when nothing of weight was lost, else what was."""
    loc, kind, given = tuple(error['loc']), error['type'], error.get('input')
    if not loc:
        return None
    parent = root
    for key in loc[:-1]:
        parent = parent[key]
    last = loc[-1]
    if kind == 'extra_forbidden':
        del parent[last]
        return ''
    if loc[0] == 'dimensions' and len(loc) == 2 and kind == 'value_error':
        dimension = parent[last]
        if dimension['status'] == 'assessed':
            dimension.update(status='insufficient_evidence', rating=None)
            return f"dimension:{dimension['key']}"
        dimension['rating'] = None
        return ''
    if kind == 'missing':
        parent[last] = None
        return ''
    if kind == 'list_type' and given is None:
        parent[last] = []
        return ''
    limit = (error.get('ctx') or {}).get('max_length')
    if kind in ('string_too_long', 'too_long') and limit:
        parent[last] = given[:limit - 1].rstrip() + '\u2026' if isinstance(given, str) else given[:limit]
        return ''
    if kind in ('int_type', 'float_type') and isinstance(given, (str, float)) and re.fullmatch(r'\d{1,2}(\.\d+)?', str(given)):
        number = float(given)
        if kind == 'float_type' or number.is_integer():
            parent[last] = number if kind == 'float_type' else int(number)
            return ''
    if loc[:2] == ('output', 'signals') and len(loc) in (3, 4):
        signals, name = root['output']['signals'], loc[2]
        before = signals[name] if isinstance(signals[name], dict) else {}
        signals[name] = json.loads(json.dumps(NO_OUTCOME if name == 'sales_outcome' else NOT_SEEN))
        return f'signal:{name}' if before.get('detected') is True or before.get('value') not in (None, 'unknown') else ''
    return '' if _drop(root, loc) else None


def salvage(raw: str, job: dict[str, Any]) -> tuple[str, list[str]] | None:
    """The review as valid JSON and what of weight was lost (ratings and signals), or None when too little is left."""
    root = json_object(raw)
    if not isinstance(root, dict):
        return None
    segments = {s['segment_id']: s for s in job['segments']}
    _ground(root, segments)
    clauses = {c['clause_id'] for c in (job.get('sop') or {}).get('clauses', [])}
    output = root.get('output')
    if isinstance(output, dict) and isinstance(output.get('policy_findings'), list):
        output['policy_findings'] = [f for f in output['policy_findings'] if isinstance(f, dict) and f.get('clause_id') in clauses and f.get('evidence')
                                     and not (f.get('severity') == 'high' and any(segments[e['segment_id']].get('speaker') != 'employee' for e in f['evidence']))]
    expected = [d['key'] for d in job['rubric']['dimensions']]
    if isinstance(root.get('dimensions'), list):
        root['dimensions'] = list({d['key']: d for d in reversed(root['dimensions']) if isinstance(d, dict) and d.get('key') in expected}.values())[::-1]
    lost: list[str] = []
    try:
        for _ in range(300):
            try:
                ModelResponse.model_validate_json(json.dumps(root))
                return json.dumps(root), lost
            except ValidationError as exc:
                mended = _mend(root, exc.errors()[0])
            if mended is None:
                return None
            if mended:
                lost.append(mended)
    except (KeyError, IndexError, TypeError, AttributeError):
        pass   # A shape that is not worth saving.
    return None
