// The CRM workspace (migration 0513): Dashboard, Client walk-in, Purchase
// shifted, Not bought, Add referrals and Offer gift data. Every call is an
// audited, permission-checked RPC; nothing here reads a table directly.
import { getSupabase as db } from "@jewelos/api-client/client";
import type { Json } from "@jewelos/api-client";
import type { CrmStore } from "@jewelos/core";
import type { CrmServerFilters } from "@jewelos/core/crmAnalytics";
import { crmRpc, rememberVisitStore, visitRpc } from "./crmStore";

const asJson = (value: unknown): Json => value as Json;

export type CrmOption = Readonly<{ id: string; name: string }>;
export type CrmStaff = Readonly<{ id: string; name: string; branch_id: string | null; role: string | null; department: string | null }>;

export type CrmFormBinding = Readonly<{
  purpose: "walkin";
  configured: boolean;
  form_family_id?: string;
  field_map?: Readonly<Record<string, string | readonly string[]>>;
  published_template_id?: string | null;
  form_name?: string | null;
  updated_at?: string;
  updated_by?: string | null;
}>;

export type CrmWorkspaceInfo = Readonly<{
  today: string;
  home_branch_id: string | null;
  not_bought_from: string;
  register_branches: readonly CrmOption[];
  branches: readonly CrmOption[];
  staff: readonly CrmStaff[];
  walkin_form: CrmFormBinding;
}>;

/** The CRM on screen: its people and stores (the same in both), its own walk-in form and Not Bought start date. */
export async function loadCrmWorkspace(): Promise<CrmWorkspaceInfo> {
  const own = crmRpc("crm_workspace");
  let { data, error } = await db().rpc(own, {});
  // Before migration 0567 both CRMs had one walk-in form; CRM V1 keeps working until it is applied.
  if (error?.code === "PGRST202" && own !== "crm_workspace") ({ data, error } = await db().rpc("crm_workspace", {}));
  if (error) throw error;
  // Shape fixed by migration 0513 (crm_workspace).
  return data as unknown as CrmWorkspaceInfo;
}

// Dashboard ------------------------------------------------------------------------------------
/** Period, stores, people, and (with migration 0565) the marketing filters. */
export type CrmDashboardFilters = CrmServerFilters;

export type CrmBreakdownRow = Readonly<{ key: string; label: string; walkins: number; bought: number; not_bought: number }>;
export type CrmVisitRow = Readonly<{
  client_code: string; client_name: string | null; phone?: string | null;
  /** Null for a client with no visit yet (CRM analytics, migration 0565). */
  interaction_code: string | null; occurred_at: string; visit_day?: string;
  branch: string; crm: string; salesperson: string; status: string | null;
  is_new?: boolean; conversion_day?: string | null; conversion_code?: string | null; days_to_convert?: number | null;
  previous_day?: string | null; gap_days?: number | null; age_days?: number | null;
}>;

/** A picture of a visit: a private file of the app, or a link to Google Drive from the sheets. */
export type CrmVisitFile = Readonly<{ field: string; id?: string; name?: string; mime?: string; url?: string }>;
/** What a visit row says besides its columns (migration 0659). Nothing recorded is left out. */
export type CrmVisitExtras = Readonly<{
  phone?: string; channel?: string; purpose?: string; branch?: string; crm?: string; salesperson?: string; reason?: string; remark?: string; files?: readonly CrmVisitFile[];
}>;
export async function loadCrmVisitExtras(codes: readonly string[], store?: CrmStore): Promise<Readonly<Record<string, CrmVisitExtras>>> {
  const { data, error } = await db().rpc(crmRpc("crm_visit_extras", store), { p_codes: [...codes] });
  if (error) throw error;
  return (data ?? {}) as unknown as Record<string, CrmVisitExtras>;
}

export type CrmDashboard = Readonly<{
  period: Readonly<{ from: string | null; to: string | null; today: string }>;
  totals: Readonly<Record<string, number>>;
  branches: readonly CrmBreakdownRow[];
  crms: readonly CrmBreakdownRow[];
  salespeople: readonly CrmBreakdownRow[];
  trend: Readonly<{ by: "day" | "month"; rows: readonly Readonly<{ day: string; walkins: number; bought: number; not_bought: number }>[] }>;
  recent: readonly CrmVisitRow[];
  lifecycle: Readonly<{
    open_today: number; open_total: number; cohort_clients: number; cohort_converted: number; conversion_pct: number;
    converted_clients: number; avg_days_to_convert: number; repeat_buyers: number; avg_days_between: number;
    buckets: Readonly<Record<"d0to30" | "d31to60" | "d61to90" | "d90plus", number>>; from: string;
  }>;
  options: Readonly<{ branches: readonly CrmOption[] }>;
}>;

