# Process Coordinators (supervision)

Migration `0497_process_coordinator_supervision.sql`, pgTAP
`supabase/tests/0497_process_coordinator_supervision.test.sql`.

A **Doer** performs the work. A **Process Coordinator (PC)** supervises it: sees it,
follows it up, reminds, remarks, flags and escalates. A PC never becomes a Doer and gains
no right to complete, approve, reject, delete, reassign or edit the work.

## Who is a Process Coordinator

An employee whose designation (`dropdown_masters`, `master_type='designation'`) has the value
`process_coordinator`. Responsibility is configured in Users › Process Coordinators.

## Data model

| Table | Purpose |
|---|---|
| `pc_responsibilities` | Rules: `scope_kind` department / workflow / employee / recurring / delegation_by / delegation_to (0654); `responsibility` primary / shared / backup (`backup_rank` 1–3); optional `branch_id`; `starts_on` / `ends_on` (temporary or permanent); revoked rows keep history. |
| `pc_coverages` | Explicit takeovers: absent PC, covering PC, optional department, `starts_at` / `ends_at` (≤ 92 days). Circular and overlapping takeovers are refused. |
| `work_supervisions` | One row per Doer × PC × work item (`task_instance_id` or `fms_instance_stage_id`). `coordinator_id` null = **coverage required** (`gap_reason` `no_mapping` / `all_unavailable`). `origin` department / workflow / employee / recurring / delegation_by / delegation_to / backup / coverage / manual / uncovered. Rows are ended, never deleted (`ended_at`, `end_reason`). |
| `supervision_activities` | Follow-ups: reminder, remark, progress_request, flag, escalate, resolve_escalation, schedule_follow_up, auto_reminder. |
| `supervision_settings` | Automatic reminders per tenant (off by default). |
| `pc_sync_queue`, `pc_coordinator_state` | Re-resolution after organisation, mapping and availability changes. |

All tables have RLS on and no client grants; every read and write goes through the RPCs below.

Supervision is deliberately **not** stored in `task_watchers`: since 0439 a watcher is the
In Loop reviewer (`verifier_user_profile_id`), so adding PCs there would turn on review.
In Loop, the 0179 watcher rules and recurring verification are unchanged.

## Resolution (`pc_resolve_supervisors`)

Resolved for the **receiving Doer**, never the creator, at the time of resolution:

1. **Employee rules** for that Doer, if any, replace the department rules for them.
2. Otherwise the **department rules** for the Doer's department.
3. **Workflow rules** for an FMS step's workflow family are added on top.
4. A rule applies only when its branch scope matches the Doer's branch and the PC can see that
   branch (`org_branch_visible`, so franchise isolation holds).
5. A PC never supervises their own work, nor the other Doers of a task or step they do themselves: see "A coordinator's own work" below (0664).
6. A mapped PC who is away (`pc_coordinator_available`: account, login, working status,
   week off, leave, half-day absence) is replaced by an active **takeover** (department-specific
   first), else by the **leave handover** person when that person is an available PC.
   Other available PCs on the same work carry on.
7. **Backups**, lowest rank first, are used only when nobody above was found.
8. Nothing found → one **coverage required** row; work is never given to an arbitrary person.

Primary and shared differ only in display order; both supervise.

### A coordinator's own work (0664, owner 2026-12-30)

When a PC is one of the Doers, the **other** PC follows the work up, for every Doer of a shared task. Order: a rule that names another
PC (or their cover or backup) as above; otherwise an available PC who can see the Doer's branch, one who is not on the task before one
who is, the same branch first. It is stored with `origin = 'backup'` and no `responsibility_id`. With both PCs on one task each
follows up the other. When the other PC is away it is **coverage required** (`all_unavailable`) until they are back; work somebody else
does is never given to an arbitrary PC. This replaces 0654's "no other coordinator sees it" for a task given **to** the ticked
coordinator only. The task form passes `p_shared` for one task shared by several people; separate tasks go by each person.

### Recurring tasks and delegations (0654, owner 2026-12-28)

`pc_resolve_supervisors` also gets what the task is (`pc_task_work`, the same types as Task Control) and who gave it
(`task_instances.created_by`). One kind of rule then decides alone, before the list above:

1. a **one-time** task: the rules for the person who gave it (`delegation_by`), else for the person it was given to
   (`delegation_to`);
2. a **recurring** task: the Doer's employee rule, else the recurring rules of the Doer's department (`recurring`). A
   coordinator's own recurring work skips their own rule and goes by department.

