# Attendance

Owner brief 2026-12-19. Section **Attendance** (`/attendance`, menu group Team). Migration
`0587_attendance.sql`, tests `supabase/tests/0587_attendance.test.sql`, shared shapes in
`packages/core/src/attendance`, data calls in `packages/data/src/attendance/api.ts`, screens in
`apps/web/src/features/attendance`.

## Pages

| Tab | Who | What |
|---|---|---|
| Home (tab id `today`) | everyone with `attendance.check_in` | Distance to the nearest own location drawn as the allowed circle (no street map), hours today, Check in / Check out, this month's figures, today's punches |
| My days | everyone | Month calendar (P, H, S, M, A, L, HL, W, HO), totals, "Ask for correction" on a day |
| Requests | everyone; reviewers also "To review" | Regularization requests: Waiting / All, Cancel (own), Approve / Reject (others) |
| Leave | everyone | The existing leave applications (Availability, migrations 0174-0178): apply, handover, summary, HR review |
| Team | `attendance.view_team` | Day (who is in, when, where, late), Week and Month registers, store filter, a person's month; To approve and Stores now beside it |
| Salary | everyone sees own published slips; `attendance.payroll` sees Payroll | Month salary for everyone set up, Publish slips, printable slip |
| Setup | `attendance.manage` | People, Locations, Holidays, Rules |

## Permissions (Permission Management, category "Attendance")

| Key | Default | Meaning |
|---|---|---|
| `attendance.view` (section) | every role | Open Attendance |
| `attendance.check_in` | every role | Check in and out |
| `attendance.view_team` | Super Admin, Admin, Manager, HR | Team registers in the person's store scope (`org_my_branch_filter`) |
| `attendance.review` | Super Admin, Admin, HR | Decide corrections; nobody decides their own |
| `attendance.manage` | Super Admin, Admin, HR | Locations, people rules, holidays, moved week offs, rules |
| `attendance.payroll` | Super Admin, HR | Pay basis and rate, salary for a month, publish slips |

The section has a Developer Mode switch like every other section (`assert_module_enabled('attendance')`).

## Checking in

- The time is the server's (`now()`), never the phone's. The phone sends latitude, longitude and accuracy.
- Allowed places for a person: the locations ticked for them in Setup > People (several allowed), otherwise the
  locations of their store. Inside one: place **At location**.
- **Anywhere** (e.g. office boy): every check-in is accepted; place **Anywhere** or **Other store**.
- **Allow visits**: away from their locations they may still check in with a note; place **Other store** (inside
  another store's radius) or **Visit outside**.
- Otherwise the check-in is refused with the distance to the nearest own location. A location less precise than
  "Least location precision" is refused (except for Anywhere).
- One open check-in at a time; several check-in/out pairs a day are allowed; a check-out after midnight closes the
  previous day's check-in (up to 20 hours).
- The Android app needs the shell with location enabled (`geolocationEnabled`, `ACCESS_FINE_LOCATION`), versionCode 21
  or later. A determined person can fake GPS on a rooted phone; the place, distance and accuracy are kept with every
  punch for review.

## How a day is counted (`attendance.day_rows`)

In order: future → blank; before the profile existed and no punch → Before joining; check-in present → from the
first check-in to the last check-out: ≥ full-day hours Present, ≥ half-day hours Half day, else Short; no check-out on a
past day → No check-out (paid as a half day until corrected); today without check-out → Checked in; holiday → Holiday;
week off (Users week off, or a moved day in Setup > People) → Week off; approved leave → Leave / Half-day leave; today
before the cut-off → Not checked in yet; people who do not have to check in → No check-in; otherwise Absent. Late = first
check-in after the shift start (own or company) plus grace. A check-in on a week off or holiday is kept and counted as
worked on an off day.

## Regularization

A person asks for one day in the last 31 days with a new check-in time, check-out time or both, and a reason; one waiting
request per day. Approval (`attendance.review`, same store scope, not one's own) marks the old punches of that kind as
superseded and adds corrected punches (`source = regularized`), and gives back the work if the day was marked absent
automatically. Every step writes `audit_logs` (module `attendance`) and notifies HR / the person.

## Automatic absence and buddies

`attendance.mark_no_shows()` runs every 10 minutes (pg_cron job `attendance-no-shows`) and does nothing until Setup >
Rules > "Mark absent when nobody checks in" is on. After "Mark absent after" it marks absent everyone who must check in
and has not, skipping week offs, holidays, approved leave and any day that already has an availability record. It uses a
system copy of the availability contract (`attendance.record_availability`, derived in the migration from
`record_availability_with_audit` and `reconcile_all_assignment_coverage_with_audit`), so tasks, CRM follow-ups and FMS
steps for the day move to the buddy (or need coverage) exactly as when HR marks someone absent; the row has
`source = 'attendance'`. A later check-in (or an approved correction) records present and gives the work back. Manual
availability is never overwritten.

## Salary (`attendance.slip`)

| Basis | Paid days / amount |
|---|---|
| Monthly | rate ÷ days in month (or ÷ 30) × (present + ½ half days + week offs + holidays + paid leave + no-check-in days for people who need not check in) + extra off-day work (setting) |
| Daily | rate × (present + ½ half days, off days worked count as days) |
| Hourly | rate × hours between check-in and check-out |

Deductions (PT and others) are not calculated yet: `deductions` is empty and net = gross rounded. "Publish slips"
(after the month ends) stores a snapshot per person in `attendance.payslips` (re-publishing replaces it, version + 1) and
notifies each person; people see only their own slips.

## Data and security

Private schema `attendance` (no grants to `anon` / `authenticated`); every entry point is a `security definer`
`public.attendance_*` function that checks the section switch, the permission and the store scope, and audits writes.
Coordinates of each punch are kept for review and are visible only through these functions. No customer data is
involved. Kiara has no Attendance read tool yet; it answers how-to questions from app help.

## Release

Apply 0587 (`supabase.cmd db push`). Then, as HR: Setup > Locations (stand at each store and press "Use my current
location"), Setup > People > "Add everyone in this store" per store, set Anywhere / visits / pay where needed, Rules.
Switch on automatic absence only after a few days of clean check-ins. Publish an Android update for location in the app.

## Round two (migration 0589)

- **Start date**: Setup > Rules > "Attendance started on" (default: the day 0589 was applied) and each person's set-up
  date (`people.since`). Days before show as **Not started**, never absent, and are paid for monthly pay.
- **Several stores per person**: Setup > People > "Works at these stores" (`people.branch_ids`): every location of each
  ticked store counts as their own location, as well as single ticked locations. None ticked: their own store.
- **Approvers** (`attendance.approvers`): Setup > Approvers adds a rule *person approves store × department* (either may
  be "every"). Requests of people a rule covers go to those approvers, who see and decide them under Requests > To review
  and see those people under Team, without any attendance permission. Super Admins and holders of
  `attendance.review` / `attendance.view_team` keep their store scope. With no rule for a person, HR and Admin
  reviewers are notified.
- **Tour / On duty** (`requests.kind = 'on_duty'`, `to_date`, `place`): up to 31 days, no overlap; approved days are
  **On duty** (OD), paid like present, skipped by automatic absence, and give back work moved by an automatic absence.
- **Holidays** are listed for everyone on Home.
- Dialogs and drawers render in a portal (`Modal`, `Drawer`), so a card with a blur or transform can no longer clip them.
