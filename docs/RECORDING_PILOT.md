# Store Intelligence recording rules

Store Intelligence recording extends the JewelOS web app and its one Android WebView. The
pilot is disabled until an owner configures the server allowlists and verified
ingestion/worker. No new login, customer database or native navigation is added.

## Authorization and activation

Apply the forward recording migration only through
`PRODUCTION_SWITCH_PLAYBOOK.md`, after checking current `origin/main`, the exact
JewelOS ledger and linked dry-run. Deploy only `recorder-session` and
`recorder-ingest`.

`module.sales_recording` opens the section. `recording.capture` is an explicit
grant, with no role default; capture also requires active employment, the actor's
current tenant/branch, versioned recording consent and the pilot allowlist.
`recording.review` and `recording.coach` additionally require manager authority
and the same branch. Use the existing permission editor; hiding a page grants
no authorization. Kiara receives app-help text only, no transcript/audio tool.

`recorder_configure(p_enabled,p_employee_ids,p_branch_ids,p_retention_days,
p_coaching_enabled)` is an audited owner RPC protected by
`developer_mode.manage`. Keep it disabled while provisioning. Set selected
active employees and branches only after staged authorization, storage,
processing and retention checks. Disabling new capture does not erase history.

Edge server configuration:

- `RECORDER_UPLOAD_URL`: exact HTTPS ingestion origin, without path/query.
- `RECORDER_STREAM_URL`: exact WSS ingestion origin, without path/query.
- `RECORDER_ALLOWED_ORIGINS`: exact comma-separated HTTPS web origins.
- `RECORDER_INGEST_SECRET`: backend-only shared boundary secret, same value as
  ingestion's `RECORDER_BACKEND_SECRET`; configure through secret management.

The step-by-step AWS build, exact secret names and where each one lives, the device
matrix and the activation order are in `docs/STORE_INTELLIGENCE_ACTIVATION_RUNBOOK.md`.
See `services/recorder/README.md` for AWS instance-role/S3/KMS/TLS/queue limits,
worker deployment, the speech service and alert signal contract. With the default speech engine the audio of a
finished conversation goes to Sarvam AI (India) for its text; with a GPU engine it stays on the server. The consent
text and the staff notice must name whichever is used. AWS
never receives a Supabase service-role key. The Edge worker exposes only narrow
recorder RPC actions; credentials are never browser configuration or URL fields.
Start the real configured processor/worker before enabling capture. Ingestion
readiness alone does not prove that speech to text works, its latency or its correctness.

## Capture and recovery

Normal chunks are two seconds of mono PCM16 little endian at 16 kHz. Every chunk
has an immutable session/device/employee/branch/tenant scope, sequence and SHA-256.
Canonical audio does not overlap; the processor alone adds model context.
The server ACK follows private object persistence and the canonical receipt.
Clients remove local bytes only after validating that ACK. Lost ACKs replay the
same bytes/sequence; conflicting hashes and gaps fail closed.

The recorder, the bar on top of every page and the phone's notification say the same three things: whether the microphone
is on, how much is saved, and what to do next (`recording/status.ts`, `RecorderService.kt`). "Recording" is shown only after
the microphone is on.

Pause flushes a partial chunk, stops microphone capture and leaves the same
conversation open. Resume is deliberate and retains its durable session ID.
Stop ends capture, flushes the tail and enters **Saving**. A contiguous,
idempotent end-of-stream commit moves it to **Processing**. A final job reconciles
stable segment IDs to **Ready**; exhausted retries or interrupted capture becomes
**Needs attention**. A lost commit ACK can be recovered with another narrowly
scoped ticket even after canonical processing finishes. New audio for a sealed
session remains forbidden.

There is one open session per registered device. Pilot devices are bound to
their employee/tenant/branch; moving a recorder to another employee/branch needs
an explicit reviewed registration decision. An unknown start response keeps its
request UUID in browser storage so a retry returns the same conversation.
Known open sessions on this device are reused. Recording needs no customer.
Linking to a client is not built: the old walk-in link went with the old CRM (0443).

