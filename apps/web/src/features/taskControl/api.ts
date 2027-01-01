import { fetchEmployeeTaskProgress, fetchReportingOptions, type ReportingOptions } from "@/features/analytics/api";
import type { EmployeeProgress, ProgressCounts } from "@/features/analytics/types";
import { fetchTaskEvidenceWorkspace } from "@/features/taskEvidence/api";
import type { EvidenceWorkspace, TaskView } from "@/features/taskEvidence/types";
import type { TaskWorkKindFilter } from "@jewelos/core";
import { evidenceFilter, progressContext, type TaskControlFilters, type TaskControlTab } from "./filters";

/**
 * `overdue` arrives from the progress RPC only once migration 0139 is applied.
 * A browser running ahead of the database must show a truthful zero rather than
 * NaN in every tile, so the counts are coerced on the way in.
 */
function counts<T extends ProgressCounts>(rows: readonly T[]): T[] {
  return rows.map((row) => ({ ...row, overdue: Number.isFinite(row.overdue) ? row.overdue : 0 }));
}

type SnapshotTab = Extract<TaskControlTab, "overview" | "people" | "tasks">;

export type TaskControlSnapshot =
  | Readonly<{ tab: "overview"; progress: EmployeeProgress; evidence: EvidenceWorkspace }>
  | Readonly<{ tab: "people"; progress: EmployeeProgress }>
  | Readonly<{ tab: "tasks"; evidence: EvidenceWorkspace }>;

async function loadProgress(filters: TaskControlFilters): Promise<EmployeeProgress> {
  const progress = await fetchEmployeeTaskProgress(progressContext(filters));
  return { employees: counts(progress.employees), departments: counts(progress.departments), branches: counts(progress.branches) };
}

/** Overview combines both reads from the same filter. Each detail tab needs only one. */
export async function fetchTaskControlSnapshot(
  tab: SnapshotTab,
  filters: TaskControlFilters,
  view: TaskView,
  page: number,
  pageSize: number,
  kind: TaskWorkKindFilter = "all",
): Promise<TaskControlSnapshot> {
  if (tab === "people") return { tab, progress: await loadProgress(filters) };

  const filter = evidenceFilter(filters, view, page, pageSize, kind);
  if (tab === "tasks" && filters.user_profile_id) filter.include_coverage = 1;
  const evidenceRequest = fetchTaskEvidenceWorkspace(filter);
  if (tab === "tasks") return { tab, evidence: await evidenceRequest };

  const [progress, evidence] = await Promise.all([
    loadProgress(filters),
    evidenceRequest,
  ]);
  return { tab, progress, evidence };
}

export type { ReportingOptions };
export { fetchReportingOptions };
