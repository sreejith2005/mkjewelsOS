/**
 * Attendance (migration 0587): the shapes the public.attendance_* functions return, and the small display rules
 * shared by every screen. Day status, pay and absence are decided on the server (attendance.day_rows, attendance.slip).
 */
export type AttendanceStatus =
  | "present" | "half_day" | "short" | "missing_out" | "working" | "absent" | "leave" | "half_leave"
  | "week_off" | "holiday" | "not_yet" | "upcoming" | "not_joined" | "no_record" | "before_start" | "on_duty";
export type AttendancePlace = "office" | "other_branch" | "outside" | "field" | "regularized" | "tour";

export type AttendanceDay = Readonly<{
  day: string; status: AttendanceStatus; off: "week_off" | "holiday" | null; in: string | null; out: string | null;
  minutes: number | null; late: boolean; place: AttendancePlace | null; regularized: boolean;
  /** In now: the day's latest check-in has no check-out after it (0609). Older servers leave it out. */
  open?: boolean;
}>;

/** Whether the person is in now, also after an earlier check-out and a later check-in. */
export const isInNow = (day: Pick<AttendanceDay, "in" | "out" | "open">): boolean => day.open ?? (Boolean(day.in) && !day.out);

/** One person's check-in facts for a day, for the Working status board (attendance_presence, 0609). */
export type AttendancePresence = Readonly<{ id: string; tracked: boolean; status: AttendanceStatus; in: string | null; out: string | null; open: boolean }>;

/** The statuses recorded in user_availability, which task coverage reads. */
export type AvailabilityStatus = "present" | "absent" | "half_day" | "remote";
export type WorkingStatusKey = AvailabilityStatus | "leave" | "in_now" | "checked_out" | "not_checked_in" | "no_check_in" | "on_duty" | "off";
export type WorkingStatus = Readonly<{
  key: WorkingStatusKey; label: string; tone: "good" | "warn" | "bad" | "muted";
  /** Counts as away: absent, on leave or not checked in. */
  away: boolean;
  /** A check-in on a day recorded as away (approved leave, or a manager's entry made after it). */
  checkedInAnyway: boolean;
}>;

const working = (key: WorkingStatusKey, label: string, tone: WorkingStatus["tone"], away = false, checkedInAnyway = false): WorkingStatus => ({ key, label, tone, away, checkedInAnyway });

/**
 * What the Working status board shows for a person on a day (owner 2026-12-23). A recorded status comes first, since
 * task coverage reads it; a check-in records Present itself (0609), except on approved leave. With nothing recorded,
 * the check-in facts decide for people who check in, so nobody who has to check in shows as Present without having
 * done it. Present stays the default only for people who do not check in.
 */
export function workingStatusOf(entry: Readonly<{ status: AvailabilityStatus; reason?: string | null }> | undefined, presence: AttendancePresence | undefined): WorkingStatus {
  const checkedIn = Boolean(presence?.in);
  if (entry) {
    if (entry.status === "present") return presence?.open ? working("in_now", "In now", "good") : working("present", "Present", "good");
    if (entry.status === "half_day") return working("half_day", "Half day", "warn");
    if (entry.status === "remote") return working("remote", "Remote", "warn");
    return entry.reason?.startsWith("Approved leave ") ? working("leave", "On leave", "bad", true, checkedIn) : working("absent", "Absent", "bad", true, checkedIn);
  }
  if (!presence?.tracked) return working("present", "Present", "good");
  if (presence.open) return working("in_now", "In now", "good");
  if (checkedIn) return working("checked_out", "Checked out", "good");
  switch (presence.status) {
    case "week_off": return working("off", "Week off", "muted");
    case "holiday": return working("off", "Holiday", "muted");
    case "on_duty": return working("on_duty", "On duty", "good");
    case "leave": case "half_leave": return working("leave", "On leave", "bad", true);
    case "not_yet": return working("not_checked_in", "Not checked in yet", "warn", true);
    case "absent": return working("no_check_in", "No check-in", "bad", true);
    default: return working("present", "Present", "good");
  }
}

export type AttendanceLocation = Readonly<{ id: string; name: string; latitude: number; longitude: number; radius_m: number }>;