export const CRM_PAGE_SIZE = 50;

export type CrmPage<Row> = Readonly<{ total: number; rows: readonly Row[] }>;

export async function loadCrmDashboard(filters: CrmDashboardFilters, store?: CrmStore): Promise<CrmDashboard> {
  const { data, error } = await db().rpc(crmRpc("crm_dashboard", store), { p_filters: asJson(filters) });
  if (error) throw error;
  return data as unknown as CrmDashboard;
}

export async function loadCrmDashboardDrill(filters: CrmDashboardFilters, key: string, page: number): Promise<CrmPage<CrmVisitRow>> {
  const { data, error } = await db().rpc(crmRpc("crm_dashboard_drill"), { p_filters: asJson(filters), p_key: key, p_offset: page * CRM_PAGE_SIZE, p_limit: CRM_PAGE_SIZE });
  if (error) throw error;
  return data as unknown as CrmPage<CrmVisitRow>;
}

// The Walk-in page's list (migration 0577) -------------------------------------------------------
export const CRM_WALKIN_STATUSES = ["all", "bought", "not_bought", "new", "repeat", "follow_up"] as const;
export type CrmWalkinStatus = (typeof CRM_WALKIN_STATUSES)[number];
export type CrmWalkinListRow = Readonly<{
  interaction_code: string; client_code: string; client_name: string | null; phone: string | null; occurred_at: string;
  branch: string; crm: string; salesperson: string; status: string | null;
  bought: boolean; not_bought: boolean; is_new: boolean; follow_up: boolean;
}>;
export type CrmWalkinListPage = Readonly<{
  total: number; rows: readonly CrmWalkinListRow[];
  counts: Readonly<Record<CrmWalkinStatus, number>>; period: Readonly<{ from: string; to: string }>;
}>;

/** Every visit of the period the dashboard counts, searched by name, mobile or ID and filtered by status. */
export async function loadCrmWalkinList(filters: Readonly<Record<string, unknown>> & Readonly<{ status?: CrmWalkinStatus; search?: string }>, page: number): Promise<CrmWalkinListPage> {
  const { data, error } = await db().rpc(crmRpc("crm_walkin_list"), { p_filters: asJson(filters), p_offset: page * CRM_PAGE_SIZE, p_limit: CRM_PAGE_SIZE });
  if (error) throw error;
  return data as unknown as CrmWalkinListPage;
}

// Not bought and Purchase shifted --------------------------------------------------------------
export type CrmNotBoughtRow = CrmVisitRow & Readonly<{ reasons: string | null; lifecycle: "open" | "converted" }>;
export type CrmNotBoughtPage = CrmPage<CrmNotBoughtRow> & Readonly<{ counts: Readonly<{ all: number; open: number; converted: number; open_clients: number }>; from: string }>;
export type CrmNotBoughtFilters = Readonly<{ status: "open" | "converted" | "all"; q?: string; from?: string; to?: string; branches?: readonly string[] }>;

export async function loadCrmNotBought(filters: CrmNotBoughtFilters, page: number): Promise<CrmNotBoughtPage> {
  const { data, error } = await db().rpc(crmRpc("crm_not_bought"), { p_filters: asJson(filters), p_offset: page * CRM_PAGE_SIZE, p_limit: CRM_PAGE_SIZE });
  if (error) throw error;
  return data as unknown as CrmNotBoughtPage;
}

export type CrmShiftRow = Readonly<{
  interaction_id: string; interaction_code: string; client_code: string; client_name: string | null; phone: string | null;
  occurred_at: string; visit_day: string; source_branch: string; destination_branch_id: string; destination_branch: string; wanted: string;
  crm: string; salesperson: string; requirement: string | null; visited_code: string | null; visited_at: string | null;
  queue_id: string | null; queue_status: string | null;
  /** The client's next open follow-up (migration 0563; absent before it). */
  follow_up?: Readonly<{ due_at: string; kind: string; assigned_to: string | null }> | null;
}>;
export type CrmShiftPage = CrmPage<CrmShiftRow> & Readonly<{ destinations: readonly Readonly<{ branch_id: string; name: string; count: number }>[]; from: string; to: string | null }>;
export type CrmShiftFilters = Readonly<{ destination?: string | null; from?: string; to?: string; q?: string }>;

