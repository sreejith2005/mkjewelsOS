import asyncio
import copy
import json
from uuid import uuid4

import pytest

from analysis import AnalysisWorker, analyze_job, validate_response, InvalidOutput
from contracts import AnalysisSubmission
from prompts import build_user_prompt
from recorder import Fault

S = [str(uuid4()) for _ in range(6)]
SEGMENTS = [
    dict(segment_id=S[0], ordinal=0, start_ms=0, end_ms=1800, speaker='employee', language='hi', raw_text='Namaste ji, MK Jewels mein aapka swagat hai. Aaj kis occasion ke liye dekh rahe hain?', display_text=None, translation_en=None, stt_confidence=.9),
    dict(segment_id=S[1], ordinal=1, start_ms=2000, end_ms=3900, speaker='customer', language='hi', raw_text='Beti ki shaadi hai, bridal necklace chahiye, budget around 3 lakh.', display_text=None, translation_en=None, stt_confidence=.9),
    dict(segment_id=S[2], ordinal=2, start_ms=4000, end_ms=4800, speaker='employee', language='hi', raw_text='Hamare paas 22 carat hallmark wale bridal sets hain, making charges 12 se 18 percent hain.', display_text=None, translation_en=None, stt_confidence=.9),
    dict(segment_id=S[3], ordinal=3, start_ms=4800, end_ms=5100, speaker='unknown', language='hi', raw_text='Making charges thoda zyada lag raha hai.', display_text=None, translation_en=None, stt_confidence=.9),
    dict(segment_id=S[4], ordinal=4, start_ms=5100, end_ms=5500, speaker='customer', language='hi', raw_text='Mera number 98765 43210 hai, kal papa ke saath aayenge.', display_text=None, translation_en=None, stt_confidence=.9),
    dict(segment_id=S[5], ordinal=5, start_ms=5500, end_ms=6000, speaker='employee', language='hi', raw_text='Bilkul, main aapke liye designs hold kar deti hoon aur kal call karti hoon.', display_text=None, translation_en=None, stt_confidence=.9),
]
STEPS = {'greeting_sop': [dict(key='warm_greeting', label='Warm greeting at the start'), dict(key='farewell', label='Polite goodbye')], 'needs_discovery': [dict(key='budget_asked', label='Asked the budget')]}
RUBRIC = [dict(key=k, label=k, weight=w, **({'checks': STEPS[k]} if k in STEPS else {})) for k, w in [('greeting_sop', 15), ('product_knowledge', 20), ('needs_discovery', 15), ('objection_handling', 15), ('pricing_value', 10), ('closing_follow_up', 15), ('personalization_empathy', 10)]]


def job(**over):
    base = dict(id=str(uuid4()), worker_id=str(uuid4()), lease_token=str(uuid4()), job_version='mk-sales-v1', segments=SEGMENTS,
                quality=dict(words=60, spoken_segments=6, mean_stt_confidence=.9, unknown_speaker_share=.1),
                rubric=dict(id=str(uuid4()), version=1, dimensions=RUBRIC, min_assessed_weight=50),
                sop=dict(id=str(uuid4()), version=1, title='Sales SOP', clauses=[dict(clause_id='MC-1', topic='making_charges', text='Making charges are 12 to 18 percent.')]))
    base.update(over)
    return base


def ev(i, q):
    return {'segment_id': S[i], 'quote': q}


NO = {'detected': False, 'confidence': .8, 'reason': 'Not observed.', 'evidence': []}