/** A shift (0671): fixed times, or no fixed times and counted by the day or by the hours worked. */
export type ShiftKind = "fixed" | "days" | "hours";
export type AttendanceShift = Readonly<{ id: string; name: string; kind: ShiftKind; shift_start: string | null; shift_end: string | null; grace_minutes: number; full_day_minutes: number; half_day_minutes: number; /** Fixed times can be paid by the hours worked (0676). */ pay_by?: SalaryUnit }>;

export type AttendanceHome = Readonly<{
  me: Readonly<{ id: string; name: string; code: string | null; branch: string | null; designation: string | null; week_off: readonly string[] }>;
  can: Readonly<{ check_in: boolean; view_team: boolean; review: boolean; manage: boolean; /** Setup > Rules (0675); missing before it, when Set up attendance covered it. */ rules?: boolean; payroll: boolean; /** Sees the team as a Process Coordinator (0664). */ coordinates?: boolean; /** Salary: 0 own slips only, 1 sees, 2 changes, 3 decides who does; and the same over every store (0625). */ salary?: number; salary_all?: number }>;
  settings: Readonly<{ shift_start: string; shift_end: string; grace_minutes: number; max_accuracy_m: number; auto_absent: boolean; absent_after: string; /** The shift they are in today (0671). */ shift?: AttendanceShift | null }>;
  rule: Readonly<{ check_mode: "assigned" | "anywhere"; allow_outside: boolean; must_check_in: boolean; /** Left out of check-in under Setup > Rules (0621). */ skipped?: boolean }>;
  locations: readonly AttendanceLocation[];
  today: AttendanceDay | null;
  punches: readonly Readonly<{ kind: "in" | "out"; at: string; place: AttendancePlace; source: "device" | "regularized"; note: string | null; location: string | null }>[];
  holidays: readonly Readonly<{ day: string; name: string }>[];
  pending_mine: number;
  pending_review: number;
}>;

export type AttendanceTotals = Readonly<Record<"present" | "half_day" | "short" | "missing_out" | "absent" | "no_record" | "leave" | "half_leave" | "week_off" | "holiday" | "late" | "off_day_worked" | "outside" | "minutes", number>>;
export type AttendanceRegister = Readonly<{
  from: string; to: string;
  people: readonly Readonly<{
    id: string; name: string; code: string | null; branch: string | null; days: readonly AttendanceDay[]; totals: AttendanceTotals;
    /** 0664. `mine`: in a department the signed-in Process Coordinator has. */ department?: string | null; mine?: boolean;
  }>[];
}>;

type DayFacts = Pick<AttendanceDay, "status" | "in" | "out" | "open" | "late" | "place">;
export type TeamDayGroup = Readonly<{ id: string; label: string; has: (day: DayFacts) => boolean }>;
const byStatus = (id: string, label: string, ...statuses: readonly AttendanceStatus[]): TeamDayGroup => ({ id, label, has: (day) => statuses.includes(day.status) });
/** Counted in "of N expected": everyone due today, and anyone who came on a day off. */
export const isExpectedToday = (day: Pick<AttendanceDay, "status" | "in">): boolean => Boolean(day.in) || !["week_off", "holiday", "not_joined", "before_start", "no_record"].includes(day.status);
/**
 * Team > Register, today: the figure and the list behind it use the same rule. Everyone is in one of these;
 * Late overlaps, as people who are late are also in or checked out.
 */
