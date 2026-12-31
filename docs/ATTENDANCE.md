# Attendance

Owner brief 2026-12-19. Section **Attendance** (`/attendance`, menu group Team). Migrations
`0587_attendance.sql`, `0589`, `0601` (face check), `0620` (safeguards), tests `supabase/tests/0587_attendance.test.sql`, `0601_attendance_face_check.test.sql`, shared shapes in
`packages/core/src/attendance`, data calls in `packages/data/src/attendance/api.ts`, screens in
`apps/web/src/features/attendance`.

## Pages

| Tab | Who | What |
|---|---|---|
| Home (tab id `today`) | everyone with `attendance.check_in` | Street map with the allowed circle and the person's dot, hours today, Check in / Check out, this month's figures, today's punches |
| My days | everyone | Month calendar (P, H, S, M, A, L, HL, W, HO), totals, "Ask for correction" on a day |
| Requests | everyone; reviewers also "To review" | Regularization requests: Waiting / All, Cancel (own), Approve / Reject (others) |
| Leave | everyone | The existing leave applications (migrations 0174-0178): apply, handover, summary, HR review. Was in Availability until 0609 |
| Team | `attendance.view_team`, approver or Process Coordinator (Register); `availability.manage_others` (Working status) | **Register**: Day (who is in, when, where, late), Week and Month registers, store filter, a person's month; To approve and Stores now beside it. **Working status**: the former Availability board (see below) |
| Salary | everyone sees own published slips; the salary list (below) decides the rest | Payroll, Calculation, Monthly salary, PF and PT, Slip details, Who sees salary, My slips |
| Setup | `attendance.manage` | People, Shifts, Approvers, Locations, Holidays; Rules only with `attendance.rules` as well (0675) |
| Audit | `attendance.audit` | **Alerts** (signs of misuse), **Check-in places** (everyone's check-ins of a day with their pin), **Change history** (see Safeguards) |

**Figures open their list** (owner 2026-12-31). Team > Register: **In now**, **Late today**, **On leave** and **Not in yet** open the people behind
them (`TeamDetails.tsx`); after "Mark absent after" the last card is **Absent today**, with how many can still come on a later shift. They are listed, store by store, with Checked out, On duty, Off today and Does not check in beside them, so everyone is in one of the
lists. The totals of an earlier day, a week or a month open who and which days. Figure and list use one rule each: `TEAM_TODAY_GROUPS`,
`TEAM_PERIOD_GROUPS` and, for Overview and My days, `MY_DAY_GROUPS` in `packages/core/src/attendance`. **Stores now** counts out of the people
expected today, like the "of N expected" above it. Nothing new is read: it is the register the person already has.

## Working status: Availability inside Attendance (migration 0609, owner 2026-12-23)

Availability is no longer its own page. Its board is Attendance > Team > **Working status** and its leave is the
**Leave** tab. `/availability` and `/availability?employee_id=…` are replaced with
`/attendance?tab=team&view=status&employee_id=…` (`attendanceStatusPath`), and Attendance decides what the person may
see there. Nothing was dropped or renamed: `user_availability` is still what task, FMS and CRM coverage read, punches are
still the evidence of check-in, and every `availability.*` permission and the Availability section switch keep working
(they are now listed under "Attendance" in Permission management).

- Since 0611 Attendance is for everyone (owner 2026-12-24): `attendance.view` is on for every role, the denials that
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

## Process Coordinators (migration 0664, owner 2026-12-30)

Setup > Rules > **Process Coordinators** (`attendance.coordinator_access`, on until HR switches it off): everyone with the designation
Process Coordinator sees the team's check-ins. A rule like Approvers, not a permission, so no permission changes and Who has access
does not list them; `attendance.view_team` set to not allowed **for that person by name** still wins (`attendance.coordinator_sees_team`).

- **Team > Register**: everyone in the stores they may see (`org_my_branch_filter`), opening on the day. **My departments** are the people
  of the departments (or recurring departments) they have in Users > Process Coordinators, and people named for them; backups do not count
  (`attendance.coordinates`). **Everyone** is the whole team.
- **Home**: **Not checked in yet** (`attendance_team_today`, Developer Mode part `home.team_check_in`): who has to check in today and has not,
  with the same choice. `user_availability` changes at a check-in refresh Home (0102), so a name leaves by itself.
- They see times and day statuses. Not positions or maps (`attendance_punches`), faces, requests, salary, setup or Reports.

## Permissions (Permission Management, category "Attendance")

| Key | Default | Meaning |
|---|---|---|
| `attendance.view` (section) | every role | Open Attendance |
| `attendance.check_in` | every role | Check in and out |
| `attendance.view_team` | Super Admin, Admin, Manager, HR | Team registers in the person's store scope (`org_my_branch_filter`) |
| `attendance.review` | Super Admin, Admin, HR | Decide corrections; nobody decides their own |
| `attendance.manage` | Super Admin, Admin, HR | Locations, people rules, shifts, holidays, moved week offs |
| `attendance.rules` | Super Admin, Admin | Setup > Rules (0675): company times, start date, automatic absence, Check in first and who does not check in, face check, Process Coordinators, salary rules. Only together with `attendance.manage` (`attendance.require_rules`) |
| `attendance.audit` | Super Admin only, until given | Alerts, everyone's check-in places, change history (0620) |

Salary is not a permission since 0625 (`attendance.payroll` is gone): see "Who sees salary" below.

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
and the camera when the face check is on. Reasons (owner 2026-12-26, `ATTENDANCE_REASONS`): Mispunch, Forgot to punch, Out for official reason, Work from office,
Work from home, Work from field, Client visit, Exhibition or event, Others. It is a separate download, fetched when somebody reaches for the button.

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
- **Speed** (2026-12-25): the engine runs on WebAssembly (`tfjs-backend-wasm*.wasm`, Apache 2.0, version 4.22.0, the one inside
  face-api 1.7.15), not on the phone's graphics. WebGL prepared itself again at every opening of the app: 14.7 s on the test
  computer against 0.15 s, up to a minute or for ever on phones ("Getting ready…"). Both give the same numbers. Plain
  JavaScript stands in where neither works. The files load while the person looks at Attendance Home and stay in a store of their own
  (`caches` "jewelos-face-1.7.15"), because phones empty the ordinary cache. The button works as soon as the camera shows a
  picture; the first download on a device shows its percentage after the picture is taken. Do not go back to WebGL.
- **Which photo is compared**: always the registered one (up to three pictures taken together, the closest counts), never
  the last selfie. With the face check on, nobody checks in without a registered face. Nobody sees their own registered photo in the app (0620).
- **Who sees photos**: whoever reviews the person (`attendance.review` in store scope, or an approver), one
  photo at a time through `attendance_face_photo`. Never their own approval.
- **Deleting**: `attendance.clear_old_faces()` nightly (pg_cron `attendance-clear-faces`): selfies after 30 days,
  registered faces 30 days after the account is closed.
- **Where it is reviewed**: Team shows **New faces to approve** only while one is waiting; selfies that did not match are alerts under Audit.
- **Limits**: the numbers are made on the phone, so a technical person could forge them, and a good photo of a colleague
  may pass; the kept selfie is what shows it. There is no blink or head-turn test.

Release: apply 0601, then the web; either order is safe (without 0601 the face check is Off). HR starts with "Selfie, and
flag" for some days, approves everyone's face, then chooses "Selfie must match".

## How a day is counted (`attendance.day_rows`)

In order: future → blank; before the profile existed and no punch → Before joining; check-in present → from the
first check-in to the last check-out: ≥ full-day hours Present, ≥ half-day hours Half day, else Short; no check-out on a
past day → No check-out (paid as a half day until corrected); today without check-out → Checked in; holiday → Holiday;
week off (Users week off, `week_off_on`, or a moved day in Setup > People) → Week off; approved leave → Leave / Half-day leave; today
before the cut-off → Not checked in yet; people who do not have to check in → No check-in; otherwise Absent. Late = first
check-in after the shift start (their shift, own or company) plus grace; hours for a full and a half day come from the shift too. A check-in on a week off or holiday is kept and counted as
worked on an off day.

## Shifts (migration 0671, owner 2026-12-30)

Setup > **Shifts**: a shift has a name, its hours and its people (`attendance.shifts`, `attendance.shift_people`).

| How it is counted | Start and end | Late | Full day | Paid |
|---|---|---|---|---|
| **Fixed times** | yes | after the start plus its own grace | the shift's hours | by days |
| **By day** | none | never | the shift's hours (8 for one, 9 for another) | by days |
| **By hours** | none | never | the shift's hours | hours worked; rate per hour = rate per day ÷ the shift's hours |

- **Nobody in a shift changes nothing**: own times under People, else Rules; paid as chosen in Monthly salary (`pay.unit`, kept while in a shift).
- A person is in one shift at a time, **from a day** (the first of the month unless another is chosen, at most three months away). Each day is
  counted by the shift of that day (`attendance.shift_on`). A slip is written in the units of the shift on the last day of the month; days
  under another one count as their share of a full day.
- Changing a shift's hours counts the days already worked in it again, as Rules does. Published slips are copies and stay. To
  change the hours from a certain day, make a new shift and move the people from that day.
- Removing a shift puts its people back on the company's rules from today; the days they worked in it keep it.
- **Mark absent after** is meant for the company's start. A shift that starts up to an hour before it is absent at that time too (start 11:00 with 12:00: absent at
  12:00, 0678, owner 2026-12-31); one starting later gets the same time to come (start 14:00 with 10:00 / 12:00: absent
  from 16:00), an earlier one is not marked sooner, and none later than 23:40 (`attendance.absent_from`).
