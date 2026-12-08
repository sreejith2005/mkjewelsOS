# Implementation roadmap — Executive Command Center

Status key: **Exists** (already in `main`, reused) · **Done** (this branch) · **Next** (ready to
build, no external dependency) · **Blocked** (needs an owner decision, credential or approval).

Each phase ships as its own PR with its own migration, tests and owner checklist, following
`PRODUCTION_SWITCH_PLAYBOOK.md`. Nothing in a later phase is started until the earlier one is
verified on production.

## Brief requirements mapped

| # | Brief item | Status | Notes |
|---|---|---|---|
| 1 | Executive Home dashboard | Exists + Done | Home header, attention list, work cards, Team today exist; Quick delegation added |
| 2 | Voice-based task delegation | Exists + Done | Existing voice pipeline; per-person mic added |
| 3 | Employee-wise pinned quick access (12–20) | Done | Up to 20, ordered, per leader, audited |
| 4 | Employee task management | Exists | Tasks, Task Control, reassignment, schedules, checklists, forms, remarks, attachments |
| 5 | Task reporting and monitoring | Exists | Dashboard "Employee performance", Reports, Task Control, Supervision |
| 6 | Existing "RJ" scoring | Exists (confirm name) | Task Control pending/delayed scores; unchanged |
| 7 | Google Calendar integration | Blocked | See Phase 8 |
| 8 | Voice meeting scheduling | Blocked | Depends on Phase 8 |
| 9 | Employee performance intelligence | Exists, Next | Dashboard drill-downs exist; Home row → person detail panel is Next |
| 10 | AI management assistant | Exists (read-only), Blocked for writes | Ask Kiara answers from tools; `AGENTS.md` forbids Kiara writes |
| 11 | Smart notifications and reminders | Exists | Outbox, reminders; external channels need providers |
| 12 | Enterprise UI/UX | Partly; Blocked on palette | Gold identity kept; see `UI_UX_AUDIT.md` |
| 13 | Mobile responsive | Exists + Done | New section designed for 390 px and the WebView |
| 14 | Role-based access control | Exists | Permission catalog + RLS; new RPCs use `tasks.voice_assign` |
| 15 | Centralized audit history | Exists | `audit_logs` written by every protected RPC, including 0515 |

## Phases

### Phase 1 — Audit · Done
This folder.

### Phase 2 — Design system · Blocked (owner decision)
- Decide: keep the gold identity (recommended; `AGENTS.md` rule 7) or rebrand to indigo/navy/teal.
- If rebranding: change both themes in `apps/web/src/index.css` and `packages/ui-tokens/src/tokens.json`
  together (`tokens.test.ts` enforces parity), check contrast in light and dark, update the Android
  theme strips, update `AGENTS.md`.
- Either way (Next): radius roles as tokens (U2), spacing steps for repeated values (U3).

### Phase 3 — Home KPIs and Daily Briefing · Next
- Clickable KPI tiles (Total, Assigned today, Completed, Pending, In progress, Overdue, Team
  completion %, Average Work-not-done score, Upcoming deadlines) that open the matching Task
  Control filter. Source: one new aggregate RPC over `performance_work_rows_v1` (the canonical
  cohort), never a client-side count of all tasks.
- Date filter: Today / Yesterday / This week / This month / Custom (reuse the Dashboard rules in `packages/core/src/analytics/dateRange.ts`).
- Daily Briefing card: overdue, awaiting review (`in_review`), blocked, completed yesterday, people
  with overdue work above a configurable threshold — rules shown on screen, no "poor performer"
  labels.
- Bundle: must stay inside the startup budget (Home is lazy; keep new code out of startup).

### Phase 4 — Employee command center · Done (this branch)
Follow-ups (Next): a person detail drawer on Home (current, completed, overdue, score breakdown
with the records behind each number, reusing the Dashboard drill-down RPC) instead of navigating
to Task Control; drag-and-drop reorder.

### Phase 5 — Voice delegation · Done (this branch)
Follow-ups:
- Language (owner decision, config only): `OPENAI_TRANSCRIBE_LANGUAGE` is unset → English. Test
  Hindi/Hinglish/Marathi notes; consider `auto`. Affects every voice user.
- Clarification prompts for ambiguous deadlines already exist (deadline note + gap alert).

### Phase 6 — Task management additions · Next (each needs its own design)
Brief items not in the current model: "Acknowledged" state, extension requests, subtasks
(checklists exist), task dependencies, related client/project/branch fields on tasks. Each changes
`task_status` or task tables used by Home, Notifications, Tasks, FMS and the Android shell, so each
needs a cross-surface inventory (see `AGENTS.md` "Protected cross-surface workflows").

### Phase 7 — Performance · Exists
Scores stay as specified in `docs/superpowers/specs/2026-09-18-task-performance-score-design.md`.
Any change is proposed separately with the current formula documented beside it.

### Phase 8 — Google Calendar · Blocked
Prerequisites from the owner:
1. Google Cloud project with the Calendar API enabled; OAuth consent screen (internal if the
   company uses Google Workspace, otherwise external + verification for sensitive scopes).
2. OAuth web client; redirect URI on the production domain (e.g.
   `https://<prod-domain>/oauth/google/callback` served by an Edge Function).
3. Supabase secrets: `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, and an encryption key
   (or Vault) for refresh tokens.
4. Decision: one director calendar, or per-user connections.

Design (to build once unblocked):
- Tables: `calendar_connections` (user, google subject, encrypted refresh token, scopes, status),
  `calendar_events` (UTC times, `google_event_id`, `etag`, sync status, linked `task_id`),
  `calendar_sync_state` (per calendar `syncToken`, last success, error). No client grants; RPCs only.
- Edge Functions: `google-oauth-start` (state bound to user, PKCE), `google-oauth-callback`,
  `calendar-sync` (incremental `events.list` with `syncToken`, 410 → full resync), `calendar-write`
  (insert/patch/delete with idempotency key in `extendedProperties.private`), Google push
  notifications (`events.watch`) with channel renewal.
- Loop prevention: ignore inbound changes whose `extendedProperties.private.jewelosRevision`
  matches the last outbound write; never mark synced before Google returns 200.
- Timezone: store UTC, display `Asia/Kolkata` by default.
- Voice scheduling: extend `interpret-task-voice` (or a sibling function) with a meeting intent;
  preview → confirm → `calendar-write`.

### Phase 9 — AI management assistant · Partly blocked
- Read questions ("Who has overdue tasks?") → Next: Kiara read tools over existing RPCs, called as
  the asker, with allowed/denied eval cases (`AGENTS.md` "Keeping Ask Kiara current").
- Actions ("Assign this follow-up to Neha", "Schedule a meeting") → Blocked: `AGENTS.md` says Kiara
  never writes. Changing that is an owner decision; the safe pattern would be Kiara producing a
  draft that opens the existing composer for confirmation.

### Phase 10 — Security and performance · Next
S1 (constant-time cron secret), D4 (definer search_path), Vercel security headers (tested in the
WebView), D3 (fix stale pgTAP tests) then a CI database job.

### Phase 11 — Testing · Ongoing
Each phase: core/data/web tests, typecheck, build, bundle budgets, pgTAP for new SQL, owner
production checklist.

### Phase 12 — Deployment · Per phase
`PRODUCTION_SWITCH_PLAYBOOK.md`: migration dry-run against the linked production ref, owner
approval, `db push`, merge → Vercel production deploy, smoke test.
