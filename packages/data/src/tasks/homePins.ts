import { getSupabase } from "@jewelos/api-client/client";

export type HomePinnedEmployee = Readonly<{
  id: string;
  name: string;
  branchId: string;
  branchName: string;
  departmentId: string | null;
  departmentName: string | null;
  designation: string | null;
  /** False when the caller's Task Control scope does not cover this person, so counts are not shown. */
  countsVisible: boolean;
}>;

/** The signed-in leader's pinned people for Home quick delegation, in saved order (migration 0515). */
export async function loadHomePinnedEmployees(): Promise<HomePinnedEmployee[]> {
  const { data, error } = await getSupabase().rpc("get_home_pinned_employees");
  if (error) throw error;
  return (data ?? []).map((row) => ({
    id: row.user_profile_id,
    name: row.employee_name,
    branchId: row.branch_id,
    branchName: row.branch_name,
    departmentId: row.department_id ?? null,
    departmentName: row.department_name ?? null,
    designation: row.designation ?? null,
    countsVisible: row.in_progress_scope === true,
  }));
}

/** Replaces the whole ordered list; the server validates, limits to 20 and audits the change. */
export async function saveHomePinnedEmployees(userIds: readonly string[]): Promise<void> {
  const { error } = await getSupabase().rpc("save_home_pinned_employees", { p_user_ids: [...userIds] });
  if (error) throw error;
}

export type HomeDelegationCountRange = "overall" | "today" | "week" | "month";
export type HomeDelegationCountRow = Readonly<{
  user_profile_id: string;
  assigned: number;
  pending: number;
  completed: number;
  on_time: number;
  late: number;
  overdue: number;
}>;

/**
 * Counts for the caller's pinned people (migration 0519). "overall" includes
 * work due later; the other ranges add any still-open overdue work. People
 * outside the caller's progress scope are left out.
 */
export async function loadHomeDelegationCounts(range: HomeDelegationCountRange, signal?: AbortSignal): Promise<ReadonlyMap<string, HomeDelegationCountRow>> {
  let request = getSupabase().rpc("get_home_delegation_counts", { p_range: range });
  if (signal) request = request.abortSignal(signal);
  const { data, error } = await request;
  if (error) throw error;
  return new Map((data ?? []).map((row) => [row.user_profile_id, row]));
}
