import { defaultTaskSearch, type TaskDateScope } from "@jewelos/core";
import { decodeTaskSearchPage, parseSingleItemCompletion, taskSearchPayload, type SingleItemCompletion, type TaskSearchFilters } from "@jewelos/core";
import { loadFmsTaskContexts } from "../fms/work";
import type { FmsWorkContext } from "@jewelos/core";
import { decodeTaskPage, TASK_PAGE_SIZE, taskEvidenceContentType, taskFormSubmissionKey, taskAdminEditPayload, taskAdminInitialEdit, type TaskAdminEdit, type TaskPageScope, type TaskFeedStatusFilter, type TaskWorkspaceView } from "@jewelos/core";
import { getSupabase as db } from "@jewelos/api-client/client";
import { retryInterruptedRead } from "@jewelos/api-client/readRetry";
import { groupTaskFeedRows, isTaskFeedItemInCurrentDayOrOverdue, taskFeedCurrentOrOverdueFilter as coreTaskFeedCurrentOrOverdueFilter, type Database, type Enums, type Json, type Tables } from "@jewelos/core";
import { loadMasterOptions } from "../dropdowns/api";
import { newRequestKey, uploadBody, type UploadSource } from "../runtime";

export type TaskFeedRow = Database["public"]["Views"]["v_all_tasks"]["Row"];
export type TaskUser = Pick<Tables<"user_profiles">,
  "id" | "tenant_id" | "branch_id" | "department_id" | "employee_code" | "employee_name" |
  "first_name" | "last_name" | "user_role" | "working_status" | "buddy_id" | "secondary_buddy_id" | "reports_to_user_id">;
export type TaskChecklist = Tables<"task_checklists">;
export type TaskTemplate = Tables<"task_templates">;
export type AvailabilityStatus = Enums<"availability_status">;
export type AvailabilityEntry = Pick<Tables<"user_availability">, "user_profile_id" | "date" | "status" | "reason">;

/** Shown when a designated verifier is outside the roster this viewer is authorized to read. */
const VERIFIER_FALLBACK_NAME = "Verifier unavailable";

export type TaskBundle = TaskFeedRow & {
  fmsWorkContext?: FmsWorkContext | undefined;
  fmsContextUnavailable?: boolean | undefined;
  assignees: Array<{ id: string; name: string }>;
  assigneeName: string;
  assignerName: string | null;
  coverageOriginalAssigneeName: string | null;
  checklists: TaskChecklist[];
  hasAttachment: boolean;
  hasFormSubmission: boolean;
  isWatchedByViewer: boolean;
  verifierName: string | null;
};

export type TaskReferenceData = {
  branches: Array<Pick<Tables<"branches">, "id" | "name">>;
  categories: Array<Pick<Tables<"dropdown_masters">, "id" | "label">>;
  priorities: Array<Pick<Tables<"dropdown_masters">, "id" | "label" | "value">>;
  departments: Array<Pick<Tables<"departments">, "id" | "name" | "branch_id">>;
  designations: Array<Pick<Tables<"dropdown_masters">, "id" | "value">>;
  forms: Array<Pick<Tables<"form_templates">, "id" | "name" | "version" | "family_id" | "lifecycle">>;
  templates: TaskTemplate[];
  users: TaskUser[];
};
export type TaskFeedReferenceData = Pick<TaskReferenceData, "categories">;

export type RecurringTaskPreparation = Readonly<{ created: number }>;

export async function loadFmsTaskStageLink(instanceStageId: string): Promise<{ instanceId: string; instanceStageId: string }> {
  const { data, error } = await db().from("fms_instance_stages").select("fms_instance_id").eq("id", instanceStageId).maybeSingle();
  fail("Load FMS task", error);
  if (!data) throw new Error("FMS stage is no longer available");
  return { instanceId: data.fms_instance_id, instanceStageId };
}

/** Resolves a feed row to its authorized FMS instance and confirms its pinned form before navigation. */
export async function loadFmsTaskDeepLink(instanceStageId: string, formTemplateId: string): Promise<{ instanceId: string; instanceStageId: string; formTemplateId: string }> {
  const { data, error } = await db().from("fms_instance_stages").select("fms_instance_id,fms_stage_id").eq("id", instanceStageId).maybeSingle();
  fail("Load FMS task", error);
  if (!data) throw new Error("FMS stage is no longer available");
  const stage = await db().from("fms_stages").select("form_template_id").eq("id", data.fms_stage_id).maybeSingle();
  fail("Load FMS form", stage.error);
  if (stage.data?.form_template_id !== formTemplateId) throw new Error("FMS stage does not require this exact pinned form");
  return { instanceId: data.fms_instance_id, instanceStageId, formTemplateId };
}

