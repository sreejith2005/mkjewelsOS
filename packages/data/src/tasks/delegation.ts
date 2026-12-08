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
