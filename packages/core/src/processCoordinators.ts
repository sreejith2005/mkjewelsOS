/**
 * Process Coordinator management (Users › Process Coordinators, migration 0497).
 * Pure types, response checks and the department × coordinator matrix. The database is the
 * only place supervision is resolved; nothing here decides who supervises a task.
 */
import { fmsAssignedWorkPath } from "./fms/assignedWork";

export type PcCoordinator = {
  id: string;
  name: string;
  branch_id: string | null;
  branch_name: string | null;
  department_name: string | null;
  designated: boolean;
  active: boolean;
  available_now: boolean;
  open_work: number;
  overdue_work: number;
  covering_work: number;
  employees: number;
};

export type PcDepartment = { id: string; name: string; branch_id: string | null; branch_name: string | null; employees: number; /** Open recurring tasks (0654). */ open_recurring?: number };

export type PcResponsibilityKind = "primary" | "shared" | "backup";
/** Rules for one type of task (0654): a department's recurring tasks, the one-time tasks a person gives, those a person is given. */
export type PcTaskRuleKind = "recurring" | "delegation_by" | "delegation_to";
export type PcResponsibility = {
  id: string;
  coordinator_id: string;
  scope_kind: "department" | "workflow" | "employee" | PcTaskRuleKind;
  department_id: string | null;
  flow_family_id: string | null;
  employee_id: string | null;
  employee_name: string | null;
  branch_id: string | null;
  responsibility: PcResponsibilityKind;
  backup_rank: number | null;
  starts_on: string;
  ends_on: string | null;
  note: string | null;
  created_at: string;
  created_by_name: string | null;
  state: "active" | "upcoming" | "expired";
};

export type PcCoverage = {
  id: string;
  absent_coordinator_id: string;
  absent_name: string;
  covering_coordinator_id: string;
  covering_name: string;
  department_id: string | null;
  department_name: string | null;
  starts_at: string;
  ends_at: string;
  reason: string | null;
  state: "active" | "upcoming" | "ended";
};

export type PcReminderSettings = {
  auto_reminders_enabled: boolean;
  remind_before_minutes: number | null;
  remind_when_overdue: boolean;
  repeat_every_hours: number;
};

export type PcHistoryEntry = { id: string; action: string; actor_name: string | null; created_at: string; old_value: unknown; new_value: unknown };
export type PcOption = { id: string; name: string };
/** A workflow to give to coordinators: `live` has a published version, `open_steps` waits for someone now (0641). */
export type PcFlow = PcOption & { live?: boolean; open_steps?: number };

export type PcManagement = {
  canManage: boolean;
  generatedAt: string;
  coordinators: PcCoordinator[];
  departments: PcDepartment[];
  branches: PcOption[];
  flows: PcFlow[];
  /** `given` and `received` are open one-time tasks (0654). */
  employees: Array<PcOption & { department_id: string | null; branch_id: string | null; given?: number; received?: number }>;
  responsibilities: PcResponsibility[];
  coverages: PcCoverage[];
  uncovered: number;
  reconciling: number;
  settings: PcReminderSettings;
  history: PcHistoryEntry[];
};

export type PcUncoveredRow = {
  supervision_id: string;
  task_id: string | null;
  stage_id: string | null;
  instance_id: string | null;
  title: string;
  reference_number: string | null;
  doer_id: string;
  doer_name: string | null;
  department_name: string | null;
  branch_name: string | null;
  due: string | null;
  status: string;
  gap_reason: string;
  since: string;
};

export type WorkSupervisionRow = {
  id: string;
  doer_id: string;
  doer_name: string;
  coordinator_id: string | null;
  coordinator_name: string | null;
  origin: string;
  on_behalf_of_name: string | null;
  gap_reason: string | null;
  department_name: string | null;
  assigned_at: string;
  ended_at: string | null;
  end_reason: string | null;
  active: boolean;
};

export type WorkSupervisionActivity = {
  id: string;
  action: string;
  actor_name: string;
  doer_name: string;
  remark: string | null;
  next_follow_up_at: string | null;
  created_at: string;
};

export type WorkSupervision = {
  canFollowUp: boolean;
  isSupervisor: boolean;
  escalationOpen: boolean;
  supervisions: WorkSupervisionRow[];
  activities: WorkSupervisionActivity[];
};

