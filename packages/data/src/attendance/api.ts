import { getSupabase as db } from "@jewelos/api-client/client";
import type { Json } from "@jewelos/api-client";
import type { AttendanceAlert, AttendanceChange, AttendanceDay, AttendanceHome, AttendancePunch, AttendancePresence, AttendanceRegister, AttendanceRequest, AttendanceShift, AttendanceWorked, FaceMode, FaceReview, FaceState, TeamToday } from "@jewelos/core/attendance";
import type { AttendanceFunctions } from "@jewelos/core/attendance/rpc";

// Every call goes through the audited public.attendance_* functions of migration 0587; nothing reads the tables.
// Casts below: the JSON shapes are built by those functions and described in @jewelos/core/attendance.
type Name = keyof AttendanceFunctions;
async function call<T, N extends Name = Name>(name: N, args?: AttendanceFunctions[N]["Args"]): Promise<T> {
  const { data, error } = await db().rpc(name, args);
  if (error) throw error;
  return data as unknown as T;
}

export type AttendanceSettings = Readonly<{
  shift_start: string; shift_end: string; grace_minutes: number; full_day_minutes: number; half_day_minutes: number;
  default_radius_m: number; max_accuracy_m: number; auto_absent: boolean; absent_after: string; month_days: "calendar" | "fixed_30";
  paid_leave: boolean; pay_off_day_work: boolean; version: number;
}>;
export type HolidayScope = Readonly<{ department_ids: readonly string[]; person_ids: readonly string[]; /** People of those departments who do not have it. */ except_ids: readonly string[] }>;
export type Holiday = Readonly<{ id: string; day: string; name: string; branch_id: string | null; branch: string | null; /** For one franchise (0694). */ franchise_id?: string | null; franchise?: string | null }> & Partial<HolidayScope>;
export type AttendanceSetup = Readonly<{
  settings: AttendanceSettings;
  locations: readonly Readonly<{ id: string; name: string; branch_id: string | null; branch: string | null; latitude: number; longitude: number; radius_m: number; people: number }>[];
  /** Without departments and people it is for everyone, or for one store (0674). */
  holidays: readonly Holiday[];
  branches: readonly Readonly<{ id: string; name: string }>[];
  departments: readonly Readonly<{ id: string; name: string; branch: string | null }>[];
  approvers: readonly Readonly<{ id: string; approver_id: string; approver: string; branch_id: string | null; branch: string | null; department_id: string | null; department: string | null }>[];
  started_on: string;
  franchises?: readonly Readonly<{ id: string; name: string }>[];
  /** Whether Process Coordinators see the team, and who they are (0664). Older servers leave it out. */
  coordinators?: Readonly<{ on: boolean; names: readonly string[] }>;
}>;
export type AttendancePerson = Readonly<{
  id: string; name: string; code: string | null; role: string; branch_id: string | null; branch: string | null; week_off: readonly string[];
  /** Names of the locations they check in at now, whether they are left out of check-in, and whether they have to today (0622). */ places?: readonly string[]; skipped?: boolean; expected?: boolean;
  set_up: boolean; check_mode: "assigned" | "anywhere"; allow_outside: boolean; must_check_in: boolean; shift_start: string | null; shift_end: string | null;
  location_ids: readonly string[];
  department_id: string | null; department: string | null; branch_ids: readonly string[]; since: string | null;
  /** Their shift today (0671). */ shift?: AttendanceShift | null;
}>;
/** A shift under Setup > Shifts; a member whose day is still to come starts then. */
export type ShiftSetup = AttendanceShift & Readonly<{ version: number; members: readonly Readonly<{ id: string; name: string; from: string; can_change: boolean }>[] }>;
export type ShiftChanges = Omit<AttendanceShift, "id"> & Readonly<{ id: string | null; version: number | null; /** The day from which people join or leave. */ from: string; add: readonly string[]; remove: readonly string[] }>;
export type PersonChanges = Partial<{
  check_mode: "assigned" | "anywhere"; allow_outside: boolean; must_check_in: boolean; shift_start: string | null; shift_end: string | null;
  location_ids: readonly string[]; branch_ids: readonly string[];
}>;

