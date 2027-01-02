# Recorder ingestion and processing

This service extends JewelOS; Supabase owns canonical session identity, consent,
permissions, receipts, jobs and transcript events. It has no service-role key,
legacy tables, public GPU connection, login UI or customer identity heuristic.
The pilot remains disabled until the owner completes activation gates.

## Run and verify locally

Use Python 3.14, create a virtual environment outside the checkout, and install
`python -m pip install -r services/recorder/requirements.lock`. From
`services/recorder`, run `python -m pytest -q`. Tests use real Uvicorn HTTP/HTTPS
and WS/WSS sockets, a generated locally trusted TLS certificate, synthetic SQLite
canonical transactions and private filesystem objects. These adapters live only
under tests and cannot be selected by the production entry point. They do not
prove deployed Supabase, AWS IAM/KMS, GPU inference or Android behaviour.

An additional opt-in test uses actual PostgreSQL recorder RPCs. Provision the
dedicated synthetic local container `jewelos-recorder-contract` with the current
canonical JewelOS schema and permission catalogue (schema-only, no customer
exports). Then, from this directory in PowerShell:

```powershell
$env:RECORDER_POSTGRES_CONTAINER='jewelos-recorder-contract'
python -m pytest -q tests/test_postgres.py
```

The test refuses a different container, copies schema/catalogue into a randomized
new database, applies the checked-in recording migration afresh, and removes only
that test database afterward. It exercises real HTTP/WebSocket ingestion against
canonical ticket/receipt/job/event RPCs, ACK-loss reconnect, partial audio, end
commit and provisional-to-final worker reconciliation. It uses a synthetic
processor, not real GPU inference. The transport-only TLS test separately checks
HTTPS/WSS. No linked/hosted database or shared development database is modified.

## Wire contract

PCM is non-overlapping mono 16-bit little endian at 16000 Hz. Normal chunks are
64000 bytes (2 seconds); every partial flush has a nonzero even byte count.
Sequence begins at zero. Context overlap belongs only in transcription, never
in canonical chunks. All five UUID fields are bound by the redeemed ticket:
`session_id`, `device_id`, `employee_id`, `branch_id`, `tenant_id`.

- HTTPS `POST /v1/connect`, JSON `{ticket}`. Return `ingest_token`, `expires_at`,
  `session`, `next_sequence`. Atomically redeem a single-use 60-second ticket
  through Edge. Ingestion keeps only a token hash plus scope, for the
  longest recording (4 h 15 min), because the web page of a locked phone sleeps and cannot
  fetch another ticket. The database checks the person, the allowlist and the permission
  again every minute of audio (0650).
- HTTPS `POST /v1/chunks`, Bearer ingest token, JSON with all five UUID fields,
  `sequence`, lowercase raw PCM `sha256`, and base64 `data`. Preflight checks
  canonical scope/order/limits; conditionally persist encrypted private object;
  canonical chunk transaction inserts the receipt and provisional job. Only then
  return `{type:'ack',sequence,sha256,next_sequence}`. Lost ACK retries are safe.
- HTTPS `POST /v1/commit`, same Bearer, `{last_sequence}`. Lease determines scope;
  optional matching scope fields may be supplied. Empty stream is `-1`. Commit
  enqueues one final job only after contiguous durable receipts; repeats are safe.
- WSS `/v1/stream`: send `{type:'auth',ticket}` as the first text frame within
  five seconds. No audio is accepted first. Response `{type:'authenticated',...}`
  includes the same connection result. Then send chunk JSON plus `type:'chunk'`,
  or `{type:'commit',last_sequence}`. One operation/ACK at a time. No ticket/JWT
  in URLs, WebSocket subprotocol logs, cookies or query strings.

Refresh an expired lease with a new ticket for the **same durable session**.
Process restart intentionally loses transport leases, never canonical receipts.
An old identical chunk is acknowledged, a different hash conflicts, and gaps
fail. Clients retain encrypted unacknowledged chunks, retry in sequence, obey
429 / Retry-After and never infer that a timeout means a failed durable write.
Pause flushes partial audio and retains the session. Stop flushes every pending
chunk before commit (Saving -> Processing -> Ready/Needs attention).

Limits: 180000-byte JSON frames/body; 64000 decoded PCM bytes; 7200 sequences;
2048 leases, 32 in-flight ingestion operations, 128 sockets, 20 connection
attempts/minute/IP with a bounded 1024-address window. Uvicorn bounds its receive
queue to two frames and total concurrency to 128. Reverse proxy/WAF must enforce
matching limits and IP rate rules across replicas; app limits are per process.
Do not run unrestricted public Uvicorn or trust arbitrary forwarded IP headers.
Operations time out after 20 seconds. A rejected/cancelled transfer is retried
by hash; an orphan from a write/receipt crash expires under the same retention.

