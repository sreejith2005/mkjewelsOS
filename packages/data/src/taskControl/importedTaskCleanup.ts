import type { JewelosClient } from "@jewelos/api-client/client";
import type { Json } from "@jewelos/core";

export const IMPORTED_TASK_CONFIRMATION = "DELETE IMPORTED TASKS";

export type CleanupDates = Readonly<{ from: string; to: string }>;
export type ImportedTaskCleanupScope =
  | Readonly<{ action: "batch"; filter: { batch_id: string } }>
  | Readonly<{ action: "dates"; filter: CleanupDates & {
      kind: string; status: string; branch_id?: string; department_id?: string; user_id?: string;
    } }>;

export type ImportedTaskBatch = Readonly<{ id: string; file: string | null; imported_at: string }>;
type CleanupCounts = Readonly<{ tasks: number; completed: number; schedules: number }>;
export type CleanupPreview = CleanupCounts & Readonly<{ snapshot: string }>;

function isObject(value: Json | null): value is { [key: string]: Json | undefined } {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

const isCount = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

function counts(value: Json): CleanupCounts {
  if (!isObject(value) || !isCount(value.tasks) || !isCount(value.completed) || !isCount(value.schedules)
    || value.completed > value.tasks) {
    throw new Error("Task cleanup returned invalid counts.");
  }
  return { tasks: value.tasks, completed: value.completed, schedules: value.schedules };
}

export async function findImportedTaskBatches(client: JewelosClient, dates: CleanupDates): Promise<ImportedTaskBatch[]> {
  const { data, error } = await client.rpc("delete_imported_tasks_with_audit", { p_action: "batches", p_filter: { ...dates, include_anytime: true } });
  if (error) throw new Error(error.message);
  if (!isObject(data) || !Array.isArray(data.batches)) throw new Error("Task cleanup returned an invalid import list.");
  return data.batches.map((row) => {
    if (!isObject(row) || typeof row.id !== "string" || typeof row.imported_at !== "string"
      || (row.file !== null && typeof row.file !== "string")) {
      throw new Error("Task cleanup returned an invalid import batch.");
    }
    return { id: row.id, imported_at: row.imported_at, file: row.file };
  });
}

function rpcFilter(scope: ImportedTaskCleanupScope) {
  return scope.action === "batch" ? { ...scope.filter, include_anytime: true } : scope.filter;
}

export async function previewImportedTaskCleanup(client: JewelosClient, scope: ImportedTaskCleanupScope): Promise<CleanupPreview> {
  const { data, error } = await client.rpc("delete_imported_tasks_with_audit", { p_action: scope.action, p_filter: rpcFilter(scope) });
  if (error) throw new Error(error.message);
  if (!isObject(data) || typeof data.snapshot !== "string" || !data.snapshot) {
    throw new Error("Task cleanup returned an invalid preview.");
  }
  return { ...counts(data), snapshot: data.snapshot };
}

export async function deleteImportedTasks(
  client: JewelosClient, scope: ImportedTaskCleanupScope, snapshot: string, confirmation: string, reason: string,
): Promise<CleanupCounts> {
  const { data, error } = await client.rpc("delete_imported_tasks_with_audit", {
    p_action: scope.action, p_filter: rpcFilter(scope), p_snapshot: snapshot, p_confirmation: confirmation, p_reason: reason,
  });
  if (error?.code === "55P03") throw new Error("A task or import is being updated. Preview again and retry.");
  if (error) throw new Error(error.message);
  return counts(data);
}
