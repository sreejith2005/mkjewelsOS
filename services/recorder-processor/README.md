# Recorder processor (speech to text and speakers)

The speech-to-text and speaker service the recorder worker calls through
`RECORDER_GPU_URL` (`services/recorder/adapters.py` `PrivateGPU`). It replaces
the legacy public Flask pipeline. It holds no database or Supabase credential:
it receives two-minute signed S3 URLs from the worker, checks every chunk's size
and SHA-256, and returns text. It never logs audio, text or URLs. With `PROCESSOR_ENGINE=sarvam`
it needs no GPU and sends the finished conversation to Sarvam; with the other engines audio stays on the server.

## Contract

`POST /v1/transcribe`, `Authorization: Bearer $PROCESSOR_TOKEN` (the worker's
`RECORDER_GPU_TOKEN`). Body `{job_id, session_id, kind, format, chunks}` where
each chunk is `{sequence, sha256, byte_count, url}`; the URL host must be in
`PROCESSOR_AUDIO_HOSTS`. Provisional jobs carry at most two chunks (the live
chunk plus one context chunk) and are never diarized. Final jobs carry every chunk.

Response: `{provider, model, diarization_provider, billed_seconds, segments}`. There is one
segment per requested chunk, including empty text for silence. Each segment holds
`utterances` with `offset_ms`/`end_offset_ms` relative to that chunk's start,
`text` (original language), `language`, `confidence`, optional
`translation_en`, `speaker_role` and `speaker_confidence`. An utterance belongs to
the chunk it starts in. The recorder turns this into the immutable transcript
revision (`services/recorder/transcript.py`); `tests/test_processor.py` checks
that builder directly.

## Speakers

Sarvam, or pyannote 3.1 beside the GPU engines, separates the voices. The recorder is
worn by or sits next to the employee, so the employee is the voice that is
**clearly louder** than every other. That means at least 6 dB above the next
voice, which earns a confidence of 0.88 or more; the score falls when the
"employee" barely speaks or there are more than two voices. This is only one of three votes: what is said decides first (`services/recorder/readable.py`). A single voice, a
smaller level gap or a weak overlap stays below 0.85, and the worker then stores
the speaker as **unknown**. Talk time alone, the legacy rule, never decides.
Managers can correct speakers on the review screen. These are pilot settings:
calibrate them with `bench.py` on real store audio (`ROLE_*` constants in
`processor.py`).

## Engines

| `PROCESSOR_ENGINE` | Model | Notes |
| --- | --- | --- |
| `sarvam` (the deployment's default) | Sarvam Batch API, `PROCESSOR_SARVAM_MODEL` (`saaras:v4`) | `cloud.py`. Text and speakers from one job; `codemix`: Hindi in Devanagari, English words in English letters; language found by itself; up to 50 key terms. Finished conversations only, no confidence. Silences of 2.5 seconds and more are left out before the upload, because every second is paid for; times are put right afterwards and `billed_seconds` says what was sent. Recordings over 110 minutes go in parts. Refusals come back as `speech_key_refused`, `speech_not_allowed`, `speech_no_credit`, `speech_busy`, `speech_request_refused`, `speech_job_failed`, `speech_storage_refused`, `speech_timeout` or `speech_unavailable`. |
| `whisper` | faster-whisper, `PROCESSOR_WHISPER_MODEL` (for example `large-v3`) | Word timestamps and probabilities (confidence); VAD; language limited to `PROCESSOR_LANGUAGES` (default `hi,en`; add `mr`, `gu` only after their benchmark); `PROCESSOR_TRANSLATE=true` adds English per stretch (about 2× compute). |
| `indic_conformer` | ai4bharat IndicConformer 600M (legacy) | One fixed `PROCESSOR_LANGUAGE`, no confidence (reviewers see no "unclear audio" hint). The image adds `requirements-indic.txt` when it is built with this engine. |

Guards kept from the legacy pipeline:
- A word repeated more than five times in a row caps confidence at 0.3, which sends the analysis to manager review.
- Whisper does not condition on earlier text, which reduces loops.
- Likely hallucinations over silence are dropped.

## Configuration

| Variable | Meaning |
| --- | --- |
| `PROCESSOR_TOKEN` | Dedicated bearer, 24+ characters, same value as the worker's `RECORDER_GPU_TOKEN`. Secret manager only. |
| `PROCESSOR_AUDIO_HOSTS` | Exact S3 hostnames of the private audio bucket (for example `<bucket>.s3.ap-south-1.amazonaws.com`). |
| `PROCESSOR_ENGINE`, `PROCESSOR_WHISPER_MODEL`, `PROCESSOR_LANGUAGES`, `PROCESSOR_TRANSLATE`, `PROCESSOR_COMPUTE_TYPE`, `PROCESSOR_DEVICE` | Engine choice, see above. |
| `PROCESSOR_SARVAM_KEY`, `PROCESSOR_SARVAM_MODEL`, `PROCESSOR_SARVAM_LANGUAGE`, `PROCESSOR_KEYTERMS` | Sarvam only. The key is for this service alone; `unknown` lets it find the language; key terms are separated by commas (default: the jewellery list in `cloud.py`). |
| `PROCESSOR_PARALLEL` | Conversations at once: 1 per GPU (default), 2 with Sarvam. |
| `PROCESSOR_BATCH_SIZE` | Stretches of a finished conversation read at once (default 8). Lower it if the GPU runs out of memory. |
| `PROCESSOR_DIARIZATION` | Exactly `true` to load pyannote (final jobs only). |
| `PROCESSOR_HF_TOKEN` | Hugging Face read token for pyannote's gated model (accept its terms first). Secret manager only. |

## Deploy

`services/recorder/deploy` builds the image (`Dockerfile.cloud` for Sarvam, `Dockerfile` for a GPU) and runs it beside the worker on one
server; the steps are in `docs/STORE_INTELLIGENCE_ACTIVATION_RUNBOOK.md`. To
run it on a server of its own, keep it on a private network, reachable only from
the worker, behind private TLS whose name goes in the worker's `RECORDER_GPU_HOSTS`.

- The image installs `requirements.lock`; the command that renews it is in `requirements.txt`.
- Weights download to `/models` on the first start (about 5 GB) and stay there.
- One request uses the GPU at a time. A live chunk has 80 s. A finished conversation
  gets its own length plus a minute, at least 14 (`final_deadline`), and the worker keeps its
  lease while it waits, so a long conversation needs a real-time factor under 1.

Before many people record, measure it on store recordings of your own, kept outside Git:
`python bench.py --audio <dir> --refs <refs.json> --out <report.json>` gives the word
error rate per language, the real-time factor, the live lag and the share of unknown speakers.

## Tests

```powershell
python -m pytest -q   # from services/recorder-processor, same venv as services/recorder
```

The tests use fake engines (for Sarvam a stand-in that the official SDK 0.1.52 also ran through) and do **not** prove model accuracy, GPU speed or
pyannote behaviour. `bench.py` produces that evidence.
