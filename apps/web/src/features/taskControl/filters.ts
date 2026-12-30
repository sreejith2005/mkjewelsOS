import { personReportFilter, taskDelayedScore, taskPendingScore, type PerformanceFilter, type PersonReportCohort, type PersonReportRange, type TaskWorkKindFilter } from "@jewelos/core";
import type { TaskView } from "@/features/taskEvidence/types";

/**
 * The Task Control workspace runs every panel -- overview, people, evidence and
 * templates -- off one filter object. Both server contracts it calls
 * (`get_employee_task_progress` and `get_task_evidence_workspace`) accept the
 * same keys, so the translation below is a projection, never a re-interpretation.
 * The records behind a figure and a person's report take the same filter too
 * (`recordsFilter`, `reportCohort`), so a figure always opens its own work.
 */

export const TASK_CONTROL_TABS = ["overview", "people", "assigned", "tasks", "review", "templates"] as const;
export type TaskControlTab = (typeof TASK_CONTROL_TABS)[number];

export const RANGE_PRESETS = ["today", "last_7_days", "last_30_days", "this_month", "all_time", "custom"] as const;
export type RangePreset = (typeof RANGE_PRESETS)[number];

export const RANGE_LABELS: Readonly<Record<RangePreset, string>> = {
  today: "Today",
  last_7_days: "Last 7 days",
  last_30_days: "Last 30 days",
  this_month: "This month",
  all_time: "All time",
  custom: "Custom",
};

export type TaskControlFilters = Readonly<{
  preset: RangePreset;
  from: string;
  to: string;
  branch_id: string;
  department_id: string;
  user_profile_id: string;
  search: string;
}>;

/** Tenant-local calendar date. Every server range is expressed in Asia/Kolkata. */
export function tenantToday(now: Date = new Date()): string {
  return now.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
}

function shiftDays(day: string, days: number): string {
  const shifted = new Date(`${day}T00:00:00+05:30`);
  shifted.setDate(shifted.getDate() + days);
  return shifted.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
}

export function presetRange(preset: RangePreset, today: string = tenantToday()): { from: string; to: string } {
  if (preset === "last_7_days") return { from: shiftDays(today, -6), to: today };
  if (preset === "last_30_days") return { from: shiftDays(today, -29), to: today };
  if (preset === "this_month") return { from: `${today.slice(0, 7)}-01`, to: today };
  return { from: today, to: today };
}

export function defaultFilters(today: string = tenantToday()): TaskControlFilters {
  return { preset: "last_30_days", ...presetRange("last_30_days", today), branch_id: "", department_id: "", user_profile_id: "", search: "" };
}

const PROFILE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * A deep link from Home (`?user=<profile id>`) opens one person's work for today, and
 * `?range=today` or `?range=all_time` the period of the figure that was pressed.
 * Anything else starts from the default filters. The server still authorizes the
 * person and scope, so the parameter only pre-fills the filter.
 */
export function initialFiltersFromSearch(search: string, today: string = tenantToday()): TaskControlFilters {
  const params = new URLSearchParams(search);
  const user = params.get("user") ?? "";
  const range = params.get("range");
  if (!PROFILE_ID.test(user)) return range === "today" || range === "all_time" ? applyPreset(defaultFilters(today), range, today) : defaultFilters(today);
  return { ...defaultFilters(today), preset: "today", ...presetRange("today", today), user_profile_id: user };
}

/** Switching preset rewrites the dates; `custom` keeps whatever dates are set. */
export function applyPreset(filters: TaskControlFilters, preset: RangePreset, today: string = tenantToday()): TaskControlFilters {
  return preset === "custom" || preset === "all_time" ? { ...filters, preset } : { ...filters, preset, ...presetRange(preset, today) };
}

/** A branch change invalidates the department chosen under the previous branch. */
export function applyBranch(filters: TaskControlFilters, branchId: string): TaskControlFilters {
  return { ...filters, branch_id: branchId, department_id: "" };
}

function scopeKeys(filters: TaskControlFilters): Record<string, string> {
  // Today is the working day (due today, still open from before, finished today) and all time has no dates.
  const scope: Record<string, string> = filters.preset === "all_time" || filters.preset === "today" ? { range: filters.preset } : { from: filters.from, to: filters.to };
  if (filters.branch_id) scope.branch_id = filters.branch_id;
  if (filters.department_id) scope.department_id = filters.department_id;
  if (filters.user_profile_id) scope.user_profile_id = filters.user_profile_id;
  if (filters.search.trim()) scope.search = filters.search.trim();
  return scope;
}

export function progressContext(filters: TaskControlFilters): Record<string, string> {
  return scopeKeys(filters);
}

