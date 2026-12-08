# Security audit (verified 2026-12-08)

Scope: source on `main` at `c02bb13`, migrations applied to a local Postgres 16 harness, and the
changes on `feat/executive-task-command-center`. No hosted project, secret store or Vercel
setting was accessed; anything that depends on them is listed as "not verified".

## What is in good shape (verified)

| Check | Result |
|---|---|
| Client bundle configuration | Only `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` are read (`import.meta.env`). No other env value reaches the browser. |
| Committed credentials | `git grep` for JWT-shaped strings, `sk-` keys and inline service-role values: none outside the lockfile. `.env.example` holds placeholders only. |
| Row level security | Enabled on all 203 tables in `public` and `customer`. |
| SECURITY DEFINER exposure | 0 definer functions in `public` executable by `anon`. Writes go through audited RPCs that resolve the actor with `current_profile()`. |
| Edge Functions without platform JWT | Each one documents and verifies its own secret before parsing input (`config.toml` comments match the code reviewed): cron secrets for schedulers, a salted rate-limit key for `username-password-login`. |
| Voice | `interpret-task-voice` verifies the caller's JWT, then asks `has_permission('tasks.voice_assign')` *as the caller*; it returns a draft only and never writes a task. Audio is not stored. |
| Permissions | One resolver (`permission_effective_for`), mirrored in core with a parity test. |

## Findings

### S1. Scheduler secret compared with `!==` (low)
- **Current:** `supabase/functions/generate-recurring-tasks/index.ts` compares `x-cron-secret` with
  `!==`. Other workers (e.g. `kiara-insights`, `recorder-ingest`) document constant-time checks.
- **Problem / impact:** a theoretical timing side channel on a high-entropy secret; practical risk
  is low, but the pattern is inconsistent.
- **Recommendation:** use the same constant-time comparison helper as the other workers.
- **Files:** that function. **DB impact:** none. **Testing:** its worker test with a wrong secret.

### S2. `notify_fms_stage_assignment()` definer without `search_path` (low)
See `DATABASE_AUDIT.md` D4. Not callable by clients and not attached to a trigger.

### S3. Production demo-data guard cannot run (informational)
See `DATABASE_AUDIT.md` D2.

### S4. Not verified here (need the owner or hosted access)
- Supabase Auth settings (password policy, session lifetime, leaked-password protection).
- Storage bucket policies as configured in the hosted project (migrations define them; hosted drift
  not checked).
- Vercel: no security headers are set in `vercel.json` (no `Content-Security-Policy`,
  `X-Frame-Options`/`frame-ancestors`, `Referrer-Policy`, `Permissions-Policy`). Adding them is
  recommended but must be tested against the Android WebView, Supabase, and the microphone
  (`Permissions-Policy: microphone=(self)`), so it is not changed in this branch.
- Secrets present in the hosted project (`OPENAI_API_KEY`, cron secrets, `USERNAME_LOGIN_RATE_LIMIT_SECRET`).

## This branch

| Concern | How it is handled |
|---|---|
| Who can pin and see pinned people | `home_quick_delegation_actor()`: Tasks section open, active profile, `has_permission('tasks.voice_assign')`. Staff without it get 42501 (tested). |
| Pinning someone you could not assign to | Every id passes `assert_task_assignment_targets` (active, same company); inactive and cross-tenant ids are refused (tested). |
| Reading another leader's list | No table grants; the RPC filters by `current_profile()` (tested: Admin sees an empty list while the Manager has three). |
| Counts for people outside scope | `in_progress_scope` mirrors `get_employee_task_progress`; the UI shows "—", and the counts RPC still enforces its own branch rule. |
| Tampering / bulk abuse | ≤20 ids, no nulls or duplicates, per-owner advisory lock, audit row per change. |
| Task creation | Unchanged: the composer still saves through `create_delegation_task_with_audit`; a preset person not in the author's selectable people is ignored (tested). |
| Microphone | Requested only on a mic tap. The chosen microphone id is kept in `localStorage` on that device (not sensitive); storage failures are ignored. |
| Kiara | No new read tool; nothing in this branch is exposed to Kiara. |

## Google Calendar (not built — security prerequisites)
OAuth client secret and refresh tokens must live only server-side (Supabase secrets + encrypted
columns, e.g. Vault), with minimum scope `https://www.googleapis.com/auth/calendar.events` (or
`calendar.events.owned`), a `state` parameter bound to the user, and redirect URIs registered for
the production domain. See `IMPLEMENTATION_ROADMAP.md`, Phase 8.