The browser uses AudioWorklet and an AES-GCM IndexedDB queue with a non-extractable
key. The native service uses private Android Keystore AES-GCM files and an atomic
manifest. Both have a 64 MiB unacknowledged queue bound and four-hour pilot limit;
capture pauses before capacity exhaustion. Unacknowledged audio is not evicted.
After a crash, open the same account/device, inspect the interruption, and
deliberately Resume or Stop. Credentials are memory-only, so native recovery may
need JewelOS open to renew a ticket. A message tone or a video does not stop a native recording; something that takes
the microphone itself (a call) does, and the phone says so aloud. A command the phone refuses never stops a recording
that runs. One upload permission lasts the longest recording
(0650), so a locked phone keeps uploading; the database checks the person again every minute of audio. Do not clear browser/app data or uninstall
before queued audio is saved. An abrupt process/device failure can interrupt the
current unflushed hardware buffer; recovery must remain marked interrupted.

**Continue is one command** (app 1.0.33). The page sends the upload permission with it, and the phone opens the microphone without waiting for
that permission: what is recorded is kept encrypted and sent later, and the server checks the person before it takes any of it. Up to 1.0.32 the
two were separate commands; while the phone was using the permission, Continue was refused. For those apps the page tries once more by itself. After a quick
Pause the phone waits up to five seconds for the microphone to close. `src/features/webShell/nativeTests/jvm/run.sh` runs the real service through 200
rounds with a slow and failing connection (before: 147 false errors; now none, and no audio lost). That is a computer, not a phone.
Every reason has its own sentence in `nativeCapture.ts`. `RecorderLog.kt` keeps the last 50 events (a code and a time); the page sends them to
`recorder_report_events`, and Devices shows them (0684).

Web capture depends on browser background support and does not continue after
closing a tab. Native capture starts only after a deliberate action with the
activity visible and permission granted, then uses a persistent foreground
notification with Stop. Native code compiles separately from web code; a web
deploy cannot install a new foreground service into an older APK.

Device health means recent upload or a reported recorder state. A stale ping is
labelled stale, not proof that the microphone is active or the phone is online.
The battery level is reported by the page while it is open, when the browser gives it. Health/error logs contain fixed codes and bounded
metadata, never audio, complete transcripts, tickets or provider credentials.

## Transcript, coaching and retention

**Live text and alerts** (owner request 2027-01-01, migration 0683) are separate from everything below. Managers and
Directors with `recording.coach` and `recording.review` follow a chat of their stores while it is recorded, and are told
when a sale needs somebody now. These alerts come from live text, so they may be wrong: they ask a person to go and look,
never enter a score or a review, and are erased with the chat. `recording_live_ingest` limits them (one of a kind in ten
minutes, one in ten seconds, eight in an hour) and masks numbers. Since 0686 plain words of trouble ("too expensive", "I will come tomorrow") make an alert
at once, before the language model has read them (`watch.py`, `quick`); it then confirms, words the advice for this customer, or takes the alert back.
All alerts of one chat are one group (`recording_live_group`); **Step in** answers all of them for everybody (`recording_live_step_in`). How long each step took is in
Settings > Live, from the time the words reached the server; under five alerts it says "Too few". Live text becomes the finished transcript only when the
owner chose that and every second was heard. The salesperson does not see it; staff and customers must have been told.

**Who is speaking** (0684, `people.py`). Beside `speaker` a line may have a `person`: customers 1, 2, 3 in the order they first speak; for the shop 1 is the
salesperson, 2 a colleague. A voice becomes a person after four seconds of talk in two lines, so noise is nobody. After a break the speech service
counts its voices again: one client before and one after stay Customer 1, otherwise the number is left empty. Nothing of a voice is kept. Numbers need
voices, so Sarvam's live clips give none: lines then say Customer or the salesperson's name, from the words. A customer's name is a suggestion with its line
until somebody presses Yes (`recording_people`; the reviewer or the recorded person). **Decides** comes from a line that shows who settles the purchase, never from who
somebody is; "somebody who is not there" works without voices too. Only chats that were followed live have names and Decides. All of it is erased with the chat.
Developer Mode: **Customer names and who decides**.

Stable segment IDs and
monotonic revisions prevent duplication; final text supersedes provisional text.
Optional coaching after a chat requires both tenant and worker opt-in, complete final context,
supported critical codes, at least 99% provider confidence and exact canonical
evidence. Ambiguous/provisional/ungrounded output produces no such alert. The server
deduplicates and rate-limits alerts; only authorized managers receive them.

