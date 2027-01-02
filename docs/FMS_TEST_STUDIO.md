# FMS Workflow Test Studio

Migration 0691. **Test workflow** in the FMS builder runs a workflow, saved or not, step by step on the builder's own
canvas. It replaced **Simulate**. Nothing live is created or changed.

## How a test runs

The FMS engine is PostgreSQL: about 200 functions that read and write tables. A second engine in TypeScript would drift
from it, so the studio does not have one.

- `fms_test.rebuild_engine()` copies the **current** bodies of those functions into the private schema `fms_test`. It starts
  from `fms_test.engine_roots()` and follows what each body calls.
- In `fms_test` the same table names mean test tables, made with the live tables' columns, defaults, checks and indexes.
- The copies read "now" from `fms_test.clock()` and the acting person from `fms_test.acting_auth_uid()`. So a tester can move
  time and do a step as its employee, while the signed-in identity, RLS and the audit actor stay the tester's.
- Before each new test `fms_test.current_engine()` compares a fingerprint of the live functions and tables with the copy and
  rebuilds it when they differ (1.6 s locally).

| Part | Where |
|---|---|
| Runs, events, scenarios | `fms_test.runs`, `fms_test.events`, `fms_test.scenarios` |
| API | `create_fms_test_run`, `advance_fms_test_run`, `get_fms_test_run`, `list_fms_test_runs`, `list_/save_/delete_fms_test_scenario` |
| Contract, states, coverage, checks | `packages/core/src/fms/testRun.ts` |
| Data access | `packages/data/src/fms/testRuns.ts` |
| Screens | `apps/web/src/features/fms/test/`, `execution` on `FmsGraphCanvas`, `testing` on `FormRenderer` |
| Proof | `supabase/tests/0691_fms_workflow_test_studio.test.sql` |

## Why it cannot touch live work

1. The copies belong to the role `fms_test_engine`. It has no INSERT, UPDATE, DELETE or TRUNCATE on any JewelOS table outside
   `fms_test`, no live sequence and no live function that could write. Supabase gives every role some rights in its platform
   schemas (`net`, `cron`, `storage`); no copied function names those, and the 0691 test fails if one ever does. PostgreSQL refuses a live write, whatever a future
   function tries. The tester then reads "Stopped: this step tried to reach live data".
2. Notifications, tasks, CRM capture, realtime, calendar and process-coordinator work come from triggers on the live tables.
   Those triggers are not copied. What they would do is recorded as `effect_simulated`.
3. No record is created and deleted, and nothing depends on a rollback.
4. In the browser a test form uploads nothing, looks nobody up in CRM and verifies nobody.

Only `audit_logs` gains rows outside `fms_test`: `fms_test_run_started`, `fms_test_scenario_saved`, `fms_test_scenario_deleted`.

## Execution contract

`advance_fms_test_run(run, action, key, expected_seq)` does one step.

- `key`: the same key returns the same answer, so a lost reply can be asked for again.
- `expected_seq`: the last event the window saw. A window that missed something gets `PT409` and reloads.
- A refused step is undone as a whole, recorded as `stage_failed` with the engine's own message, and can be tried again.
- After `cancel`, or once finished, every action is refused.
- The answer carries the run, the new events and `result`: `error`, `choices` (nobody is assigned to the next step) or
  `requirements` (saved, but the step needs more).

Events are written by triggers on the test tables, so they follow the engine's own writes, numbered without gaps. The canvas
derives every state from them (`fmsTestNodes`, `fmsTestRoutes`). The studio asks step by step; it needs no Realtime channel.

A run keeps the definition it started with. **Run again** sends the same input to the workflow as it is now. Results are never
reused, and a step whose settings, form version or assignment source changed is asked again.

Endings: an End Node; *The workflow completed* (a published version with no further step); *Reached current draft boundary* (a
draft with no further step).

## Access

No new permission. Testing needs what editing that workflow needs (`can_edit_fms_flow`): **Build and publish FMS flows**, or an
**Edit** grant on that workflow. A **View only** grant cannot test. Linked forms and the test person are checked as the
signed-in person, franchise rules included. A run is visible to the person who started it and, for a saved workflow, to people
who manage it; only the starter can continue it. Scenarios belong to the workflow. Developer Mode part:
`fms_builder.test_studio` (server-checked).

## When you change FMS in a migration

- **A function:** nothing to do. End the migration with `select fms_test.rebuild_engine();` if you want the copy built then.
- **A new table the engine writes:** add it to `fms_test.shadow_tables()` in the same migration. Until then tests stop at the boundary.
- **A new trigger on a copied table:** add it to `fms_test.engine_triggers()` (part of how work runs) or
  `fms_test.left_out_triggers()` (a side effect). The 0691 test fails until you do.
- A rebuild ends tests that are open; their events stay readable.

## Limits

- 200 steps and 256 KB per definition, 5000 events per run, the engine's own 100 automatic transitions. Reaching one stops the
  test with the reason.
- Runs are kept 30 days and the newest 50 per person (`fms_test.purge`, nightly job `fms-test-retention`).
- Described, not run: notifications, WhatsApp, email, CRM records, calendar, linked workflows, other workflows a submission would
  start, file contents. For an automatic start the matching entry is supplied by the tester; repeat-entry rules across entries
  are shown, not exercised. For a data upload one new row is tested, not status updates to running records.
- The tested employee's daily check-in lock is ignored; it says nothing about the workflow.
- Reminder times depend on notification rules and are not computed; an overdue step is reported when the test clock passes it.

## Release and undo

Apply 0691 before the web release. It only adds: the published web version does not use it. Follow
`PRODUCTION_SWITCH_PLAYBOOK.md`. The role is created with `BYPASSRLS` (it reads reference tables across RLS inside functions that
already authorised the tester); confirm in the dry run that the hosted `postgres` role may create it.

To switch it off without a deploy: Developer Mode > FMS > **Test workflow**. To remove it, in a forward migration: drop the seven
public functions, `select cron.unschedule('fms-test-retention')`, `drop schema fms_test cascade`, `drop owned by fms_test_engine`,
`drop role fms_test_engine`. No live data refers to it.
