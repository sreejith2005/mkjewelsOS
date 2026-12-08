# Existing architecture (verified 2026-12-08)

Verified against `origin/main` at `c02bb13` ("Notifications: reliable task reminders, one
assignment alert, recoverable outbox (0514)"). Every statement below was checked in the source or
by applying all migrations to a local Postgres 16 harness (see `DATABASE_AUDIT.md`, "How this was
verified").

## Stack as found

The brief listed React 18, TypeScript, Vite, Supabase, PostgreSQL, Vercel and Android WebView. All
are correct. In addition:

| Area | Found |
|---|---|
| Repository layout | pnpm 11 monorepo with Turborepo: `apps/web`, `apps/mobile`, `packages/core`, `packages/data`, `packages/api-client`, `packages/ui-tokens`, `supabase/`, `scripts/` |
| Web | React 18.3, Vite (Rolldown build), Tailwind with CSS variables in `apps/web/src/index.css`, lucide icons, `sonner` toasts, Vitest + Testing Library |
| Shared rules | `packages/core` (pure TypeScript): permissions mirror, task/FMS/SLA/recurrence rules, Task Control scores, Kiara app help, generated `database.types.ts` |
| Data access | `packages/data` wraps Supabase RPCs; `packages/api-client` creates the browser client |
| Database | One Supabase project (`jewelos-prod`, ref `yimafxhuwgfhvzczqqdd`); 456 forward-only migrations (`0001`…`0514`, numbers 0505, 0506, 0510 unused on `main`); `public` (137 tables) and `customer` (66 tables) schemas |
| Server code | 23 Supabase Edge Functions (Deno), e.g. `interpret-task-voice`, `ask-kiara`, `process-notification-outbox`, `customer-sheets-sync` |
| Tests | 325 pgTAP files under `supabase/tests`, Vitest in core (1,776 tests), data (217) and web (1,161) |
| CI | `.github/workflows/ci.yml`: core/data/web tests, typecheck, build, bundle budgets, `git diff --check` (no database tests in CI) |
| Hosting | Vercel project `mkjewels-os` (`vercel.json`: Vite, `pnpm --filter web build`, SPA rewrite, immutable asset cache) |
| Android | `apps/mobile`: a native shell showing the deployed web app in one WebView; product work happens only in `apps/web` |

## Product surface (from `App.tsx` and `permission_catalog`)

Sections (page ids in `permission_catalog`): `home`, `dashboard`, `checklist_tasks` (Tasks),
`task_templates` (Task Control), `fms_builder`, `forms_library`, `notifications`, `crm` (Customers),
`users`, `availability`, `reports`, `dropdown_master`, `settings`, `ask_kiara`, `sales_recording`,
`recurring_todo` (retired page, id kept). 74 permission keys; roles are the `user_role` enum
`super_admin, admin, manager, hr, crm, staff, doer, housekeeping`.

## Authorization model

- `permission_effective_for()` in the database is the resolver; `has_permission('<key>')` in SQL,
  `hasPermission(access, key)` in clients; `packages/core/src/permissions` mirrors the catalog and
  `catalog.migration.test.ts` keeps them in parity.
- Every protected write is a SECURITY DEFINER RPC that resolves the actor with `current_profile()`
  and writes `audit_logs` in the same transaction.
- Section switches: `assert_module_enabled('<page>')` / `assert_module_access('<page>')`.

## Systems the brief asked about, and what already exists

| Brief item | Existing system (reused, not duplicated) |
|---|---|
| Home dashboard | `features/home/HomeView.tsx`: greeting header, completion card, "Needs attention now", three work cards, leaders' "Team today" (from `get_home_summary` and `get_employee_task_progress`) |
| Voice task delegation | `useVoiceRecorder` (shared with Ask Kiara) → `interpret-task-voice` Edge Function (OpenAI transcription + structured extraction, server-checks `tasks.voice_assign`) → `TaskComposer` prefilled → `create_delegation_task_with_audit`. Includes deadline resolution (`voiceDeadline.ts`), gap rules (`voiceTaskDraft.ts`), WAV re-encode, dead-mic and too-short checks |
| Pinned employees | `user_preferences.task_pinned_assignee_id` (0495/0499): one pinned person in the Director task picker |
| Task management | Tasks page, Task Control (`/task-templates`), recurring schedules, checklist tasks, forms on tasks, supervision, reassignment, attachments, remarks |
| Task lifecycle | `task_status` enum: `pending, in_progress, in_review, completed, rejected, blocked, overdue` |
| "RJ" performance scoring | **No code, table or document uses the name "RJ".** The scoring that matches the brief's description ("Pending scoring", "Delayed scoring") is the Task Control score pair from `docs/superpowers/specs/2026-09-18-task-performance-score-design.md`: Work not done % = completed ÷ assigned × 100 − 100 and Work not done on time % = on time ÷ completed × 100 − 100, implemented once in `packages/core/src/taskControlView.ts` (`taskPendingScore`, `taskDelayedScore`) over the canonical cohort `performance_work_rows_v1` (0382). This change treats that as the existing scoring and does not alter it. Confirm with the owner that this is what "RJ scoring" refers to. |
| Notifications | Outbox + worker (`process-notification-outbox`), task reminder rules, in-app delivery in SQL; per the worker README, email, WhatsApp, SMS and push stay `blocked_configuration` until an approved provider is configured (see `docs/NOTIFICATIONS.md` for push phases) |
| AI assistant | Ask Kiara (read-only tools, app help, insights, escalations) |
| Google APIs | Only `customer-sheets-sync` (service account, `spreadsheets.readonly`). **No Google Calendar or Google OAuth for users exists.** |
| WhatsApp | A notification channel value (`whatsapp`) since 0011; no provider integration exists, so it is `blocked_configuration` |
