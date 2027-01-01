"""Store Intelligence analysis worker.

Claims a leased analysis job, runs one conservative review through a
private analyzer, validates it against the contract and the transcript,
and submits it. The database computes the score and status. Logs and
errors carry fixed codes only: never transcript, quote, prompt or model text.
"""
from __future__ import annotations

import asyncio
import json
import time
from typing import Any, Protocol
from uuid import uuid4

from pydantic import ValidationError

from contracts import ModelResponse
from costs import taken
from prompts import PROMPT_VERSION, REPAIR_PROMPT, SYSTEM_PROMPT, build_user_prompt, line_numbers
from lease import idle_pause, keep_lease
from recorder import Boundary, Fault
from redact import plain_spaces, quote_in
from salvage import json_object, salvage

MIN_WORDS = 25
MIN_SPOKEN_SEGMENTS = 2


class Analyzer(Protocol):
    provider: str
    model: str
    async def complete(self, system: str, user: str) -> str: ...


class InvalidOutput(Exception):
    """Model output failed validation; `errors` are fixed codes, never model text."""
    def __init__(self, errors: list[str]):
        self.errors = errors
        super().__init__(','.join(errors))


def insufficient_speech(job: dict[str, Any]) -> bool:
    quality = job.get('quality') or {}
    return int(quality.get('words') or 0) < MIN_WORDS or int(quality.get('spoken_segments') or 0) < MIN_SPOKEN_SEGMENTS


def _strip_fences(text: str) -> str:
    value = text.strip()
    if value.startswith('```'):
        value = value.split('\n', 1)[1] if '\n' in value else ''
        value = value.rsplit('```', 1)[0]
    return value.strip()


def _refs(response: ModelResponse) -> list[tuple[str, Any]]:
    """Every (location, evidence ref) pair in a response."""
    out: list[tuple[str, Any]] = [(f'dimension:{d.key}', e) for d in response.dimensions for e in d.evidence]
    o = response.output
    if o is None:
        return out
    groups: dict[str, list[Any]] = {
        'key_points': o.key_points, 'product_interests': o.product_interests, 'customer_concerns': o.customer_concerns,
        'competitor_mentions': o.competitor_mentions, 'purchase_blockers': o.purchase_blockers,
        'coaching_strengths': o.coaching_strengths, 'coaching_gaps': o.coaching_gaps,
        'coaching_interventions': o.coaching_interventions, 'next_best_actions': o.next_best_actions,
        'policy_findings': o.policy_findings, 'requirements': o.customer_requirements.requirements,
    }
    for name, items in groups.items():
        out += [(name, e) for item in items for e in item.evidence]
    for name in ('budget', 'occasion'):
        claim = getattr(o.customer_requirements, name)
        if claim is not None:
            out += [(name, e) for e in claim.evidence]
    for name in type(o.signals).model_fields:
        out += [(f'signal:{name}', e) for e in getattr(o.signals, name).evidence]
    return out


def validate_response(raw: str, job: dict[str, Any]) -> ModelResponse:
    try:
        response = ModelResponse.model_validate_json(plain_spaces(_strip_fences(raw)))
    except ValidationError as exc:
        # Field locations only; values may contain transcript text.
        raise InvalidOutput(sorted({'schema:' + '.'.join(str(p) for p in err['loc'][:3]) for err in exc.errors()})[:10]) from None
    errors: list[str] = []
    segments = {s['segment_id']: s for s in job['segments']}
    for location, ref in _refs(response):
        segment = segments.get(str(ref.segment_id))
        if segment is None:
            errors.append(f'unknown_segment:{location}')
        elif not quote_in(ref.quote, segment.get('raw_text'), segment.get('display_text'), segment.get('translation_en')):
            errors.append(f'quote_not_in_segment:{location}')
    if response.status_hint == 'scored':
        expected = [d['key'] for d in job['rubric']['dimensions']]
        if sorted(d.key for d in response.dimensions) != sorted(expected):
            errors.append('dimension_keys_mismatch')
        clauses = {c['clause_id'] for c in (job.get('sop') or {}).get('clauses', [])}
        for finding in response.output.policy_findings if response.output else []:
            if finding.clause_id not in clauses:
                errors.append('unknown_sop_clause')
            if finding.severity == 'high' and any((segments.get(str(e.segment_id)) or {}).get('speaker') != 'employee' for e in finding.evidence):
                errors.append('high_finding_without_employee_evidence')
    if errors:
        raise InvalidOutput(sorted(set(errors))[:10])
    return response