## Production configuration and boundary

Required environment variables (inject from approved secret manager; never log):

| Variable | Meaning |
| --- | --- |
| `RECORDER_EDGE_URL` | HTTPS JewelOS `/functions/v1/recorder-ingest` |
| `RECORDER_BACKEND_SECRET` | Dedicated `x-recorder-secret`, same as Edge `RECORDER_INGEST_SECRET` |
| `RECORDER_BUCKET` | Private pilot audio bucket |
| `RECORDER_KMS_KEY_ARN` | Dedicated SSE-KMS key |
| `RECORDER_ORIGINS` | Comma-separated exact HTTPS JewelOS origins |
| `RECORDER_GPU_URL` | Optional explicitly enabled private processor endpoint: HTTPS, or HTTP for a name inside this machine's own Docker network |
| `RECORDER_GPU_TOKEN` | Dedicated private processor credential, worker only |
| `RECORDER_GPU_HOSTS` | Exact private DNS hostname allowlist, worker only |
| `RECORDER_FINALIZE_TRANSCRIPTS` | `true` stores the finished transcript (0379); needed for reviews |
| `RECORDER_LIVE_TEXT` | Text while the chat is still going on (default `true`). `false` transcribes finished chats only, which keeps the GPU free |
| `RECORDER_READABLE`, `RECORDER_READER_*` | `true` lets a model (same settings as `RECORDER_ANALYZER_*`) give every line that is not English an English version, its language and (for other scripts) Roman letters, and name the salesperson from the words (`readable.py`), before the transcript is stored. Masked text only; a failure leaves the line as spoken. Names also come from sentences only one side says and from loudness, so they survive without the model. Each line keeps which voice was heard (`voice`, migration 0681), so a manager can name a voice once |
| `RECORDER_READER_TIER`, `RECORDER_ANALYZER_TIER` | Bedrock only. Empty: `flex` (half price, a little slower) for gpt-oss, standard for others. `default`: always standard. When `flex` is refused or takes over 75 seconds the question goes again at the standard price |
| `RECORDER_SPEECH_PRICE`, `RECORDER_READER_PRICE`, `RECORDER_ANALYZER_PRICE`, `RECORDER_USD_INR` | For the cost shown in JewelOS (`costs.py`): ₹ a minute; "$ read,$ written" for a million tokens; ₹ for a dollar. Empty: the list prices of 1 January 2027 |
| `RECORDER_COACHING_ENABLED` | Optional worker critical signal producer; only exact `true` enables, plus tenant opt-in |

No JWT, Supabase service-role credential or AWS static key belongs on ingestion.
AWS uses its dedicated instance/task role. Secret rotation requires coordinated
Edge + backend replacement; existing upload clients need no broad credential.

`recorder-ingest` receives `{action,payload}` and its dedicated secret. Allowlisted
production actions used here are `redeem`, `check_chunk`, `chunk`, `commit`,
`claim_job`, `event`, `alert`, `finish_job`, `health`, `reconcile`, and for the worker (0650)
`claim_final`, `event_batch`, `lease_extend`, `purge_claim`, `purge_done`. The Edge alone calls
narrow `recorder_ingest(text,jsonb)` and `recording_worker_ingest(text,jsonb)`; there is no arbitrary SQL/table adapter.
Worker claim returns `{job:null}` or `{job:{id,kind,sequence,lease_token,session,
chunks,last_sequence,...}}`. Finish includes job ID, worker UUID, lease token,
success and a fixed non-sensitive error code. No raw dependency error is stored.

`deploy/` runs everything on one server, small without a GPU (speech to text by Sarvam) or with one (own models): `aws.yaml` (CloudFormation), `docker-compose.yml`,
`.env.example` (every setting) and `setup.sh`; `check.py` then tests each part. The owner's steps
are in `docs/STORE_INTELLIGENCE_ACTIVATION_RUNBOOK.md`. For separate servers `infra/` has the
storage alone.

Run ingestion behind TLS using `Caddyfile` and the Dockerfile command, or:

```text
python -m uvicorn production:app --factory --host 127.0.0.1 --port 8080 --proxy-headers --forwarded-allow-ips 127.0.0.1 --no-access-log --ws-max-size 180000 --ws-max-queue 2 --limit-concurrency 128
```

