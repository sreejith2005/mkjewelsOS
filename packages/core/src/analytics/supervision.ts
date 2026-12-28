import {
  PERFORMANCE_KINDS,
  PERFORMANCE_PERIODS,
  PERFORMANCE_RECORD_SELECTORS,
  PERFORMANCE_SELECTOR_LABELS,
  performancePeriodRange,
  performanceToday,
  type PerformanceCounts,
  type PerformanceKind,
  type PerformancePeriod,
  type PerformanceRecord,
} from "./taskPerformance.ts";

/**
 * Process Coordinator supervision (migration 0497, docs/REPORTS.md "Process Coordinator
 * supervision"). A Doer performs work; one or more Process Coordinators (PCs) supervise it.
 * Counts come from the same canonical assignment rows as Employee Performance, so a bucket
 * means the same thing in both places. Three different totals exist and are never mixed:
 *   work_items         distinct work items (a task occurrence or an FMS stage visit)
 *   assigned           supervised assignments (one doer on one work item), the EM basis
 *   supervision_links  PC-to-assignment links; one assignment with two PCs counts twice here
 */

export const SUPERVISION_COVERAGE = ["all", "permanent", "temporary"] as const;
export type SupervisionCoverage = (typeof SUPERVISION_COVERAGE)[number];
export const SUPERVISION_COVERAGE_LABELS: Readonly<Record<SupervisionCoverage, string>> = {
  all: "All supervision",
  permanent: "Own responsibility",
  temporary: "Covering / backup",
};

export const SUPERVISION_EXTRA_SELECTORS = [
  "followed_up",
  "not_followed_up",
  "pending_followed_up",
  "overdue_followed_up",
  "overdue_not_followed_up",
  "escalated",
  "completed_after_follow_up",
  "temporary",
] as const;
export const SUPERVISION_SELECTORS = [...PERFORMANCE_RECORD_SELECTORS, ...SUPERVISION_EXTRA_SELECTORS] as const;
export type SupervisionSelector = (typeof SUPERVISION_SELECTORS)[number];

export const SUPERVISION_SELECTOR_LABELS: Readonly<Record<SupervisionSelector, string>> = {
  ...PERFORMANCE_SELECTOR_LABELS,
  followed_up: "Followed up by a coordinator",
  not_followed_up: "Not done, no follow-up yet",
  pending_followed_up: "Not done, followed up",
  overdue_followed_up: "Overdue, followed up",
  overdue_not_followed_up: "Overdue, no follow-up",
  escalated: "Escalated, still open",
  completed_after_follow_up: "Completed after a follow-up",
  temporary: "Covering or backup work",
};

export const SUPERVISION_ORIGIN_LABELS: Readonly<Record<string, string>> = {
  department: "Department",
  workflow: "Workflow",
  employee: "Employee rule",
  recurring: "Recurring tasks",
  delegation_by: "Delegation rule",
  delegation_to: "Delegation rule",
  backup: "Backup",
  coverage: "Covering",
  manual: "Assigned by a manager",
  uncovered: "Coverage required",
};

export const SUPERVISION_GAP_LABELS: Readonly<Record<string, string>> = {
  no_mapping: "No Process Coordinator is set for this work",
  all_unavailable: "Every Process Coordinator and backup for this work is away",
};

export const SUPERVISION_ACTION_LABELS: Readonly<Record<string, string>> = {
  follow_up: "Followed up",
  reminder: "Reminder sent",
  remark: "Follow-up remark",
  progress_request: "Progress update requested",
  flag: "Flagged for attention",
  escalate: "Escalated",
  resolve_escalation: "Escalation resolved",
  schedule_follow_up: "Next follow-up scheduled",
  auto_reminder: "Automatic reminder",
};

export const SUPERVISION_RESPONSIBILITY_LABELS: Readonly<Record<string, string>> = {
  primary: "Primary",
  shared: "Shared",
  backup: "Backup",
};

/** Follow-up actions a PC can record from the work itself. */
export const SUPERVISION_ACTIONS = ["follow_up", "reminder", "progress_request", "remark", "flag", "escalate", "resolve_escalation", "schedule_follow_up"] as const;
export type SupervisionAction = (typeof SUPERVISION_ACTIONS)[number];
export const SUPERVISION_ACTIONS_NEEDING_REMARK: ReadonlySet<SupervisionAction> = new Set(["remark", "flag", "escalate"]);

