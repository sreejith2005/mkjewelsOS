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
}>;

export type AttendanceLocation = Readonly<{ id: string; name: string; latitude: number; longitude: number; radius_m: number }>;

export type AttendanceHome = Readonly<{
  me: Readonly<{ id: string; name: string; code: string | null; branch: string | null; designation: string | null; week_off: readonly string[] }>;
  can: Readonly<{ check_in: boolean; view_team: boolean; review: boolean; manage: boolean; payroll: boolean }>;
  settings: Readonly<{ shift_start: string; shift_end: string; grace_minutes: number; max_accuracy_m: number; auto_absent: boolean; absent_after: string }>;
  rule: Readonly<{ check_mode: "assigned" | "anywhere"; allow_outside: boolean; must_check_in: boolean }>;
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