Caddy must be in the same network namespace for the supplied loopback binding.
For separated containers, explicitly bind the private container interface and
trust only the proxy IP/CIDR; firewall 8080 from clients. Do not use `*` trusted
forwarders. TLS certificates/public DNS/load-balancing are deployment work,
not provisioned by the storage Terraform. No request/response body capture in
APM, proxy, traces or exception logs. Disable credential/header logging.

Run one bounded worker with `python production.py`. Scale by a measured number
of worker processes; PostgreSQL owns leases and only one job per session at a
time. A live chunk has a 100-second deadline, below the 120-second job lease. A finished
chat gets its own length plus six minutes, at least 20 (`worker.final_deadline`), and
`lease.py` keeps the lease meanwhile. DB retry/backoff and five
attempt dead-letter limits are authoritative. The worker calls internal `reconcile`
at startup and every minute between bounded jobs to recover expired leases and
stale sessions through the same secret boundary, and once a minute erases the audio of deleted chats
(`purge_claim` / `purge_done`; needs `s3:DeleteObject`). An independent minute scheduler
is still recommended when all workers are unavailable. Monitor queue pending age, pending/leased/dead
counts, upload failures, worker lease expiries and process readiness. Never log
audio, whole transcript, signed URLs, request bodies or credentials.

`/healthz` reports process liveness only. `/readyz` checks private object access,
canonical boundary, lease/inflight capacity and queue pending/dead counts; 503
requires attention. It does **not** prove a model is running or microphone
capture is occurring. Processing is unavailable without configured healthy
workers; do not activate the pilot before measuring worker health/capacity.
No stale ping is presented as "online" and no battery claim is made here.
Device health records `recent_upload`, `paused`, `stale`, `unknown` or
`needs_attention`; an upload receipt never proves the microphone is capturing.

## Private storage and retention

`infra/` defines a private bucket, blocked public ACL/policies, enforced TLS,
SSE-KMS and key policy conditions, exact recordings-prefix IAM and configurable
1..90-day lifecycle (pilot default seven days). Run Terraform fmt/validate/plan
with the owner before applying; this work does not apply infrastructure. Use
remote encrypted Terraform state and pin the reviewed provider lock on plan.
Existing business buckets should be imported/reviewed, never replaced blindly.

Objects are immutable conditional puts at
`recordings/{tenant}/{branch}/{employee}/{device}/{session}/{sequence}-{sha256}.pcm`.
S3 stores an actual SHA256 checksum and exact PCM format metadata. Canonical
metadata is in Supabase. Configure Supabase retention to match bucket lifecycle;
object expiration is asynchronous, so do not promise deletion at an exact time.
Only workers mint two-minute signed reads for exact canonical object keys. Keep
bucket versioning off unless noncurrent-version expiration is also reviewed.

## Evidence playback (migration 0381)

A reviewer (manager authority, `recording.review`, same branch) asks
`recorder-session` for `{action:'playback',session_id,start_ms,end_ms}`. SQL
`recording_playback_ticket` checks the recording is Ready / Needs attention and
inside retention, limits the window to 60 s (snapped to 2-second chunks) and 60
listens per 10 minutes, writes an `recording_audio_played` audit row and returns
a single-use 60-second ticket plus `upload_url`. The browser posts `{ticket}` to
`POST /v1/playback` on this service. Ingestion redeems it through
`recorder-ingest` action `playback_redeem` (`recording_playback_ingest`, service
role only), re-derives every object key from the returned session scope (a
mismatch is refused), reads each object with a bounded S3 `GetObject`, verifies
size and SHA-256, and returns `audio/wav` (`Cache-Control: no-store`). Partial or
missing chunks are padded with silence so the clip timeline matches transcript
times. The browser never receives an object key or signed URL. The service
needs the existing `s3:GetObject` + `kms:Decrypt` permissions on the ingestion
role (already in `infra/storage.tf`) and the web origin in `RECORDER_ORIGINS`.
Per-IP limit: 60 playback requests per minute per process.

## Optional GPU protocol, incremental events and alerts

The processor implementation is `services/recorder-processor` (Sarvam, or on a GPU
faster-whisper or IndicConformer with pyannote speakers; `bench.py` for store-audio benchmarks).
When Sarvam refuses, it answers 503 with a `speech_*` code, which becomes the job's reason. It also
returns `provider`, `model` and `diarization_provider`, which `PrivateGPU` passes
through to the transcript revision.