export type SupervisorPreview = {
  doer_id: string;
  doer_name: string;
  gap_reason: string | null;
  coordinators: Array<{ id: string; name: string; origin: string; on_behalf_of_name: string | null }>;
};

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const isCount = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;
const listOf = (v: unknown, check: (x: Record<string, unknown>) => boolean) => Array.isArray(v) && v.every((x) => isObject(x) && check(x));
const named = (x: Record<string, unknown>) => typeof x.id === "string" && typeof x.name === "string";

export function parsePcManagement(v: unknown): PcManagement {
  if (!isObject(v) || typeof v.canManage !== "boolean" || typeof v.generatedAt !== "string") throw new Error("Invalid Process Coordinator response");
  if (!listOf(v.coordinators, (c) => named(c) && ["open_work", "overdue_work", "covering_work", "employees"].every((k) => isCount(c[k]))))
    throw new Error("Invalid Process Coordinator list");
  if (!listOf(v.departments, named) || !listOf(v.branches, named) || !listOf(v.flows, named) || !listOf(v.employees, named))
    throw new Error("Invalid organisation list");
  if (!listOf(v.responsibilities, (r) => typeof r.id === "string" && typeof r.coordinator_id === "string" && typeof r.scope_kind === "string"))
    throw new Error("Invalid responsibility list");
  if (!listOf(v.coverages, (k) => typeof k.id === "string" && typeof k.starts_at === "string" && typeof k.ends_at === "string"))
    throw new Error("Invalid coverage list");
  if (!isCount(v.uncovered) || !isCount(v.reconciling) || !isObject(v.settings) || !Array.isArray(v.history))
    throw new Error("Invalid Process Coordinator response");
  // Every rendered field has been checked above.
  return v as unknown as PcManagement;
}

export function parsePcUncovered(v: unknown): { total: number; rows: PcUncoveredRow[] } {
  if (!isObject(v) || !isCount(v.total) || !listOf(v.rows, (r) => typeof r.supervision_id === "string" && typeof r.doer_id === "string"))
    throw new Error("Invalid coverage list");
  return v as unknown as { total: number; rows: PcUncoveredRow[] };
}

export function parseWorkSupervision(v: unknown): WorkSupervision {
  if (!isObject(v) || typeof v.canFollowUp !== "boolean" || typeof v.escalationOpen !== "boolean"
    || !listOf(v.supervisions, (s) => typeof s.id === "string" && typeof s.origin === "string" && typeof s.active === "boolean")
    || !listOf(v.activities, (a) => typeof a.id === "string" && typeof a.action === "string"))
    throw new Error("Invalid supervision response");
  return { ...(v as unknown as WorkSupervision), isSupervisor: v.isSupervisor === true };
}

export function parseSupervisorPreview(v: unknown): SupervisorPreview[] {
  if (!listOf(v, (p) => typeof p.doer_id === "string" && Array.isArray(p.coordinators))) throw new Error("Invalid supervisor preview");
  return v as unknown as SupervisorPreview[];
}

// ------------------------------------------------------------------------------- matrix

export type MatrixCell = { responsibility: PcResponsibilityKind; backup_rank: number | null; state: PcResponsibility["state"]; branch_id: string | null } | null;
export type MatrixCoverage = "covered" | "backup_only" | "not_covered";
export type MatrixRow = { department: PcDepartment; cells: Record<string, MatrixCell>; coverage: MatrixCoverage; coordinators: number };

/**
 * Department × coordinator grid from the active department rules. A department is "covered"
 * when at least one active primary/shared rule exists, "backup_only" when only backups do,
 * otherwise "not_covered". Upcoming and expired rules show in the cell but do not cover.
 */
export function buildResponsibilityMatrix(departments: readonly PcDepartment[], coordinators: readonly Pick<PcCoordinator, "id">[], rules: readonly PcResponsibility[]): MatrixRow[] {
  const ids = new Set(coordinators.map((c) => c.id));
  return departments.map((department) => {
    const cells: Record<string, MatrixCell> = {};
    for (const c of coordinators) cells[c.id] = null;
    let main = 0;
    let backups = 0;
    for (const rule of rules) {
      if (rule.scope_kind !== "department" || rule.department_id !== department.id || !ids.has(rule.coordinator_id)) continue;
      const existing = cells[rule.coordinator_id];
      // One cell per coordinator: an active rule wins over upcoming/expired ones.
      if (!existing || (existing.state !== "active" && rule.state === "active")) {
        cells[rule.coordinator_id] = { responsibility: rule.responsibility, backup_rank: rule.backup_rank, state: rule.state, branch_id: rule.branch_id };
      }
      if (rule.state === "active") {
        if (rule.responsibility === "backup") backups += 1;
        else main += 1;
      }
    }
    return { department, cells, coverage: main > 0 ? "covered" : backups > 0 ? "backup_only" : "not_covered", coordinators: main };
  });
}