export const loadAttendanceHome = () => call<AttendanceHome>("attendance_home");
export type Selfie = Readonly<{ descriptor: readonly number[]; photo: string }>;
type Punched = Readonly<{ kind: "in" | "out"; at: string; place: string; distance_m: number | null; late: boolean; location: string | null; face?: "matched" | "waiting" | "not_matched" }>;
/** What the phone says about itself (0620): its clock, a random id for this browser or app, and, from the Android app, whether the position is a fake one. */
export type PhoneFacts = Readonly<{ clock: string; phone: boolean; id?: string; mock?: boolean }>;
/** Sent to the window after a check-in or check-out, so the rest of the app opens at once. */
export const ATTENDANCE_PUNCHED = "jewelos-attendance-punched";
type Refused = Readonly<{ refused: true; reason?: "clock" | "fake_location" | "away" | "face"; message?: string }>;
export async function attendancePunch(kind: "in" | "out", latitude: number, longitude: number, accuracy: number | null, note?: string, selfie?: Selfie, phone?: PhoneFacts): Promise<Punched> {
  const args = { p_kind: kind, p_latitude: latitude, p_longitude: longitude, p_accuracy: accuracy, ...(note ? { p_note: note } : {}), ...(selfie ? { p_face: selfie as unknown as Json } : {}) };
  let result: Punched | Refused;
  try { result = await call<Punched | Refused>("attendance_punch", phone ? { ...args, p_device: phone as unknown as Json } : args); }
  catch (cause) {
    // Before migration 0620 is applied the database takes no phone facts.
    if (!phone || (cause as { code?: unknown } | null)?.code !== "PGRST202") throw cause;
    result = await call<Punched | Refused>("attendance_punch", args);
  }
  // A refusal is an answer, not an error, so the try stays on record.
  if ("refused" in result && result.reason !== "face" && result.message) throw new Error(result.message);
  if ("refused" in result) throw new Error("This does not look like your registered face. Face the light, take off sunglasses or a mask, and try again. If it still fails, ask for a correction under My days or ask HR.");
  return result;
}

const FACE_OFF: FaceState = { mode: "off", mine: "none", reviewer: false, to_review: 0 };
/** Before migration 0601 is applied there is no face check. */
export async function loadAttendanceFaceState(): Promise<FaceState> {
  const { data, error } = await db().rpc("attendance_face_state");
  if (error) { if (error.code === "PGRST202") return FACE_OFF; throw error; }
  return data as unknown as FaceState;
}
/** Is this person waiting to check in before the rest of the app opens, and is that rule on (0620)? Open when it cannot be read; the database decides. */
export type AttendanceGate = Readonly<{ waiting: boolean; on: boolean; day: string | null }>;
export async function loadAttendanceGate(): Promise<AttendanceGate> {
  const { data, error } = await db().rpc("attendance_gate");
  if (error) return { waiting: false, on: false, day: null };
  return data as unknown as AttendanceGate;
}
/** Setup > Rules > Check in first: the switch, and who is left out of check-in (0621). */
export type CheckInSkip = Readonly<{ id: string; kind: "person" | "designation"; name: string; branch: string | null; people: number | null; from: string }>;
export type CheckInRule = Readonly<{ on: boolean; /** People who have to check in first today. */ covers: number; /** Only someone who sets up every store leaves out a designation. */ all_stores: boolean; skips: readonly CheckInSkip[]; designations: readonly Readonly<{ id: string; name: string }>[] }>;
/** Null before migration 0621 is applied. */
export async function loadCheckInRule(): Promise<CheckInRule | null> {
  const { data, error } = await db().rpc("attendance_check_in_rule");
  if (error) { if (error.code === "PGRST202") return null; throw error; }
  return data as unknown as CheckInRule;
}
export const saveCheckInSkip = (who: Readonly<{ kind: CheckInSkip["kind"]; id: string }>) => call<string>("attendance_skip_save", who.kind === "person" ? { p_user: who.id } : { p_designation: who.id });
export const removeCheckInSkip = (id: string) => call<null>("attendance_skip_remove", { p_id: id });
export const saveAttendanceLock = (on: boolean) => call<null>("attendance_lock_save", { p_on: on });
export const loadAttendancePunches = (from: string, to: string, user: string | null) => call<readonly AttendancePunch[]>("attendance_punches", { p_from: from, p_to: to, ...(user ? { p_user: user } : {}) });
export const loadAttendanceAlerts = (open: boolean) => call<Readonly<{ open: number; alerts: readonly AttendanceAlert[] }>>("attendance_alerts", { p_open: open });
export const checkAttendanceAlert = (id: string, note: string) => call<null>("attendance_alert_check", { p_id: id, ...(note.trim() ? { p_note: note.trim() } : {}) });
export const loadAttendanceHistory = (from: string, to: string, offset: number) => call<Readonly<{ more: boolean; rows: readonly AttendanceChange[] }>>("attendance_history", { p_from: from, p_to: to, p_offset: offset });
export const saveAttendanceFaceMode = (mode: FaceMode) => call<null>("attendance_face_mode_save", { p_mode: mode });
export const registerAttendanceFace = (shots: readonly Selfie[]) => call<null>("attendance_face_register", { p_samples: shots.map((shot) => [...shot.descriptor]), p_photo: shots[0]?.photo ?? "", p_agreed: true });
export const decideAttendanceFace = (user: string, action: "approve" | "renew" | "excuse") => call<null>("attendance_face_decide", { p_user: user, p_action: action });
export const loadAttendanceFaceReview = (user: string | null) => call<FaceReview>("attendance_face_review", user ? { p_user: user } : {});
export const markAttendanceFaceCheckSeen = (id: string) => call<null>("attendance_face_check_seen", { p_id: id });
export const loadAttendanceFacePhoto = (of: Readonly<{ user: string } | { check: string }>) => call<string | null>("attendance_face_photo", "check" in of ? { p_check: of.check } : { p_user: of.user });
export const loadAttendanceDays = (user: string | null, from: string, to: string) =>
  call<Readonly<{ user: Readonly<{ id: string; name: string }>; days: readonly AttendanceDay[] }>>("attendance_days", { p_user: user, p_from: from, p_to: to });