- Access: `attendance.manage`, for people in their stores. Nobody below the salary master level changes the hours of the shift they are in, or
  moves themselves: that would change their own pay. `audit_logs` has every change, and the person's salary history has every move.
- Reads and writes: `attendance_shifts`, `attendance_shift_save` (stale save = PT409), `attendance_shift_remove`. Tests: `supabase/tests/0671_attendance_shifts.test.sql`.

## Week offs and holidays for some people (migration 0674, owner 2026-12-30)

- `user_profiles.week_off` holds any number of days: `sunday` is every Sunday, `saturday:1,3` the first and third Saturday of the month.
  `week_off_on(week_off, day)` is the only rule; attendance, task availability, coverage and daily checklists ask it, and
  `packages/core/src/weekOff.ts` mirrors it. A change counts earlier days again, as before.
- A holiday is for everyone, one store (`branch_id`), or chosen departments and people (`department_ids`, `person_ids`, `except_ids`):
  `attendance.holiday_applies`. A department means whoever is in it, so new people have its holidays. Several such holidays can be on one day.
  `attendance_holiday_set` saves; "Departments or people" with nobody chosen is refused, never a holiday for everyone.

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

**A buddy who is absent too** (0678). Primary buddy, else secondary buddy, else the task waits under Coverage required. When the
person covering a task becomes absent, however it is recorded, a task not started yet moves to the next one who is there; when a buddy
comes in after all, they get the tasks that were waiting for one (`attendance.pass_on_cover`, trigger `user_availability_cover_follows`).
The check-in of the person whose task it is still brings it back. This is for tasks; an FMS step already handed to a buddy stays there.
Without a buddy in Users nothing can be handed over: the task waits for somebody.