def with_segment_ids(raw: str, job: dict[str, Any]) -> str:
    """The answer with real segment ids where the model wrote the numbers of the lines."""
    root = json_object(raw)
    if root is None:
        return raw
    ids = {number: segment_id for segment_id, number in line_numbers(job['segments']).items()}

    def walk(value: Any) -> None:
        if isinstance(value, dict):
            if 'segment_id' in value:
                value['segment_id'] = ids.get(str(value['segment_id']).strip('[] '), value['segment_id'])
            value = list(value.values())
        for item in value if isinstance(value, list) else ():
            walk(item)
    walk(root)
    return json.dumps(root, ensure_ascii=False)


async def run_analyzer(analyzer: Analyzer, job: dict[str, Any], repair_attempts: int) -> ModelResponse:
    user = build_user_prompt(job)
    prompt, errors = user, []
    best: tuple[int, ModelResponse] | None = None
    for _ in range(repair_attempts + 1):
        answer = await analyzer.complete(SYSTEM_PROMPT, prompt)
        raw = with_segment_ids(answer, job)
        try:
            return validate_response(raw, job)
        except InvalidOutput as exc:
            errors = exc.errors
        kept = salvage(raw, job)
        if kept:
            try:
                response = validate_response(kept[0], job)
            except InvalidOutput:
                pass
            else:
                if not kept[1]:
                    return response
                if any(d.status == 'assessed' for d in response.dimensions) and (best is None or len(kept[1]) < best[0]):
                    best = len(kept[1]), response
        # A rating or a signal lost its quote: worth another try, with the answer at hand.
        prompt = user + '\n\n' + REPAIR_PROMPT.format(errors=', '.join(errors), answer=answer[:60_000])
    if best:
        return best[1]
    fault = Fault(422, 'invalid_model_output')
    fault.details = errors  # Places in the form, never words.
    raise fault


def complete_output(response: ModelResponse, job: dict[str, Any]) -> dict[str, Any]:
    """The output as the database stores it.

    The parts below help the reader but do not make the score, so a quote that is not in the
    transcript only drops that part; the parts above were already refused and repaired.
    """
    output = response.output.model_dump(mode='json') if response.output else {}
    segments = {s['segment_id']: s for s in job['segments']}

    def verified(refs: list[dict[str, Any]]) -> list[dict[str, Any]]:
        return [ref for ref in refs if (segment := segments.get(ref['segment_id'])) is not None
                and quote_in(ref['quote'], segment.get('raw_text'), segment.get('display_text'), segment.get('translation_en'))]
    for name in ('preferences', 'customer_questions'):
        output[name] = [{**claim, 'evidence': refs} for claim in output[name] if (refs := verified(claim['evidence']))]
    output['customer'] = {name: ({**fact, 'evidence': refs} if fact and (refs := verified(fact['evidence'])) else None) for name, fact in output['customer'].items()}
    steps = {step['key']: (dimension['key'], step['label']) for dimension in job['rubric']['dimensions'] for step in dimension.get('checks') or []}
    checks: dict[str, dict[str, Any]] = {}
    for check in output['checks']:
        if check['key'] in steps and check['key'] not in checks:
            area, label = steps[check['key']]
            low = check['rating'] is not None and check['rating'] < 7
            checks[check['key']] = {**check, 'area': area, 'label': label[:80], 'gap': check['gap'] if low else None, 'coach': check['coach'] if low else None, 'evidence': verified(check['evidence'])}
    output['checks'] = [checks[key] for key in steps if key in checks]
    return output


