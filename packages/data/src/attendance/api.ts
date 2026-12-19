import { getSupabase as db } from "@jewelos/api-client/client";
import type { Json } from "@jewelos/api-client";
import type { AttendanceDay, AttendanceHome, AttendanceRegister, AttendanceRequest, PayBasis, SalarySlip } from "@jewelos/core/attendance";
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
export type AttendanceSetup = Readonly<{
  settings: AttendanceSettings;
  locations: readonly Readonly<{ id: string; name: string; branch_id: string | null; branch: string | null; latitude: number; longitude: number; radius_m: number; people: number }>[];
  holidays: readonly Readonly<{ id: string; day: string; name: string; branch_id: string | null; branch: string | null }>[];
  branches: readonly Readonly<{ id: string; name: string }>[];
  departments: readonly Readonly<{ id: string; name: string; branch: string | null }>[];
  approvers: readonly Readonly<{ id: string; approver_id: string; approver: string; branch_id: string | null; branch: string | null; department_id: string | null; department: string | null }>[];
  started_on: string;
}>;
export type AttendancePerson = Readonly<{
  id: string; name: string; code: string | null; role: string; branch_id: string | null; branch: string | null; week_off: readonly string[];
  set_up: boolean; check_mode: "assigned" | "anywhere"; allow_outside: boolean; must_check_in: boolean; shift_start: string | null; shift_end: string | null;
  location_ids: readonly string[]; pay_basis: PayBasis | null; pay_rate: number | null;
  department_id: string | null; department: string | null; branch_ids: readonly string[]; since: string | null;
}>;
export type PersonChanges = Partial<{
  check_mode: "assigned" | "anywhere"; allow_outside: boolean; must_check_in: boolean; shift_start: string | null; shift_end: string | null;
  location_ids: readonly string[]; branch_ids: readonly string[]; pay_basis: PayBasis | null; pay_rate: number | null;
}>;

export const loadAttendanceHome = () => call<AttendanceHome>("attendance_home");
export const attendancePunch = (kind: "in" | "out", latitude: number, longitude: number, accuracy: number | null, note?: string) =>
  call<Readonly<{ kind: "in" | "out"; at: string; place: string; distance_m: number | null; late: boolean; location: string | null }>>(
    "attendance_punch", { p_kind: kind, p_latitude: latitude, p_longitude: longitude, p_accuracy: accuracy, ...(note ? { p_note: note } : {}) });
export const loadAttendanceDays = (user: string | null, from: string, to: string) =>
  call<Readonly<{ user: Readonly<{ id: string; name: string }>; days: readonly AttendanceDay[] }>>("attendance_days", { p_user: user, p_from: from, p_to: to });
export const loadAttendanceRegister = (from: string, to: string, branch: string | null) =>
  call<AttendanceRegister>("attendance_register", { p_from: from, p_to: to, ...(branch ? { p_branch: branch } : {}) });

export const saveAttendanceRequest = (day: string, checkIn: string | null, checkOut: string | null, reason: string) =>
  call<string>("attendance_request_save", { p_date: day, p_check_in: checkIn, p_check_out: checkOut, p_reason: reason });
export const cancelAttendanceRequest = (id: string) => call<null>("attendance_request_cancel", { p_id: id });
export const decideAttendanceRequest = (id: string, approve: boolean, note: string) =>
  call<null>("attendance_request_decide", { p_id: id, p_approve: approve, ...(note.trim() ? { p_note: note.trim() } : {}) });
export const loadAttendanceRequests = (view: "mine" | "review", status: "pending" | "all") =>
  call<AttendanceRequest[]>("attendance_requests", { p_view: view, p_status: status });

export const loadAttendanceSetup = () => call<AttendanceSetup>("attendance_setup");
export const saveAttendanceSettings = (settings: AttendanceSettings) => call<null>("attendance_settings_save", { p: settings as unknown as Json });
export const saveAttendanceLocation = (location: Readonly<{ id?: string | null; name: string; branch_id: string | null; latitude: number; longitude: number; radius_m: number }>) =>
  call<string>("attendance_location_save", { p: location as unknown as Json });
export const removeAttendanceLocation = (id: string) => call<null>("attendance_location_remove", { p_id: id });
export const saveAttendanceHoliday = (day: string, name: string, branch: string | null) =>
  call<string>("attendance_holiday_save", { p_day: day, p_name: name, ...(branch ? { p_branch: branch } : {}) });
export const removeAttendanceHoliday = (id: string) => call<null>("attendance_holiday_remove", { p_id: id });
export const loadAttendancePeople = (branch: string | null) => call<AttendancePerson[]>("attendance_people", branch ? { p_branch: branch } : {});
export const saveAttendancePerson = (user: string, changes: PersonChanges) => call<null>("attendance_person_save", { p_user: user, p: changes as unknown as Json });
export const enrolAttendanceBranch = (branch: string) => call<number>("attendance_people_enrol", { p_branch: branch });
export const setAttendanceDay = (user: string, day: string, kind: "week_off" | "working_day" | null, note?: string) =>
  call<null>("attendance_day_override", { p_user: user, p_day: day, p_kind: kind, ...(note ? { p_note: note } : {}) });

export const loadSalary = (month: string, branch: string | null) => call<SalarySlip[]>("attendance_salary", { p_month: month, ...(branch ? { p_branch: branch } : {}) });
export const publishSalary = (month: string, users: readonly string[]) => call<number>("attendance_salary_publish", { p_month: month, p_users: [...users] });
export const loadPayslips = (user?: string) => call<SalarySlip[]>("attendance_payslips", user ? { p_user: user } : {});

export const saveOnDuty = (from: string, to: string, place: string, reason: string) =>
  call<string>("attendance_on_duty_save", { p_from: from, p_to: to, p_place: place, p_reason: reason });
export const saveAttendanceApprover = (approver: string, branch: string | null, department: string | null) =>
  call<string>("attendance_approver_save", { p_approver: approver, ...(branch ? { p_branch: branch } : {}), ...(department ? { p_department: department } : {}) });
export const removeAttendanceApprover = (id: string) => call<null>("attendance_approver_remove", { p_id: id });
export const saveAttendanceStart = (day: string) => call<null>("attendance_start_save", { p_day: day });