// ------------------------------------------------------------------------------- filters

export type SupervisionFilter = {
  period: PerformancePeriod;
  from: string;
  to: string;
  coordinator_id?: string | undefined;
  branch_id?: string | undefined;
  department_id?: string | undefined;
  user_profile_id?: string | undefined;
  flow_id?: string | undefined;
  kind: PerformanceKind;
  coverage: SupervisionCoverage;
};

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ID_KEYS = ["coordinator_id", "branch_id", "department_id", "user_profile_id", "flow_id"] as const;
const SEARCH_KEYS = ["period", "from", "to", ...ID_KEYS, "kind", "coverage"] as const;

export function defaultSupervisionFilter(today: string = performanceToday()): SupervisionFilter {
  return { period: "this_month", ...performancePeriodRange("this_month", undefined, today), kind: "all", coverage: "all" };
}

export function parseSupervisionFilter(input: unknown, today: string = performanceToday()): SupervisionFilter {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("Invalid filters");
  const o = input as Record<string, unknown>;
  const period = PERFORMANCE_PERIODS.find((p) => p === o.period) ?? "this_month";
  const from = typeof o.from === "string" && DAY.test(o.from) ? o.from : undefined;
  const to = typeof o.to === "string" && DAY.test(o.to) ? o.to : undefined;
  const range = from && to ? { from, to } : performancePeriodRange(period, undefined, today);
  const days = (Date.parse(`${range.to}T00:00:00Z`) - Date.parse(`${range.from}T00:00:00Z`)) / 86_400_000 + 1;
  if (!(days >= 1 && days <= 366)) throw new Error("Choose 1 to 366 days");
  const result: SupervisionFilter = { ...defaultSupervisionFilter(today), period, ...range };
  for (const key of ID_KEYS) {
    const value = o[key];
    if (value === undefined || value === null || value === "") continue;
    if (typeof value !== "string" || !UUID.test(value)) throw new Error("Invalid scope");
    result[key] = value;
  }
  const kind = PERFORMANCE_KINDS.find((k) => k === o.kind);
  if (kind) result.kind = kind;
  const coverage = SUPERVISION_COVERAGE.find((c) => c === o.coverage);
  if (coverage) result.coverage = coverage;
  return result;
}

/** RPC context: only keys the server accepts. */
export function supervisionContext(filter: SupervisionFilter): Record<string, string> {
  const context: Record<string, string> = { from: filter.from, to: filter.to };
  for (const key of ID_KEYS) {
    const value = filter[key];
    if (value) context[key] = value;
  }
  if (filter.kind !== "all") context.kind = filter.kind;
  if (filter.coverage !== "all") context.coverage = filter.coverage;
  return context;
}

export function encodeSupervisionSearch(filter: SupervisionFilter): string {
  const params = new URLSearchParams({ view: "supervision" });
  for (const key of SEARCH_KEYS) {
    const value = filter[key];
    if (value && !(key === "kind" && value === "all") && !(key === "coverage" && value === "all")) params.set(key, String(value));
  }
  return params.toString();
}

/** Never throws: a broken link falls back to this month. */
export function decodeSupervisionSearch(search: string, today: string = performanceToday()): SupervisionFilter {
  const params = new URLSearchParams(search);
  const raw: Record<string, string> = {};
  for (const key of SEARCH_KEYS) {
    const value = params.get(key);
    if (value) raw[key] = value;
  }
  try {
    return parseSupervisionFilter(raw, today);
  } catch {
    return defaultSupervisionFilter(today);
  }
}

// ------------------------------------------------------------------------------- payloads

export type SupervisionSummary = PerformanceCounts & {
  work_items: number;
  supervision_links: number;
  excluded: number;
  followed_up: number;
  not_followed_up: number;
  pending_followed_up: number;
  overdue_followed_up: number;
  overdue_not_followed_up: number;
  escalated: number;
  completed_after_follow_up: number;
  temporary: number;
  median_hours_to_first_follow_up: number | null;
};