export async function ensureMyRecurringTasks(): Promise<RecurringTaskPreparation> {
  const { data, error } = await db().functions.invoke("ensure-my-recurring-tasks", { method: "POST" });
  fail("Prepare recurring tasks", error);
  return { created: typeof data === "object" && data !== null && "created" in data && typeof data.created === "number" ? data.created : 0 };
}

function fail(message: string, error: { message: string } | null): asserts error is null {
  if (error) throw new Error(`${message}: ${error.message}`, { cause: error });
}

export async function loadTaskCategoryOptions(): Promise<TaskReferenceData["categories"]> {
  return (await loadMasterOptions(["task_category"])).map(({ id, label }) => ({ id, label }));
}

export async function loadTaskFeedReferenceData(): Promise<TaskFeedReferenceData> {
  return { categories: await loadTaskCategoryOptions() };
}

export async function loadAvailabilityUsers(): Promise<TaskUser[]> {
  const result = await db().from("user_profiles")
    .select("id,tenant_id,branch_id,department_id,employee_code,employee_name,first_name,last_name,user_role,working_status,buddy_id,secondary_buddy_id,reports_to_user_id")
    .in("account_status", ["active", "invited"])
    .eq("working_status", "active")
    .order("first_name")
    .order("last_name");
  fail("Load availability users", result.error);
  return result.data.map((user) => ({
    ...user,
    employee_name: [user.first_name, user.last_name].filter((name): name is string => Boolean(name?.trim())).join(" ") || user.employee_name,
  }));
}

export async function loadAvailabilityForDate(date: string): Promise<AvailabilityEntry[]> {
  const result = await db().from("user_availability")
    .select("user_profile_id,date,status,reason")
    .eq("date", date);
  fail("Load availability", result.error);
  return result.data;
}

/** Server-authorized assignment roster; independent of directory/availability RLS. */
export async function loadTaskAssignmentUsers(): Promise<TaskUser[]> {
  const users: TaskUser[] = [];
  for (let offset = 0; ; offset += 500) {
    const result = await db().rpc("list_task_assignment_users").range(offset, offset + 499);
    fail("Load task assignment users", result.error);
    const rows = result.data ?? [];
    users.push(...rows.map(user => ({ ...user, employee_name: [user.first_name, user.last_name].filter((name): name is string => Boolean(name?.trim())).join(" ") || user.employee_name })));
    if (rows.length < 500) return users;
  }
}

export async function loadAvailabilityDepartments(): Promise<Array<Pick<Tables<"departments">, "id" | "name">>> {
  const result = await db().from("departments")
    .select("id,name")
    .eq("is_active", true)
    .order("name");
  fail("Load availability departments", result.error);
  return result.data;
}

export async function loadTaskAuthoringReferenceData(): Promise<TaskReferenceData> {
  const [users, branchesResult, departmentsResult, categories, priorities, designations, templatesResult, formsResult] = await Promise.all([
    loadTaskAssignmentUsers(),
    db().from("branches").select("id,name").eq("is_active", true).order("name"),
    db().from("departments").select("id,name,branch_id").eq("is_active", true).order("name"),
    loadTaskCategoryOptions(),
    loadMasterOptions(["task_priority"]),
    loadMasterOptions(["designation"]),
    db().from("task_templates").select("*").eq("task_type", "checklist").order("created_at", { ascending: false }),
    db().from("form_templates").select("id,name,version,family_id,lifecycle").in("lifecycle", ["published", "archived"]).order("name"),
  ]);
  fail("Load branches", branchesResult.error);
  fail("Load departments", departmentsResult.error);
  fail("Load templates", templatesResult.error);
  fail("Load forms", formsResult.error);
  return {
    users,
    branches: branchesResult.data,
    categories,
    priorities: priorities.map(({ id, label, value }) => ({ id, label, value })),
    designations: designations.map(({ id, value }) => ({ id, value })),
    departments: departmentsResult.data,
    templates: templatesResult.data,
    forms: formsResult.data,
  };
}

/** @deprecated Use the bounded loaders for each task surface. */
export const loadTaskReferenceData = loadTaskAuthoringReferenceData;

export type TaskAdminEditData = Readonly<{
  edit: TaskAdminEdit;
  reference: Pick<TaskReferenceData, "users" | "branches" | "departments" | "categories" | "forms">;
}>;