export async function loadCrmPurchaseShifted(filters: CrmShiftFilters, page: number): Promise<CrmShiftPage> {
  const { data, error } = await db().rpc(crmRpc("crm_purchase_shifted"), { p_filters: asJson(filters), p_offset: page * CRM_PAGE_SIZE, p_limit: CRM_PAGE_SIZE });
  if (error) throw error;
  return data as unknown as CrmShiftPage;
}

// Walk-in queue ----------------------------------------------------------------------------------
export type CrmQueueEntry = Readonly<{
  id: string; token: string; branch_id: string; branch: string; business_day: string; client_name: string; phone: string;
  client_code: string | null; is_existing_client: boolean; assigned_user_id: string | null; assigned_name: string | null;
  status: "pending" | "completed" | "cancelled"; registered_at: string; registered_by: string | null;
  has_draft: boolean; draft_version: number; draft_saved_at: string | null; completed_at: string | null;
  interaction_code: string | null; cancel_reason: string | null; origin_interaction_code: string | null;
  /** False when a colleague holds the visit: take it over before continuing (migration 0560). */
  can_work?: boolean | null;
}>;

export type CrmSameDayEntry = Readonly<{ id: string; token: string; branch: string; client_name: string; assigned_name: string | null; status: string; registered_at: string }>;
export type CrmRegisterResult =
  | Readonly<{ result: "registered"; entry: CrmQueueEntry; repeated_request: boolean }>
  | Readonly<{ result: "needs_confirmation" | "confirmation_expired"; entries: readonly CrmSameDayEntry[]; confirmation_key: string | null }>;

export type CrmRegisterRequest = Readonly<{
  branch_id: string; client_name: string; phone: string; idempotency_key: string;
  confirmation_key?: string | null; origin_interaction_id?: string | null;
  /** With a masked phone (someone found in the lookup), the server reads the real number from this customer (0557). */
  client_code?: string | null;
}>;

export async function registerCrmWalkin(request: CrmRegisterRequest): Promise<CrmRegisterResult> {
  const { data, error } = await db().rpc(crmRpc("crm_walkin_register"), { p_request: asJson(request) });
  if (error) throw error;
  return data as unknown as CrmRegisterResult;
}

export type CrmQueuePage = CrmPage<CrmQueueEntry> & Readonly<{
  counts: Readonly<{ pending: number; completed: number; cancelled: number; unassigned: number }>;
  day: string; can_manage: boolean;
}>;
export type CrmQueueFilters = Readonly<{ scope: "mine" | "all"; status: "pending" | "completed" | "cancelled" | "all"; branch_id?: string | null; day?: string }>;

export async function loadCrmQueue(filters: CrmQueueFilters, page: number): Promise<CrmQueuePage> {
  const { data, error } = await db().rpc(crmRpc("crm_walkin_queue"), { p_filters: asJson(filters), p_offset: page * CRM_PAGE_SIZE, p_limit: CRM_PAGE_SIZE });
  if (error) throw error;
  return data as unknown as CrmQueuePage;
}

export async function reassignCrmWalkin(queueId: string, userId: string | null, note?: string): Promise<CrmQueueEntry> {
  const { data, error } = await db().rpc(visitRpc("crm_walkin_reassign", queueId), { p_queue_id: queueId, p_user_id: userId, p_note: note ?? null });
  if (error) throw error;
  return data as unknown as CrmQueueEntry;
}

/** Continue a colleague's waiting visit: you become its CRM; its saved answers stay (migration 0560). */
export async function takeOverCrmWalkin(queueId: string): Promise<CrmQueueEntry> {
  const { data, error } = await db().rpc(visitRpc("crm_walkin_take_over", queueId), { p_queue_id: queueId });
  if (error) throw error;
  return data as unknown as CrmQueueEntry;
}

export async function cancelCrmWalkin(queueId: string, reason: string): Promise<CrmQueueEntry> {
  const { data, error } = await db().rpc(visitRpc("crm_walkin_cancel", queueId), { p_queue_id: queueId, p_reason: reason });
  if (error) throw error;
  return data as unknown as CrmQueueEntry;
}