export type SupervisionCoordinatorRow = PerformanceCounts & {
  coordinator_id: string;
  coordinator_name: string;
  employees: number;
  followed_up: number;
  overdue_not_followed_up: number;
  escalated_open: number;
  temporary: number;
  departments: string[];
};

export type SupervisionEmployeeRow = PerformanceCounts & {
  user_profile_id: string;
  employee_name: string;
  department_id: string | null;
  department_name: string | null;
  followed_up: number;
};

export type SupervisionDepartmentRow = PerformanceCounts & { id: string | null; name: string; employees: number };
export type SupervisionFlowRow = PerformanceCounts & { flow_id: string; flow_name: string; visits: number };

export type SupervisionPayload = {
  version: 1;
  generatedAt: string;
  timezone: string;
  from: string;
  to: string;
  canAll: boolean;
  coordinatorId: string | null;
  coverage: SupervisionCoverage;
  summary: SupervisionSummary;
  coordinators: SupervisionCoordinatorRow[];
  employees: SupervisionEmployeeRow[];
  departments: SupervisionDepartmentRow[];
  flows: SupervisionFlowRow[];
  backlog: { overdue_before_period: number; people: number };
  /** Open work with no available PC; null when the viewer may not see gaps. */
  uncovered: number | null;
  /** No call log is linked to FMS stage visits yet: call-attempt classes are unknown. */
  callEvidence: "unavailable" | "available";
};

export type SupervisionRecord = PerformanceRecord & {
  department_name: string | null;
  coordinators: string[];
  temporary: boolean;
  follow_ups: number;
  last_follow_up_at: string | null;
  last_action: string | null;
  escalated: boolean;
};
export type SupervisionRecordPage = { total: number; offset: number; limit: number; rows: SupervisionRecord[] };

export type SupervisionOption = { id: string; name: string };
export type SupervisionOptions = {
  canAll: boolean;
  isCoordinator: boolean;
  me: SupervisionOption;
  coordinators: SupervisionOption[];
  branches: SupervisionOption[];
  departments: Array<SupervisionOption & { branch_id: string | null }>;
  employees: Array<SupervisionOption & { branch_id: string | null; department_id: string | null }>;
  flows: SupervisionOption[];
};

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const isCount = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;
const COUNT_KEYS = ["assigned", "on_time", "late", "completed_untimed", "pending", "in_progress", "overdue"] as const;
const hasCounts = (v: Record<string, unknown>) => COUNT_KEYS.every((k) => isCount(v[k]));
const SUMMARY_KEYS = [
  "work_items", "supervision_links", "excluded", "followed_up", "not_followed_up", "pending_followed_up", "overdue_followed_up",
  "overdue_not_followed_up", "escalated", "completed_after_follow_up", "temporary",
] as const;

/** A malformed response must never render as zeros. */
export function parseSupervisionPayload(v: unknown): SupervisionPayload {
  if (!isObject(v) || v.version !== 1 || !["generatedAt", "timezone", "from", "to"].every((k) => typeof v[k] === "string"))
    throw new Error("Invalid supervision response");
  const s = v.summary;
  if (!isObject(s) || !hasCounts(s) || !SUMMARY_KEYS.every((k) => isCount(s[k]))) throw new Error("Invalid supervision summary");
  if (!Array.isArray(v.coordinators) || !v.coordinators.every((r) => isObject(r) && typeof r.coordinator_id === "string" && typeof r.coordinator_name === "string"
    && hasCounts(r) && ["employees", "followed_up", "overdue_not_followed_up", "escalated_open", "temporary"].every((k) => isCount(r[k])) && Array.isArray(r.departments)))
    throw new Error("Invalid coordinator performance");
  if (!Array.isArray(v.employees) || !v.employees.every((r) => isObject(r) && typeof r.user_profile_id === "string" && typeof r.employee_name === "string" && hasCounts(r)))
    throw new Error("Invalid employee performance");
  if (!Array.isArray(v.departments) || !v.departments.every((r) => isObject(r) && typeof r.name === "string" && hasCounts(r)))
    throw new Error("Invalid department performance");
  if (!Array.isArray(v.flows) || !v.flows.every((r) => isObject(r) && typeof r.flow_id === "string" && typeof r.flow_name === "string" && hasCounts(r)))
    throw new Error("Invalid FMS performance");
  if (!isObject(v.backlog) || !isCount(v.backlog.overdue_before_period) || !(v.uncovered === null || v.uncovered === undefined || isCount(v.uncovered)))
    throw new Error("Invalid supervision response");
  if (v.callEvidence !== "unavailable" && v.callEvidence !== "available") throw new Error("Invalid supervision response");
  // Every rendered field has been checked above.
  return { ...(v as unknown as SupervisionPayload), uncovered: isCount(v.uncovered) ? v.uncovered : null };
}