**Not too late (migration 0679).** A repeating task whose deadline has already passed is not handed to a buddy, who would be
late for it at once: it needs coverage, is with nobody and is in nobody's figures or penalty points. One-time work is handed over
all the same.

## Salary (migrations 0625 and 0626, owner 2026-12-25)

A salary is one amount, the monthly gross. There is no Part A and Part B (0626). Two slips show the same figures, each one A4
page on the letterhead (`SalarySheetView.tsx`, `SHEET_PRINT`): **Salary slip**, as companies give it, and **Detailed slip**,
which explains each figure. `attendance.slip` works everything out; the browser only shows it.

**Entered per person** (Salary > Monthly salary): the monthly gross. Optional: paid by Hours instead of Days (a shift decides this for its people), a PF / PT
group, the date of joining.

| Line | How it is counted |
|---|---|
| Rate per day | gross ÷ days in the month, so a full month pays exactly the gross (Setup > Rules can make it ÷ 30) |
| Rate per hour | rate per day ÷ hours of a full day (the person's shift, else Setup > Rules) |
| Actual working days | days present + ½ half days + week offs + holidays + tour + approved leave (Rules) + days somebody was left out of check-in, less the late cut. Only since the person's attendance started: earlier days, and days nobody recorded, pay nothing (0675). Hours: the hours worked, a full day for each paid day off. Nothing before the joining date |
| Late cut | off until set in Slip details: every N late days cost so many days |
| Salary earned | gross ÷ days × actual working days, in whole rupees |
| Basic, HRA, Other allowances | Basic is a percent of the salary earned (the group's, or Slip details for people in no group), HRA a percent of Basic (Slip details), Other allowances the rest. 50 and 50 to start with |
| Extra paid days | 0; Slip details can add paid days every month. Approved leave is then not paid by itself |
| PF | the group's percent of Basic, on at most the group's limit |
| PT | the group's amount, its own amount in February |
| ESIC | percent of the salary earned, only for groups that cut it |
| Incentive, OT, arrears, voucher, last month balance, other deductions | typed for one month (slip > Change this month) |

The rules of a group are what HR enters; JewelOS does not follow the law by itself. Slips published in two parts before 0626
are shown as one salary (`oneSalary`). `pay.cheque_amount` and the `_b` columns of `pay_adjustments` are no longer used.
"Publish slips" (after the month ends) keeps a copy per person in `attendance.payslips` and notifies each person;
publishing again replaces it. Salaries, groups and rules changed later do not change a published slip.
The "Publish slips" menu works on the people ticked in the list (**Publish selected**, **Unpublish selected**) or on everyone
shown (**Publish all**, **Unpublish all**). Unpublishing (0630, `attendance_salary_unpublish`) needs the same access as changing
that salary, removes the person's copy and closes its unread notification; what had been published stays in `salary_log`.
A saved PDF is named after the person and the month. On an iPhone and in Safari the slip is set closer
(`SHEET_PRINT_CLOSE`), because they print on less paper, so that it stays on one page there too.

### Only recorded attendance is paid (0675, owner 2026-12-30)

`attendance.slip_days` says what each day of a month pays; `attendance.slip` adds it up, so the slip, Payroll and
Salary > **Calculation** (`attendance_salary_days`) cannot differ. A month without a check-in, tour, leave or day left out of
check-in has no slip (`ready` false, `has_attendance` false) and publishing it is refused. Slips published earlier stay until
they are unpublished. A month can be printed and published from the 1st of the next month; nothing is published by itself.
Calculation is open to whoever sees that person's salary, never to the person themselves without that access.

### What counts so far, and pay by hours (0676, owner 2026-12-31)

- Overview and My days show **Counted for salary so far** (`attendance_worked(month, user)`): days, or hours for someone paid
  by hours, out of the month, with the reason for each. It uses the same day rows as the slip and returns no amounts. A
  person reads their own; others need the same right as for reading that person's days.
- A **Fixed times** shift has **Salary is paid by**: **Full and half days** (default) or **Hours worked** (`attendance.shifts.pay_by`).
  Late marks still follow the times. Past days keep the shift they had; the shift's own setting applies to every month not
  yet published.

### Who sees salary

`attendance.salary_level(actor, target, all)`: 0 only the own published slips, 1 sees, 2 changes, 3 master.

- **Directors** see and change by default; two switches turn that off. A Director limited to stores gets those stores.
- **The list**: a person, a role the company made (0631), department or designation, for every store or one, with or without **Can change**.
- **Super Admins** (by role or by Dashboard authority) always see and change everything and decide the list (0627).
- **Salary master**: someone else given the same.
- Nobody but a Super Admin or master changes their own salary. Every refusal is in the database, not only in the menu.
- Amounts are in private tables (`attendance.pay`, `pay_groups`, `pay_adjustments`, `payslips`) without any grant to the
  app; changes are in `attendance.salary_log`. `audit_logs`, which Admins read, says that salary changed, never the amount.
- Whoever has the Supabase dashboard can read the database, and a Super Admin can reset a person's password: this list
  is not a protection against them.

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
  date (`people.since`). Days before show as **Not started**, never absent, and are not paid (0675; until then they were).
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

## Safeguards (migration 0620, owner 2026-12-25)

**What goes with every check-in and check-out** (`phoneFacts.ts`, `attendance_punch(..., p_device)`): the phone's clock, a random id
of that browser or app, whether it is a phone, and from Android app 5 whether the position is a fake one.

| Alert | When | Check-in |
|---|---|---|
| Phone time was changed (critical) | the phone's clock is more than 3 minutes from the server's | refused |
| Fake location app (critical) | Android marks the position as made up; the app asks at every check-in | refused |
| Face did not match (critical) | as in Face check | refused, or accepted with "Selfie, and flag" |
| Two places too far apart (critical) | more than 5 km from the last check-in or check-out, faster than 150 km/h (900 km/h beyond 200 km) | accepted |
| Same phone as someone else (warning) | another person used that phone the same day; computers are shared and do not count | accepted |
| Exactly the same spot every day (warning) | the same coordinates to 10 cm with the same precision on four days | accepted |
| Tried from another place (warning) | outside the allowed circle | refused |

A refusal is an answer (`refused`, `reason`, `message`), never an error, so the try stays on record. The same thing again within an hour
adds to the open alert. Alerts are marked as checked with a note, never by the person they are about, and stay under All.

**What cannot be known.** A browser (every iPhone, and Android without the app) does not say that a position is fake; there the other
signs, the pin and the selfie remain. An app older than app 5 says nothing either. Someone who writes their own requests can lie about
the phone. The recorded time is always the server's, whatever the phone says.

**Places.** `attendance_punches` gives the coordinates, precision, distance and place of each check-in and check-out: a person's day (own,
or for people who see the team), or with `attendance.audit` everyone's day. The coordinates open Google Maps only when pressed.

**Change history.** `attendance_history` lists every audit row of Attendance and of leave and working status: who, when, for whom, before and
after. An approved correction shows the times it replaced. A person's own check-in is not a change. Salary changes are not in it:
they have their own history (0625). `audit_logs` itself hides these rows from anyone without `attendance.audit`, also from Admins.

**Check in first** (Setup > Rules; a switch that is off until someone turns it on, 0621). On, it covers everyone who may check in, set up under
People or not, except people with **Must check in** off and those under **Does not check in**. Until such a person has checked in, only Attendance (with Leave) and
Training Videos open. The app hides the rest and `module_accessible` / `assert_module_enabled` refuse it. Never on a week off, holiday,
approved leave or tour, for a day before the person's start, or for someone with nowhere to check in. A correction HR approves for today
also opens the app. Someone on a night shift stays in for 14 hours from their check-in. Settings and notifications stay readable for the app's own frame.
`attendance.check_in_first` decides (`check_in_covers` holds who and which days); `openBeforeCheckIn` in the web app holds the same list.

**Nobody is set up by hand** (0622). Without own settings under People a person checks in at the locations of their branch in Users, and moves with
it. They have to check in while Check in first is on (`attendance.expected`: from the day it was switched on, not Super Admins, not where the
branch has no location); while it is off nobody without own settings counts as absent. Own settings under People win. The five stores have their
Google Maps position and a radius of 100 m since 0622; the default radius for a new location is 100 m. Setup > Locations lists stores without one.

**Does not check in** (same card, `attendance.check_in_skips`, 0621). People, or everyone with a designation such as Director, also those who join
later. They see no check-in on Home or in Attendance and `attendance_punch` refuses one, they are never marked absent or shown as late to come,
and the Working status shows Present. Monthly pay counts their days as paid; daily and hourly pay need check-ins, so do not add people paid that
way. It works whether the switch is on or off, from the day they are added until the day they are removed; earlier days keep what they were.
Needs **Set up attendance**; a designation needs every store, and only a Super Admin can add themselves. Each change is in Change history.

**Profile photo.** Account menu, All apps on a phone, or Settings > Account & identity: **Add photo**. A 192 px square JPEG without the picture's
hidden data, in `public.profile_photos`, seen by everyone in the company in place of the initials. It has nothing to do with the face check.
The person places the picture in a circle first (`CropPhoto`: drag, pinch, zoom, turn). Since 0631 the same cut is kept at up to
720 px in `full_photo`; `profile_photo_full` gives it to Super Admins only, who open it with a tap on the photo. Photos saved
before have only the small size.