export const loadAttendanceRegister = (from: string, to: string, branch: string | null) =>
  call<AttendanceRegister>("attendance_register", { p_from: from, p_to: to, ...(branch ? { p_branch: branch } : {}) });
/** Check-in facts for the Working status board (0609): only people the caller may see, times only. */
/** Today's check-ins for a Process Coordinator's Home; null when they do not see the team (0664). */
export const loadTeamToday = () => call<TeamToday | null>("attendance_team_today");
export const loadShifts = () => call<readonly ShiftSetup[]>("attendance_shifts");
export const saveShift = (shift: ShiftChanges) => call<string>("attendance_shift_save", { p: shift as unknown as Json });
/** One's own month in days or hours, or that of somebody whose attendance one sees. */
export const loadAttendanceWorked = (month: string, user: string | null) => call<AttendanceWorked>("attendance_worked", { p_month: month, p_user: user });
export const removeShift = (id: string) => call<null>("attendance_shift_remove", { p_id: id });
export const saveCoordinatorRule = (on: boolean) => call<null>("attendance_coordinators_save", { p_on: on });
export const loadAttendancePresence = (day: string) => call<readonly AttendancePresence[]>("attendance_presence", { p_day: day });

export const saveAttendanceRequest = (day: string, checkIn: string | null, checkOut: string | null, reason: string) =>
  call<string>("attendance_request_save", { p_date: day, p_check_in: checkIn, p_check_out: checkOut, p_reason: reason });
export const cancelAttendanceRequest = (id: string) => call<null>("attendance_request_cancel", { p_id: id });
export const decideAttendanceRequest = (id: string, approve: boolean, note: string) =>
  call<null>("attendance_request_decide", { p_id: id, p_approve: approve, ...(note.trim() ? { p_note: note.trim() } : {}) });
export const loadAttendanceRequests = (view: "mine" | "review", status: "pending" | "all") =>
  call<AttendanceRequest[]>("attendance_requests", { p_view: view, p_status: status });

export const loadAttendanceSetup = () => call<AttendanceSetup>("attendance_setup");
/** A franchise's own rules (0694). Saving takes any of them. */
export type FranchiseRules = Readonly<{ settings: AttendanceSettings; started_on: string; face_mode: FaceMode; check_in_first: boolean }>;
export const loadFranchiseRules = (franchise: string) => call<FranchiseRules>("attendance_franchise_rules", { p_franchise: franchise });
export const saveFranchiseRules = (franchise: string, changes: Partial<AttendanceSettings & Omit<FranchiseRules, "settings">>) => call<null>("attendance_franchise_rules_save", { p_franchise: franchise, p: changes as unknown as Json });
export const saveAttendanceSettings = (settings: AttendanceSettings) => call<null>("attendance_settings_save", { p: settings as unknown as Json });
export const saveAttendanceLocation = (location: Readonly<{ id?: string | null; name: string; branch_id: string | null; latitude: number; longitude: number; radius_m: number }>) =>
  call<string>("attendance_location_save", { p: location as unknown as Json });
export const removeAttendanceLocation = (id: string) => call<null>("attendance_location_remove", { p_id: id });
/** `some`: for chosen departments and people. The server refuses it when nobody is chosen, so it never becomes everyone's. */
export const saveHoliday = (holiday: Readonly<{ id: string | null; day: string; name: string; branch_id: string | null; franchise_id?: string | null; some: boolean }> & HolidayScope) => call<string>("attendance_holiday_set", { p: holiday as unknown as Json });
export const removeAttendanceHoliday = (id: string) => call<null>("attendance_holiday_remove", { p_id: id });
export const loadAttendancePeople = (branch: string | null) => call<AttendancePerson[]>("attendance_people", branch ? { p_branch: branch } : {});
export const saveAttendancePerson = (user: string, changes: PersonChanges) => call<null>("attendance_person_save", { p_user: user, p: changes as unknown as Json });
export const enrolAttendanceBranch = (branch: string) => call<number>("attendance_people_enrol", { p_branch: branch });
export const setAttendanceDay = (user: string, day: string, kind: "week_off" | "working_day" | null, note?: string) =>
  call<null>("attendance_day_override", { p_user: user, p_day: day, p_kind: kind, ...(note ? { p_note: note } : {}) });


export const saveOnDuty = (from: string, to: string, place: string, reason: string) =>
  call<string>("attendance_on_duty_save", { p_from: from, p_to: to, p_place: place, p_reason: reason });
export const saveAttendanceApprover = (approver: string, branch: string | null, department: string | null) =>
  call<string>("attendance_approver_save", { p_approver: approver, ...(branch ? { p_branch: branch } : {}), ...(department ? { p_department: department } : {}) });
export const removeAttendanceApprover = (id: string) => call<null>("attendance_approver_remove", { p_id: id });
export const saveAttendanceStart = (day: string) => call<null>("attendance_start_save", { p_day: day });
