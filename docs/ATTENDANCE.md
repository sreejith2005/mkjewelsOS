# Attendance

Owner brief 2026-12-19. Section **Attendance** (`/attendance`, menu group Team). Migrations
`0587_attendance.sql`, `0589`, `0601` (face check), tests `supabase/tests/0587_attendance.test.sql`, `0601_attendance_face_check.test.sql`, shared shapes in
`packages/core/src/attendance`, data calls in `packages/data/src/attendance/api.ts`, screens in
`apps/web/src/features/attendance`.

## Pages

| Tab | Who | What |
|---|---|---|
| Home (tab id `today`) | everyone with `attendance.check_in` | Street map with the allowed circle and the person's dot, hours today, Check in / Check out, this month's figures, today's punches |
| My days | everyone | Month calendar (P, H, S, M, A, L, HL, W, HO), totals, "Ask for correction" on a day |
| Requests | everyone; reviewers also "To review" | Regularization requests: Waiting / All, Cancel (own), Approve / Reject (others) |
| Leave | everyone | The existing leave applications (migrations 0174-0178): apply, handover, summary, HR review. Was in Availability until 0609 |
| Team | `attendance.view_team` or approver (Register); `availability.manage_others` (Working status) | **Register**: Day (who is in, when, where, late), Week and Month registers, store filter, a person's month; To approve and Stores now beside it. **Working status**: the former Availability board (see below) |
| Salary | everyone sees own published slips; `attendance.payroll` sees Payroll | Month salary for everyone set up, Publish slips, printable slip |
| Setup | `attendance.manage` | People, Locations, Holidays, Rules |

## Working status: Availability inside Attendance (migration 0609, owner 2026-12-23)

Availability is no longer its own page. Its board is Attendance > Team > **Working status** and its leave is the
**Leave** tab. `/availability` and `/availability?employee_id=…` are replaced with
`/attendance?tab=team&view=status&employee_id=…` (`attendanceStatusPath`), and Attendance decides what the person may
see there. Nothing was dropped or renamed: `user_availability` is still what task, FMS and CRM coverage read, punches are
still the evidence of check-in, and every `availability.*` permission and the Availability section switch keep working
(they are now listed under "Attendance" in Permission management).

- Since 0610 Attendance is for everyone (owner 2026-12-24): `attendance.view` is on for every role, the denials that
  kept people out were removed (kept in `audit_logs`, action `attendance_opened_for_everyone`), Attendance was switched
  on where it was off, and Availability has no Developer Mode switch of its own any more: Attendance's switch and its
  parts (Working status, Leave) decide, in the app and in `module_enabled`.
- Who sees what: the Attendance section (`attendance.view`) gives the full Attendance; Working status needs the
  Availability section on, `availability.manage_others` and the Developer Mode part `attendance.team.status`. People who
  may open Availability (`availability.view`) but not Attendance see only Working status (their own row) and Leave:
  no register, faces or salary (`attendanceMode`).
- The board shows the recorded status with the day's check-ins beside it (`attendance_presence`, times and day statuses
  only, for the people the caller may manage or see in the register). People who must check in never show as Present
  before they do: Not checked in yet before the cut-off, No check-in after it. Precedence (`workingStatusOf`, tested in
  `packages/core/src/attendance/attendance.test.ts`):

  | Recorded (user_availability) | Check-in facts | Shown |
  |---|---|---|
  | none | does not check in | Present |
  | none | in now / checked in and out | In now / Checked out |
  | none | week off, holiday, on duty, approved leave | Week off, Holiday, On duty, On leave |
  | none | must check in, before / after the cut-off | Not checked in yet / No check-in |
  | Present | in now / otherwise | In now / Present |
  | Half day, Remote | any | Half day, Remote |
  | Absent | any | Absent ("Checked in anyway" when there is a check-in) |
  | Absent, reason "Approved leave …" | any | On leave ("Checked in anyway" when there is a check-in) |