The department's coordinator is replaced, not joined, and is **not** a fallback: when the named coordinator is away the
takeover, the leave handover and a ticked backup follow, then coverage required. So a Director's delegations stay with the
coordinator chosen for them. A backup ticked with no primary or shared beside it is only a further backup of the department's
coordinator. CRM tasks and FMS steps do not use these rules. Saved per coordinator with `pc_save_task_rules_v1(coordinator, kind, list)`
(`supervision.manage`), in Users › Process Coordinators › Recurring tasks and Delegations. The composer's preview asks for the
signed-in person as giver.

## Every creation path

Resolution runs in database triggers, so manual, delegated, recurring, imported, voice, bulk,
FMS stage, background-job and direct-API work are all covered:

- `task_assignees` insert / delete / update of `is_active`, `user_profile_id`, `role_at_task`,
  `task_instance_id`; `task_instances` update of status / `deleted_at`;
- `fms_instance_stages` insert and update of `assigned_to`, status, outcome (only task,
  approval and form steps are work; notification and end nodes are skipped);
- `user_profiles` department / branch / working status / account / login / designation changes
  queue that person's work (and a coordinator's) for re-resolution;
- mapping, coverage and manual changes queue the affected scope; `pc_minute_job` (pg_cron
  `pc-supervision-minute`, every minute) detects availability changes and takeover
  start/end times, drains the queue, sends automatic reminders and the daily gap digest.

`pc_sync_work` is idempotent (advisory lock; computes the desired set and ends only rows that
are no longer desired). Completed and rejected work is frozen: its rows stay as history. Deleting a task ends its rows (kept, not removed).
A manually named PC survives reconciliation until that Doer leaves the work.

## Access

- `can_read_task` and `can_read_fms_instance` grant read access to an active supervising PC
  (`is_task_supervisor`). When a takeover ends, the covering PC's rows end and the access goes
  with them.
- Write paths are unchanged: a PC who is not a Doer is refused by `update_task_with_audit`, the
  FMS stage RPCs and direct table writes (tested).
- Permissions (catalog sort 26, 27): `supervision.manage` (default Super Admin, Admin; Users
  section also required) and `supervision.view_all` (default Super Admin, Admin). A PC without
  `view_all` sees only work they supervise or supervised; the server forces this.

## Tasks › Supervising (0500)

`get_supervised_work_v1(p_filter, p_offset, p_limit)` lists the caller's supervised work: active
`work_supervisions` links on open tasks/FMS steps, plus work completed in the last 30 days whose links
were still in place. One row per work item, with doers, due bucket (overdue / today / upcoming /
no date / completed, IST days), follow-up count, last action, open escalation and next follow-up.
Read-only; a `coordinator_id` other than the caller needs `supervision.view_all` and a visible branch.
The Tasks page shows the tab for viewers of all supervision, or after a deferred check
(`isCoordinator`) so it never delays the task feed. A coordinator's own tasks are never in this list
(nobody supervises their own work) and stay in My Tasks; since 0664 they are in the other coordinator's list.

Since 0666 `doers` in `get_supervised_work_v1` carries each person's `open`, `overdue`, `today` and `needs` (not followed up yet),
over everything supervised whatever the filters. **Follow up first** sorts people by late work, then by work due today. A row
carries `schedule_kind`, so it says "Recurring · Daily", "One-time" or "As needed". **All tasks of** a person is
`get_person_task_list_v1`, open to the coordinator for the people they coordinate (`attendance.coordinates`) or have an open
supervision of, and to `supervision.view_all`.

## Follow-ups and notifications

`pc_record_activity_v1` (audited) is open to an active supervising PC and to holders of
`supervision.manage`. Remark, flag and escalate need a remark. Reminders are throttled to one
per 10 minutes per Doer. Escalations notify the task creator, the Doer's department head and
supervision managers. Automatic reminders (when switched on) go once per work item and Doer
however many PCs supervise it, with an idempotency key. Coverage gaps reach managers as one
digest a day (after 09:30 India time), not per item.

## Home and follow-up slots (0598, owner brief 2026-12-22)

`get_pc_home_work_v1(p_view, p_limit)` (Home section access) gives a coordinator's "Your work":
their own open tasks and FMS steps and the work they supervise (active `work_supervisions`), plus
what was completed today. Tabs: **Today** (due by the end of today and still open, or completed
today), **Overdue** (open past the due time; `days_late` gives T-1, T-2), **Pending** (open, not
yet due, or no date) and **Overall**. Rows are grouped Daily Checklist (`task_type` checklist),
Delegation (delegation tasks) and FMS (FMS tasks and steps), up to `p_limit` per group; a
completed row has `result` on_time / late / untimed by the same rule as the reports. Everyone
else gets `isCoordinator: false`; Home keeps the ordinary cards for them.

