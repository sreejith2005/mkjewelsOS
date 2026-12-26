import { loadFmsVisitHistory, readAllFmsRows } from "@jewelos/data/fms/visitHistory";
import { supabase } from "@jewelos/api-client";
import type { FmsFlowDefinition, FmsFormFieldRef, FmsFormFieldRow, FmsFormSectionRef, Json } from "@jewelos/core";
import { fmsFormQuestionIndex, validateFmsUploadSchema } from "@jewelos/core";
import { loadMasterOptions } from "@/features/dropdowns/api";

type DbError = { message: string } | null;
const fail = (label: string, error: DbError) => { if (error) throw new Error(`${label}: ${error.message}`); };

export type FmsFlowRow = {
  id: string; family_id: string; version: number; assignment_version?: number; name: string; description: string | null; status: "draft" | "published" | "archived";
  scope_type: "tenant" | "branch" | "department"; branch_id: string | null; department_id: string | null; module_context?: string | null; is_active: boolean; usage_count: number;
  /** 0374: how runs start; absent on rows read before the migration. */
  start_mode?: "form" | "automatic" | "manual" | string; start_trigger?: Json | null;
};
export type FmsStageRow = {
  id: string; fms_flow_id: string; stage_key: string; name: string; method: string | null; step_type: FmsFlowDefinition["stages"][number]["type"];
  sort_order: number; is_required: boolean; planned_time_rule: Json; completion_rule: "all_doers" | "any_doer" | "manager_approval" | null; allow_multiple_doers: boolean | null;
  requires_upload: boolean | null; requires_remark: boolean | null; checklist_definition: Json; form_template_id: string | null; requires_next_doer_handoff: boolean | null;
  can_move_backward: boolean | null; can_reject: boolean | null; can_request_revision: boolean | null; can_escalate: boolean | null; default_next_stage_id: string | null;
  parallel_target_stage_ids: string[]; join_rule: "all" | "any" | "specific" | null; join_required_stage_ids: string[] | null; split_to_flow_id: string | null; canvas_position?: { x: number; y: number } | null;
};
export type FmsInstance = { id: string; fms_flow_id: string; reference_number: string; title: string; status: "active" | "completed" | "cancelled" | "on_hold" | "overdue"; priority: "high" | "medium" | "low" | null; context: Json; branch_id: string | null; department_id: string | null; started_by: string; started_at: string | null; completed_at: string | null; parent_instance_id: string | null; flow_version: number; assignment_version?: number; execution_version?: number };
export type FmsInstanceStage = { id: string; fms_instance_id: string; fms_stage_id: string; status: string; assigned_to: string[] | null; planned_datetime: string | null; actual_datetime: string | null; delay_minutes: number | null; sla_breached: boolean | null; form_submission_id: string | null; remark: string | null; outcome: string | null; completed_by: string | null; escalation_count: number; visit_number?: number; execution_scope_id?: string | null };
export type FmsChecklistItem = { id: string; fms_instance_stage_id: string; item_key: string; label: string; is_required: boolean; is_completed: boolean; sort_order: number };
export type FmsEvidence = { id: string; fms_instance_stage_id: string; storage_path: string; original_filename: string; mime_type: string; size_bytes: number; uploaded_by: string; created_at: string };
export type FmsLog = { id: string; fms_instance_stage_id: string; actor_id: string | null; action: string; details: Json | null; created_at: string | null };
export type FmsAvailability = "present" | "absent" | "half_day" | "remote";
export type FmsData = { flows: FmsFlowRow[]; stages: FmsStageRow[]; assignees: Array<{ fms_stage_id: string; assignee_type: string; user_profile_id: string | null; fallback_user_profile_id?: string | null; role_value: string | null; allow_next_selection: boolean; sort_order: number }>; branchRules: Array<{ id: string; fms_stage_id: string; source_type: string; source_key: string | null; condition_operator: string; condition_value: string | null; next_stage_id: string | null; next_flow_id: string | null; label: string | null; sort_order: number | null }>; forms: Array<{ id: string; name: string; version: number; family_id: string; lifecycle: string; sections?: unknown }>; formFields: Record<string, readonly FmsFormFieldRef[]>; formSections?: Record<string, readonly FmsFormSectionRef[]>; statusOptions?: Array<{ label: string; value: string }>; contextDefaults?: Array<{ module_context: string; user_profile_id: string }>; users: Array<{ id: string; employee_name: string; employee_code?: string; account_status?: string; user_role: string; branch_id: string; department_id: string; working_status: string; is_login_enabled: boolean | null }>; availability: Array<{ user_profile_id: string; status: FmsAvailability }>; branches: Array<{ id: string; name: string }>; departments: Array<{ id: string; branch_id: string | null; name: string }> };
export type FmsStartResult = { instance_id: string; reference_number: string };