def response(**patch):
    out = {
        'title': 'Bridal necklace for a daughter', 'tip': 'Call tomorrow with two designs.',
        'summary': 'Bridal necklace enquiry; family returns tomorrow.',
        'customer': {'visit': None, 'buying_for': {'value': 'family', 'text': 'For her daughter', 'evidence': [ev(1, 'Beti ki shaadi hai')]},
                     'occasion': {'value': 'wedding', 'text': 'Wedding', 'evidence': [ev(1, 'shaadi')]}, 'how_found': None},
        'preferences': [], 'customer_questions': [],
        'checks': [{'key': 'warm_greeting', 'rating': 9, 'gap': None, 'coach': None, 'evidence': [ev(0, 'aapka swagat hai')]},
                   {'key': 'budget_asked', 'rating': 3, 'gap': 'The customer had to bring it up.', 'coach': 'Ask for a range early.', 'evidence': []}],
        'key_points': [{'text': 'Bridal necklace', 'evidence': [ev(1, 'bridal necklace chahiye')]},
                       {'text': 'Making charges range given', 'evidence': [ev(2, '12 se 18 percent')]},
                       {'text': 'Return visit', 'evidence': [ev(4, 'kal papa ke saath aayenge')]}],
        'product_interests': [], 'customer_requirements': {'budget': {'text': 'About 3 lakh', 'evidence': [ev(1, 'budget around 3 lakh')]}, 'occasion': None, 'requirements': []},
        'customer_concerns': [], 'competitor_mentions': [], 'purchase_blockers': [], 'coaching_strengths': [], 'coaching_gaps': [],
        'coaching_interventions': [{'text': 'Tell the value story before the range', 'reason': 'Reaction to making charges', 'evidence': [ev(3, 'thoda zyada')]}],
        'next_best_actions': [{'action': 'Call tomorrow', 'reason': 'Visit agreed', 'evidence': [ev(4, 'mera number [PHONE] hai')], 'channel': 'call', 'timing': 'this_week'}],
        'signals': {k: copy.deepcopy(NO) for k in ['objection', 'price_concern', 'stock_gap', 'competitor_mention', 'customer_questions', 'conversion_signal', 'next_step', 'drop_off', 'upsell_opportunity']}
                   | {'sales_outcome': {'value': 'follow_up', 'confidence': .8, 'reason': 'Return visit.', 'evidence': [ev(4, 'kal papa ke saath')]}},
        'policy_findings': [], 'analyzer_confidence': .8,
    }
    dims = [{'key': d['key'], 'status': 'assessed', 'rating': 7, 'reason': 'Seen.', 'evidence': [ev(0, 'MK Jewels mein aapka swagat hai')]} for d in RUBRIC]
    dims[3] = {'key': 'objection_handling', 'status': 'not_applicable', 'rating': None, 'reason': 'No objection.', 'evidence': []}
    value = {'status_hint': 'scored', 'output': out, 'dimensions': dims}
    for path, v in patch.items():
        target = value
        keys = path.split('.')
        for k in keys[:-1]:
            target = target[int(k)] if k.isdigit() else target[k]
        target[int(keys[-1]) if keys[-1].isdigit() else keys[-1]] = v
    return json.dumps(value)


class Scripted:
    def __init__(self, replies, provider='private-llm', model='m1'):
        self.replies, self.provider, self.model, self.prompts = list(replies), provider, model, []

    async def complete(self, system, user):
        self.prompts.append(user)
        reply = self.replies.pop(0)
        if isinstance(reply, Exception):
            raise reply
        return reply


def test_valid_response_becomes_a_schema_valid_submission():
    result = asyncio.run(analyze_job(job(), Scripted([response()])))
    AnalysisSubmission.model_validate_json(json.dumps(result))
    assert result['analyzer'] == {'provider': 'private-llm', 'model': 'm1', 'prompt_version': 'mk-sales-prompt-v4', 'fallback_used': False, 'fallback_reason': None}
    assert 'total' not in json.dumps(result), 'the worker never computes the score'


def test_too_little_speech_never_calls_a_model():
    analyzer = Scripted([])
    result = asyncio.run(analyze_job(job(quality=dict(words=10, spoken_segments=1)), analyzer))
    assert result['status_hint'] == 'insufficient_evidence' and result['output'] == {} and analyzer.prompts == []


@pytest.mark.parametrize('patch,error', [
    ({'output.key_points.0.evidence.0.quote': 'words nobody said'}, 'quote_not_in_segment:key_points'),
    ({'output.policy_findings': [{'severity': 'high', 'clause_id': 'MC-1', 'statement': 'x', 'evidence': [ev(3, 'thoda zyada')]}]}, 'high_finding_without_employee_evidence'),
    ({'output.policy_findings': [{'severity': 'low', 'clause_id': 'NOPE-1', 'statement': 'x', 'evidence': [ev(2, '22 carat')]}]}, 'unknown_sop_clause'),
    ({'dimensions.6.rating': 5, 'dimensions.6.status': 'insufficient_evidence'}, 'schema:dimensions.6'),
    ({'output.signals.drop_off.detected': True}, 'schema:output.signals.drop_off'),
])
def test_ungrounded_or_overconfident_output_rejected(patch, error):
    with pytest.raises(InvalidOutput) as exc:
        validate_response(response(**patch), job())
    assert error in exc.value.errors
    assert all('98765' not in e and 'zyada' not in e for e in exc.value.errors), 'error codes carry no transcript text'


