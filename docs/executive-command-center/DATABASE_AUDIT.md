# Database audit (verified 2026-12-08)

## How this was verified

Docker images (Supabase CLI stack) could not be pulled in the build environment, so a local
PostgreSQL 16.15 harness was built instead: a shim for the Supabase platform objects the
migrations reference (`auth.users`, `auth.uid()`, `storage.*`, `cron.*`, `net.http_post`,
`vault.*`, `realtime.*`, roles `anon/authenticated/service_role`), then all migrations applied in
order, each in one transaction, and every pgTAP file run.

- All 456 migrations on `main` apply cleanly; with this branch, 457.
- pgTAP on `main`: 285 of 325 files pass. With this branch: 286 of 326 pass, and **the failing set
  is identical** (38 files) — no regression. The new `0515_home_quick_delegation.test.sql` passes
  26/26.
- This is **not** the production engine (Supabase runs Postgres 17 with its own extensions), and
  `supabase db lint` (plpgsql_check) could not run. Treat it as strong local evidence, not proof of
  the hosted behaviour.

## Findings

### D1. Every table has RLS; no SECURITY DEFINER function is callable by `anon` — healthy
- **Current:** 137 `public` + 66 `customer` tables, all with row level security enabled; 0 of 1,048
  `public` functions that are SECURITY DEFINER are executable by `anon`.
- **Recommendation:** keep the pattern (no client grants on new tables, RPC-only writes). The new
  `home_pinned_employees` table follows it.

### D2. Production demo-data retirement manifest is stale (pre-existing)
- **Current:** `production_demo_data_retirement` (0106 and later) refuses to run while any
  `public` table with `tenant_id` is unclassified. On `main`, 40 tables are unclassified
  (`fms_ai_requests`, `org_scope_grants`, `notification_policies`, the `recording_*` and `pc_*`
  tables, …). This branch adds `home_pinned_employees` to that list.
- **Problem:** the function cannot run, and 7 pgTAP files that call it fail on `main`.
- **Business impact:** none today (production demo data was already retired), but the guard no
  longer protects anything.
- **Recommended solution:** an owner decision: either retire the function and its tests, or classify
  every tenant table in one new migration. Not done here because it is a destructive maintenance
  path outside this feature.
- **Files:** `supabase/migrations/0106_production_demo_data_retirement.sql` and its later
  redefinitions; `supabase/tests/0106_*`, `0199_*`, `0207_*`, `0213_*`, `0215_*`, `0217_*`, `0220_*`.
- **Testing:** rerun those pgTAP files after the decision.

### D3. 38 pgTAP files fail locally on `main` (pre-existing; partly harness)
- **Current:** besides D2, failures include fixtures that no longer satisfy newer constraints
  (`null value in column "code" of relation "branches"`, `"auth_user_id"` of `user_profiles`),
  `Section access denied` in customer tests, a test calling a dropped function
  (`customer_list_filters()`), and assertions whose expected counts changed.
- **Problem:** CI runs no database tests, so these drifted unseen. Some may be harness
  differences (Postgres 16, shimmed `cron`); each needs checking with `supabase test db`.
- **Recommendation:** run `supabase.cmd test db` locally (Docker), fix or retire stale tests, then
  add a database job to CI.
- **Testing:** the full list is in the PR description.

### D4. `notify_fms_stage_assignment()` is SECURITY DEFINER without `search_path` (low)
- **Current:** defined in `0058_assignment_notification_triggers.sql`; no trigger uses it any more
  and no client role can execute it.
- **Recommendation:** drop it, or `alter function … set search_path = public`, in a later migration.

### D5. Foreign keys without a leading index (observation)
- **Current:** 271 single-column foreign keys in `public` have no index starting with that column.
  Many are `created_by`/`updated_by` audit columns that are rarely filtered.
- **Recommendation:** do not index blindly; use `pg_stat_statements` on production to find the
  ones that matter (deletes of parent rows and joins on hot paths).

### D6. Migration ledger gaps
- **Current:** `main` has no files for 0505, 0506 and 0510 (taken by parallel branches, per
  AGENTS.md). This branch uses **0515**. Before applying, confirm 0515 is still free in the
  production `supabase_migrations.schema_migrations` ledger and on `origin/main`; renumber if not.

## Schema added by this branch (migration 0515)

| Object | Purpose | Access |
|---|---|---|
| `public.home_pinned_employees` (`tenant_id`, `owner_profile_id`, `pinned_profile_id`, `position` 0–19, unique per owner+person and owner+position, FKs cascade) | A leader's ordered pinned people | RLS on; no grants to `anon`/`authenticated` |
| `home_quick_delegation_actor()` | Shared check: Tasks section open, active profile, `has_permission('tasks.voice_assign')` | Internal only |
| `get_home_pinned_employees()` | The caller's list in order, with name, branch, department, designation, and `in_progress_scope` (same rule as `get_employee_task_progress`) | `authenticated` |
| `save_home_pinned_employees(uuid[])` | Replaces the list: ≤20, no nulls, no duplicates, each a valid task recipient (`assert_task_assignment_targets`); advisory lock per owner; audit row `home_pinned_employees_saved` with old/new lists; unchanged list writes nothing | `authenticated` |

Rollback: the migration only adds objects. To back it out, a new migration drops the two RPCs, the
helper and the table (pins are a personal preference; nothing else references them). No existing
table, function or row is changed.

Reused unchanged: `get_employee_task_progress` (counts and on-time counts),
`list_task_assignment_users` (who can be pinned), `create_delegation_task_with_audit` (task save),
`interpret-task-voice` (transcription and extraction), Task Control score functions.
