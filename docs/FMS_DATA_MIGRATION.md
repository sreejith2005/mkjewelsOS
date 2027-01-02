# FMS data migration

Owner request 2027-01-02. Migration `0685_fms_data_migration.sql`. Brings the Excel file an FMS was kept in into the
published workflow: every record, every follow-up, their real dates, and the rows themselves.

**FMS > the workflow's ⋯ menu > Data migration.** Every published FMS has it, whatever starts it.

## What happens

| Step | Where |
|---|---|
| Read the file, suggest columns, statuses and people | Browser, `planMigration` in `packages/core/src/fms/migration.ts` |
| **Compare with JewelOS**: send the file, compare with earlier migrations | `begin_` / `append_` / `prepare_fms_migration`; no run is written |
| **Import**: short steps, one record at a time, can be stopped and continued | `run_fms_migration` |
| **Undo**: removes the file's records nobody has worked on | `undo_fms_migration` |

The history may be in its own sheet (one row per follow-up, like WORK AND UPLOAD) or beside each record in PLANNED and
ACTUAL columns. An entry finds its record by the longest reference it starts with, so stage text behind it is ignored.

## Rules

- **Nothing is dropped silently.** `prepare_fms_migration` refuses a file whose rows do not add up. A row is on a record
  (`records.source_rows`, shown on the run as **Rows of the old sheet**) or in `leftovers` with the reason.
- The second, third and fourth entry of a stage go to Follow-up 1, 2 and 3, the fifth to Follow-up 1 again, as the
  workflow's own routes loop. Visits are chained like the engine's, so open work continues normally.
- The newest entry decides whether a record is open, Won or Lost. Two different endings are listed to choose from.
- A person who is not in JewelOS stays in the history by name. Open work needs an active employee.
- Overdue and undated open records are shared out over the coming days.
- **The same file again** changes nothing. **A newer file** updates a record, which keeps its address, unless somebody has
  worked on it in JewelOS. A record deleted in JewelOS does not come back.
- In a **Start with Data Upload** workflow the record also enters the upload registry, so a later upload knows it. Such a
  workflow needs exactly one Unique Key.

## Side effects

`jewelos.fms_migration` is on only inside `run_fms_migration` and `undo_fms_migration`, for that transaction. While it is
on, eight insert triggers (assignment, supervision, form and trigger events, realtime) do not run; `customer.capture` is
off and `jewelos.pc_quiet` on. So: no notification, no CRM client, no automatic workflow. Imported visits have
`fms_instance_stages.imported` and `performance_work_rows_v2` leaves them out. FMS reports show them as history.

## Access

`fms.manage` within the existing organization scope (reused, no new permission; Super Admin by default, edited in
Settings > Open permission management). Developer Mode part `fms_builder.data_migration`, checked on the server. The old rows of a run
are readable by whoever may open the run, with numbers masked without full-number access.

## Release

Apply 0685 before the web app goes live. The published web app works with it unchanged. Publish the workflow version the open
records should continue on first: records go into the newest published version and stay on it.