The GPU endpoint is a new verified **private** adapter, not legacy public Flask.
It must require the dedicated worker bearer on every call, use HTTPS, remain
reachable only from the worker network, disable body logging, restrict outbound
object reads to approved private S3 signed URLs, and never accept user names as
identity. Its request is `{job_id,session_id,kind,format,chunks}` where each chunk
includes sequence/hash/byte_count and a two-minute signed URL. Response:
`{segments:[{sequence,text,started_ms,ended_ms,critical_signal?}]}`. Every requested canonical
sequence must have a result (empty text is allowed for silence). Final jobs must
return every canonical chunk, reconciling earlier text by its sequence, and are never
silently truncated. The worker stores the text in batches of 200 (`event_batch`) and,
without live text, puts the chunk-by-chunk jobs aside (`claim_final`).

Worker supplies at most the preceding canonical chunk as provisional model
context. The adapter must trim overlap text and align returned sequences to
original audio. Stable UUIDv5 segment IDs derived from session+sequence and
revision 1 provisional / revision 2 final make job retries idempotent. Final
replaces provisional, never appends duplicate segment IDs. Text is written only
through authenticated canonical event RPCs; the screen reads its scoped snapshot
at a throttled cadence. This service does not expose an anonymous transcript feed.

Manager coaching remains optional and disabled by server configuration. The
canonical alert action validates final evidence, opt-in, deduplication and a
60-second per-session limit; manager+coach permission filters consumers. This
worker emits alerts only when `RECORDER_COACHING_ENABLED=true`, the tenant opts in,
and the complete final result has persisted. The optional provider `critical_signal`
must contain `code` (`critical_compliance` or `critical_customer_safety`), numeric
`confidence` between 0.99 and 1, `unambiguous:true`, and `evidence_text` exactly equal
to the full trimmed segment text (at least 20 characters). Missing, uncertain,
ungrounded, provisional or incomplete results produce no alert. SQL independently
requires the active final-job lease and final canonical segment. No business score
or sale outcome is inferred. Validate the private provider's evidence behavior
with the owner before enabling either coaching switch.

## Live text and alerts (migration 0683)

`live.py` (container `live`) follows conversations while they are recorded. After a piece is stored and acknowledged, the
upload server hands it over inside the machine (`adapters.LiveLine`, `POST http://live:8090/v1/live`, the processor token); the phone
never waits for that, and a piece that cannot be handed over only makes the live text incomplete.

| File | Does |
|---|---|
| `hearing.py` | Speech to text: `SonioxEar` (one WebSocket for a conversation, voices told apart, sent again after a break, closed in a long silence) or `SarvamEar` (a clip for every sentence) |
| `watch.py` | One question to the model for new lines: English, names, and at most one alert. Turns live lines into a finished transcript (`live_segments`) |
| `live.py` | One `Conversation` for each recording, and the door |

Actions of `recorder-ingest`, all routed to `recording_live_ingest`: `live_start` (is it on; which alerts; approved SOP clauses), `live_lines` (new and changed lines, and what they
cost), `live_alert` (`kind`, line `n`, `advice`), `live_end` (`complete`, `last_sequence`, `error_reason`). With "The live text" in JewelOS, `claim_final` carries `job.live` when the live text is complete, and
the worker neither calls the speech service nor the reading step. It waits up to two minutes for the last words.

`RECORDER_LIVE_ENGINE` (`both`, `soniox`, `sarvam`, `off`) and the `RECORDER_WATCHER_*` settings are in `deploy/.env.example`.

## Finalized transcript revisions (migration 0379)

With `RECORDER_FINALIZE_TRANSCRIPTS=true` the final job also calls
`transcript_finalize`, creating an immutable machine revision
(`recording_transcript_revisions/segments`). Leave it unset until migration 0379
and the matching `recorder-ingest` are deployed; otherwise final jobs would fail.

Processors may return `{segments, provider, model, diarization_provider}`
instead of a bare list (`contracts/processor_response.schema.json`). A chunk
segment may carry `utterances` with `offset_ms`/`end_offset_ms` relative to the
chunk where the utterance starts, original-language `text`, readable
`display_text` (Roman-script Hinglish or English, no academic
transliteration), optional `translation_en`, `language`, STT `confidence`,
`speaker_role` + `speaker_confidence`, and `includes_context` when the text may
repeat the previous chunk tail (the worker then removes the repeated words).
Chunk-level `text` is still required for the live display. An utterance that
runs into later chunks stays anchored to its first chunk; the later chunks
return empty text.

Speakers are `employee`/`customer` only at diarization confidence ≥ 0.85;
otherwise `unknown`. The worker never picks the employee by speaking time.
Benchmark diarization on store audio before trusting any labels; managers can
correct speakers through a correction revision.

## Analysis worker (Store Intelligence)