export type CrmWalkinDraft = Readonly<{ answers: Readonly<Record<string, unknown>>; template_id: string | null; template_stamp: string | null; version: number; saved_at: string; saved_by: string | null }>;
export type CrmWalkinEntryDetail = CrmQueueEntry & Readonly<{
  binding: CrmFormBinding;
  template_stamp: string | null;
  draft: CrmWalkinDraft | null;
  history: readonly Readonly<{ kind: string; from: string | null; to: string | null; at: string; note: string | null; by: string | null }>[];
  can_manage: boolean;
  /** A returning CRM V2 customer's stable profile details for the new visit (migration 0560); never the last visit's answers. */
  prefill?: Readonly<Record<string, string | null>> | null;
}>;

export async function loadCrmWalkinEntry(queueId: string): Promise<CrmWalkinEntryDetail> {
  rememberVisitStore(queueId);
  const { data, error } = await db().rpc(visitRpc("crm_walkin_entry", queueId), { p_queue_id: queueId });
  if (error) throw error;
  return data as unknown as CrmWalkinEntryDetail;
}

export type CrmDraftSaveResult =
  | Readonly<{ result: "saved"; version: number; saved_at: string }>
  | Readonly<{ result: "conflict"; version: number; saved_at: string | null; saved_by: string | null }>;

export async function saveCrmWalkinDraft(queueId: string, templateId: string, answers: unknown, expectedVersion: number): Promise<CrmDraftSaveResult> {
  const { data, error } = await db().rpc(visitRpc("crm_walkin_save_draft", queueId), { p_queue_id: queueId, p_template_id: templateId, p_answers: asJson(answers), p_expected_version: expectedVersion });
  if (error) throw error;
  return data as unknown as CrmDraftSaveResult;
}

export type CrmSubmitResult = Readonly<{
  result: "completed"; repeated_request: boolean; entry: CrmQueueEntry; client_code: string | null; interaction_code?: string | null; form_submission_id: string | null;
}>;

export async function submitCrmWalkin(queueId: string, templateId: string, answers: unknown, idempotencyKey: string): Promise<CrmSubmitResult> {
  const { data, error } = await db().rpc(visitRpc("crm_walkin_submit", queueId), { p_queue_id: queueId, p_template_id: templateId, p_answers: asJson(answers), p_idempotency_key: idempotencyKey });
  if (error) throw error;
  return data as unknown as CrmSubmitResult;
}

/** A franchise's own walk-in form in this CRM (0694). */
export async function loadCrmFranchiseForm(franchise: string): Promise<CrmFormBinding> {
  const { data, error } = await db().rpc(crmRpc("crm_franchise_form"), { p_franchise: franchise });
  if (error) throw error;
  return data as unknown as CrmFormBinding;
}

/** The walk-in form for every franchise, or with `franchise` that franchise's own. */
export async function saveCrmFormBinding(formFamilyId: string, fieldMap: Readonly<Record<string, string | readonly string[]>>, franchise: string | null = null): Promise<CrmFormBinding> {
  const form = { p_form_family_id: formFamilyId, p_field_map: asJson(fieldMap) };
  const { data, error } = franchise ? await db().rpc(crmRpc("crm_franchise_form_save"), { ...form, p_franchise: franchise }) : await db().rpc(crmRpc("crm_form_binding_save"), form);
  if (error) throw error;
  return data as unknown as CrmFormBinding;
}

// Availability -----------------------------------------------------------------------------------
export type CrmAvailability = Readonly<{
  day: string; can_manage: boolean; pool: readonly CrmOption[]; pool_configured: boolean; on_duty: readonly CrmOption[];
  saved_today: boolean; saved_at: string | null; saved_by: string | null;
  candidates: readonly Readonly<{ id: string; name: string; branch_id: string | null }>[];
}>;

export async function loadCrmAvailability(branchId: string): Promise<CrmAvailability> {
  const { data, error } = await db().rpc("crm_availability", { p_branch_id: branchId });
  if (error) throw error;
  return data as unknown as CrmAvailability;
}

export async function saveCrmAvailability(branchId: string, userIds: readonly string[]): Promise<CrmAvailability> {
  const { data, error } = await db().rpc("crm_availability_save", { p_branch_id: branchId, p_user_ids: [...userIds] });
  if (error) throw error;
  return data as unknown as CrmAvailability;
}