def test_sensitive_attribute_fields_rejected():
    value = json.loads(response())
    value['output']['customer_gender'] = 'female'
    with pytest.raises(InvalidOutput):
        validate_response(json.dumps(value), job())


def test_repair_attempt_fixes_invalid_output():
    analyzer = Scripted([response(**{'output.key_points.0.evidence.0.quote': 'invented'}), response()])
    result = asyncio.run(analyze_job(job(), analyzer))
    assert result['status_hint'] == 'scored' and len(analyzer.prompts) == 2
    assert 'quote_not_in_segment' in analyzer.prompts[1]


def test_fallback_is_explicit_and_recorded():
    primary = Scripted([Fault(503, 'analyzer_unavailable')])
    result = asyncio.run(analyze_job(job(), primary, Scripted([response()], provider='backup', model='m2')))
    assert result['analyzer']['fallback_used'] is True and result['analyzer']['fallback_reason'] == 'primary_unavailable' and result['analyzer']['model'] == 'm2'


def test_no_fallback_configured_means_failure_not_silence():
    with pytest.raises(Fault):
        asyncio.run(analyze_job(job(), Scripted(['not json'] * 3)))


def test_prompt_masks_contact_numbers_and_numbers_the_lines():
    prompt = build_user_prompt(job())
    assert '98765' not in prompt and '[PHONE]' in prompt and '\n[5] ' in prompt and 'MC-1' in prompt
    assert not any(segment in prompt for segment in S), 'long ids are paid for with every quote'
    assert '"title":"' not in prompt and '"title":{' in prompt, 'only the titles that repeat a field name are left out of the schema'


def test_the_model_sees_english_beside_the_words_and_no_third_version():
    held = copy.deepcopy(job())
    held['segments'][0] |= {'raw_text': 'मुझे हार चाहिए', 'display_text': 'mujhe haar chahiye', 'translation_en': 'I want a necklace.'}
    prompt = build_user_prompt(held)
    assert 'मुझे हार चाहिए\n  english: I want a necklace.' in prompt and 'mujhe haar chahiye' not in prompt


def test_line_numbers_become_segment_ids_and_unlisted_signals_are_filled_in():
    raw = response()
    for number, segment in enumerate(S, 1):
        raw = raw.replace(segment, str(number))
    value = json.loads(raw)
    value['output']['signals'] = {'price_concern': value['output']['signals']['price_concern'], 'sales_outcome': value['output']['signals']['sales_outcome']}
    value['dimensions'][0]['evidence'][0]['segment_id'] = 1      # A number in place of its text is fine too.
    value['output']['checks'] = []
    result = asyncio.run(analyze_job(job(), Scripted(['Here it is: ' + json.dumps(value)])))
    AnalysisSubmission.model_validate_json(json.dumps(result))
    assert result['dimensions'][0]['evidence'][0]['segment_id'] == S[0] and result['output']['signals']['drop_off']['detected'] is False
    assert set(result['output']['signals']) == set(json.loads(response())['output']['signals'])


def test_what_the_models_used_goes_with_the_result_and_with_a_failure():
    from costs import Meter

    class Metered(Scripted):
        def __init__(self, replies):
            super().__init__(replies, 'amazon-bedrock', 'openai.gpt-oss-120b-1:0')
            self.meter = Meter(self.provider, self.model)

        async def complete(self, system, user):
            self.meter.add(6000, 3000, 'flex')
            return await super().complete(system, user)
    boundary = Boundary(job())
    worker = AnalysisWorker(boundary, Metered([response(), 'not json', 'not json']))
    asyncio.run(worker.once())
    assert boundary.calls[-1][1]['usage'] == [{'stage': 'review', 'provider': 'amazon-bedrock', 'model': 'openai.gpt-oss-120b-1:0', 'input_tokens': 6000, 'output_tokens': 3000, 'calls': 1,
                                               'cost_inr': round((6000 * .18 + 3000 * .71) / 1e6 * .5 * 95, 4)}]
    asyncio.run(worker.once())
    action, payload = boundary.calls[-1]
    assert action == 'analysis_fail' and payload['usage'][0]['calls'] == 2 and payload['usage'][0]['input_tokens'] == 12000, 'two tries, and nothing of the chat before'


class Boundary:
    def __init__(self, claimed):
        self.claimed, self.calls = claimed, []

    async def call(self, action, payload):
        self.calls.append((action, copy.deepcopy(payload)))
        if action == 'analysis_claim':
            return {'job': self.claimed}
        return {'accepted': True}