export type PcAssignment = { id: string; responsibility: PcResponsibilityKind; backup_rank: number | null };

/** The workflows (0641), recurring departments or people (0654) of one coordinator, for every branch. */
export function coordinatorRules(rules: readonly PcResponsibility[], coordinatorId: string, kind: "workflow" | PcTaskRuleKind): PcAssignment[] {
  return rules.flatMap((r) => {
    const id = r.flow_family_id ?? r.department_id ?? r.employee_id;
    return r.coordinator_id === coordinatorId && r.scope_kind === kind && id && !r.branch_id && r.state !== "expired" ? [{ id, responsibility: r.responsibility, backup_rank: r.backup_rank }] : [];
  });
}

/** One workflow's coordinators, from the FMS builder (`pc_get_flow_coordinators_v1`, 0641). */
export type FlowCoordinators = {
  canManage: boolean;
  coordinators: Array<{ id: string; name: string; branch_name: string | null; available_now: boolean; responsibility: PcResponsibilityKind | null; backup_rank: number | null }>;
};
export function parseFlowCoordinators(v: unknown): FlowCoordinators {
  if (!isObject(v) || typeof v.canManage !== "boolean"
    || !listOf(v.coordinators, (c) => named(c) && (c.responsibility === null || ["primary", "shared", "backup"].includes(String(c.responsibility)))))
    throw new Error("Invalid workflow coordinators");
  return v as unknown as FlowCoordinators;
}

/** The department list (with responsibilities) to send when saving one coordinator's row. */
export function coordinatorAssignments(rules: readonly PcResponsibility[], coordinatorId: string, branchId: string | null): Array<{ department_id: string; responsibility: PcResponsibilityKind; backup_rank: number | null }> {
  return rules
    .filter((r) => r.coordinator_id === coordinatorId && r.scope_kind === "department" && r.department_id && (r.branch_id ?? null) === branchId && r.state !== "expired")
    .map((r) => ({ department_id: r.department_id as string, responsibility: r.responsibility, backup_rank: r.backup_rank }));
}

// ---------------------------------------------------------------- Tasks › Supervising (migration 0500)

/** Which slice of supervised work the Supervising tab shows. "open" is everything not finished. */
export type SupervisedWorkView = "open" | "overdue" | "today" | "upcoming" | "no_date" | "completed";
export type SupervisedFollowFilter = "all" | "needs" | "followed" | "escalated";
export type SupervisedWorkFilter = {
  view: SupervisedWorkView;
  follow: SupervisedFollowFilter;
  kind: "all" | "task" | "fms";
  doerId: string | null;
  query: string;
  /** Only for viewers of all supervision; null means the caller's own list. */
  coordinatorId: string | null;
};

export const SUPERVISED_VIEW_LABELS: Readonly<Record<SupervisedWorkView, string>> = {
  open: "All open",
  overdue: "Overdue",
  today: "Due today",
  upcoming: "Upcoming",
  no_date: "No due date",
  completed: "Completed (30 days)",
};
export const SUPERVISED_FOLLOW_LABELS: Readonly<Record<SupervisedFollowFilter, string>> = {
  all: "Any follow-up",
  needs: "Not followed up yet",
  followed: "Followed up",
  escalated: "Escalated",
};

export const defaultSupervisedWorkFilter = (): SupervisedWorkFilter =>
  ({ view: "open", follow: "all", kind: "all", doerId: null, query: "", coordinatorId: null });

/** The RPC filter: only set values are sent, so the server's defaults apply to the rest. */
export function supervisedWorkPayload(filter: SupervisedWorkFilter): Record<string, string> {
  const payload: Record<string, string> = { view: filter.view };
  if (filter.follow !== "all") payload.follow = filter.follow;
  if (filter.kind !== "all") payload.kind = filter.kind;
  if (filter.doerId) payload.doer_id = filter.doerId;
  const query = filter.query.trim();
  if (query) payload.query = query.slice(0, 200);
  if (filter.coordinatorId) payload.coordinator_id = filter.coordinatorId;
  return payload;
}

