# Task counts

One rule decides every task figure for a person, a team or a branch (migration 0618). It lives in
`performance_work_rows_v2`; do not write a second count.

## What is counted

- **Assignment:** one person who does the work (an active doer) on one task or one FMS step. This is the number in
  Assigned, Completed, Remaining and Overdue. A task given to two people is two assignments.
- **Unique task:** the task itself, once. Shown separately, for example "65 tasks counted, 65 assignments".
- An FMS step counts when it is work: a task, form or approval. An old `fms` task row that copies a step is that step.
- Not counted: deleted, rejected, skipped or stopped work, steps of a cancelled run that were not finished, watchers
  and supervisors, people no longer active, and FMS steps finished before the last **Reset task statistics**. Start forms
  not yet submitted appear in lists marked as not counted.
- Assigned = Completed + Remaining. Overdue is the part of Remaining past its deadline.

## Anytime duties (migration 0629)

An anytime duty (As Required / As Needed schedule) that the employee chose to do today (`task_instances.anytime`, set by
`start_on_demand_task_with_audit` when the doer starts it themselves) counts only once it is completed. Until then it is
left out with the reason `anytime_not_done`: never Remaining, never Overdue, also in Task Control. In the Tasks list it
comes after every dated task and is never in Overdue. One not finished on its day is not listed the next day, and the
nightly job `close_lapsed_anytime_tasks` (00:10 India, audited `task_anytime_lapsed`) closes it. A duty a manager
enforces with **Assign now** is ordinary work with its deadline and counts as usual. No reminders are sent for anytime
tasks.

## Which dates

The deadline is the revised date, else the due date, else the planned date. Days are India time.

| Period | Includes |
|---|---|
| Today | due today, still open from an earlier day (not when blocked), or finished today |
| A date range | deadline in the range, both days included, whether finished or not |
| All time / Overall | everything, no dates, undated FMS steps too |

`p_context` / `p_filter` take `range` (`today` or `all_time`) or `from` and `to`.

In Task Control > **Tasks**, the employee filter also shows dated recurring occurrences waiting for a cover doer under
their original employee, marked **Coverage required**. They appear in the matching date range and list totals. They do
not count as active assignments or overdue work, and the reporting and bulk-action reads use their existing scope.

## Which screen reads what

| Screen | Function |
|---|---|
| Home figures | `get_home_my_work` |
| Quick delegation | `get_home_delegation_counts` (work the leader gave, so it is a different question) |
| Task Control Overview, People, branch and department | `get_employee_task_progress` |
| Task Control Assigned | `get_task_assignments_v1`: what is assigned, not work done (below) |
| Task Control Tasks | `get_task_evidence_workspace`; each row says if it is counted and why not |
| Person report, Dashboard, EM report | `get_task_performance_dashboard_v1`, lists from `get_task_performance_records_v1` |
| A coordinator's "Your work" | `get_pc_home_work_v1`, `get_pc_work_list_v1`: their own and supervised work. Today also has their own open FMS steps with a later date (0641), so it can be higher than the dark card |
| Tasks pages | `task_workspace_page` and `fms_workspace_rows`: one row per task, one page each for tasks and FMS |

The Tasks pages list work rather than score it, so My tasks and FMS together make up a person's Home figure.

## Assigned: what a person has been given (migration 0666)

Task Control > **Assigned** answers another question: which tasks a person has, not how much work is done. It has no dates
and no scores, and its numbers are never compared with the ones above. `task_assignment_rows_v1` gives one row for each
thing given to a person; the counts and the lists both read it.

| Kind | Counted |
|---|---|
| Recurring | an active schedule for that person whose last day is not over; a paused one is left out |
| One-time | an open one-time task (not completed or rejected), or a one-time schedule whose task does not exist yet |
| As needed | a standing duty (`as_required`); these are stored inactive because they never run by themselves |

FMS steps and CRM follow-ups are not in it. Everyone in the roster is listed, with 0 where there is nothing. A duty set for
another branch or department than the person's is counted and marked: `get_my_on_demand_duties` does not offer it to them.
`get_person_task_list_v1` gives one person's list: their own (**My task list** in Tasks), a leader's people, and for a
Process Coordinator the people they coordinate or follow up (**Supervising**).

In Tasks, `task_workspace_page` takes `kind` `repeating` (on a calendar) and `as_needed`; `recurring` is both, as in the search.

## Why the screens differed before 0618

| Screen | What it did | Effect |
|---|---|---|
| Task Control Overview tiles | tasks once each, by planned date, no FMS | lower than People for the same person |
| Task Control People and branch | assignments with FMS, by deadline | higher; search did not apply |
| Person report Overall | 300 days back to 65 days ahead, ignoring the Task Control filter | neither of the two above |
| Home Overall | no dates, but undated FMS steps left out | higher again |
| Old FMS copies | the task row and its step both counted | one piece of work counted twice |
| Home while loading or after an error | counted a short preview list | a wrong number instead of none |

## Checking one person

`scripts/check-task-counts.sql` is read only and works before and after 0618. Fill in the person's id and dates, and run it
in the Supabase SQL editor. It shows the new and old figure for each screen and lists what is left out, with the reason.

## Completing a one-step checklist

`complete_single_checklist_task_with_audit` ticks the step and completes the task in one transaction, for a doer only. It
goes through `update_task_with_audit`, so the checklist gate (0342), files, forms, remarks and review all still apply; if
something is missing the tick is kept and the answer names what is left. A second tap changes nothing.

## Deleting FMS work from Task Control

Migration 0619. `preview_fms_runtime_deletion(s)` shows the effect; `delete_fms_runtime_work_with_audit` does it and needs the
preview's token, so work that changed in between is refused.

- **Only this stage:** the other stages stay. If the stage was open the run goes on hold, never on to the next step by
  itself. Resume or cancel it from the run's page.
- **The entire run:** every stage, with its notifications and open tasks. Other runs, linked runs and the workflow stay.
- Forms, files and CRM history are kept. `fms_runtime_deletions` and the audit log keep who, when, why and a copy of the run's
  main facts. A deleted run cannot start again from a late form.
- Access: `tasks.view_all` and `tasks.delete`, within the person's branches. Finished work: Super Admin only.
- Refused, with the reason on screen: automatic steps, a step others wait for, a stage running beside another, an answer a
  later step needs, a recorded conversation.

## Assigned instead of Templates (migration 0674, owner 2026-12-30)

Task Control > Templates is gone; **Assigned** has what it did. `get_person_task_list_v1` adds `off`: a person's repeating tasks that are switched
off or past their last day (Super Admin and Admin only, not counted). `get_task_assignments_v1` adds `former`: people who are not active and still have
tasks. **Bulk upload** is the import of Tasks > Bulk Import with every row given to one person.

## Repeating tasks and people who move (migration 0679, owner 2026-12-31)

- A repeating task given to a **named person** is made in whatever department they are. A task for a role stays with its department.
- The **store** has to match, because that work belongs to a place. When it does not, no task is made and Assigned marks it
  "Not on their Tasks page: other store or department".
- Changing a person's department in Users moves their own schedules and as-needed duties to the new department (audited
  `task_schedules_moved_with_person`). Changing their store does not.
- A daily task is not made automatically once its deadline that day has passed (`recurring_task_skipped`, reason
  `deadline_already_passed`): it would be overdue at once. Weekly, monthly and one-time tasks still are; so is **Run now**.