Audio is private S3 SSE-KMS data, with exact scoped object keys and short signed
worker reads. No public playback endpoint is added. Configure matching bucket
lifecycle and canonical retention (default seven days, configurable 1–90).
Lifecycle expiration is asynchronous. Worker reconciliation expires transcript/
alert content, releases expired interrupted device slots and recovers expired
job leases. Job retries back off and dead-letter after five attempts.

## Store Intelligence analysis and MK Sales Score (migration 0379)

Design: `docs/superpowers/specs/2026-11-05-store-intelligence-processing-design.md`.
Dark until **Turn reviews on** in **Settings > Processing** (Developer Mode
authority; `recording_configure_analysis`) and the analysis worker runs. On the
conversation screen a Ready recording shows the score, evidence, review actions
and transcript corrections; migration 0380 adds the read-only settings call.
Evidence plays the moment for managers (0381).

- Final transcripts become immutable revisions with speaker, offsets, language,
  display/translation text and STT confidence. Manager corrections
  (`recording_correct_transcript`) create new revisions; the original stays.
- Each line keeps which voice was heard (0681). `recording_name_voices` names whole voices as a new revision and asks for
  a new review. Names come from what is said, from sentences only one side says and from loudness (`readable.py`).
- `recording_ai_usage` holds seconds, tokens and rupees for each paid step of a chat, no words; it stays when the chat is
  deleted. `recording_ai_costs` shows one chat or the month to people with `recording.analytics_all_branches`.
- Each analysis pins transcript revision, rubric version, SOP version,
  `job_version`, model and prompt version. The server computes the 0–100 score
  over assessed dimensions only; too little evidence gives no score, doubtful
  audio, unknown speakers, a fallback model or a HIGH SOP finding give
  **needs review**.
- Managers with `recording.review` in the branch approve, flag, comment or edit
  (`recording_review_analysis`); edits are separate rows with a reviewed total,
  never a rewrite. The recorded employee sees only approved or edited analyses.
- `recording_request_rescore` and `recording_request_reprocess` are explicit and
  audited; earlier analyses stay. `recording.manage_rubric` (Super Admin, Admin)
  creates rubric and SOP versions; an SOP needs a second approver unless the
  Super Admin approves.
- Retention removes transcript revisions, analyses and reviews with the
  recording. Rubric and SOP versions are kept.
- AI output is a recommendation. Nothing marks a purchase or changes other reports. Ask Kiara has no access to transcripts or scores.

Evidence playback (0381): managers who can review hear the moment behind an
evidence button or **Play** beside a transcript line. Each listen is a single-use
grant written to the audit log (`recording_audio_played`); the recorded employee
cannot pull audio, and nothing plays after retention. It needs 0381, both
`recorder-session` and `recorder-ingest` redeployed, and the recorder service
image that has `POST /v1/playback`.

`recording.delete` erases a chat: text, review and notes at once, the audio by the worker within
minutes; the outcome a person set and an audit row with the reason stay. `recording.download_audio`
saves the audio through the same audited one-minute windows. Both default to Super Admin (0650).

Enable order: apply 0379, deploy `recorder-ingest`, set
`RECORDER_FINALIZE_TRANSCRIPTS=true` on the recorder worker, load and approve an
SOP version, start the analysis worker, run the evaluation report with the chosen
analyzer, then enable analysis for the pilot tenant.

## Store Intelligence workspace (migrations 0383 and 0650)

Menu entry **Store Intelligence** (page id `sales_recording`, path `/sales-recording`). Tabs: Overview, Live,
Chats, Follow-ups, Team, SOP, Reports, Devices and Settings, each with a job of its own (0688); salespeople have My performance, My chats and My follow-ups; a chat opens at
`/sales-recording/conversations/<id>`, the recorder at `/sales-recording/record`. The functions behind them
(`recording_today`, `recording_chats_page`, `recording_conversation_card`, `recording_action_items`,
`recording_devices_overview`, `recording_analytics`, `recording_workspace_settings`) reuse
`recorder_can_read` and the 0379 rule that employees see only approved or edited reviews.

- Outcome: Converted, Follow up or Lost. AI suggests, a person decides (`recording_set_outcome`, append-only
  `recording_outcomes`). It is what was said, not a bill.
