import { getSupabase as db } from "@jewelos/api-client/client";
import type { Json } from "@jewelos/api-client";
import { oneSalary, type OldSalarySlip, type SalaryAccess, type SalaryAccessKind, type SalaryAdjust, type SalaryDay, type SalaryGroup, type SalaryLetterhead, type SalaryLetterheads, type SalaryPeople, type SalarySettings, type SalarySlip, type SalaryUnit, type SplitSalarySlip, type StoredSalarySlip } from "@jewelos/core/attendance";
import type { AttendanceFunctions } from "@jewelos/core/attendance/rpc";

// Salary (0625). The database decides whose amounts each person may read and change; nothing reads the tables.
async function call<T, N extends keyof AttendanceFunctions = keyof AttendanceFunctions>(name: N, args?: AttendanceFunctions[N]["Args"]): Promise<T> {
  const { data, error } = await db().rpc(name, args);
  if (error) throw error;
  return data as unknown as T;
}
const one = <T extends StoredSalarySlip>(slip: T | SplitSalarySlip) => (slip.sheet === 1 ? oneSalary(slip) : slip) as Exclude<T, SplitSalarySlip> | SalarySlip;
export const loadSalary = async (month: string): Promise<readonly SalarySlip[]> => (await call<readonly (SalarySlip | SplitSalarySlip)[]>("attendance_salary", { p_month: month })).map(one<SalarySlip>);
/** Every day of the month with what it pays (0675). */
export const loadSalaryDays = (user: string, month: string) => call<readonly SalaryDay[]>("attendance_salary_days", { p_user: user, p_month: month });
export const publishSalary = (month: string, users: readonly string[]) => call<number>("attendance_salary_publish", { p_month: month, p_users: [...users] });
/** Takes published slips back; answers how many there were. */
export const unpublishSalary = (month: string, users: readonly string[]) => call<number>("attendance_salary_unpublish", { p_month: month, p_users: [...users] });
export const loadPayslips = async (): Promise<readonly (SalarySlip | OldSalarySlip)[]> => (await call<readonly StoredSalarySlip[]>("attendance_payslips", {})).map(one<SalarySlip | OldSalarySlip>);
/** Every letterhead; before 0694 only the common one. */
export async function loadLetterheads(): Promise<SalaryLetterheads> {
  const { data, error } = await db().rpc("salary_letterheads");
  if (!error) return data as unknown as SalaryLetterheads;
  const common = await db().rpc("salary_letterhead");
  return common.error ? {} : { common: common.data as unknown as SalaryLetterhead };
}
export const loadSalaryPeople = () => call<SalaryPeople>("salary_people");
export type SalaryPayRow = Readonly<{ user_id: string; unit: SalaryUnit; gross: number | null; joined_on: string | null; group_id: string | null }>;
export const saveSalaryPay = (rows: readonly SalaryPayRow[]) => call<number>("salary_pay_save", { p_rows: rows as unknown as Json });
export type SalaryChange = Readonly<{ id: string; at: string; actor: string | null; action: string; old: Readonly<Record<string, unknown>> | null; new: Readonly<Record<string, unknown>> | null }>;
export const loadSalaryHistory = (user: string) => call<readonly SalaryChange[]>("salary_history", { p_user: user });
export const saveSalaryAdjust = (user: string, month: string, changes: SalaryAdjust) => call<null>("salary_adjust_save", { p_user: user, p_month: month, p: changes as unknown as Json });
export const loadSalaryGroups = () => call<readonly SalaryGroup[]>("salary_groups");
export const saveSalaryGroup = (group: SalaryGroup) => call<string>("salary_group_save", { p: group as unknown as Json });
export const removeSalaryGroup = (id: string) => call<null>("salary_group_remove", { p_id: id });
/** The common slip details, or a franchise's own (0694). */
export const loadSalarySettings = (franchise: string | null = null) => franchise ? call<SalarySettings>("salary_franchise_settings", { p_franchise: franchise }) : call<SalarySettings>("salary_settings");
export const saveSalarySettings = ({ month_days: _shown, ...settings }: SalarySettings, franchise: string | null = null) =>
  franchise ? call<null>("salary_franchise_settings_save", { p_franchise: franchise, p: settings as unknown as Json }) : call<null>("salary_settings_save", { p: settings as unknown as Json });
export const loadSalaryAccess = () => call<SalaryAccess>("salary_access_list");
export const saveSalaryAccess = (rule: Readonly<{ kind: SalaryAccessKind; id: string; branch_id?: string | null; can_change: boolean; is_master?: boolean }>) => call<null>("salary_access_save", { p: rule as unknown as Json });
export const removeSalaryAccess = (id: string) => call<null>("salary_access_remove", { p_id: id });
export const saveSalaryDirectors = (see: boolean, change: boolean) => call<null>("salary_directors_save", { p_see: see, p_change: change });