export const TEAM_TODAY_GROUPS = {
  in_now: { id: "in_now", label: "In now", has: isInNow },
  late: { id: "late", label: "Late today", has: (day) => day.late },
  leave: byStatus("leave", "On leave", "leave", "half_leave"),
  absent: byStatus("absent", "Absent today", "absent"),
  not_in: byStatus("not_in", "Not in yet", "not_yet"),
  checked_out: { id: "checked_out", label: "Checked out", has: (day) => Boolean(day.in) && !isInNow(day) },
  on_duty: { id: "on_duty", label: "On duty", has: (day) => day.status === "on_duty" && !day.in },
  off: { id: "off", label: "Off today", has: (day) => (day.status === "week_off" || day.status === "holiday") && !day.in },
  no_check_in: { id: "no_check_in", label: "Does not check in", has: (day) => ["no_record", "not_joined", "before_start"].includes(day.status) && !day.in },
} as const satisfies Readonly<Record<string, TeamDayGroup>>;
/** Team > Register, a period: the days behind each total (the same rules as attendance_register's totals). */
export const TEAM_PERIOD_GROUPS = {
  present: byStatus("present", "Present", "present"),
  half: byStatus("half", "Half / short", "half_day", "short", "missing_out"),
  absent: byStatus("absent", "Absent", "absent"),
  leave: byStatus("leave", "Leave", "leave", "half_leave"),
  late: { id: "late", label: "Late", has: (day) => day.late },
  away: { id: "away", label: "Away / visits", has: (day) => day.place === "other_branch" || day.place === "outside" || day.place === "field" },
} as const satisfies Readonly<Record<string, TeamDayGroup>>;
/** My days and the month's figures on Overview. */
export const MY_DAY_GROUPS = {
  present: byStatus("present", "Present", "present", "on_duty"),
  late: { id: "late", label: "Late", has: (day) => day.late },
  half: byStatus("half", "Half, short or no check-out", "half_day", "short", "missing_out"),
  leave: byStatus("leave", "Leave", "leave", "half_leave"),
  absent: byStatus("absent", "Absent", "absent"),
  off: byStatus("off", "Off", "week_off", "holiday"),
  fix: byStatus("fix", "To fix", "missing_out", "short"),
} as const satisfies Readonly<Record<string, TeamDayGroup>>;
export type MyDayGroup = keyof typeof MY_DAY_GROUPS;

/** One person today, for a Process Coordinator's Home (attendance_team_today, 0664). */
export type TeamMemberToday = Readonly<{
  id: string; name: string; branch: string | null; department: string | null; /** In a department this coordinator has. */ mine: boolean;
  /** Has to check in today. */ expected: boolean; status: AttendanceStatus; in: string | null; late: boolean;
}>;
export type TeamToday = Readonly<{ day: string; people: readonly TeamMemberToday[] }>;
/** Who has checked in, who still has to, and who is off today. People who do not have to check in are in none of them until they do. */
export function teamCheckIns(people: readonly TeamMemberToday[]): Readonly<Record<"checkedIn" | "waiting" | "off", readonly TeamMemberToday[]>> {
  const out = people.filter((person) => !person.in);
  return {
    checkedIn: people.filter((person) => person.in),
    waiting: out.filter((person) => person.expected && (person.status === "not_yet" || person.status === "absent")),
    off: out.filter((person) => ["leave", "half_leave", "week_off", "holiday", "on_duty"].includes(person.status)),
  };
}

export type AttendanceRequest = Readonly<{
  id: string; kind: "correction" | "on_duty"; to_day: string | null; place: string | null;
  user_id: string; name: string; branch: string | null; day: string; check_in: string | null; check_out: string | null;
  reason: string; status: "pending" | "approved" | "rejected" | "cancelled"; created_at: string; reviewed_at: string | null;
  review_note: string | null; reviewer: string | null; recorded: Readonly<{ in: string | null; out: string | null }> | null;
}>;

/** The face check (migration 0601): a selfie at check-in and check-out, compared by the database. */
export type FaceMode = "off" | "record" | "require";
export type FaceStatus = "none" | "pending" | "approved" | "excused";
export type FaceState = Readonly<{ mode: FaceMode; mine: FaceStatus; reviewer: boolean; to_review: number }>;
export type FaceWaiting = Readonly<{ user_id: string; name: string; branch: string | null; at: string }>;
export type FaceCheckRow = Readonly<{ id: string; user_id: string; name: string; branch: string | null; at: string; kind: "in" | "out"; result: "matched" | "waiting" | "not_matched" | "refused"; photo: boolean; reviewed: boolean }>;
export type FaceReview = Readonly<{ status: FaceStatus | null; waiting: readonly FaceWaiting[]; checks: readonly FaceCheckRow[] }>;
/** Whether this person's next check-in needs a selfie. The database asks for it too. */
export const needsSelfie = (state: Pick<FaceState, "mode" | "mine">): boolean => state.mode !== "off" && state.mine !== "excused";

/** Offered on the check-in screen; saved at the start of the note. */
export const ATTENDANCE_REASONS = ["Mispunch", "Forgot to punch", "Out for official reason", "Work from office", "Work from home", "Work from field", "Client visit", "Exhibition or event", "Others"] as const;
export const punchNote = (reason: string, remarks: string): string => [reason, remarks.trim()].filter(Boolean).join(": ").slice(0, 300);