def test_worker_submits_with_lease():
    claimed = job()
    boundary = Boundary(claimed)
    asyncio.run(AnalysisWorker(boundary, Scripted([response()])).once())
    action, payload = boundary.calls[-1]
    assert action == 'analysis_submit' and payload['lease_token'] == claimed['lease_token'] and payload['job_id'] == claimed['id']


def test_unknown_job_version_dead_letters_without_running():
    boundary = Boundary(job(job_version='mk-sales-v9'))
    analyzer = Scripted([])
    asyncio.run(AnalysisWorker(boundary, analyzer).once())
    assert boundary.calls[-1] == ('analysis_fail', {'job_id': boundary.claimed['id'], 'worker_id': boundary.claimed['worker_id'], 'lease_token': boundary.claimed['lease_token'], 'error_code': 'unsupported_job_version', 'retryable': False, 'usage': []})
    assert analyzer.prompts == []


def test_failures_report_fixed_codes_only():
    boundary = Boundary(job())
    asyncio.run(AnalysisWorker(boundary, Scripted(['{"status_hint": "Mera number 98765 43210"}'] * 3)).once())
    action, payload = boundary.calls[-1]
    assert action == 'analysis_fail' and payload['error_code'] == 'invalid_model_output' and payload['retryable'] is True
    assert '98765' not in json.dumps(boundary.calls)


def test_timeout_is_bounded():
    class Slow:
        provider, model = 'p', 'm'
        async def complete(self, system, user):
            await asyncio.sleep(5)
    boundary = Boundary(job())
    asyncio.run(AnalysisWorker(boundary, Slow(), timeout_seconds=.05).once())
    assert boundary.calls[-1][1]['error_code'] == 'analysis_timeout'


def test_steps_carry_their_area_and_label_and_only_what_was_said():
    unsaid = [ev(1, 'never said this')]
    raw = json.loads(response())
    raw['output']['customer']['occasion']['evidence'] = unsaid
    raw['output']['preferences'] = [{'text': 'Antique', 'evidence': unsaid}, {'text': 'Hallmark', 'evidence': [ev(2, '22 carat hallmark')]}]
    raw['output']['checks'] = [{'key': 'budget_asked', 'rating': 8, 'gap': 'Left over', 'coach': 'Left over', 'evidence': unsaid}, {'key': 'budget_asked', 'rating': 1, 'gap': None, 'coach': None, 'evidence': []},
                               {'key': 'invented_step', 'rating': 5, 'gap': None, 'coach': None, 'evidence': []}, {'key': 'farewell', 'rating': None, 'gap': 'Not heard', 'coach': None, 'evidence': []}]
    analyzer = Scripted([json.dumps(raw)])
    output = asyncio.run(analyze_job(job(), analyzer))['output']
    AnalysisSubmission.model_validate_json(json.dumps(asyncio.run(analyze_job(job(), Scripted([json.dumps(raw)])))))
    assert output['checks'] == [
        {'key': 'farewell', 'rating': None, 'gap': None, 'coach': None, 'evidence': [], 'area': 'greeting_sop', 'label': 'Polite goodbye'},
        {'key': 'budget_asked', 'rating': 8, 'gap': None, 'coach': None, 'evidence': [], 'area': 'needs_discovery', 'label': 'Asked the budget'}]
    assert output['customer']['occasion'] is None and output['customer']['buying_for']['value'] == 'family'
    assert [claim['text'] for claim in output['preferences']] == ['Hallmark'] and len(analyzer.prompts) == 1
    assert '"warm_greeting"' in analyzer.prompts[0]


def test_lease_is_kept_while_a_slow_model_works():
    from lease import keep_lease
    boundary = Boundary(job())
    async def run():
        async with keep_lease(boundary, {'job_id': 'j'}, 'analysis', .01):
            await asyncio.sleep(.05)
        kept = len(boundary.calls)
        await asyncio.sleep(.03)
        assert len(boundary.calls) == kept
    asyncio.run(run())
    assert len(boundary.calls) >= 2 and boundary.calls[0] == ('lease_extend', {'job_id': 'j', 'queue': 'analysis'})