Follow-up slots, in the company timezone: morning 09:00-13:00, afternoon 13:00-17:00, evening
17:00-21:00. On the due day the morning and each later slot that opens before the due time are
needed; every overdue day, all three; before the due day, none. A slot is not needed when it
closed before the PC started supervising the work or after the work was completed, and counts
once it opens. It is done when the PC recorded a counting follow-up on that work that day
(before 13:00 morning, 13:00-17:00 afternoon, from 17:00 evening). Counting actions:
`follow_up` (new in 0598: "Followed up", no notification), reminder, progress request, remark,
flag, escalate. The rule is `pc_follow_up_slots_due` / `pc_follow_up_slot_of` /
`pc_follow_up_slot_plan` in SQL and `@jewelos/core/pcHome` in clients, kept in step by shared
test cases. `get_pc_follow_up_slots_v1(p_context)` counts slots due, done, missed and still open
per coordinator for the Supervision filter (same rows and attribution as the dashboard).

## Follow-up notes, revised dates, the "All" lists, and review (0599, owner 2026-12-22)

- **Review is the delegator's.** Since 0439 the first In Loop person reviewed completed work, so a PC put
  In Loop to follow up was asked to approve it. Now a completed delegated task waits for review by its
  creator (`created_by`) unless they are a doer (`task_review_status_for`, trigger
  `task_instances_zz_review_by_delegator`, `verify_recurring_task_with_audit`). In Loop people, PCs
  included, never review; checklist tasks need no review; the work counts as completed when the doer
  completes it. In Loop lists show completed work as completed. Recorded history (work inserted finished,
  edits that do not touch status, review, type or author) is left as it was.
- **Follow-ups need a note.** `follow_up` requires a remark; its time is the save time. Today's
  follow-ups (slot, time, action, note) come with each row.
- **Revise.** `pc_revise_task_v1(task, new due, reason)`: a supervising PC (or `supervision.manage`)
  moves an open delegated task's `revised_datetime` (the watcher guard lets only that change through
  under `jewelos.pc_revising_task`), records a `revise` activity with `revised_from` / `revised_to`
  per doer, notifies the creator and the doers, and audits it. A revision counts as a follow-up.
- **Lists.** `pc_work_rows_v1` (internal) is the one row source for Home (`get_pc_home_work_v1`) and
  the "All" list (`get_pc_work_list_v1`, Tasks access, route `/tasks/coordinator?type=...`): tabs,
  FMS workflows (by flow family) and steps (by stage key), people with counts, search, pages of 50.
- **Report.** `get_pc_follow_up_slots_v1` adds follow-ups taken (one per save), tasks followed up and
  revisions per coordinator for the period.

## Follow-up sections and follow-ups per task (0613, owner 2026-12-24)

- **Sections.** The "All" list is split by `pc_follow_up_section`: open supervised work due today or overdue
  waits for the later of the follow-up of this time of day (before 13:00: 1, before 17:00: 2, then 3) and
  the one after the last follow-up made today; `done` after Follow-up 3; `mine` for the coordinator's own work;
  `other` for completed work and work due later or undated. So an untouched task moves on with the clock,
  and a followed-up task that is still open moves on at once. What counts for a slot is unchanged (a
  second follow-up before 13:00 is still Follow-up 1). Every task is in exactly one section.
- `get_pc_work_list_v1` takes `follow` (a section, or `auto`: this time of day's, else the first with work)
  and returns `follow` and `sections`; without it, every row as before. People's numbers are the section's.
  `get_pc_home_work_v1` adds `follow` counts to each category.
- **Reports.** `get_supervision_follow_ups_v1` (by coordinator, their own follow-ups, and by employee) and
  `get_performance_follow_ups_v1` (EM report, by employee) count each assignment by its follow-ups
  (`work_follow_ups_v1`: one per save, the slot actions, never automatic reminders or plans). Their records carry
  `follow_up_log`. Each uses its report's own context function, so no permission changed.

## Backfill

0497 queues every open task and actionable FMS step (`reason='backfill_0497'`). Until
departments are mapped the queue resolves them as coverage required, so map departments soon
after applying. No task, FMS, form or statistics data is changed; the 0478 statistics cutoff is
respected by the reports.

## Not covered

- Call attempts are not linked to FMS steps (the old CRM call log went in 0443; RUNO data is
  keyed by phone). "Called but stage not completed" shows **Attempt Status Unknown**.
- Franchise separation relies on `org_branch_visible`; the 0497 pgTAP test does not build a
  two-franchise fixture.