/** One check-in or check-out with where it was made (0620). `replaced`: a correction took its place. */
export type AttendancePunch = Readonly<{
  id: string; user_id: string; name: string; branch: string | null; day: string; kind: "in" | "out"; at: string; source: "device" | "regularized"; place: AttendancePlace;
  location: Omit<AttendanceLocation, "id"> | null; latitude: number | null; longitude: number | null; accuracy: number | null; distance: number | null; note: string | null; replaced: boolean;
}>;
export type AttendanceAlertKind = "clock_changed" | "fake_location" | "face_refused" | "face_not_matched" | "too_far_apart" | "shared_phone" | "same_position" | "away";
export type AttendanceAlert = Readonly<{
  id: string; user_id: string; name: string; branch: string | null; kind: AttendanceAlertKind; severity: "critical" | "warning"; punch: "in" | "out" | null; at: string; tries: number;
  details: Readonly<Record<string, unknown>>; latitude: number | null; longitude: number | null; accuracy: number | null; check: string | null; accepted: boolean; mine: boolean;
  checked_at: string | null; checked_by: string | null; note: string | null;
}>;
export const ATTENDANCE_ALERT: Readonly<Record<AttendanceAlertKind, string>> = {
  clock_changed: "Phone time was changed", fake_location: "Fake location app", face_refused: "Face did not match", face_not_matched: "Face did not match",
  too_far_apart: "Two places too far apart", shared_phone: "Same phone as someone else", same_position: "Exactly the same spot every day", away: "Tried from another place",
};
/** The alert in one line: what the phone or the place showed. */
export function alertDetail(alert: Pick<AttendanceAlert, "kind" | "details">): string {
  const number = (key: string) => Number(alert.details[key]) || 0;
  switch (alert.kind) {
    case "clock_changed": {
      const off = number("off_seconds"); const minutes = Math.round(Math.abs(off) / 60);
      const size = minutes >= 2880 ? `${Math.round(minutes / 1440)} days` : minutes >= 120 ? `${Math.round(minutes / 60)} hours` : `${minutes} minutes`;
      return `Phone was ${size} ${off > 0 ? "ahead" : "behind"}`;
    }
    case "too_far_apart": return `${Math.round(number("metres") / 1000).toLocaleString("en-IN")} km in ${number("minutes").toLocaleString("en-IN")} min`;
    case "shared_phone": return `Also used by ${String(alert.details.with ?? "someone else")}`;
    case "same_position": return `${number("days")} days at the same coordinates`;
    case "away": return String(alert.details.message ?? "").split(". ")[0] ?? "";
    default: return "";
  }
}

