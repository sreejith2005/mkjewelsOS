import { getSupabase } from "@jewelos/api-client/client";
import { DEFAULT_TASK_PENALTY_SETTINGS, parseDelegatedWork, type DelegatedWork, type TaskPenaltySettings } from "@jewelos/core";

/** Tasks the signed-in person created for others: open, and completed in the last `completedDays` days (migration 0517). */
export async function loadMyDelegatedWork(completedDays = 7, signal?: AbortSignal): Promise<DelegatedWork> {
  let request = getSupabase().rpc("get_my_delegated_work", { p_completed_days: completedDays, p_limit: 40 });
  if (signal) request = request.abortSignal(signal);
  const { data, error } = await request;
  if (error) throw error;
  return parseDelegatedWork(data);
}

/** Points per delayed task; defaults (1 and 1) until an admin saves them. */
export async function loadTaskPenaltySettings(signal?: AbortSignal): Promise<TaskPenaltySettings> {
  let request = getSupabase().rpc("get_task_penalty_settings");
  if (signal) request = request.abortSignal(signal);
  const { data, error } = await request;
  if (error) throw error;
  const row = data?.[0];
  if (!row) return DEFAULT_TASK_PENALTY_SETTINGS;
  return { pointsPerLateTask: row.points_per_late_task, pointsPerOverdueTask: row.points_per_overdue_task };
}

/** Saves the points; the server requires Organization settings permission and writes an audit row. */
export async function saveTaskPenaltySettings(settings: TaskPenaltySettings): Promise<void> {
  const { error } = await getSupabase().rpc("save_task_penalty_settings", {
    p_points_per_late_task: settings.pointsPerLateTask,
    p_points_per_overdue_task: settings.pointsPerOverdueTask,
  });
  if (error) throw error;
}

export type QuickDelegationAccessRow = Readonly<{
  id: string;
  name: string;
  code: string | null;
  role: string;
  branchName: string | null;
  departmentName: string | null;
  designation: string | null;
  enabled: boolean;
}>;

/** Everyone active in the company with Quick delegation on or off (permission managers only; migration 0518). */
export async function loadQuickDelegationAccess(signal?: AbortSignal): Promise<QuickDelegationAccessRow[]> {
  let request = getSupabase().rpc("get_quick_delegation_access");
  if (signal) request = request.abortSignal(signal);
  const { data, error } = await request;
  if (error) throw error;
  return (data ?? []).map((row) => ({
    id: row.user_profile_id,
    name: row.employee_name,
    code: row.employee_code ?? null,
    role: row.user_role,
    branchName: row.branch_name ?? null,
    departmentName: row.department_name ?? null,
    designation: row.designation ?? null,
    enabled: row.enabled === true,
  }));
}

/** Turns Quick delegation on or off for one person; the server checks permission management and audits it. */
export async function saveQuickDelegationAccess(profileId: string, enabled: boolean): Promise<void> {
  const { error } = await getSupabase().rpc("save_quick_delegation_access", { p_profile_id: profileId, p_enabled: enabled });
  if (error) throw error;
}