# What gpt-oss-120b and other models get wrong now and then (the owner's check, 2027-01-01: three refused answers in a row).
@pytest.mark.parametrize('patch,look', [
    ({'output.key_points.0.evidence.0.segment_id': S[4]}, lambda r: r['output']['key_points'][0]['evidence'] == [ev(1, 'bridal necklace chahiye')]),                 # Right words, wrong segment.
    ({'output.key_points.0.evidence.0.quote': 'budget\u202faround 3\u202flakh'}, lambda r: r['output']['key_points'][0]['evidence'][0]['quote'] == 'budget around 3 lakh'),
    ({'output.key_points.1.evidence.0.quote': '22 carat hallmark \u2026 12 se 18 percent hain'}, lambda r: r['output']['key_points'][1]['evidence'][0]['quote'] in ('22 carat hallmark', '12 se 18 percent hain')),
    ({'output.product_interests': [{'text': 'Ring', 'evidence': [ev(1, 'diamond ring')]}]}, lambda r: r['output']['product_interests'] == []),                       # Nobody said it.
    ({'output.customer.occasion.value': 'marriage'}, lambda r: r['output']['customer']['occasion'] is None),
    ({'output.customer_requirements.budget.evidence': []}, lambda r: r['output']['customer_requirements']['budget'] is None),
    ({'output.title': 'B' * 200}, lambda r: len(r['output']['title']) == 80),
    ({'output.mood': 'happy'}, lambda r: 'mood' not in r['output']),
    ({'dimensions.0.rating': 7.0, 'output.checks.0.rating': '9'}, lambda r: r['dimensions'][0]['rating'] == 7 and r['output']['checks'][0]['rating'] == 9),
    ({'dimensions.3.rating': 0}, lambda r: r['dimensions'][3]['rating'] is None),
    ({'output.policy_findings': [{'severity': 'low', 'clause_id': 'NOPE-1', 'statement': 'x', 'evidence': [ev(2, '22 carat')]}]}, lambda r: r['output']['policy_findings'] == []),
    ({'output.policy_findings': [{'severity': 'high', 'clause_id': 'MC-1', 'statement': 'x', 'evidence': [ev(3, 'thoda zyada')]}]}, lambda r: r['output']['policy_findings'] == []),
])
def test_a_small_fault_is_settled_without_asking_again(patch, look):
    analyzer = Scripted([response(**patch)])
    result = asyncio.run(analyze_job(job(), analyzer))
    AnalysisSubmission.model_validate_json(json.dumps(result))
    assert result['status_hint'] == 'scored' and len(analyzer.prompts) == 1 and look(result)


def test_a_missing_field_and_words_around_the_json_are_settled_too():
    value = json.loads(response())
    del value['output']['customer_questions'], value['output']['customer']['how_found'], value['output']['signals']['stock_gap'], value['output']['signals']['drop_off']['evidence']
    result = asyncio.run(analyze_job(job(), Scripted(['Here is the review:\n```json\n' + json.dumps(value) + '\n```\nDone.'])))
    assert result['output']['customer_questions'] == [] and result['output']['signals']['stock_gap']['detected'] is False


def test_a_rating_or_a_signal_without_its_quote_is_asked_again_and_then_left_out():
    broken = response(**{'dimensions.1.evidence.0.quote': 'nobody said this', 'output.signals.next_step': {'detected': True, 'confidence': .9, 'reason': 'x', 'evidence': [ev(1, 'not said either')]}})
    analyzer = Scripted([broken, response()])
    assert asyncio.run(analyze_job(job(), analyzer))['dimensions'][1]['rating'] == 7
    assert 'quote_not_in_segment:dimension:product_knowledge' in analyzer.prompts[1] and 'nobody said this' in analyzer.prompts[1], 'the model sees what it wrote'

    result = asyncio.run(analyze_job(job(), Scripted([broken, 'not json', broken])))
    assert (result['dimensions'][1]['status'], result['dimensions'][1]['rating']) == ('insufficient_evidence', None)
    assert result['output']['signals']['next_step']['detected'] is False and result['dimensions'][0]['rating'] == 7


@pytest.mark.parametrize('bad', ['[]', '{}', '{"status_hint":"scored","output":[],"dimensions":{}}', '{"status_hint":"scored","output":{"signals":7},"dimensions":[3]}',
                                 response(**{'output.key_points': []}), response(**{'dimensions': []}), response(**{'output.summary': None})])
def test_an_answer_without_its_main_parts_stays_refused(bad):
    with pytest.raises(Fault) as exc:
        asyncio.run(analyze_job(job(), Scripted([bad] * 3)))
    assert exc.value.code == 'invalid_model_output' and exc.value.details