/** One recorded change of attendance or leave: who, for whom, before and after (0620). */
export type AttendanceChange = Readonly<{ id: string; at: string; action: string; module: string; actor_id: string | null; actor: string | null; person_id: string | null; person: string | null; old: Readonly<Record<string, unknown>> | null; new: Readonly<Record<string, unknown>> | null }>;
const CHANGE: Readonly<Record<string, string>> = {
  attendance_request_created: "Asked for a correction", attendance_request_cancelled: "Cancelled a request", attendance_request_approved: "Approved a request", attendance_request_rejected: "Rejected a request",
  attendance_on_duty_requested: "Asked for tour / on duty", attendance_settings_saved: "Changed the rules", attendance_start_changed: "Changed the start date", attendance_location_created: "Added a location",
  attendance_location_updated: "Changed a location", attendance_location_removed: "Removed a location", attendance_holiday_added: "Added a holiday", attendance_holiday_removed: "Removed a holiday", attendance_holiday_changed: "Changed a holiday",
  attendance_person_saved: "Changed a person's rules", attendance_people_enrolled: "Set up a store", attendance_day_changed: "Moved a week off", attendance_shift_saved: "Saved a shift", attendance_shift_removed: "Removed a shift", attendance_approver_added: "Added an approver",
  attendance_approver_removed: "Removed an approver", attendance_salary_published: "Published salary slips", attendance_salary_slip_unpublished: "Unpublished a salary slip", attendance_salary_pay_changed: "Changed a salary", attendance_salary_month_changed: "Changed a month's salary", attendance_salary_group_changed: "Changed a PF / PT group", attendance_salary_group_removed: "Removed a PF / PT group", attendance_salary_settings_changed: "Changed the salary slip details", attendance_salary_access_changed: "Changed who sees salary", attendance_salary_access_removed: "Took someone off the salary list", attendance_face_registered: "Registered a face", attendance_face_approve: "Approved a face",
  attendance_face_renew: "Asked for a new face", attendance_face_excuse: "Excused from the face check", attendance_face_mode_changed: "Changed the face check", attendance_face_check_seen: "Checked a selfie",
  attendance_alert_checked: "Checked an alert", attendance_lock_changed: "Changed Check in first", attendance_coordinators_changed: "Changed what Process Coordinators see", attendance_skip_added: "Left out of check-in", attendance_skip_removed: "Checks in again", attendance_no_show_failed: "Automatic absence failed", attendance_opened_for_everyone: "Opened Attendance for everyone",
  leave_submitted: "Applied for leave", leave_edited: "Edited leave", leave_reviewed: "Decided leave", leave_handover_submitted: "Sent a leave handover", leave_deleted: "Deleted a leave request",
  leave_deletion_availability_reconciled: "Working status after a deleted leave", availability_recorded: "Changed working status", weekly_off_availability_recorded: "Week off recorded", weekly_off_availability_removed: "Week off removed",
};
export const changeTitle = (action: string): string => CHANGE[action] ?? (action.replace(/^attendance_/, "").replace(/_/g, " ").replace(/^./, (letter) => letter.toUpperCase()));
const QUIET = new Set(["id", "user_profile_id", "applicant_id", "tenant_id", "updated_at", "created_at", "updated_by", "created_by", "reviewed_at", "reviewed_by", "version", "action", "reference_code"]);
/** Always shown, also when the change left them alone: which day and what it was about. */
const ABOUT = new Set(["work_date", "to_date", "check_in_at", "check_out_at", "leave_start", "leave_end", "date", "day", "reason", "place"]);
/** The fields a change altered, oldest value first. Times are left as recorded for the screen to show. */
export function changedFields(change: Pick<AttendanceChange, "old" | "new">): readonly Readonly<{ field: string; before: unknown; after: unknown }>[] {
  const keys = [...new Set([...Object.keys(change.old ?? {}), ...Object.keys(change.new ?? {})])].filter((key) => !QUIET.has(key) && !/_id$/.test(key));
  return keys.map((field) => ({ field, before: change.old?.[field] ?? null, after: change.new?.[field] ?? null }))
    .map((item) => ABOUT.has(item.field) && JSON.stringify(item.before) === JSON.stringify(item.after) ? { ...item, before: null } : item)
    .filter((item) => item.after !== null || item.before !== null ? ABOUT.has(item.field) || JSON.stringify(item.before) !== JSON.stringify(item.after) : false);
}

