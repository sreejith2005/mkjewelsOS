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

export type AttendanceHome = Readonly<{
  me: Readonly<{ id: string; name: string; code: string | null; branch: string | null; designation: string | null; week_off: readonly string[] }>;
  can: Readonly<{ check_in: boolean; view_team: boolean; review: boolean; manage: boolean; payroll: boolean }>;
  settings: Readonly<{ shift_start: string; shift_end: string; grace_minutes: number; max_accuracy_m: number; auto_absent: boolean; absent_after: string }>;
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
  people: readonly Readonly<{ id: string; name: string; code: string | null; branch: string | null; days: readonly AttendanceDay[]; totals: AttendanceTotals }>[];
}>;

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
export const ATTENDANCE_REASONS = ["Out for official reason", "Client visit", "Another store", "Exhibition or event", "Vendor or workshop", "Personal work", "Other"] as const;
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
  attendance_location_updated: "Changed a location", attendance_location_removed: "Removed a location", attendance_holiday_added: "Added a holiday", attendance_holiday_removed: "Removed a holiday",
  attendance_person_saved: "Changed a person's rules", attendance_people_enrolled: "Set up a store", attendance_day_changed: "Moved a week off", attendance_approver_added: "Added an approver",
  attendance_approver_removed: "Removed an approver", attendance_salary_published: "Published salary slips", attendance_face_registered: "Registered a face", attendance_face_approve: "Approved a face",
  attendance_face_renew: "Asked for a new face", attendance_face_excuse: "Excused from the face check", attendance_face_mode_changed: "Changed the face check", attendance_face_check_seen: "Checked a selfie",
  attendance_alert_checked: "Checked an alert", attendance_lock_changed: "Changed Check in first", attendance_skip_added: "Left out of check-in", attendance_skip_removed: "Checks in again", attendance_no_show_failed: "Automatic absence failed", attendance_opened_for_everyone: "Opened Attendance for everyone",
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

export type PayBasis = "monthly" | "daily" | "hourly";
export type SalarySlip = Readonly<{
  user_id: string; name: string; code: string | null; month: string; basis: PayBasis | null; rate: number | null; month_days: number;
  paid_days: number; hours: number; counts: Readonly<Record<string, number>>;
  earnings: readonly Readonly<{ label: string; amount: number }>[]; deductions: readonly Readonly<{ label: string; amount: number }>[];
  gross: number; total_deductions: number; net: number; notes: readonly string[]; complete: boolean;
  branch?: string | null; published?: Readonly<{ at: string; net: number; version: number }> | null; published_at?: string; version?: number;
}>;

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