export type SupervisedWorkBucket = Exclude<SupervisedWorkView, "open">;
type SupervisedWorkDetails = {
  assignedBy: string | null;
  description: string | null;
  checklistCompleted: number;
  checklistTotal: number;
  requiresUpload: boolean;
  requiresForm: boolean;
};

/** One person's figures over everything supervised (0665); absent from an older server. */
export type SupervisedDoer = PcOption & { open?: number; overdue?: number; today?: number; needs?: number };

export type SupervisedWorkRow = {
  work_id: string;
  kind: "task" | "fms";
  task_id: string | null;
  stage_id: string | null;
  instance_id: string | null;
  title: string;
  reference_number: string | null;
  due: string | null;
  status: string;
  priority: string | null;
  done_at: string | null;
  bucket: SupervisedWorkBucket;
  doer_ids: string[];
  doer_names: string | null;
  department_names: string | null;
  temporary: boolean;
  follow_ups: number;
  last_follow_up_at: string | null;
  last_action: string | null;
  escalated: boolean;
  next_follow_up_at: string | null;
  supervised_since: string | null;
  details?: SupervisedWorkDetails;
  canCompleteOnBehalf?: boolean;
  /** What kind of task it is (0665, taskType.ts); absent from an older server. */
  task_template_id?: string | null;
  schedule_kind?: string | null;
  source?: string | null;
};
export type SupervisedWorkCounts = Record<SupervisedWorkView | "needs_follow_up" | "escalated", number>;
export type SupervisedWorkPage = {
  coordinatorId: string;
  canAll: boolean;
  isCoordinator: boolean;
  total: number;
  counts: SupervisedWorkCounts;
  doers: SupervisedDoer[];
  rows: SupervisedWorkRow[];
};

const COUNT_KEYS = ["open", "overdue", "today", "upcoming", "no_date", "completed", "needs_follow_up", "escalated"] as const;
const BUCKETS: readonly string[] = ["overdue", "today", "upcoming", "no_date", "completed"];

export function parseSupervisedWorkPage(v: unknown): SupervisedWorkPage {
  const ok = isRecord(v) && typeof v.coordinatorId === "string" && typeof v.canAll === "boolean" && typeof v.isCoordinator === "boolean"
    && typeof v.total === "number" && isRecord(v.counts) && COUNT_KEYS.every((k) => typeof (v.counts as Record<string, unknown>)[k] === "number")
    && Array.isArray(v.doers) && v.doers.every((d) => isRecord(d) && typeof d.id === "string" && typeof d.name === "string")
    && Array.isArray(v.rows) && v.rows.every((r) => isRecord(r) && typeof r.work_id === "string" && (r.kind === "task" || r.kind === "fms")
      && typeof r.title === "string" && typeof r.status === "string" && typeof r.bucket === "string" && BUCKETS.includes(r.bucket)
      && Array.isArray(r.doer_ids) && r.doer_ids.every((id) => typeof id === "string")
      && (r.canCompleteOnBehalf === undefined || typeof r.canCompleteOnBehalf === "boolean") && typeof r.follow_ups === "number" && typeof r.escalated === "boolean" && typeof r.temporary === "boolean"
      && (r.details === undefined || isSupervisedWorkDetails(r.details)));
  if (!ok) throw new Error("Invalid supervised work");
  // Every field the screen reads was checked above; the rest are nullable display text.
  return v as unknown as SupervisedWorkPage;
}

function isSupervisedWorkDetails(value: unknown): value is SupervisedWorkDetails {
  return isRecord(value)
    && (value.assignedBy === null || typeof value.assignedBy === "string")
    && (value.description === null || typeof value.description === "string")
    && typeof value.checklistCompleted === "number" && typeof value.checklistTotal === "number"
    && typeof value.requiresUpload === "boolean" && typeof value.requiresForm === "boolean";
}

/** Where "Open" goes: the task, or the FMS step through the one FMS work-link contract. */
export function supervisedWorkPath(row: Pick<SupervisedWorkRow, "task_id" | "instance_id" | "stage_id">): string | null {
  if (row.instance_id) return fmsAssignedWorkPath({ kind: "stage", instanceId: row.instance_id, instanceStageId: row.stage_id ?? null });
  if (row.task_id) return `/tasks?task_id=${encodeURIComponent(row.task_id)}`;
  return null;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