export type SalaryUnit = "days" | "hours";
type SlipHead = Readonly<{
  /** The franchise whose slip details and letterhead it is on; none for the common ones (0694). */ franchise_id?: string | null;
  user_id: string; name: string; code: string | null; designation: string | null; department: string | null; joined_on: string | null; month: string; unit: SalaryUnit;
  /** Has a salary and attendance in the month (0675): there is something to pay and to publish. */ ready: boolean; salary_set?: boolean; has_attendance?: boolean; complete: boolean; group: string | null; full_day_hours: number; divisor: number;
  units: Readonly<{ total: number; present: number; late: number; effective: number; credit: number; absent: number; open: number }>;
  counts: Readonly<Record<string, number>>;
  gross: number; net: number; note: string | null; notes: readonly string[];
  prepared_by?: string | null; approved_by?: string | null;
  branch?: string | null; can_change?: boolean; published?: Readonly<{ at: string; net: number; version: number }> | null; published_at?: string; version?: number;
}>;
/** One person's salary for a month (attendance.slip, 0626). `units` counts days, or hours for someone paid by the hour. */
export type SalarySlip = SlipHead & Readonly<{
  sheet: 2; rate: number; earned: number; basic_percent: number; hra_percent: number;
  earnings: Readonly<{ basic: number; hra: number; other: number; incentive: number; ot: number; leave: number; arrears: number; voucher: number; total: number }>;
  deductions: Readonly<{ other: number; pf: number; pt: number; esic: number; total: number; pf_percent: number; pf_base: number; esic_percent: number }>;
  balance: number; adjust?: SalaryAdjust;
}>;
/** One day of a salary (attendance_salary_days, 0675): `paid` and `extra` in days, or hours for someone paid by the hour. */
export type SalaryDay = Readonly<{ day: string; status: AttendanceStatus | "no_data"; off: "week_off" | "holiday" | null; in: string | null; out: string | null; minutes: number | null; late: boolean; paid: number; extra: number }>;
/** A month in days or hours, as the salary counts it, without any amount (attendance_worked, 0676). */
export type AttendanceWorked = Readonly<{ month: string; unit: SalaryUnit; shift: string | null; full_day_hours: number; units: SalarySlip["units"]; counts: SalarySlip["counts"]; days: readonly SalaryDay[] }>;
type Pair = readonly [a: number, b: number];
/** Slips worked out by 0625, in two parts. */
export type SplitSalarySlip = SlipHead & Readonly<{
  sheet: 1; rate: readonly [a: number, b: number, both: number]; earned: readonly [a: number, b: number, both: number];
  deductions: Readonly<{ pt: number; pf: number; esic: number; other: number; total: number; pf_percent: number; esic_percent: number }>;
  additions: Readonly<{ arrears: Pair; voucher: Pair; ot: Pair; leave: Pair; total: Pair }>; balance: Pair;
}>;
/** Slips published before 0625 hold only their totals in this form. */
export type OldSalarySlip = Readonly<{ sheet?: undefined; user_id: string; name: string; month: string; paid_days: number; gross: number; net: number; published_at?: string }>;
export type StoredSalarySlip = SalarySlip | SplitSalarySlip | OldSalarySlip;
/** A slip in two parts as one salary: the parts together, split into Basic, HRA and Other allowances. */
export function oneSalary(slip: SplitSalarySlip): SalarySlip {
  const { additions: a, balance, deductions, earned, rate, sheet: _parts, ...head } = slip;
  const both = (pair: Pair) => Math.round((pair[0] + pair[1]) * 100) / 100;
  const basic = Math.round(earned[2] * 0.5); const hra = Math.round(basic * 0.5);
  return {
    ...head, sheet: 2, rate: rate[2], earned: earned[2], basic_percent: 50, hra_percent: 50, balance: both(balance), deductions: { ...deductions, pf_base: 0 },
    earnings: { basic, hra, other: Math.round((earned[2] - basic - hra) * 100) / 100, incentive: 0, ot: both(a.ot), leave: both(a.leave), arrears: both(a.arrears), voucher: both(a.voucher), total: Math.round((earned[2] + a.total[0] + a.total[1]) * 100) / 100 },
  };
}
export type SalaryAdjust = Readonly<{ arrears_a: number; voucher_a: number; ot_a: number; incentive: number; balance_a: number; other_deduction: number; note: string }>;
export type SalaryPerson = Readonly<{
  id: string; name: string; code: string | null; branch: string | null; department: string | null; designation: string | null;
  unit: SalaryUnit; gross: number | null; joined_on: string | null; group_id: string | null; can_change: boolean; /** Their shift today; it decides "Paid by" and the hours of a day (0671). */ shift?: AttendanceShift | null;
  /** As their franchise counts them (0694). */ full_day_hours?: number; month_days?: "calendar" | "fixed_30";
}>;
export type SalaryPeople = Readonly<{ level: number; all: number; full_day_hours: number; month_days: "calendar" | "fixed_30"; groups: readonly Readonly<{ id: string; name: string }>[]; people: readonly SalaryPerson[] }>;
export type SalaryGroup = Readonly<{
  id: string | null; name: string; basic_percent: number; pf_percent: number; pf_cap: number | null; pt_amount: number; pt_february: number; esic_percent: number; esic_limit: number | null; members: readonly string[];
}>;
export type SalaryLetterhead = Readonly<Partial<Record<"company" | "cin" | "address" | "phone" | "email" | "website" | "instagram" | "facebook" | "approved_by" | "logo", string>>>;
/** The common letterhead under "common", a franchise's own under its id (0694). */
export type SalaryLetterheads = Readonly<Record<string, SalaryLetterhead>>;
export const letterheadOf = (heads: SalaryLetterheads, slip: unknown): SalaryLetterhead =>
  heads[(slip as { franchise_id?: string | null }).franchise_id ?? ""] ?? heads.common ?? {};
