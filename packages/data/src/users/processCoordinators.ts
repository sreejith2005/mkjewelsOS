import { getSupabase as db } from "@jewelos/api-client/client";
import {
  type SupervisionAction,
} from "@jewelos/core/analytics/supervision";
import {
  parseFlowCoordinators,
  parsePcManagement,
  parsePcUncovered,
  parseSupervisorPreview,
  parseWorkSupervision,
  type FlowCoordinators,
  type PcAssignment,
  type PcManagement,
  type PcReminderSettings,
  type PcResponsibilityKind,
  type PcTaskRuleKind,
  type PcUncoveredRow,
  type SupervisorPreview,
  type WorkSupervision,
} from "@jewelos/core/processCoordinators";

/**
 * Process Coordinator management and supervision follow-ups (migration 0497). Every call is an
 * authorized, audited RPC; the database alone resolves who supervises what.
 */

// PostgREST resolves an RPC by its argument names, so a SQL argument without a default must be
// sent even when it is null. The generated types cannot express a nullable argument; the narrow
// `as string` / `as number` casts below send null where the SQL function accepts null.

function fail(label: string, error: { message: string } | null): asserts error is null {
  if (error) throw new Error(`${label}: ${error.message}`);
}

export async function fetchPcManagement(signal?: AbortSignal): Promise<PcManagement> {
  const request = db().rpc("pc_get_management_v1");
  const { data, error } = await (signal ? request.abortSignal(signal) : request);
  fail("Load Process Coordinators", error);
  return parsePcManagement(data);
}

export type DepartmentAssignment = { department_id: string; responsibility: PcResponsibilityKind; backup_rank: number | null };

export async function previewPcDepartments(departmentIds: readonly string[], signal?: AbortSignal): Promise<{ employees: number; open_tasks: number; open_fms_steps: number }> {
  const request = db().rpc("pc_preview_departments_v1", { p_department_ids: [...departmentIds] });
  const { data, error } = await (signal ? request.abortSignal(signal) : request);
  fail("Preview change", error);
  const value = data as Record<string, unknown> | null;
  const count = (key: string) => (typeof value?.[key] === "number" ? (value[key] as number) : 0);
  if (!value || typeof value !== "object") throw new Error("Preview change: invalid response");
  return { employees: count("employees"), open_tasks: count("open_tasks"), open_fms_steps: count("open_fms_steps") };
}

export async function saveDepartmentResponsibilities(input: {
  coordinatorId: string;
  branchId: string | null;
  assignments: readonly DepartmentAssignment[];
  startsOn?: string | undefined;
  endsOn?: string | undefined;
  note?: string | undefined;
}): Promise<{ added: number; removed: number; queued: number }> {
  const { data, error } = await db().rpc("pc_save_department_responsibilities_v1", {
    p_coordinator: input.coordinatorId,
    p_assignments: input.assignments.map((a) => ({ department_id: a.department_id, responsibility: a.responsibility, backup_rank: a.backup_rank })),
    p_branch_id: input.branchId as string,
    ...(input.startsOn ? { p_starts_on: input.startsOn } : {}),
    ...(input.endsOn ? { p_ends_on: input.endsOn } : {}),
    ...(input.note ? { p_note: input.note } : {}),
  });
  fail("Save departments", error);
  const value = (data ?? {}) as Record<string, number>;
  return { added: value.added ?? 0, removed: value.removed ?? 0, queued: value.queued ?? 0 };
}

const assignmentsPayload = (key: "flow_family_id" | "coordinator_id" | "id", items: readonly PcAssignment[]) =>
  items.map((item) => ({ [key]: item.id, responsibility: item.responsibility, backup_rank: item.backup_rank }));

/** All the FMS workflows of one coordinator (0641). The same rows as `saveFlowCoordinators`. */
export async function saveWorkflowResponsibilities(coordinatorId: string, workflows: readonly PcAssignment[]): Promise<void> {
  const { error } = await db().rpc("pc_save_workflow_responsibilities_v1", { p_coordinator: coordinatorId, p_assignments: assignmentsPayload("flow_family_id", workflows) });
  fail("Save workflows", error);
}

/** All the departments or people of one coordinator for one type of task (0654). */
export async function saveTaskRules(coordinatorId: string, kind: PcTaskRuleKind, items: readonly PcAssignment[]): Promise<void> {
  const { error } = await db().rpc("pc_save_task_rules_v1", { p_coordinator: coordinatorId, p_kind: kind, p_assignments: assignmentsPayload("id", items) });
  fail("Save rules", error);
}

/** The coordinators of one FMS workflow, and who can be chosen. */
export async function fetchFlowCoordinators(flowFamilyId: string, signal?: AbortSignal): Promise<FlowCoordinators> {
  const request = db().rpc("pc_get_flow_coordinators_v1", { p_flow_family: flowFamilyId });
  const { data, error } = await (signal ? request.abortSignal(signal) : request);
  fail("Load Process Coordinators", error);
  return parseFlowCoordinators(data);
}