- Follow-ups: `recording_create_action_task` turns a suggestion into one task or FMS run (unique per review and
  action, so a second tap returns the same work); `recording_mark_action` ticks it off without a task.
- Useful / Not useful on a coaching note (`recording_rate_note`) is kept to judge the prompt and the rubric later.
- Device status is from heartbeats; location is not collected. A manager can name a phone.
- The review (output v2) adds a title, one tip, why the customer came, likes, questions and star-rated steps. It
  never states age, gender or another personal trait, and a quote that is not in the transcript is dropped.

## Validation and release gates

Focused commands, from the repository root:

```powershell
pnpm.cmd --filter @jewelos/core exec vitest run src/recording.test.ts src/permissions/catalog.migration.test.ts
pnpm.cmd --filter web exec vitest run src/features/recording src/features/storeIntelligence
deno test supabase/functions/_shared/recorder/boundary.test.ts
```

Run `python -m pytest -q` from `services/recorder` in an isolated environment
installed from its lockfile. The optional real-Postgres test requires the
dedicated synthetic Docker database described in that test; it refuses a
different container and creates/drops only randomized isolated test databases.
It exercises real HTTP/WebSocket transport against canonical recorder RPCs,
partial PCM, replay after ACK loss, end commit, leased jobs and final replacement.
This is separate from deployed Edge JWT, IAM/KMS and real GPU evidence.

Run the recording pgTAP file on a dedicated local database with current schema,
then full repository tests, typecheck, build and whitespace checks. Complete
desktop and phone-width browser QA with unsupported/denied, consent, red state,
meter, pause/resume, network/reconnect, history selection during capture and Stop.
Synthetic mocked browser APIs prove rendered/client behaviour, not hosted auth.

Physical interruption steps are maintained in `apps/mobile/README.md`: visible
start, permission denial, Home, screen lock, calls, battery saver, lost internet,
lease expiry, kill/relaunch, notification Stop, partial flush and queue full.
Without a connected phone these are unverified; compilation is not device proof.
Native updates use only `scripts/release-mobile.ps1` after its documented gates.
Never hand-build or publish a replacement public APK to bypass them.

Pilot p50/p95 lag is unmeasured until the real deployment runs. Follow the
measurement matrix in the ingestion README (1/3/5 sessions, warm/cold workers,
disconnects, at least 100 chunks per case); record missing events and failures
alongside percentiles. Do not promise zero latency or invent pilot numbers.

Owner staging checklist: consent/permissions and cross-branch denial; same-session
reconnect and ACK replay; final partial/notification Stop; provisional-to-final
replacement; dead-letter/readiness/retention alarms; optional walk-in and coaching
authorization; mobile layout and native interruption matrix. Merge, hosted
migration/function/web deployment and signed APK publication are distinct gates.

**Which stores** (0688). `recording_branch_ids(person)` is the only answer: the stores chosen in Users, else the own store, the stores of a Director's grants, or all. `recording_may_lead` says
who may be a reviewer at all: a leader by role, or somebody chosen in Users. New functions use these two; never `branch_id = a.branch_id`. `recording_live_people` adds who is told of an alert.

## The SOP checklist (0692)

Documents are kept once, in Ask Kiara (`kiara_documents`). `sop-checklist` (Edge Function, runs as the person who pressed the button, no service key) gets their text from
`recording_checklist_start`, asks Claude (`SOP_AI_MODEL`, default `claude-sonnet-5-6`) and hands the proposal to `recording_checklist_made`, which keeps only steps whose sentence is in the chosen
version (`recording_in_document`: letters and digits compared). No chat and no customer data goes there. A stopped function shows as failed after 8 minutes.
The draft (`recording_checklist_drafts`, one open per company) is edited with a revision (`PT409` when stale). `recording_checklist_snapshot` writes one `recording_sop_versions` row (the sentences) and one
`recording_rubric_versions` row (areas as dimensions, steps as checks with `when`, `must`, `source`; `manual` = steps for the manager, never sent to the AI), linked by `sop_version_id` and `sources`.
**Try it** uses the ordinary review on the recorder server with `reason = 'trial'`: the answer goes to `recording_checklist_trials` and nowhere else. Limits: 12 areas, 8 steps each, 60 in all; 20 proposals and 30 tries a day.