export function parseSupervisionRecordPage(v: unknown): SupervisionRecordPage {
  if (!isObject(v) || !isCount(v.total) || !isCount(v.offset) || !isCount(v.limit) || !Array.isArray(v.rows)) throw new Error("Invalid record response");
  const ok = v.rows.every((r) => isObject(r) && typeof r.work_id === "string" && typeof r.person_id === "string" && typeof r.title === "string"
    && typeof r.bucket === "string" && Array.isArray(r.coordinators) && isCount(r.follow_ups) && typeof r.escalated === "boolean");
  if (!ok) throw new Error("Invalid record response");
  return v as unknown as SupervisionRecordPage;
}

export function parseSupervisionOptions(v: unknown): SupervisionOptions {
  const options = (x: unknown) => Array.isArray(x) && x.every((o) => isObject(o) && typeof o.id === "string" && typeof o.name === "string");
  if (!isObject(v) || typeof v.canAll !== "boolean" || typeof v.isCoordinator !== "boolean" || !isObject(v.me)
    || !["coordinators", "branches", "departments", "employees", "flows"].every((k) => options(v[k])))
    throw new Error("Invalid filter options");
  return v as unknown as SupervisionOptions;
}

/** The count a supervision drill-down must match. */
export function supervisionSelectorCount(summary: SupervisionSummary, selector: SupervisionSelector): number | undefined {
  switch (selector) {
    case "assigned": return summary.assigned;
    case "completed": return summary.on_time + summary.late + summary.completed_untimed;
    case "remaining": return summary.pending + summary.in_progress + summary.overdue;
    case "on_time": case "late": case "completed_untimed": case "pending": case "in_progress": case "overdue":
    case "excluded": case "followed_up": case "not_followed_up": case "pending_followed_up": case "overdue_followed_up":
    case "overdue_not_followed_up": case "escalated": case "completed_after_follow_up": case "temporary":
      return summary[selector];
    default: return undefined;
  }
}

// ------------------------------------------------------------------------------- follow-up slots

/** Follow-up slots in the period (get_pc_follow_up_slots_v1, migration 0598). */
export type FollowUpSlotCounts = { due: number; done: number; missed: number; open: number; follow_ups?: number; tasks_followed?: number; revisions?: number };
export type FollowUpSlotReport = {
  summary: FollowUpSlotCounts;
  coordinators: Array<FollowUpSlotCounts & { coordinator_id: string; coordinator_name: string }>;
};

const isSlotCounts = (v: unknown): v is FollowUpSlotCounts => typeof v === "object" && v !== null
  && (["due", "done", "missed", "open"] as const).every((k) => typeof (v as Record<string, unknown>)[k] === "number");

export function parseFollowUpSlotReport(v: unknown): FollowUpSlotReport {
  const r = v as Record<string, unknown> | null;
  const ok = typeof r === "object" && r !== null && isSlotCounts(r.summary) && Array.isArray(r.coordinators)
    && r.coordinators.every((c) => isSlotCounts(c) && typeof (c as Record<string, unknown>).coordinator_id === "string"
      && typeof (c as Record<string, unknown>).coordinator_name === "string");
  if (!ok) throw new Error("Invalid follow-up slots");
  // Checked above.
  return v as FollowUpSlotReport;
}

/** Done ÷ (done + missed) × 100; slots still open are left out. Null when nothing has closed yet. */
export function followUpSlotCompliance(c: FollowUpSlotCounts): number | null {
  const closed = c.done + c.missed;
  return closed ? Math.round((c.done / closed) * 1000) / 10 : null;
}