/** Read current state on open so stale feed rows cannot overwrite task settings. */
export async function loadTaskAdminEditData(taskId: string): Promise<TaskAdminEditData> {
  const [task, assignees, watchers, checklist, users, branches, departments, categories, forms] = await Promise.all([
    db().from("task_instances").select("*").eq("id", taskId).maybeSingle(),
    db().from("task_assignees").select("user_profile_id").eq("task_instance_id", taskId).eq("role_at_task", "doer").eq("is_active", true),
    db().from("task_watchers").select("user_profile_id").eq("task_instance_id", taskId),
    db().from("task_checklists").select("*").eq("task_instance_id", taskId).order("sort_order").order("id"),
    loadTaskAssignmentUsers(),
    db().from("branches").select("id,name").eq("is_active", true).order("name"),
    db().from("departments").select("id,name,branch_id").eq("is_active", true).order("name"),
    loadTaskCategoryOptions(),
    db().from("form_templates").select("id,name,version,family_id,lifecycle,is_active").in("lifecycle", ["published", "archived"]).order("name"),
  ]);
  for (const result of [task, assignees, watchers, checklist, branches, departments, forms]) fail("Load task editor", result.error);
  if (!task.data || task.data.deleted_at || task.data.task_type === "fms") throw new Error("This task is no longer available for editing.");
  const currentFormId = task.data.form_template_id;
  return {
    edit: taskAdminInitialEdit({ ...task.data, doer_ids: (assignees.data ?? []).map(row => row.user_profile_id),
      watcher_ids: (watchers.data ?? []).map(row => row.user_profile_id), checklists: checklist.data ?? [] }),
    reference: { users, branches: branches.data ?? [], departments: departments.data ?? [], categories,
      forms: (forms.data ?? []).filter(form => (form.lifecycle === "published" && form.is_active) || form.id === currentFormId) },
  };
}

const TASK_FEED_PAGE_SIZE = 1_000;
// v_all_tasks applies several security-invoker joins. Keep each hydration
// statement at the same proven bound as the follow-up detail queries so a
// large delegated history cannot exhaust PostgreSQL's statement timeout.
const TASK_FEED_ID_BATCH_SIZE = 50;
const TASK_DETAIL_ID_BATCH_SIZE = 50;

type TaskFeedPage = { data: TaskFeedRow[]; error: { message: string } | null };
type TaskFeedPageResponse = { data: TaskFeedRow[] | null; error: { message: string } | null };
type TaskScopeRow = Pick<Database["public"]["Views"]["v_task_feed_scope"]["Row"], "id">;
type TaskScopePage = { data: TaskScopeRow[]; error: { message: string } | null };
type TaskScopePageResponse = { data: TaskScopeRow[] | null; error: { message: string } | null };

export function taskFeedIdBatches(ids: readonly string[], batchSize = TASK_FEED_ID_BATCH_SIZE): string[][] {
  const batches: string[][] = [];
  for (let index = 0; index < ids.length; index += batchSize) batches.push([...ids.slice(index, index + batchSize)]);
  return batches;
}

async function loadTaskFeedPages(loadPage: (from: number, to: number) => PromiseLike<TaskFeedPageResponse>): Promise<TaskFeedPage> {
  const rows: TaskFeedRow[] = [];
  for (let from = 0; ; from += TASK_FEED_PAGE_SIZE) {
    const page = await loadPage(from, from + TASK_FEED_PAGE_SIZE - 1);
    if (page.error) return { data: [], error: page.error };
    const pageRows = page.data ?? [];
    rows.push(...pageRows);
    if (pageRows.length < TASK_FEED_PAGE_SIZE) return { data: rows, error: null };
  }
}

async function loadTaskScopePages(loadPage: (from: number, to: number) => PromiseLike<TaskScopePageResponse>): Promise<TaskScopePage> {
  const rows: TaskScopeRow[] = [];
  for (let from = 0; ; from += TASK_FEED_PAGE_SIZE) {
    const page = await loadPage(from, from + TASK_FEED_PAGE_SIZE - 1);
    if (page.error) return { data: [], error: page.error };
    const pageRows = page.data ?? [];
    rows.push(...pageRows);
    if (pageRows.length < TASK_FEED_PAGE_SIZE) return { data: rows, error: null };
  }
}

async function loadTaskRowsByIds(taskIds: readonly string[]): Promise<TaskFeedPage> {
  const rows: TaskFeedRow[] = [];
  for (const ids of taskFeedIdBatches(taskIds)) {
    const result = await loadTaskFeedPages((from, to) => db().from("v_all_tasks").select("*")
      .in("id", ids)
      .order("planned_datetime", { ascending: false })
      .range(from, to));
    if (result.error) return { data: [], error: result.error };
    rows.push(...result.data);
  }
  rows.sort((left, right) => {
    const leftTime = left.planned_datetime ? Date.parse(left.planned_datetime) : Number.NEGATIVE_INFINITY;
    const rightTime = right.planned_datetime ? Date.parse(right.planned_datetime) : Number.NEGATIVE_INFINITY;
    return rightTime - leftTime;
  });
  return { data: rows, error: null };
}