A separate process: `python production.py analysis`. It claims
`recording_analysis_jobs`, sends one redacted prompt (`prompts.py`,
`PROMPT_VERSION`) to a private analyzer, validates the JSON
(`contracts/analysis_model_response.schema.json`, evidence quotes, rubric keys,
SOP clause IDs, HIGH-finding speaker rule), and submits. A small fault is
settled from the transcript alone (`salvage.py`): a quote is pointed to its
segment, a part nothing supports is left out, a long text is cut; nothing is
added. When a rating or a signal has no quote, the model is asked again, at most
twice, with its own answer at hand; what is still unsupported then counts as
"insufficient evidence". The database computes the score and status. Fewer than 25
words or 2 spoken segments never reaches a model.

| Variable | Meaning |
|---|---|
| `RECORDER_EDGE_URL`, `RECORDER_BACKEND_SECRET` | Same boundary as the recorder worker. |
| `RECORDER_ANALYZER_KIND=bedrock` | Any model of Amazon Bedrock, through its Converse API and the server's role (`bedrock:InvokeModel`; no key). `_REGION`, `_MODEL` (an id or an inference profile, such as `openai.gpt-oss-120b-1:0` in Mumbai or `in.anthropic.claude-haiku-4-5-20251001-v1:0`, which stays in India; AWS opens the newest Claude models account by account) and, for Claude, optional `_EFFORT` (`low`, `medium`, `high`). A refusal or a cut answer counts as unavailable. |
| `RECORDER_ANALYZER_KIND=ollama` | An open model served by Ollama on the same private network: `_URL`, `_HOSTS`, `_MODEL` (such as `qwen3:8b`), `_CONTEXT` (tokens, default 32768) and `_THINK` (`false` turns a thinking model's reasoning off). |
| `RECORDER_ANALYZER_KIND=gateway` (default) | A private HTTPS gateway of your own: `_URL`, `_TOKEN`, `_HOSTS`, `_PROVIDER`, `_MODEL`. Request `{system,user,response_format:'json',temperature:0}`, response `{content}`. |
| `RECORDER_ANALYZER_FALLBACK_*` | Optional second analyzer, same variables. Its use is stored (`fallback_used`, `fallback_reason`) and forces manager review. |
| `RECORDER_ANALYSIS_TIMEOUT_SECONDS` | Longest time for one review (default 900). |
| `RECORDER_ANALYSIS_JOB_VERSIONS` | Comma list the worker accepts (default `mk-sales-v1`). Unknown versions dead-letter instead of running with the current prompt. |

Errors are fixed codes; nothing logs transcript, quote, prompt or model text.
The analyzer must not retain prompts (configure zero retention with any vendor).

Evaluation: `python -m evaluation.run_eval analysis --repeats 3 --out report.json`
(same analyzer variables) reports score spread across repeats and noisy variants,
agreement with human labels, signal precision/recall and failure examples.
`python -m evaluation.run_eval wer --pairs pairs.jsonl` reports STT WER/CER by
language and noise. Bundled fixtures are synthetic Hindi/Hinglish and English;
real store audio, Marathi and Gujarati sets are owner-provided, kept outside Git,
and must be measured before being called production quality.

## Pilot measurement and device gates

No p50/p95 number is claimed by this implementation. Measure on the actual
pilot deployment and devices. Use synthetic consented scripts and record only
segment UUID, sequence, monotonic capture-end, durable ACK and provisional/final
arrival timestamps (no text/audio/tokens in metrics). With client clock only,
`provisional_arrival - audio_chunk_end` includes capture batching, upload, queue,
model and authenticated event polling. Report p50/p95, sample count, failures,
max queue depth, polling interval, phone/network class, model version, cold/warm
start and concurrency. Measure at least 100 chunks each for 1/3/5 simultaneous
sessions, warm/cold model and induced 5/30/120-second disconnects. Report failed
or missing provisional segments separately; do not omit them to improve percentiles.
Acceptance lag thresholds require owner agreement after these measurements.

Use the existing Android shell's device matrix: deliberate start while visible,
mic/notification denial, screen lock, Home, phone call, battery saver, network
loss/resume, app process kill/relaunch, notification Stop, repeated ticket renewal,
64-MiB queue full, pause partial flush and final stop. Compare manifest checksums
and canonical sequence count before/after recovery. Restart ingestion and worker
between ACK/object/receipt boundaries. Confirm the same durable session survives
and no duplicate audio/text appears. Browser closure cannot guarantee continued
capture; test browser unsupported/permission/network states independently.

Release only after Supabase authorization tests, staged AWS/IAM/TLS processing,
web tests and physical Android proof. Native release uses only the documented
`scripts/release-mobile.ps1` after all gates. Nothing here deploys or publishes.
