import type { JewelosClient } from "@jewelos/api-client/client";
export const COMPANY_TASK_RESET_CONFIRMATION = "DELETE ALL TASKS";

export type CompanyTaskResetCounts = Readonly<{ tasks: number; schedules: number; imports: number }>;
export type CompanyTaskResetPreview = CompanyTaskResetCounts & Readonly<{ snapshot: string }>;

const isCount = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
function readCounts(value: unknown): CompanyTaskResetCounts {
  if (!value || typeof value !== "object" || !("tasks" in value) || !("schedules" in value) || !("imports" in value)
    || !isCount(value.tasks) || !isCount(value.schedules) || !isCount(value.imports)) {
    throw new Error("Task deletion returned invalid counts.");
  }
  return { tasks: value.tasks, schedules: value.schedules, imports: value.imports };
}

export async function previewCompanyTaskReset(client: JewelosClient): Promise<CompanyTaskResetPreview> {
  const { data, error } = await client.rpc("reset_company_tasks_with_audit");
  if (error) throw new Error(error.message);
  if (!data || typeof data !== "object" || !("snapshot" in data) || typeof data.snapshot !== "string" || !data.snapshot) {
    throw new Error("Task deletion returned an invalid preview.");
  }
  return { ...readCounts(data), snapshot: data.snapshot };
}

export async function resetCompanyTasks(
  client: JewelosClient, snapshot: string, confirmation: string, reason: string,
): Promise<CompanyTaskResetCounts> {
  const { data, error } = await client.rpc("reset_company_tasks_with_audit", {
    p_snapshot: snapshot,
    p_confirmation: confirmation,
    p_reason: reason,
  });
  if (error?.code === "55P03") throw new Error("A task or import is being updated. Close this dialog and try again.");
  if (error) throw new Error(error.message);
  return readCounts(data);
}

export async function resetTaskStatistics(
  client: JewelosClient, confirmation: string, reason: string,
): Promise<string> {
  const { data, error } = await client.rpc("reset_task_statistics_with_audit", {
    p_confirmation: confirmation,
    p_reason: reason,
  });
  if (error) throw new Error(error.message);
  return data;
}