export type SalarySettings = Readonly<{ basic_percent: number; hra_percent: number; leave_credit: number; late_count: number; late_days: number; letterhead: SalaryLetterhead; month_days: "calendar" | "fixed_30" }>;
type Named = Readonly<{ id: string; name: string }>;
export type SalaryAccessKind = "person" | "department" | "designation" | "role";
export type SalaryAccess = Readonly<{
  has_master: boolean; directors: boolean; directors_change: boolean; director_names: readonly string[];
  rules: readonly Readonly<{ id: string; /** Whom it is for (0676). */ target?: string; branch_id?: string | null; kind: SalaryAccessKind; name: string; of: string | null; branch: string | null; can_change: boolean; is_master: boolean; people: number | null }>[];
  people: readonly Named[]; departments: readonly Named[]; designations: readonly Named[]; branches: readonly Named[];
  /** Roles the company made (0631). */ roles?: readonly Named[];
}>;

/** What a monthly salary comes to per day and per hour, as the sheet counts it. */
export function salaryRates(gross: number, monthDays: number, fullDayHours: number): Readonly<{ day: number; hour: number }> {
  const day = monthDays > 0 ? gross / monthDays : 0;
  return { day, hour: fullDayHours > 0 ? day / fullDayHours : 0 };
}

const ONES = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];
const below100 = (value: number): string => value < 20 ? ONES[value] ?? "" : `${TENS[Math.floor(value / 10)] ?? ""}${value % 10 ? `-${(ONES[value % 10] ?? "").toLowerCase()}` : ""}`;
function whole(value: number): string {
  const parts: string[] = [];
  let rest = value;
  for (const [size, name] of [[10_000_000, "Crore"], [100_000, "Lakh"], [1_000, "Thousand"], [100, "Hundred"]] as const) {
    if (rest >= size) { parts.push(`${whole(Math.floor(rest / size))} ${name}`); rest %= size; }
  }
  if (rest) parts.push(`${parts.length ? "and " : ""}${below100(rest)}`);
  return parts.join(" ");
}
/** "Forty-one Thousand Four Hundred and Sixty-six Rupees and Sixty-seven Paise Only" */
export function rupeesInWords(amount: number): string {
  const paise = Math.round(Math.abs(amount) * 100);
  const rupees = Math.floor(paise / 100);
  const rest = paise % 100;
  return `${amount < 0 && paise ? "Minus " : ""}${rupees ? whole(rupees) : "Zero"} ${rupees === 1 ? "Rupee" : "Rupees"}${rest ? ` and ${below100(rest)} Paise` : ""} Only`;
}

export const ATTENDANCE_STATUS: Readonly<Record<AttendanceStatus, Readonly<{ label: string; code: string; tone: "good" | "warn" | "bad" | "muted" | "info" }>>> = {
  present: { label: "Present", code: "P", tone: "good" },
  half_day: { label: "Half day", code: "H", tone: "warn" },
  short: { label: "Short day", code: "S", tone: "warn" },
  missing_out: { label: "No check-out", code: "M", tone: "warn" },
  working: { label: "Checked in", code: "•", tone: "info" },
  absent: { label: "Absent", code: "A", tone: "bad" },
  leave: { label: "Leave", code: "L", tone: "info" },
  half_leave: { label: "Half-day leave", code: "HL", tone: "info" },
  week_off: { label: "Week off", code: "W", tone: "muted" },
  holiday: { label: "Holiday", code: "HO", tone: "muted" },
  not_yet: { label: "Not checked in yet", code: "·", tone: "muted" },
  upcoming: { label: "", code: "", tone: "muted" },
  not_joined: { label: "Before joining", code: "–", tone: "muted" },
  no_record: { label: "No check-in", code: "–", tone: "muted" },
  before_start: { label: "Not started", code: "", tone: "muted" },
  on_duty: { label: "On duty", code: "OD", tone: "good" },
};

export const ATTENDANCE_PLACE: Readonly<Record<AttendancePlace, string>> = {
  office: "At location", other_branch: "Other store", outside: "Visit outside", field: "Anywhere", regularized: "Corrected", tour: "Tour / on duty",
};

/** Straight-line distance in metres (same formula as attendance.distance_m on the server). */
export function distanceMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const rad = (value: number) => (value * Math.PI) / 180;
  const a = Math.sin(rad(lat2 - lat1) / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(rad(lng2 - lng1) / 2) ** 2;
  return Math.round(2 * 6371000 * Math.asin(Math.sqrt(a)));
}