export const taskFeedCurrentOrOverdueFilter = coreTaskFeedCurrentOrOverdueFilter;

export async function loadTaskFeed(
  viewerId: string,
  startIso: string,
  endIso: string,
  options: { tenantId: string; delegated?: boolean; includeBlockedCoverage?: boolean; includeOverdue?: boolean; recordId?: string; recordIds?: readonly string[] },
): Promise<TaskBundle[]> {
  if (options.recordIds?.length === 0) return [];
  if (options.recordIds && (options.recordIds.length > TASK_PAGE_SIZE || options.recordIds.some((id) => !/^[0-9a-f-]{36}$/i.test(id)))) throw new Error("Invalid task page identifiers");
  const detailIds = options.recordIds ?? (options.recordId ? [options.recordId] : undefined);
  const watcherQuery = db().from("task_watchers")
    .select("task_instance_id")
    .eq("user_profile_id", viewerId);
  const watcherPromise = detailIds ? watcherQuery.in("task_instance_id", [...detailIds]) : watcherQuery;
  const usersPromise = db().from("v_task_users").select("id,employee_name");
  let rows: TaskFeedRow[] = [];
  let watcherRows: Array<{ task_instance_id: string }> = [];
  let users: Array<{ employee_name: string | null; id: string | null }> = [];
  const deadlineFilter = options.includeOverdue ? taskFeedCurrentOrOverdueFilter(startIso, endIso) : null;

  if (options.recordIds || options.recordId) {
    const ids = detailIds ?? [];
    if (ids.some((id) => !/^[0-9a-f-]{36}$/i.test(id))) throw new Error("Invalid task identifier");
    const [taskResult, watcherResult, usersResult] = await Promise.all([loadTaskRowsByIds(ids), watcherPromise, usersPromise]);
    fail("Load selected tasks", taskResult.error); fail("Load task watchers", watcherResult.error); fail("Load task users", usersResult.error);
    rows = taskResult.data; watcherRows = watcherResult.data ?? []; users = usersResult.data ?? [];
  } else if (options.delegated) {
    const [scopeResult, watcherResult, usersResult] = await Promise.all([
      (deadlineFilter
        ? loadTaskScopePages((from, to) => db().from("v_task_feed_scope").select("id").or(deadlineFilter)
          .eq("tenant_id", options.tenantId)
          .eq("created_by", viewerId)
          .order("effective_due_datetime", { ascending: false })
          .order("id", { ascending: false })
          .range(from, to))
        : db().from("v_task_feed_scope").select("id")
          .eq("tenant_id", options.tenantId)
          .eq("created_by", viewerId)
          .gte("planned_datetime", startIso).lte("planned_datetime", endIso)
          .order("planned_datetime", { ascending: true })),
      watcherPromise,
      usersPromise,
    ]);
    fail("Load delegated task scope", scopeResult.error);
    fail("Load task watchers", watcherResult.error);
    fail("Load task users", usersResult.error);
    const taskResult = await loadTaskRowsByIds([...new Set(scopeResult.data.flatMap((row) => row.id ? [row.id] : []))]);
    fail("Load delegated tasks", taskResult.error);
    rows = taskResult.data;
    watcherRows = watcherResult.data;
    users = usersResult.data;
  } else {
    const [assignedScopeResult, watcherResult, coverageScopeResult, usersResult] = await Promise.all([
      (deadlineFilter
        ? loadTaskScopePages((from, to) => db().from("v_task_feed_scope").select("id").or(deadlineFilter)
          .eq("tenant_id", options.tenantId)
          .eq("assignee_id", viewerId)
          .order("effective_due_datetime", { ascending: false })
          .order("id", { ascending: false })
          .range(from, to))
        : db().from("v_task_feed_scope").select("id")
          .eq("tenant_id", options.tenantId)
          .eq("assignee_id", viewerId)
          .gte("planned_datetime", startIso).lte("planned_datetime", endIso)
          .order("planned_datetime", { ascending: true })),
      watcherPromise,
      options.includeBlockedCoverage
        ? (deadlineFilter
          ? loadTaskScopePages((from, to) => db().from("v_task_feed_scope").select("id").or(deadlineFilter)
            .eq("tenant_id", options.tenantId)
            .eq("status", "blocked")
            .is("assignee_id", null)
            .order("effective_due_datetime", { ascending: false })
            .order("id", { ascending: false })
            .range(from, to))
          : db().from("v_task_feed_scope").select("id")
            .eq("tenant_id", options.tenantId)
            .eq("status", "blocked")
            .is("assignee_id", null)
            .gte("planned_datetime", startIso).lte("planned_datetime", endIso)
            .order("planned_datetime", { ascending: true }))
        : Promise.resolve({ data: [] as TaskScopeRow[], error: null }),
      usersPromise,
    ]);
    fail("Load assigned task scope", assignedScopeResult.error);
    fail("Load task watchers", watcherResult.error);
    fail("Load coverage task scope", coverageScopeResult.error);
    fail("Load task users", usersResult.error);
    watcherRows = watcherResult.data;
    users = usersResult.data;
    const visibleTaskIds = [...new Set([
      ...assignedScopeResult.data.flatMap((row) => row.id ? [row.id] : []),
      ...watcherRows.map((row) => row.task_instance_id),
    ])];
    const coverageTaskIds = [...new Set(coverageScopeResult.data.flatMap((row) => row.id ? [row.id] : []))];
    const [visibleTasksResult, coverageTasksResult] = await Promise.all([
      loadTaskRowsByIds(visibleTaskIds),
      loadTaskRowsByIds(coverageTaskIds),
    ]);
    fail("Load assigned and watched task details", visibleTasksResult.error);
    fail("Load coverage tasks", coverageTasksResult.error);
    rows = [...visibleTasksResult.data, ...coverageTasksResult.data];
  }

  const scopedRows = options.includeOverdue
    ? rows.filter((row) => isTaskFeedItemInCurrentDayOrOverdue(row, startIso, endIso))
    : rows;
  const groupedRows = groupTaskFeedRows(scopedRows);
  const watchedTaskIds = new Set(watcherRows.map((row) => row.task_instance_id));
  const taskIds = groupedRows.flatMap(({ row }) => row.id ? [row.id] : []);
  const detailBatches = taskFeedIdBatches(taskIds, TASK_DETAIL_ID_BATCH_SIZE);
  const formTaskIds = groupedRows.flatMap(({ row }) => row.id && row.requires_form && row.form_template_id ? [row.id] : []);
  const submissionBatches = taskFeedIdBatches(formTaskIds, TASK_DETAIL_ID_BATCH_SIZE);
  const [checklistResults, attachmentResults, submissionResults, fmsContexts] = await Promise.all([
    Promise.all(detailBatches.map((ids) => db().from("task_checklists").select("*").in("task_instance_id", ids).order("sort_order"))),
    Promise.all(detailBatches.map((ids) => db().from("task_attachments").select("task_instance_id").in("task_instance_id", ids))),
    Promise.all(submissionBatches.map((ids) => db().from("form_submissions").select("linked_record_id,linked_module,form_template_id").in("linked_record_id", ids))),
    loadFmsTaskContexts(groupedRows.flatMap(({ row }) => row.fms_instance_stage_id ? [row.fms_instance_stage_id] : [])).then(contexts => ({ contexts, unavailable: false })).catch(() => ({ contexts: new Map<string, FmsWorkContext>(), unavailable: true })),
  ]);
  for (const result of checklistResults) fail("Load task checklists", result.error);
  for (const result of attachmentResults) fail("Load task attachments", result.error);
  for (const result of submissionResults) fail("Load task form submissions", result.error);
  const checklists = checklistResults.flatMap((result) => result.data ?? []) as TaskChecklist[];
  const attachments = attachmentResults.flatMap((result) => result.data ?? []);
  const submissions = submissionResults.flatMap((result) => result.data ?? []);
  const checklistsByTask = new Map<string, TaskChecklist[]>();
  for (const item of checklists) {
    const list = checklistsByTask.get(item.task_instance_id) ?? [];
    list.push(item);
    checklistsByTask.set(item.task_instance_id, list);
  }
  const userNames = new Map(users.map((user) => [user.id, user.employee_name]));
  const attachedTasks = new Set(attachments.map((row) => row.task_instance_id));
  const matchingSubmissions = new Set(submissions.flatMap((row) =>
    row.linked_record_id && row.linked_module && row.form_template_id
      ? [taskFormSubmissionKey(row.linked_record_id, row.linked_module, row.form_template_id)]
      : []));
  return groupedRows.map(({ assigneeIds, row }) => {
    const assignees = assigneeIds.map((id) => ({ id, name: userNames.get(id) ?? "Assigned user" }));
    return {
      ...row,
      ...(row.fms_instance_stage_id ? { fmsWorkContext: fmsContexts.contexts.get(row.fms_instance_stage_id), fmsContextUnavailable: fmsContexts.unavailable } : {}),
      assignees,
      assigneeName: assignees.length ? assignees.map((assignee) => assignee.name).join(", ") : "Unassigned",
      assignerName: row.created_by ? userNames.get(row.created_by) ?? null : null,
      coverageOriginalAssigneeName: row.coverage_original_assignee_id
        ? userNames.get(row.coverage_original_assignee_id) ?? "Assigned colleague"
        : null,
      checklists: row.id ? checklistsByTask.get(row.id) ?? [] : [],
      hasAttachment: row.id ? attachedTasks.has(row.id) : false,
      hasFormSubmission: row.id && row.form_template_id && row.task_type
        ? matchingSubmissions.has(taskFormSubmissionKey(row.id, row.task_type === "delegation" ? "delegation_task" : "checklist_task", row.form_template_id))
      : false,
      isWatchedByViewer: Boolean(row.id && watchedTaskIds.has(row.id) && !assigneeIds.includes(viewerId)),
      verifierName: row.verifier_user_profile_id
        ? userNames.get(row.verifier_user_profile_id) ?? VERIFIER_FALLBACK_NAME
        : null,
    };
  });
}

