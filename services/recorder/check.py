"""Checks every part of the server and says in words what is wrong.  docker compose run --rm analysis python check.py

  --audio /samples/test.wav   also transcribes and reviews a recording of your own (mono, 16 kHz, 16-bit WAV), so the
                              whole path can be tried before any phone records. Nothing is written to JewelOS.
No secret is printed. The words of the test recording are printed, because it is your own.
"""
from __future__ import annotations

import argparse
import asyncio
import hashlib
import os
import sys
import time
import wave
from uuid import uuid4

from adapters import EdgeBoundary, PrivateGPU
from analysis import analyze_job
from costs import speech as speech_cost, taken
from hearing import Deaf
from production import _analyzer, _hosts, dependencies, ear, live_engine
from readable import Reader
from recorder import Fault
from transcript import build_revision_segments
from watch import KINDS, Watcher, prompt

CHUNK = 64000
HELP = {
    'boundary_rejected': 'Supabase answered but refused. RECORDER_INGEST_SECRET in Supabase must equal RECORDER_BACKEND_SECRET here, and recorder-ingest must be deployed.',
    'boundary_unavailable': 'Supabase could not be reached. Check RECORDER_EDGE_URL.',
    'object_unavailable': 'The bucket refused. Check RECORDER_BUCKET, RECORDER_KMS_KEY_ARN and that this server has the role from aws.yaml.',
    'object_not_erased': 'Audio can be written but not erased. Update the stack from the newest aws.yaml.',
    'processor_unavailable': 'Speech to text is not ready. On a GPU server the first start downloads several GB: wait ten minutes. Then see  docker compose logs --tail 50 speech',
    'speech_key_refused': 'Sarvam does not know the key. Make one at dashboard.sarvam.ai/key-management (not under Voice Agents, whose keys work only there) and run  sudo bash setup.sh  again: it asks for it.',
    'speech_not_allowed': 'Sarvam knows the key but does not let it use speech to text. Set the Data policy to 1 day (Settings > Workspace at dashboard.sarvam.ai) and try again; if it stays, ask support@sarvam.ai.',
    'speech_storage_refused': 'Sarvam accepts the key, but its file storage refused the audio or the result. Set the Data policy to 1 day (Settings > Workspace) and try again.',
    'speech_no_credit': 'The Sarvam account has no credit left. Add some at dashboard.sarvam.ai. Waiting conversations are tried again by themselves for a while.',
    'speech_busy': 'Sarvam is limiting requests at the moment. Try again in a few minutes.',
    'speech_request_refused': 'Sarvam did not accept the request. Check PROCESSOR_SARVAM_MODEL and PROCESSOR_KEYTERMS.',
    'speech_job_failed': 'Sarvam could not transcribe the recording. Try again.',
    'speech_timeout': 'Sarvam took too long. Try again later.',
    'speech_unavailable': 'Sarvam could not be reached or had a problem. Try again in a few minutes.',
    'soniox_key_refused': 'Soniox does not know the key, or it belongs to another region. Run  sudo bash setup.sh live  and paste a key of your project in India (console.soniox.com).',
    'soniox_no_credit': 'The Soniox account has no credit left. Add some at console.soniox.com. Until then chats are only turned into text when they are finished.',
    'soniox_request_refused': 'Soniox did not accept the request. Check RECORDER_SONIOX_MODEL and RECORDER_LIVE_LANGUAGES.',
    'soniox_unavailable': 'Soniox could not be reached or had a problem. Try again in a few minutes.',
    'analyzer_access_denied': 'Amazon Bedrock refused this model for this account. AWS opens the newest Claude models account by account (ask AWS Sales); older ones need the first-use form. openai.gpt-oss-120b-1:0 needs neither. Use a model in Mumbai or an id that starts with in.',
    'analyzer_model_not_found': 'No model with that name, or the first-use form for an older Claude model was not sent yet (it takes up to 15 minutes to count). Check RECORDER_ANALYZER_MODEL. For Ollama run setup.sh, which downloads the model.',
    'analyzer_request_invalid': 'The model did not accept the request. Check RECORDER_ANALYZER_MODEL and leave RECORDER_ANALYZER_EFFORT empty.',
    'analyzer_unavailable': 'The model did not answer.',
    'analyzer_truncated': 'The model stopped early. Use a larger context (RECORDER_ANALYZER_CONTEXT) or another model.',
    'invalid_model_output': 'The model answered, but not in the form that is needed. A larger model usually fixes this.',
}
LINES = [
    ('employee', 'Namaste, welcome to MK Jewels. Please have a seat, would you like some water?'),
    ('customer', 'Yes, thank you. We are looking for a bridal necklace for my daughter, the wedding is in February.'),
    ('employee', 'Congratulations! What budget should I keep in mind?'),
    ('customer', 'Around four lakh rupees. But the making charges at your store feel a little high.'),
    ('employee', 'They include the hallmark and lifetime polishing. This antique set is inside your budget.'),
    ('customer', 'It is beautiful. I will come back on Sunday with my husband to decide.'),
]
# Two people, five languages and one line in English letters: what the reading step has to manage.
MIXED = [
    ('a', 'नमस्ते, MK Jewels में स्वागत है। क्या दिखाऊँ आपको?'),
    ('b', 'મારે લગ્ન માટે હાર જોઈએ છે, making charges કેટલા છે?'),
    ('a', 'आमच्याकडे antique sets आहेत. तुमचं बजेट किती आहे?'),
    ('b', 'هي هار ڏاڍو سٺو آهي'),
    ('b', 'Yeh wala kitne ka hai?'),
    ('a', 'This one is four lakh rupees.'),
]
RUBRIC = [
    {'key': 'greeting_sop', 'label': 'Greeting & SOP', 'weight': 40, 'description': 'Warm welcome and hospitality.', 'checks': [{'key': 'hospitality', 'label': 'Offered water or seating'}]},
    {'key': 'needs_discovery', 'label': 'Needs Discovery', 'weight': 30, 'description': 'Occasion, budget and taste.', 'checks': [{'key': 'budget_asked', 'label': 'Asked the budget'}]},
    {'key': 'closing_follow_up', 'label': 'Closing & Follow-up', 'weight': 30, 'description': 'Asked for the decision or a next step.', 'checks': [{'key': 'next_step', 'label': 'Agreed a next step'}]},
]
# A customer who is about to go, and nobody who does anything about it.
TROUBLE = [
    ('1-1', 'यह set पाँच लाख का है, making charges अलग से।'),
    ('1-2', 'बहुत महंगा है। रहने दो, हम बाद में सोचेंगे।'),
    ('1-1', 'ठीक है, जैसी आपकी मर्ज़ी।'),
]
failed = False
spent: list[dict] = []