def submission(response: ModelResponse | None, analyzer: Analyzer | None, fallback_reason: str | None, job: dict[str, Any]) -> dict[str, Any]:
    if response is None or response.status_hint == 'insufficient_evidence':
        status, output, dimensions = 'insufficient_evidence', {}, []
    else:
        status = 'scored'
        output = complete_output(response, job)
        dimensions = [d.model_dump(mode='json') for d in response.dimensions]
    return {
        'status_hint': status,
        'analyzer': {
            'provider': analyzer.provider if analyzer else 'rules',
            'model': analyzer.model if analyzer else 'insufficient-speech-gate',
            'prompt_version': PROMPT_VERSION,
            'fallback_used': fallback_reason is not None,
            'fallback_reason': fallback_reason,
        },
        'output': output,
        'dimensions': dimensions,
    }


async def analyze_job(job: dict[str, Any], primary: Analyzer, fallback: Analyzer | None = None, repair_attempts: int = 1) -> dict[str, Any]:
    """Returns the analysis_submit `result`. A fallback is used only when configured and is always recorded."""
    if insufficient_speech(job):
        return submission(None, None, None, job)
    try:
        return submission(await run_analyzer(primary, job, repair_attempts), primary, None, job)
    except Fault as exc:
        if fallback is None:
            raise
        reason = 'primary_invalid_output' if exc.code == 'invalid_model_output' else 'primary_unavailable'
    return submission(await run_analyzer(fallback, job, repair_attempts), fallback, reason, job)


class AnalysisWorker:
    def __init__(self, boundary: Boundary, primary: Analyzer, fallback: Analyzer | None = None, worker_id: str | None = None,
                 supported_job_versions: frozenset[str] = frozenset({'mk-sales-v1'}), repair_attempts: int = 1, timeout_seconds: float = 240):
        self.boundary, self.primary, self.fallback = boundary, primary, fallback
        self.worker_id = worker_id or str(uuid4())
        self.supported = supported_job_versions
        self.repair_attempts = repair_attempts
        self.timeout = timeout_seconds  # The database lease (5 minutes) is kept while the model works.

    def _usage(self) -> list[dict[str, Any]]:
        return taken('review', self.primary, self.fallback)

    async def once(self) -> bool:
        job = (await self.boundary.call('analysis_claim', {'worker_id': self.worker_id})).get('job')
        if not job:
            return False
        lease = {'job_id': job['id'], 'worker_id': job['worker_id'], 'lease_token': job['lease_token']}
        code, retryable = 'analysis_failed', True
        try:
            if job.get('job_version') not in self.supported:
                # Explicit versioning: an unknown pipeline version is never run with today's prompt.
                code, retryable = 'unsupported_job_version', False
                raise Fault(422, code)
            async with keep_lease(self.boundary, lease, 'analysis', 60), asyncio.timeout(self.timeout):
                result = await analyze_job(job, self.primary, self.fallback, self.repair_attempts)
            await self.boundary.call('analysis_submit', {**lease, 'result': result, 'usage': self._usage()})
            return True
        except Fault as exc:
            code = exc.code if exc.code.replace('_', '').isalpha() else 'analysis_failed'
        except TimeoutError:
            code = 'analysis_timeout'
        except Exception:
            code = 'analysis_failed'
        await self.boundary.call('analysis_fail', {**lease, 'error_code': code[:64], 'retryable': retryable, 'usage': self._usage()})
        return True

    async def run(self) -> None:
        next_reconcile, empty = 0.0, 0
        while True:
            try:
                if time.monotonic() >= next_reconcile:
                    await self.boundary.call('analysis_reconcile', {})
                    next_reconcile = time.monotonic() + 60
                worked = await self.once()
            except Exception:
                worked = False  # Lease expiry recovers the job; no sensitive logging.
            empty = 0 if worked else empty + 1
            if empty:
                await asyncio.sleep(idle_pause(empty))