/** The nearest allowed location and whether the person is inside it, for the check-in screen's hint. */
export function nearestLocation(locations: readonly AttendanceLocation[], latitude: number, longitude: number):
  Readonly<{ location: AttendanceLocation; distance: number; inside: boolean }> | null {
  let best: { location: AttendanceLocation; distance: number; inside: boolean } | null = null;
  for (const location of locations) {
    const distance = distanceMeters(latitude, longitude, Number(location.latitude), Number(location.longitude));
    if (!best || distance < best.distance) best = { location, distance, inside: distance <= location.radius_m };
  }
  return best;
}

export function formatWorked(minutes: number | null | undefined): string {
  if (minutes === null || minutes === undefined || minutes <= 0) return "";
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return hours ? `${hours}h ${String(rest).padStart(2, "0")}m` : `${rest}m`;
}

/** First and last day (YYYY-MM-DD) of the month containing `iso`, and of the week (Monday start). */
export function monthRange(iso: string): Readonly<{ from: string; to: string }> {
  const [y, m] = iso.split("-").map(Number) as [number, number];
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${y}-${String(m).padStart(2, "0")}-01`, to: `${y}-${String(m).padStart(2, "0")}-${String(last).padStart(2, "0")}` };
}
export function weekRange(iso: string): Readonly<{ from: string; to: string }> {
  const date = new Date(`${iso}T00:00:00Z`);
  const offset = (date.getUTCDay() + 6) % 7;
  const start = new Date(date.getTime() - offset * 86400000);
  const end = new Date(start.getTime() + 6 * 86400000);
  return { from: start.toISOString().slice(0, 10), to: end.toISOString().slice(0, 10) };
}
export function shiftDays(iso: string, days: number): string {
  return new Date(new Date(`${iso}T00:00:00Z`).getTime() + days * 86400000).toISOString().slice(0, 10);
}
export function shiftMonths(iso: string, months: number): string {
  const [y, m] = iso.split("-").map(Number) as [number, number];
  const date = new Date(Date.UTC(y, m - 1 + months, 1));
  return date.toISOString().slice(0, 10);
}

/** The kinds of days a salary is counted from, in the order they are explained (0675). */
const SALARY_DAY_KINDS = [
  { id: "full", label: "Full days", statuses: ["present"] }, { id: "half", label: "Half days", statuses: ["half_day"] }, { id: "short", label: "Less than half a day", statuses: ["short"] },
  { id: "no_out", label: "No check-out, half a day until corrected", statuses: ["missing_out"] }, { id: "duty", label: "Tour / on duty", statuses: ["on_duty"] },
  { id: "leave", label: "Approved leave", statuses: ["leave", "half_leave"] }, { id: "off_worked", label: "Week offs and holidays worked", statuses: [] }, { id: "off", label: "Week offs and holidays", statuses: ["week_off", "holiday"] },
  { id: "excused", label: "Does not have to check in", statuses: ["no_record"] }, { id: "absent", label: "Absent", statuses: ["absent"] },
  { id: "no_data", label: "No attendance record", statuses: ["before_start", "no_data"] }, { id: "not_joined", label: "Before joining", statuses: ["not_joined"] }, { id: "open", label: "Still to come", statuses: ["working", "not_yet", "upcoming"] },
] as const satisfies readonly Readonly<{ id: string; label: string; statuses: readonly SalaryDay["status"][] }>[];
export type SalaryDayGroup = Readonly<{ id: (typeof SALARY_DAY_KINDS)[number]["id"]; label: string; days: number; paid: number }>;
const cents = (value: number) => Math.round(value * 100) / 100;
/** The days of a month by kind, with what each kind pays in days or hours. Kinds with no day are left out. */
export function salaryDayGroups(days: readonly SalaryDay[]): readonly SalaryDayGroup[] {
  const kind = (day: SalaryDay) => day.off && day.in ? "off_worked" : SALARY_DAY_KINDS.find((item) => (item.statuses as readonly string[]).includes(day.status))?.id;
  return SALARY_DAY_KINDS.map(({ id, label }) => { const of = days.filter((day) => kind(day) === id); return { id, label, days: of.length, paid: cents(of.reduce((sum, day) => sum + day.paid, 0)) }; }).filter((group) => group.days > 0);
}