export async function saveFlowCoordinators(flowFamilyId: string, coordinators: readonly PcAssignment[]): Promise<void> {
  const { error } = await db().rpc("pc_save_flow_coordinators_v1", { p_flow_family: flowFamilyId, p_assignments: assignmentsPayload("coordinator_id", coordinators) });
  fail("Save Process Coordinators", error);
}

export type AdvancedResponsibility = {
  scope_kind: "department" | "workflow" | "employee";
  coordinator_id: string;
  department_id?: string | undefined;
  flow_family_id?: string | undefined;
  employee_id?: string | undefined;
  branch_id?: string | undefined;
  responsibility: PcResponsibilityKind;
  backup_rank?: number | undefined;
  starts_on?: string | undefined;
  ends_on?: string | undefined;
  note?: string | undefined;
};

export async function addResponsibility(input: AdvancedResponsibility): Promise<string> {
  const payload = Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined && value !== ""));
  const { data, error } = await db().rpc("pc_add_responsibility_v1", { p_payload: payload });
  fail("Add responsibility", error);
  return data;
}

export async function revokeResponsibility(id: string, reason: string): Promise<void> {
  const { error } = await db().rpc("pc_revoke_responsibility_v1", { p_id: id, p_reason: reason });
  fail("Remove responsibility", error);
}

export async function saveCoverage(input: { absentId: string; coveringId: string; departmentId?: string | undefined; startsAt: string; endsAt: string; reason?: string | undefined }): Promise<string> {
  const { data, error } = await db().rpc("pc_save_coverage_v1", {
    p_absent: input.absentId,
    p_covering: input.coveringId,
    p_starts_at: input.startsAt,
    p_ends_at: input.endsAt,
    p_department_id: (input.departmentId || null) as string,
    p_reason: (input.reason || null) as string,
  });
  fail("Save coverage", error);
  return data;
}

export async function endCoverage(id: string): Promise<void> {
  const { error } = await db().rpc("pc_end_coverage_v1", { p_id: id });
  fail("End coverage", error);
}

export async function fetchUncoveredWork(offset = 0, limit = 50, signal?: AbortSignal): Promise<{ total: number; rows: PcUncoveredRow[] }> {
  const request = db().rpc("pc_list_uncovered_v1", { p_offset: offset, p_limit: limit });
  const { data, error } = await (signal ? request.abortSignal(signal) : request);
  fail("Load coverage gaps", error);
  return parsePcUncovered(data);
}

export async function assignCoordinatorToGap(supervisionId: string, coordinatorId: string): Promise<void> {
  const { error } = await db().rpc("pc_assign_manual_v1", { p_supervision_id: supervisionId, p_coordinator: coordinatorId });
  fail("Assign coordinator", error);
}

export async function saveReminderSettings(settings: PcReminderSettings): Promise<void> {
  const { error } = await db().rpc("pc_save_settings_v1", {
    p_enabled: settings.auto_reminders_enabled,
    p_when_overdue: settings.remind_when_overdue,
    p_repeat_hours: settings.repeat_every_hours,
    p_before_minutes: (settings.remind_before_minutes || null) as number,
  });
  fail("Save reminder settings", error);
}

/** Who will follow up work the signed-in person gives these people: a one-time task or a recurring one (0654), one each or one shared by all (0664). */
export async function previewSupervisors(doerIds: readonly string[], recurring = false, shared = false, signal?: AbortSignal): Promise<SupervisorPreview[]> {
  if (doerIds.length === 0) return [];
  const request = db().rpc("pc_preview_supervisors_v1", { p_doer_ids: [...doerIds], ...(recurring ? { p_recurring: true } : {}), ...(shared ? { p_shared: true } : {}) });
  const { data, error } = await (signal ? request.abortSignal(signal) : request);
  fail("Load Process Coordinators", error);
  return parseSupervisorPreview(data);
}

export type WorkRef = { taskId: string; stageId?: undefined } | { stageId: string; taskId?: undefined };

export async function fetchWorkSupervision(work: WorkRef, signal?: AbortSignal): Promise<WorkSupervision> {
  const request = db().rpc("get_work_supervision_v1", work.taskId ? { p_task_id: work.taskId } : { p_stage_id: work.stageId ?? "" });
  const { data, error } = await (signal ? request.abortSignal(signal) : request);
  fail("Load supervision", error);
  return parseWorkSupervision(data);
}

export async function recordSupervisionActivity(work: WorkRef, input: { action: SupervisionAction; doerId?: string | undefined; remark?: string | undefined; nextFollowUpAt?: string | undefined }): Promise<number> {
  const { data, error } = await db().rpc("pc_record_activity_v1", {
    p_action: input.action,
    p_task_id: (work.taskId ?? null) as string,
    p_stage_id: (work.stageId ?? null) as string,
    p_doer_id: (input.doerId || null) as string,
    ...(input.remark ? { p_remark: input.remark } : {}),
    ...(input.nextFollowUpAt ? { p_next_follow_up_at: input.nextFollowUpAt } : {}),
  });
  fail("Record follow-up", error);
  return data;
}