async def step(name: str, work):
    global failed
    started = time.monotonic()
    try:
        note = await work
    except (Fault, Deaf) as exc:
        failed = True
        print(f'  NOT OK  {name}: {HELP.get(exc.code, exc.code)}')
        if getattr(exc, 'details', None):   # Places in the form, never words.
            print(f"          ({', '.join(exc.details)})")
        return None
    except KeyError as exc:
        failed = True
        print(f'  NOT OK  {name}: {exc.args[0]} is missing in .env')
        return None
    except ValueError as exc:
        failed = True
        print(f'  NOT OK  {name}: {exc}')
        return None
    except Exception as exc:
        failed = True
        print(f'  NOT OK  {name}: {type(exc).__name__}')
        return None
    print(f'  OK      {name} ({time.monotonic() - started:.1f} s){": " + note[0] if note and note[0] else ""}')
    return note


def job(segments: list[dict]) -> dict:
    spoken = [s for s in segments if s['raw_text'].strip()]
    return {'segments': segments, 'rubric': {'dimensions': RUBRIC}, 'sop': None, 'quality': {'words': sum(len(s['raw_text'].split()) for s in spoken), 'spoken_segments': len(spoken)}}


async def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument('--audio')
    options = parser.parse_args()
    print('Store Intelligence server')

    async def supabase():
        await EdgeBoundary(os.environ['RECORDER_EDGE_URL'], os.environ['RECORDER_BACKEND_SECRET']).call('health', {})
        return ('',)
    await step('JewelOS (Supabase)', supabase())

    _, objects = dependencies()

    async def put(sequence: int, data: bytes) -> dict:
        digest = hashlib.sha256(data).hexdigest()
        key = f'recordings/check/{run}/{sequence}-{digest}.pcm'
        await objects.put(key, data, digest)
        written.append(key)
        return {'sequence': sequence, 'sha256': digest, 'byte_count': len(data), 'object_key': key, 'url': await objects.signed_read(key)}
    run, written = uuid4(), []
    pieces = [bytes(CHUNK)]
    if options.audio:
        with wave.open(options.audio) as audio:
            if (audio.getnchannels(), audio.getsampwidth(), audio.getframerate()) != (1, 2, 16000):
                print('  The recording must be mono, 16-bit, 16 kHz. Convert it:  ffmpeg -i in.m4a -ac 1 -ar 16000 -sample_fmt s16 test.wav')
                return 1
            data = audio.readframes(audio.getnframes())
        pieces = [data[at:at + CHUNK] for at in range(0, len(data), CHUNK)]
    manifest: list[dict] = []

    async def storage():
        for sequence, piece in enumerate(pieces):
            manifest.append(await put(sequence, piece))
        if hashlib.sha256(await objects.get(written[0], CHUNK)).hexdigest() != manifest[0]['sha256']:
            raise Fault(503, 'object_unavailable')
        return ('',)
    transcript: list[dict] = []
    if await step('Audio storage: write and read', storage()):
        async def speech():
            gpu = PrivateGPU(os.environ['RECORDER_GPU_URL'], os.environ['RECORDER_GPU_TOKEN'], _hosts('RECORDER_GPU'))
            try:
                result = await gpu.transcribe({'id': str(uuid4()), 'kind': 'final', 'session': {'id': str(run)}}, manifest)
            except Fault as exc:
                if options.audio or exc.code != 'speech_job_failed':
                    raise
                return ('Sarvam accepts the key and the audio (this test is two silent seconds, so there are no words)',)
            spent.extend(speech_cost(result.get('provider'), result.get('model'), result.get('billed_seconds')))
            if options.audio and os.environ.get('RECORDER_READABLE') == 'true':
                reader = _analyzer('RECORDER_READER')
                await Reader(reader).prepare(result['segments'])
                spent.extend(taken('read', reader))
            transcript.extend(build_revision_segments(str(run), result['segments']))
            return (f"{result.get('model')}, speakers {'on' if result.get('diarization_provider') else 'off'}",)
        await step('Speech to text', speech())

    async def erase():
        await objects.delete(written)
        return ('',)
    await step('Audio storage: erase', erase())

    segments = [s for s in transcript if s['raw_text'].strip()] if options.audio else [
        {'segment_id': str(uuid4()), 'start_ms': n * 6000, 'end_ms': n * 6000 + 5000, 'speaker': who, 'raw_text': text, 'display_text': None, 'translation_en': None} for n, (who, text) in enumerate(LINES)]
    if options.audio:
        print('\nTranscript')
        for s in segments:
            print(f"  {s['start_ms'] // 60000}:{s['start_ms'] // 1000 % 60:02d}  {s['speaker']:<9} {s['raw_text']}" + (f"\n{'':17}{s['translation_en']}" if s.get('translation_en') else ''))
        print()

    async def readable():
        reader = _analyzer('RECORDER_READER')
        lines = [{'text': text, 'voice': voice} for voice, text in MIXED]
        await Reader(reader).prepare([{'sequence': 0, 'utterances': lines}])
        spent.extend(taken('read', reader))
        if not all(line.get('translation_en') for line in lines[:-1]):
            await reader.complete('Answer with one word.', 'Hello')     # Says what is wrong with the model, if it is that.
            raise ValueError(f'{reader.model} answered, but not in the form that was asked for')
        if [line['speaker_role'] for line in lines] != ['employee' if line['voice'] == 'a' else 'customer' for line in lines]:
            raise ValueError(f'{reader.model} did not tell the salesperson from the customer')
        return ('salesperson and customer told apart\n' + '\n'.join(f"            {line['language'][:2]}  {line['text']}  =  {line['translation_en']}" for line in lines[:-1]),)
    if os.environ.get('RECORDER_READABLE') == 'true':
        await step('English and who is who', readable())

    async def listening():
        both = ear(lambda *_: None)
        said = []
        for heard in (both.turns, both.words) if both.provider == 'soniox+sarvam' else (both,):
            try:
                if heard.provider == 'sarvam':
                    await heard._ask(bytes(CHUNK // 2))
                else:
                    await heard.hear(bytes(CHUNK // 2), 0, [True] * 10)
                    await heard.close()
                    if heard.ended != 'finished':
                        raise Deaf(heard.ended or 'speech_unavailable')
            except Deaf as exc:
                raise Deaf(exc.code.replace('speech_', 'soniox_') if heard.provider == 'soniox' else exc.code) from None
            said.append(f"{heard.provider}, {heard.model}{', in India' if '.in.' in getattr(heard, 'url', '') else ''}")
        return (' and '.join(said),)

    async def watching():
        watcher, model = Watcher(), _analyzer('RECORDER_WATCHER')
        for n, (voice, text) in enumerate(TROUBLE):
            watcher.add(n * 4000, n * 4000 + 3000, text, voice, 'hi', -30)
        ask, question = watcher.question()
        alert = watcher.answer(ask, await model.complete(prompt(list(KINDS)), question), list(KINDS))
        spent.extend(taken('watch', model))
        if not all(line['translation_en'] for line in watcher.lines.values()):
            raise ValueError(f'{model.model} answered, but not in the form that was asked for')
        return (f"alert “{alert['kind']}”: {alert['advice']}" if alert else 'no alert for the test lines; the real ones may differ',)
    if live_engine() != 'off':
        await step('Live text', listening())
        await step('Live English and alerts', watching())

    async def review():
        analyzer = _analyzer('RECORDER_ANALYZER')
        result = await analyze_job(job(segments), analyzer)
        spent.extend(taken('review', analyzer))
        return (f'{analyzer.model}', result)
    reviewed = await step('Review and score', review())
    if reviewed and reviewed[1]['status_hint'] == 'scored':
        output = reviewed[1]['output']
        print(f"\n  {output['title']}\n  {output['summary']}\n  Tip: {output['tip']}")
        for dimension in reviewed[1]['dimensions']:
            print(f"  {dimension['key']}: {dimension['rating'] if dimension['rating'] is not None else dimension['status']}")
    elif reviewed:
        print('  There was too little speech to review.')
    if spent and all(row['cost_inr'] is not None for row in spent):
        print(f"\n  This check cost ₹{sum(row['cost_inr'] for row in spent):.2f} before tax.")
    print('\nEverything works.' if not failed else '\nFix the lines marked NOT OK, then run this again.')
    return 1 if failed else 0


if __name__ == '__main__':
    sys.exit(asyncio.run(main()))