export async function createDelegationTask(
  payload: Json,
  doerIds: string[],
  watcherIds: string[],
  checklist: Json,
): Promise<string> {
  const { data, error } = await db().rpc("create_manual_task_with_mode_with_audit" as never, {
    p_payload: payload,
    p_doer_ids: doerIds,
    p_watcher_ids: watcherIds,
    p_checklist: checklist,
  } as never);
  fail("Create delegation task", error);
  if (!data) throw new Error("Task creation did not return an identifier");
  return data as string;
}

export async function saveTaskTemplate(templateId: string | null, payload: Json): Promise<void> {
  const { error } = await db().rpc("save_task_template_with_audit", {
    p_template_id: templateId as string,
    p_payload: payload,
  });
  fail("Save task template", error);
}

export async function createFromTemplate(templateId: string, plannedDatetime: string): Promise<void> {
  const { error } = await db().rpc("use_task_template_with_audit", {
    p_template_id: templateId,
    p_planned_datetime: plannedDatetime,
  });
  fail("Create task from template", error);
}

export async function updateTask(
  taskId: string,
  action: "checklist" | "complete",
  options: { checklistId?: string; completed?: boolean; remark?: string } = {},
): Promise<void> {
  const { error } = await db().rpc("update_task_with_audit", {
    p_task_id: taskId,
    p_action: action,
    ...(options.checklistId ? { p_checklist_id: options.checklistId } : {}),
    ...(options.completed !== undefined ? { p_completed: options.completed } : {}),
    ...(options.remark ? { p_remark: options.remark } : {}),
  });
  fail("Update task", error);
}