export async function saveCrmBranchPool(branchId: string, userIds: readonly string[]): Promise<CrmAvailability> {
  const { data, error } = await db().rpc("crm_branch_pool_save", { p_branch_id: branchId, p_user_ids: [...userIds] });
  if (error) throw error;
  return data as unknown as CrmAvailability;
}

// Referrals ---------------------------------------------------------------------------------------
export type CrmReferralRequest = Readonly<{
  giver_client_code?: string | null; giver_name?: string | null; giver_phone?: string | null;
  branch_id: string; crm_user_id?: string | null; salesperson_user_id?: string | null;
  rows: readonly Readonly<{ name: string; phone: string }>[];
}>;
export type CrmReferralResult = Readonly<{
  added: number; skipped: number; giver_code: string | null;
  rows: readonly Readonly<{ name: string | null; phone: string | null; result: "added" | "duplicate" | "invalid" | "same_as_giver"; client_code?: string }>[];
}>;
export type CrmReferralRow = Readonly<{
  id: string; created_at: string; giver_code: string; giver_name: string | null; referral_code: string; referral_name: string; phone: string;
  branch: string | null; crm: string | null; salesperson: string | null; bought: boolean;
}>;

export async function addCrmReferrals(request: CrmReferralRequest): Promise<CrmReferralResult> {
  const { data, error } = await db().rpc(crmRpc("crm_add_referrals"), { p_request: asJson(request) });
  if (error) throw error;
  return data as unknown as CrmReferralResult;
}

export async function loadCrmReferrals(q: string, page: number): Promise<CrmPage<CrmReferralRow>> {
  const { data, error } = await db().rpc(crmRpc("crm_referrals"), { p_filters: asJson({ q }), p_offset: page * CRM_PAGE_SIZE, p_limit: CRM_PAGE_SIZE });
  if (error) throw error;
  return data as unknown as CrmPage<CrmReferralRow>;
}

// Gift entries --------------------------------------------------------------------------------------
export type CrmGiftLookup = Readonly<{ found: boolean; phone: string; client_code?: string; name?: string | null; gift_entries?: number }> | null;
export type CrmGiftRequest = Readonly<{
  idempotency_key: string; client_code?: string | null; client_name: string; phone: string;
  salesperson_user_id: string; branch_id: string; amount: number; certificates: readonly string[];
}>;
export type CrmGiftRow = Readonly<{
  entry_code: string; created_at: string; client_name: string; phone: string; client_code: string | null; salesperson: string; branch: string;
  amount: number; gift_count: number; entered_by: string | null; certificates: readonly string[];
}>;
export type CrmGiftPage = CrmPage<CrmGiftRow> & Readonly<{ totals: Readonly<{ entries: number; certificates: number; amount: number; unresolved: number }> }>;
export type CrmGiftFilters = Readonly<{ q?: string; from?: string; to?: string; branch_id?: string; salesperson_user_id?: string; unresolved?: boolean }>;

export async function lookupCrmGiftClient(phone: string): Promise<CrmGiftLookup> {
  const { data, error } = await db().rpc(crmRpc("crm_gift_lookup"), { p_phone: phone });
  if (error) throw error;
  return data as unknown as CrmGiftLookup;
}

export async function saveCrmGift(request: CrmGiftRequest): Promise<Readonly<{ result: "saved"; entry_code: string; repeated_request: boolean; resolved?: boolean; client_code?: string | null }>> {
  const { data, error } = await db().rpc(crmRpc("crm_gift_save"), { p_request: asJson(request) });
  if (error) throw error;
  return data as unknown as { result: "saved"; entry_code: string; repeated_request: boolean; resolved?: boolean; client_code?: string | null };
}

export async function resolveCrmGift(entryCode: string, clientCode: string): Promise<void> {
  const { error } = await db().rpc(crmRpc("crm_gift_resolve"), { p_entry_code: entryCode, p_client_code: clientCode });
  if (error) throw error;
}

export async function loadCrmGifts(filters: CrmGiftFilters, page: number): Promise<CrmGiftPage> {
  const { data, error } = await db().rpc(crmRpc("crm_gifts"), { p_filters: asJson(filters), p_offset: page * CRM_PAGE_SIZE, p_limit: CRM_PAGE_SIZE });
  if (error) throw error;
  return data as unknown as CrmGiftPage;
}

export async function saveCrmSettings(notBoughtFrom: string): Promise<void> {
  const { error } = await db().rpc(crmRpc("crm_settings_save"), { p_not_bought_from: notBoughtFrom });
  if (error) throw error;
}