function dateInKolkata(date: Date): string {
  const parts = new Intl.DateTimeFormat("en", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(date);
  const value = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? "";
  return `${value("year")}-${value("month")}-${value("day")}`;
}

export { loadFmsLibraryData, type FmsLibraryData } from "@jewelos/data/fms/api";

export async function loadFmsBuilderData(): Promise<FmsData> {
  const kolkataDate = dateInKolkata(new Date());
  const results = await Promise.all([
    supabase.from("fms_flows").select("*").order("name").order("version", { ascending: false }).limit(300),
    supabase.from("fms_stages").select("*").order("sort_order").limit(1000),
    supabase.from("fms_stage_assignees").select("*").order("sort_order").limit(1000),
    supabase.from("fms_branch_rules").select("*").order("sort_order").limit(1000),
    supabase.from("form_templates").select("id,name,version,family_id,lifecycle,sections").eq("lifecycle", "published").eq("is_active", true).order("name").limit(300),
    supabase.from("dropdown_masters").select("label,value").eq("master_type", "buy_status").eq("is_active", true).order("sort_order").limit(300),
    supabase.from("user_profiles").select("id,employee_name,employee_code,account_status,user_role,branch_id,department_id,working_status,is_login_enabled").order("employee_name").limit(500),
    supabase.from("branches").select("id,name").eq("is_active", true).order("name").limit(100),
    supabase.from("departments").select("id,branch_id,name").eq("is_active", true).order("name").limit(300),
    supabase.from("user_availability").select("user_profile_id,status").eq("date", kolkataDate).limit(1000),
    supabase.from("fms_context_assignee_defaults").select("module_context,user_profile_id").limit(100),
  ]);
  results.forEach((result) => fail("Load FMS builder", result.error));
  const stages = results[1].data as FmsStageRow[];
  const forms = await withPinnedFormVersions(results[4].data ?? [], stages);
  return { flows: results[0].data as FmsFlowRow[], stages, assignees: results[2].data ?? [], branchRules: results[3].data ?? [], forms, ...await formQuestionIndex(forms), statusOptions: results[5].data ?? [], users: results[6].data ?? [], branches: results[7].data ?? [], departments: results[8].data ?? [], availability: results[9].data ?? [], contextDefaults: results[10].data ?? [] };
}

type FormRef = FmsData["forms"][number];

/**
 * A stage pins an exact Form version, and publishing a Form revision archives
 * the version it replaces. Without the archived rows the builder would lose the
 * questions of a flow that is still perfectly runnable, so pinned versions are
 * loaded alongside the currently published ones.
 */
async function withPinnedFormVersions(published: readonly FormRef[], stages: readonly FmsStageRow[]): Promise<FormRef[]> {
  const pinned = [...new Set(stages.flatMap((stage) => stage.form_template_id ? [stage.form_template_id] : []))].filter((id) => !published.some((form) => form.id === id));
  if (!pinned.length) return [...published];
  const { data, error } = await supabase.from("form_templates").select("id,name,version,family_id,lifecycle,sections").in("id", pinned).limit(300);
  fail("Load pinned FMS form versions", error);
  return [...published, ...(data ?? [])];
}

/**
 * Indexes the linked Forms' questions and sections by template version so FMS
 * route configuration and publish readiness reference stable question, option
 * and section keys rather than display labels. The transform is shared in
 * `@jewelos/core` (`fmsFormQuestionIndex`).
 */
async function formQuestionIndex(forms: readonly FormRef[]): Promise<Pick<FmsData, "formFields" | "formSections">> {
  if (!forms.length) return { formFields: {}, formSections: {} };
  const { data, error } = await supabase.from("form_fields").select("form_template_id,field_key,field_name,field_type,is_required,is_shown,conditional_logic,rule_definition,options,option_source,dropdown_master_type,group_name").in("form_template_id", forms.map((form) => form.id)).order("sort_order").limit(5000);
  fail("Load FMS form questions", error);
  const rows = (data ?? []) as FmsFormFieldRow[];
  const masterTypes = [...new Set(rows.flatMap((row) => row.option_source === "dropdown_master" && row.dropdown_master_type ? [row.dropdown_master_type] : []))];
  const masters = masterTypes.length ? await loadMasterOptions(masterTypes, true).catch(() => []) : [];
  return fmsFormQuestionIndex(rows, forms, masters);
}

export async function saveFmsDraft(flowId: string | null, definition: FmsFlowDefinition): Promise<string> {
  if (definition.startMode === "data_upload") {
    const [error] = validateFmsUploadSchema(definition.uploadSchema);
    if (error) throw new Error(error);
  }
  const metadata = { assignment_version: definition.assignmentVersion ?? (flowId ? 1 : 2), name: definition.name, description: definition.description ?? "", scope_type: definition.scope, branch_id: definition.branchId ?? "", department_id: definition.departmentId ?? "", module_context: definition.moduleContext ?? "", trigger_type: "manual", is_active: true };
  const { data, error } = await supabase.rpc("save_fms_flow_draft_with_audit", { p_flow_id: flowId as string, p_metadata: metadata as Json, p_stages: definition.stages as unknown as Json }); fail("Save FMS draft", error); if (!data) throw new Error("Save FMS draft returned no ID"); const { error: contextError } = await supabase.rpc("set_fms_flow_context_with_audit", { p_flow_id: data, ...(definition.moduleContext ? { p_module_context: definition.moduleContext } : {}) }); fail("Save FMS workflow context", contextError);
  // 0374: the start settings travel with the draft; a form-started draft keeps start_mode = form.
  const { error: startError } = await supabase.rpc("set_fms_flow_start_with_audit", { p_flow_id: data, p_start_mode: definition.startMode ?? "form", ...(definition.startMode === "data_upload" && definition.uploadSchema ? { p_start_trigger: definition.uploadSchema as unknown as Json } : definition.startMode === "automatic" && definition.startTrigger ? { p_start_trigger: definition.startTrigger as unknown as Json } : {}) });
  fail("Save FMS start trigger", startError); return data;
}
export const saveFmsContextAssigneeDefault = async (moduleContext: string, userProfileId: string) => { const { error } = await supabase.rpc("save_fms_context_assignee_default_with_audit", { p_module_context: moduleContext, p_user_profile_id: userProfileId }); fail("Save FMS default assignee", error); };
export const reviseFmsFlow = async (id: string) => { const { data, error } = await supabase.rpc("create_fms_revision_with_audit", { p_flow_id: id }); fail("Create FMS revision", error); return data; };
const NOT_A_DRAFT = /only a tenant draft can be saved/i;
/**
 * Saves the open workflow. When its version went live since it was opened (published in this or another window), the
 * change becomes a new version instead of being refused. A version replaced by a newer one is not overwritten.
 */
export async function saveFmsDraftOrNewVersion(flowId: string | null, definition: FmsFlowDefinition): Promise<string> {
  try { return await saveFmsDraft(flowId, definition); }
  catch (caught) {
    if (!flowId || !(caught instanceof Error) || !NOT_A_DRAFT.test(caught.message)) throw caught;
    const { data, error } = await supabase.from("fms_flows").select("status").eq("id", flowId).maybeSingle();
    fail("Check FMS version", error);
    if (data?.status !== "published") throw new Error("A newer version of this workflow exists. To keep your changes, use Import / Export to copy them, then open the workflow again from FMS.");
    return saveFmsDraft(await reviseFmsFlow(flowId), definition);
  }
}
export const publishFmsFlow = async (id: string) => { const { error } = await supabase.rpc("publish_fms_flow_with_audit", { p_flow_id: id }); fail("Publish FMS flow", error); };
export const archiveFmsFlow = async (id: string, reason: string) => { const { error } = await supabase.rpc("archive_fms_flow_with_audit", { p_flow_id: id, p_reason: reason }); fail("Archive FMS flow", error); };
export const setFmsFlowActive = async (id: string, active: boolean, reason?: string) => { const { error } = await supabase.rpc("set_fms_flow_active_with_audit" as any, { p_flow_id: id, p_active: active, ...(reason ? { p_reason: reason } : {}) }); fail(active ? "Resume FMS flow" : "Pause FMS flow", error); };
export const restoreFmsFlow = async (id: string, reason?: string) => { const { error } = await supabase.rpc("restore_fms_flow_with_audit" as any, { p_flow_id: id, ...(reason ? { p_reason: reason } : {}) }); fail("Restore FMS flow", error); };
export const deleteFmsFlow = async (id: string) => { const { error } = await supabase.rpc("delete_fms_flow_with_audit" as any, { p_flow_id: id }); fail("Delete FMS flow", error); };
/** What the delete button will do for one version, read before the warning is shown. */
export type FmsFlowDeletionImpact = { name: string; version: number; status: FmsFlowRow["status"]; runs: number; openRuns: number; handoffsFrom: string[]; canErase: boolean; action: "delete" | "archive" | "erase" | "denied" };
export const loadFmsFlowDeletionImpact = async (id: string): Promise<FmsFlowDeletionImpact> => { const { data, error } = await supabase.rpc("fms_flow_deletion_impact" as any, { p_flow_id: id }); fail("Check FMS deletion", error); return data as unknown as FmsFlowDeletionImpact; };
/** Super admin only: permanently removes a version and all of its runs. The server requires the typed word DELETE. */
export const eraseFmsFlow = async (id: string, confirmation: string) => { const { error } = await supabase.rpc("erase_fms_flow_with_audit" as any, { p_flow_id: id, p_confirmation: confirmation }); fail("Delete FMS flow", error); };
/** What Delete on a workflow card does to the whole workflow (every version). */
export type FmsWorkflowDeletionImpact = { name: string; versions: number; runs: number; openRuns: number; handoffsFrom: string[]; canErase: boolean; action: "delete" | "archive" | "erase" | "denied" };
export const loadFmsWorkflowDeletionImpact = async (familyId: string): Promise<FmsWorkflowDeletionImpact> => { const { data, error } = await supabase.rpc("fms_workflow_deletion_impact" as any, { p_family_id: familyId }); fail("Check FMS deletion", error); return data as unknown as FmsWorkflowDeletionImpact; };
/** Deletes every version of a workflow. With runs, a super admin must pass the typed word DELETE; other builders archive it. */
export const deleteFmsWorkflow = async (familyId: string, confirmation?: string): Promise<"deleted" | "archived"> => { const { data, error } = await supabase.rpc("delete_fms_workflow_with_audit" as any, { p_family_id: familyId, ...(confirmation ? { p_confirmation: confirmation } : {}) }); fail("Delete FMS workflow", error); return (data as unknown as { outcome: "deleted" | "archived" }).outcome; };

export async function loadFmsRuntime(instanceId?: string): Promise<{ instances: FmsInstance[]; stages: FmsInstanceStage[]; definitions: FmsStageRow[]; flows: FmsFlowRow[]; checklist: FmsChecklistItem[]; evidence: FmsEvidence[]; logs: FmsLog[]; users: FmsData["users"] }> {
  if (instanceId) {
    const history = await loadFmsVisitHistory(supabase, instanceId);
    return history ?? { instances: [], stages: [], definitions: [], flows: [], checklist: [], evidence: [], logs: [], users: [] };
  }
  const [instances, stages, definitions, flows, checklist, evidence, logs, users] = await Promise.all([
    readAllFmsRows((from, to) => supabase.from("fms_instances").select("*").order("started_at", { ascending: false }).order("id").range(from, to)).then((data) => ({ data, error: null })), readAllFmsRows((from, to) => supabase.from("fms_instance_stages").select("*").order("created_at").order("id").range(from, to)).then((data) => ({ data, error: null })),
    supabase.from("fms_stages").select("*").order("sort_order").limit(1000), supabase.from("fms_flows").select("*").limit(300), supabase.from("fms_instance_checklist_items").select("*").order("sort_order").limit(2000),
    supabase.from("fms_evidence").select("*").is("removed_at", null).order("created_at").limit(1000), supabase.from("fms_stage_logs").select("*").order("created_at").limit(3000),
    supabase.from("user_profiles").select("id,employee_name,user_role,branch_id,department_id,working_status,is_login_enabled").order("employee_name").limit(500),
  ]); [instances, stages, definitions, flows, checklist, evidence, logs, users].forEach((result) => fail("Load FMS runtime", result.error));
  return { instances: instances.data as FmsInstance[], stages: stages.data as FmsInstanceStage[], definitions: definitions.data as FmsStageRow[], flows: flows.data as FmsFlowRow[], checklist: checklist.data as FmsChecklistItem[], evidence: evidence.data as FmsEvidence[], logs: logs.data as FmsLog[], users: users.data ?? [] };
}
export async function startFmsInstance(input: { flowId: string; title: string; priority: "high" | "medium" | "low"; context: Json; branchId: string; departmentId: string; firstAssigneeId: string | null }): Promise<FmsStartResult> { const { data, error } = await supabase.rpc("start_fms_instance_with_audit", { p_flow_id: input.flowId, p_title: input.title, p_priority: input.priority, p_context: input.context, p_branch_id: input.branchId, p_department_id: input.departmentId, ...(input.firstAssigneeId ? { p_first_assignee_id: input.firstAssigneeId } : {}) }); fail("Start FMS instance", error); const result = data?.[0]; if (!result) throw new Error("Start FMS instance returned no reference"); return result; }
export const completeFmsStage = async (id: string, outcome: string, remark: string, checklist: Record<string, boolean>, nextAssigneeId: string | null) => { const { error } = await supabase.rpc("complete_fms_stage_with_audit", { p_instance_stage_id: id, p_checklist: checklist, ...(outcome ? { p_outcome: outcome } : {}), ...(remark ? { p_remark: remark } : {}), ...(nextAssigneeId ? { p_next_assignee_id: nextAssigneeId } : {}) }); fail("Complete FMS stage", error); };
export async function submitFmsFormAndProgress(input: { formTemplateId: string; answers: Json; instanceStageId: string; idempotencyKey: string; outcome: string; remark: string; checklist: Record<string, boolean>; nextAssigneeId: string | null }) {
  const { data, error } = await supabase.rpc("submit_fms_form_and_progress_with_audit" as never, {
    p_form_template_id: input.formTemplateId,
    p_answers: input.answers,
    p_linked_module: "fms_stage",
    p_linked_record_id: input.instanceStageId,
    p_idempotency_key: input.idempotencyKey,
    ...(input.outcome ? { p_outcome: input.outcome } : {}),
    ...(input.remark ? { p_remark: input.remark } : {}),
    p_checklist: input.checklist,
    ...(input.nextAssigneeId ? { p_next_assignee_id: input.nextAssigneeId } : {}),
  } as never);
  fail("Submit and progress FMS stage", error);
  return data;
}
export const reviewFmsStage = async (id: string, decision: "approved" | "rejected" | "revision_requested", remark: string, nextAssigneeId: string | null) => { const { error } = await supabase.rpc("review_fms_stage_with_audit", { p_instance_stage_id: id, p_decision: decision, ...(remark ? { p_remark: remark } : {}), ...(nextAssigneeId ? { p_next_assignee_id: nextAssigneeId } : {}) }); fail("Review FMS stage", error); };
export const reassignFmsStage = async (id: string, from: string, to: string, reason: string) => { const { error } = await supabase.rpc("reassign_fms_stage_with_audit", { p_instance_stage_id: id, p_from_user_id: from, p_to_user_id: to, p_reason: reason }); fail("Reassign FMS stage", error); };
/** CRM-started work: the people this step can be handed over to (empty when the viewer may not hand it over). */
export type FmsHandoverCandidate = { id: string; employee_name: string; team: "crm" | "sales"; branch_id: string | null };
export const listFmsHandoverCandidates = async (instanceStageId: string): Promise<FmsHandoverCandidate[]> => {
  const { data, error } = await supabase.rpc("fms_crm_handover_candidates", { p_instance_stage_id: instanceStageId });
  if (error) throw new Error(error.message);
  return (data ?? []).flatMap((row) => row.team === "crm" || row.team === "sales" ? [{ id: row.id, employee_name: row.employee_name, team: row.team, branch_id: row.branch_id }] : []);
};
/** The person doing a CRM-started step passes it to another CRM or a salesperson (audited on the server). */
export const handOverFmsStep = async (instanceStageId: string, toUserId: string, reason: string) => {
  const { error } = await supabase.rpc("handover_fms_step_with_audit", { p_instance_stage_id: instanceStageId, p_to_user_id: toUserId, p_reason: reason });
  if (error) throw new Error(error.message);
};
export const moveFmsStageBackward = async (id: string, target: string, reason: string, assignee: string | null) => { const { error } = await supabase.rpc("move_fms_stage_backward_with_audit", { p_instance_stage_id: id, p_target_stage_id: target, p_reason: reason, ...(assignee ? { p_assignee_id: assignee } : {}) }); fail("Move FMS stage backward", error); };
export const requestFmsRevision = async (id: string, target: string, reason: string, assignee: string | null) => { const { error } = await supabase.rpc("request_fms_revision_with_audit", { p_instance_stage_id: id, p_target_stage_id: target, p_reason: reason, ...(assignee ? { p_assignee_id: assignee } : {}) }); fail("Request FMS revision", error); };
export const escalateFmsStage = async (id: string, reason: string) => { const { error } = await supabase.rpc("escalate_fms_stage_with_audit", { p_instance_stage_id: id, p_reason: reason }); fail("Escalate FMS stage", error); };
export const setFmsInstanceStatus = async (id: string, action: "hold" | "resume" | "cancel", reason: string) => {
  const rpc = action === "hold" ? "hold_fms_instance_with_audit" : action === "resume" ? "resume_fms_instance_with_audit" : "cancel_fms_instance_with_audit";
  const { error } = await supabase.rpc(rpc, { p_instance_id: id, p_reason: reason });
  fail(`${action} FMS instance`, error);
};
export const updateFmsChecklistItem = async (id: string, completed: boolean) => { const { error } = await supabase.rpc("update_fms_checklist_item_with_audit", { p_item_id: id, p_completed: completed }); fail("Update FMS checklist", error); };
export async function uploadFmsEvidence(stageId: string, tenantId: string, file: File) { const extension = file.name.toLowerCase().match(/\.[^.]+$/)?.[0]; const allowed = new Set([".jpg", ".jpeg", ".png", ".webp", ".pdf"]); if (!extension || !allowed.has(extension) || file.size < 1 || file.size > 10 * 1024 * 1024 || !["image/jpeg", "image/png", "image/webp", "application/pdf"].includes(file.type)) throw new Error("Evidence must be a JPG, PNG, WebP, or PDF up to 10 MB"); const path = `${tenantId}/${stageId}/${crypto.randomUUID()}${extension}`; const { error: uploadError } = await supabase.storage.from("fms-evidence").upload(path, file, { contentType: file.type, upsert: false }); fail("Upload FMS evidence", uploadError); const { error } = await supabase.rpc("register_fms_evidence_with_audit", { p_instance_stage_id: stageId, p_storage_path: path, p_original_filename: file.name.slice(0, 240), p_mime_type: file.type, p_size_bytes: file.size }); fail("Register FMS evidence", error); }
export async function signedFmsEvidenceUrl(path: string) { const { data, error } = await supabase.storage.from("fms-evidence").createSignedUrl(path, 60); fail("Open FMS evidence", error); if (!data) throw new Error("Signed URL was not created"); return data.signedUrl; }

export type FmsAssignedStageBundle = {
  instance: FmsInstance;
  instanceStages: FmsInstanceStage[];
  definitions: FmsStageRow[];
  checklist: FmsChecklistItem[];
  evidence: FmsEvidence[];
  users: FmsData["users"];
};

/**
 * Loads exactly one assigned FMS stage and nothing else.
 *
 * `loadFmsRuntime` exists to render the whole workspace, so it caps instances at
 * 200 (newest first) and stages at 1500. Opening an assigned step through that
 * loader silently fails whenever the instance falls outside those caps, and the
 * deep link then lands on the generic instance list instead of the step. This
 * query is scoped by id, so the step either loads or is genuinely unavailable to
 * this user — a distinction the caller can act on.
 *
 * Returns `null` when RLS hides the instance or it no longer exists.
 */
export { loadFmsAssignedStage } from "@jewelos/data/fms/assignedStage";