/**
 * One tap on a task with a single checklist item: ticks it and completes the task in one server
 * transaction (0618). When a file or a form is still owed the tick is kept and the answer names it.
 */
export async function completeSingleChecklistTask(taskId: string, checklistId: string): Promise<SingleItemCompletion> {
  const { data, error } = await db().rpc("complete_single_checklist_task_with_audit", { p_task_id: taskId, p_checklist_id: checklistId });
  // The code travels with the message, so a changed checklist can be told from a refusal.
  if (error) throw Object.assign(new Error(error.message), { code: error.code });
  return parseSingleItemCompletion(data);
}

export async function delegateTask(taskId: string, fromUserId: string, toUserId: string, reason: string): Promise<void> {
  const { error } = await db().rpc("delegate_task_with_audit", {
    p_task_id: taskId,
    p_from_user_id: fromUserId,
    p_to_user_id: toUserId,
    p_reason: reason,
  });
  fail("Delegate task", error);
}

export async function reviseTask(taskId: string, revisedDatetime: string, reason: string): Promise<void> {
  const { error } = await db().rpc("revise_task_datetime_with_audit", {
    p_task_id: taskId,
    p_revised_datetime: revisedDatetime,
    p_reason: reason,
  });
  fail("Revise task date", error);
}

export async function uploadTaskAttachment(
  tenantId: string,
  taskId: string,
  file: UploadSource,
): Promise<void> {
  const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_");
  const path = `${tenantId}/${taskId}/${newRequestKey()}-${safeName}`;
  const { error: uploadError } = await db().storage.from("task-attachments").upload(path, uploadBody(file), {
    cacheControl: "3600",
    contentType: taskEvidenceContentType(file) ?? file.type,
    upsert: false,
  });
  fail("Upload task attachment", uploadError);
  const { error } = await db().rpc("add_task_attachment_with_audit", {
    p_task_id: taskId,
    p_file_url: path,
  });
  if (error) {
    try {
      await db().storage.from("task-attachments").remove([path]);
    } catch {
      // The original transactional database error is the UI contract even if
      // best-effort orphan cleanup cannot reach Storage.
    }
    throw new Error(error.message);
  }
}