- **A check-in sets the day's status** (owner decision: the check-in wins). On every successful check-in,
  `attendance.mark_present` records Present in `user_availability` in the same transaction: when nothing was recorded,
  over an automatic absence, and also over a manager's Absent, Half day or Remote. Approved leave is never changed. The
  previous row stays in `audit_logs`, and work given away for an absence comes back (unchanged
  `attendance.record_availability`, completed work is not touched). A refused punch records nothing. Checking out never
  changes the status. A later manual entry by someone with `availability.manage_others` still applies until the next
  check-in.
- Check-ins and the no-show job take the same lock per person and day (`attendance.lock_day`), so a check-in and an
  automatic absence cannot both happen, and repeating either writes nothing new.
- **In now** is true when the day's latest punch is a check-in within the 20-hour window (`day_rows.is_in`, "open" in
  the register, My days and Home). Today shows Working while the person is in, also after an earlier check-out; Team's
  "In now" counts them.
- **Worked time is unchanged**: first check-in to last check-out, as before (owner decision 2026-12-23). Time between a
  check-out and a later check-in is still inside that span; no salary, status or slip changes.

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

### The check-in screen (owner, 2026-12-23)

`PunchSheet.tsx`: time, street map, place, the person, Reason and Remarks (saved as the punch's note, "Reason: remarks"),
and the camera when the face check is on. It is a separate download, fetched when somebody reaches for the button.

`StreetMap.tsx` shows about ten OpenStreetMap squares without a map library. The map service sees which squares are
asked for and the internet address, as with any web page, but no name or exact position. Their rules
(operations.osmfoundation.org/policies/tiles): the credit stays visible, nothing is fetched ahead, and there is no
guarantee; when it does not answer, the drawn circle (`RadiusMap.tsx`) shows and check-in works as usual. No street
address is shown: that would send each person's position to an address service.

### Face check (migration 0601)

Setup > Rules > **Face check**: Off (as released), **Selfie, and flag**, **Selfie must match**.

- **On the phone** (`faceEngine.ts`): face-api 1.7.15 (MIT), served from `apps/web/public/assets/face-1.7.15`, turns the
  picture into 128 numbers. About 7 MB, downloaded once per device, only on the check-in screen and only when the face
  check is on; it is not part of the JavaScript budget, so keep it out of every other page. No outside service is used.
- **In the database**: `attendance_punch` compares the numbers with the registered face (distance up to 0.5 is the same
  person; `attendance.face_limit()`), and refuses a check-in without a selfie, so an old app cannot skip it. A refused
  try is an answer, not an error, so it is kept for the reviewer; ten an hour at most.
- **Registering**: once, by the person, after agreeing (`agreed_at`); then approved under Team > Face check. Until then
  check-ins are accepted as "Face not approved yet". A reviewer can ask for a new registration or excuse a person.
- **Speed**: the engine's slow first run happens while the camera opens, before the button turns on (`loadFaceEngine`);
  the place found when the screen opened is used if it is under two minutes old; every wait ends with a message.
- **Which photo is compared**: always the registered one (up to three pictures taken together, the closest counts), never
  the last selfie. With the face check on, nobody checks in without a registered face. Home shows it under "Your face".
- **Who sees photos**: the person, and whoever reviews them (`attendance.review` in store scope, or an approver), one
  photo at a time through `attendance_face_photo`. Never their own approval.
- **Deleting**: `attendance.clear_old_faces()` nightly (pg_cron `attendance-clear-faces`): selfies after 30 days,
  registered faces 30 days after the account is closed.
- **Limits**: the numbers are made on the phone, so a technical person could forge them, and a good photo of a colleague
  may pass; the kept selfie is what shows it. There is no blink or head-turn test.

Release: apply 0601, then the web; either order is safe (without 0601 the face check is Off). HR starts with "Selfie, and
flag" for some days, approves everyone's face, then chooses "Selfie must match".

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
`source = 'attendance'`. A later check-in records Present and gives the work back (since 0609 also over a manual
entry, never over approved leave); an approved correction clears only an automatic absence. The job never overwrites
anything already recorded.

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