export function evidenceFilter(
  filters: TaskControlFilters,
  view: TaskView,
  page: number,
  pageSize: number,
  kind: TaskWorkKindFilter = "all",
): Record<string, string | number> {
  const filter: Record<string, string | number> = { ...scopeKeys(filters), view, page, page_size: pageSize };
  // Sent only when narrowed, so the request is unchanged for the default list.
  if (kind !== "all") filter.kind = kind;
  return filter;
}

/** The performance filter of the figures on screen: the same work, one row for each person on it. */
export function recordsFilter(filters: TaskControlFilters, pinnedBranchId: string | null = null): PerformanceFilter {
  const branch = pinnedBranchId || filters.branch_id;
  return {
    scope: "team", period: "custom", from: filters.from, to: filters.to, kind: "all",
    ...(filters.preset === "all_time" || filters.preset === "today" ? { range: filters.preset } : {}),
    ...(branch ? { branch_id: branch } : {}),
    ...(filters.department_id ? { department_id: filters.department_id } : {}),
    ...(filters.user_profile_id ? { user_profile_id: filters.user_profile_id } : {}),
    ...(filters.search.trim() ? { search: filters.search.trim() } : {}),
  };
}

/** What a person's report starts with when it is opened from Task Control. */
export function reportCohort(filters: TaskControlFilters, pinnedBranchId: string | null = null): PersonReportCohort {
  const { from, to, range, search, branch_id, department_id } = recordsFilter(filters, pinnedBranchId);
  return { label: RANGE_LABELS[filters.preset], from, to, range, search, branch_id, department_id };
}

/** The period a person's report was on when "Show their tasks" was pressed, as this page's filter. */
export function reportPeriodFilters(period: PersonReportRange | "cohort", filters: TaskControlFilters, today: string = tenantToday()): Pick<TaskControlFilters, "preset" | "from" | "to"> {
  if (period === "cohort") return { preset: filters.preset, from: filters.from, to: filters.to };
  if (period === "overall") return { preset: "all_time", from: filters.from, to: filters.to };
  if (period === "today") return { preset: "today", ...presetRange("today", today) };
  const { from, to } = personReportFilter("", false, period, today);
  return { preset: "custom", from, to };
}

export function rangeIsValid(filters: TaskControlFilters): boolean {
  if (filters.preset === "all_time") return true;
  if (!filters.from || !filters.to || filters.to < filters.from) return false;
  const days = (Date.parse(`${filters.to}T00:00:00Z`) - Date.parse(`${filters.from}T00:00:00Z`)) / 86_400_000;
  return days <= 366;
}

export type ProgressCounts = Readonly<{ assigned: number; completed: number; remaining: number; overdue: number; on_time_completed?: number }>;

/** Pending score for a progress row; `null` ("No data") when nothing is assigned. */
export function pendingScore(row: ProgressCounts): number | null {
  return taskPendingScore({ assigned: row.assigned, completed: row.completed, onTimeCompleted: row.on_time_completed ?? 0 });
}

/**
 * Delayed score for a progress row. A server that predates on-time counts
 * reports no `on_time_completed`; that is "No data", never a failing score.
 */
export function delayedScore(row: ProgressCounts): number | null {
  if (row.on_time_completed === undefined) return null;
  return taskDelayedScore({ assigned: row.assigned, completed: row.completed, onTimeCompleted: row.on_time_completed });
}

export function totals<T extends ProgressCounts>(rows: readonly T[]): ProgressCounts {
  const summed = rows.reduce(
    (sum, row) => ({
      assigned: sum.assigned + row.assigned,
      completed: sum.completed + row.completed,
      remaining: sum.remaining + row.remaining,
      overdue: sum.overdue + row.overdue,
      on_time_completed: sum.on_time_completed + (row.on_time_completed ?? 0),
    }),
    { assigned: 0, completed: 0, remaining: 0, overdue: 0, on_time_completed: 0 },
  );
  if (rows.every((row) => row.on_time_completed !== undefined)) return summed;
  const { on_time_completed: _unknown, ...counts } = summed;
  return counts;
}

/**
 * "Who is not completing" ordering: overdue work is the loudest signal, then the
 * size of the backlog, then the pending score. People with nothing assigned
 * are not behind on anything, so they are excluded rather than ranked at zero.
 */
export function needsAttention<T extends ProgressCounts & { employee_name: string }>(rows: readonly T[]): T[] {
  return rows
    .filter((row) => row.assigned > 0 && (row.overdue > 0 || row.remaining > 0))
    .sort(
      (left, right) =>
        right.overdue - left.overdue ||
        right.remaining - left.remaining ||
        (pendingScore(left) ?? 0) - (pendingScore(right) ?? 0) ||
        left.employee_name.localeCompare(right.employee_name),
    );
}