/** Upload object first, then atomically record evidence and complete its normal task. */
export async function uploadAndCompleteTask(tenantId: string, taskId: string, file: UploadSource): Promise<void> {
  const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_");
  const path = `${tenantId}/${taskId}/${newRequestKey()}-${safeName}`;
  const { error: uploadError } = await db().storage.from("task-attachments").upload(path, uploadBody(file), {
    cacheControl: "3600",
    contentType: taskEvidenceContentType(file) ?? file.type,
    upsert: false,
  });
  fail("Upload task attachment", uploadError);
  const { error } = await db().rpc("complete_uploaded_task_with_audit" as never, {
    p_task_id: taskId,
    p_file_url: path,
  } as never);
  if (!error) return;
  try {
    await db().storage.from("task-attachments").remove([path]);
  } catch {
    // Preserve the authoritative completion error if best-effort object cleanup fails.
  }
  throw new Error(error.message);
}

export async function completeRecurringTaskWithImage(tenantId: string, taskId: string, file: UploadSource): Promise<void> {
  const extension = file.name.toLowerCase().match(/\.[a-z0-9]+$/)?.[0];
  if (!extension || ![".jpg", ".jpeg", ".png", ".webp"].includes(extension) || !["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 5 * 1024 * 1024) throw new Error("Upload a JPEG, PNG, or WebP image no larger than 5 MiB.");
  const path = `${tenantId}/${taskId}/${newRequestKey()}-${file.name.replace(/[^a-zA-Z0-9._-]/g, "_")}`;
  const { error: uploadError } = await db().storage.from("task-attachments").upload(path, uploadBody(file), { cacheControl: "3600", contentType: file.type, upsert: false });
  fail("Upload task evidence", uploadError);
  const { error } = await (db().rpc as unknown as (name: "complete_recurring_task_with_image_with_audit", args: { p_task_id: string; p_file_url: string }) => Promise<{ error: { message: string } | null }>)("complete_recurring_task_with_image_with_audit", { p_task_id: taskId, p_file_url: path });
  if (!error) return;
  try { await db().storage.from("task-attachments").remove([path]); } catch { /* preserve the authoritative RPC error */ }
  throw new Error(error.message);
}

export async function recordAvailability(
  userProfileId: string,
  date: string,
  status: AvailabilityStatus,
  reason: string,
): Promise<void> {
  const { error } = await db().rpc("record_availability_with_audit", {
    p_user_profile_id: userProfileId,
    p_date: date,
    p_status: status,
    p_reason: reason,
  });
  fail("Record availability", error);
}

export async function recordAvailabilityRange(
  userProfileId: string,
  startDate: string,
  endDate: string,
  status: AvailabilityStatus,
  reason: string,
): Promise<{ primary_buddy: number; secondary_buddy: number; reporting_manager: number; coverage_required: number; manager_review: number }> {
  const { data, error } = await db().rpc("record_availability_range_with_audit", {
    p_user_profile_id: userProfileId,
    p_start_date: startDate,
    p_end_date: endDate,
    p_status: status,
    p_reason: reason,
  });
  fail("Record availability range", error);
  const summary = data && typeof data === "object" && !Array.isArray(data) && data.coverage_summary
    && typeof data.coverage_summary === "object" && !Array.isArray(data.coverage_summary)
    ? data.coverage_summary : {};
  const count = (key: string) => typeof summary[key] === "number" ? summary[key] : 0;
  return { primary_buddy: count("primary_buddy"), secondary_buddy: count("secondary_buddy"), reporting_manager: count("reporting_manager"), coverage_required: count("coverage_required"), manager_review: count("manager_review") };
}


export type TaskPage = Omit<TaskPageScope, "ids"> & Readonly<{ tasks: TaskBundle[] }>;

/** Count unopened tabs without fetching their cards or any caller-selected actor. */
export async function loadTaskTabCounts(includeAll: boolean, calendarScope?: TaskDateScope, status: TaskFeedStatusFilter = "pending", filters?: TaskSearchFilters, fmsFilter?: Readonly<{ dateScope: TaskDateScope; scope: "mine" | "all" }>, selectedView?: TaskWorkspaceView): Promise<Partial<Record<TaskWorkspaceView, number>>> {
  if (filters) taskSearchPayload(filters);
  const views: TaskWorkspaceView[] = ["mine", "delegated", "inLoop", "fms", ...(includeAll ? ["all" as const] : [])];
  const entries = await Promise.all(views.filter((view) => view !== selectedView).map(async (view) => {
    if (filters) {
      const { data, error } = await db().rpc("task_workspace_page", { p_filter: { ...filters, query: filters.query.trim(), subsection: view, mode: "explore" }, p_offset: 0, p_limit: 1 });
      fail("Load searched task subsection counts", error);
      return [view, decodeTaskPage(data).total] as const;
    }
    if ((fmsFilter || calendarScope) && view === "fms") {
      const result = await db().rpc("get_fms_task_workspace", { p_filter: { dateScope: fmsFilter?.dateScope ?? calendarScope, status: "active", ...(fmsFilter ? { scope: fmsFilter.scope } : {}) }, p_offset: 0, p_limit: 1 });
      fail("Load FMS subsection count", result.error);
      const resultData = result.data;
      if (!resultData || typeof resultData !== "object" || Array.isArray(resultData) || typeof resultData.total !== "number") throw new Error("Invalid FMS count");
      return [view, resultData.total] as const;
    }
    const { data, error } = calendarScope ? await db().rpc("task_workspace_page", { p_filter: { ...defaultTaskSearch(), mode: "board", subsection: view, status, scope: calendarScope }, p_offset: 0, p_limit: 1 }) : await db().rpc("task_feed_page", { p_view: view, p_status: "pending", p_offset: 0, p_limit: 1 });
    fail("Load task subsection counts", error);
    return [view, calendarScope ? decodeTaskPage(data).total : decodeTaskPage(data).counts.open] as const;
  }));
  return Object.fromEntries(entries);
}

export async function loadTaskPage(viewerId: string, tenantId: string, view: TaskWorkspaceView, status: TaskFeedStatusFilter, offset = 0, calendarScope?: TaskDateScope): Promise<TaskPage> {
  const { data, error } = await retryInterruptedRead(() => calendarScope
    ? db().rpc("task_workspace_page", { p_filter: { ...defaultTaskSearch(), mode: "board", subsection: view, status, scope: calendarScope }, p_offset: offset, p_limit: TASK_PAGE_SIZE })
    : db().rpc("task_feed_page", { p_view: view, p_status: status, p_offset: offset, p_limit: TASK_PAGE_SIZE }));
  fail("Load task page", error);
  const scope = decodeTaskPage(data);
  const rows = await loadTaskFeed(viewerId, "", "", { tenantId, recordIds: scope.ids });
  const byId = new Map(rows.map((row) => [row.id, row]));
  return { counts: scope.counts, total: scope.total, tasks: scope.ids.flatMap((id) => { const row = byId.get(id); return row ? [row] : []; }) };
}

export async function adminEditTask(taskId: string, edit: TaskAdminEdit): Promise<void> {
  const { error } = await db().rpc("admin_edit_task_with_audit", { p_task_id: taskId, p_payload: taskAdminEditPayload(edit) });
  fail("Edit task", error);
}

export async function submitTaskForm(taskId: string, formTemplateId: string, answers: import("@jewelos/core").FormAnswers, remark = ""): Promise<string> {
  // Form answers contain readonly option arrays; copy those into the JSON payload.
  const payload: Record<string, Json> = {};
  for (const [key, value] of Object.entries(answers)) {
    if (value === undefined || value === null) continue;
    // Repeating groups and CRM files are plain JSON objects; option lists are copied into arrays.
    payload[key] = Array.isArray(value) ? [...value] : typeof value === "object" ? JSON.parse(JSON.stringify(value)) as Json : value as Json;
  }
  const { data, error } = await db().rpc("submit_task_form_with_audit", {
    p_task_id: taskId, p_form_template_id: formTemplateId, p_answers: payload, p_remark: remark,
  });
  fail("Submit task form", error);
  if (!data) throw new Error("Submit task form: the server did not return a submission id");
  return data;
}

export async function adminDeleteTask(taskId: string, entireSeries: boolean, reason: string): Promise<void> {
  const { error } = await db().rpc("admin_delete_task_with_audit", { p_task_id: taskId, p_entire_series: entireSeries, p_reason: reason });
  fail("Delete task", error);
}

/** Search every authorized subsection/history, hydrating only the server's page. */
export async function loadTaskSearchPage(viewerId: string, tenantId: string, filters: TaskSearchFilters, offset = 0) {
  const payload = taskSearchPayload(filters);
  const { data, error } = await retryInterruptedRead(() => db().rpc("task_workspace_page", { p_filter: payload, p_offset: offset, p_limit: TASK_PAGE_SIZE }));
  fail("Search tasks", error);
  const scope = decodeTaskSearchPage(data);
  const rows = await loadTaskFeed(viewerId, "", "", { tenantId, recordIds: scope.ids });
  const byId = new Map(rows.map(row => [row.id, row]));
  return { counts: scope.counts, total: scope.total, sections: scope.sections,
    tasks: scope.ids.flatMap(id => { const row = byId.get(id); return row ? [row] : []; }) };
}
