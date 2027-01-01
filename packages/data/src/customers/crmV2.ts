/**
 * Client 360, its tabs and the walk-in look-up (migrations 0532–0534), for CRM V2 and, since 0566, CRM V1: each
 * reads only its own customers (crmStore.ts chooses), as the signed-in person. CRM V2 needs `crm.version_two`
 * besides `crm.view`. The writes (follow-ups, remarks, marketing consent) are
 * audited server functions; walk-ins use the existing walk-in register
 * (crmWorkspace.ts).
 */
import { getSupabase as db } from "@jewelos/api-client/client";
import { retryInterruptedRead } from "@jewelos/api-client/readRetry";
import type { Json } from "@jewelos/api-client";
import { currentCrmStore, customerListFilterPayload, EMPTY_CUSTOMER_LIST_FILTERS, type CustomerListPage, type CustomerSourceBasis } from "@jewelos/core";
import type { FmsImportedField } from "@jewelos/core";
import { DIAL_PAGE_SIZE, dialPerson, dialQuery, type DialPage } from "@jewelos/core/walkinDial";
import type { ClientPersona } from "@jewelos/core/clientPersona";
import type { CustomerTimelineEntry, CustomerTimelineFilter } from "./api";
import { clientRpc, crmRpc } from "./crmStore";
import type {
  MarketingConsentChannel, MarketingConsentDecision, MarketingConsentMethod, MarketingConsentPurpose, MarketingConsentStatus,
} from "@jewelos/core";

/** One customer holding a searched number. */
export type CrmV2PhoneMatch = Readonly<{
  client_id: string;
  client_code: string;
  name: string | null;
  city: string | null;
  customer_type: string | null;
  original_source: string | null;
  first_seen_at: string | null;
  last_interaction_at: string | null;
  last_branch: string | null;
  franchise: string | null;
  other_names: readonly string[];
  verify_status: string | null;
  interaction_count: number | null;
  last_purchase_at: string | null;
}>;

export type CrmV2PhoneSearch = Readonly<{ phone: string | null; valid: boolean; matches: readonly CrmV2PhoneMatch[] }>;

export type CrmV2KindCounts = Readonly<Record<"purchase" | "visit" | "call" | "message" | "other", number>>;

/** One sheet tab (or JewelOS screen) that holds the client, with its rows as last read. */
export type ClientSheet = Readonly<{
  source: string; file: string | null; tab: string | null; label: string; first: boolean;
  rows: number; rows_gone: number; row_numbers: readonly number[]; read_at: string | null;
  first_at: string | null; last_at: string | null; contacts: number; written: readonly string[];
}>;
/** Where the client came from and every sheet that holds them (migration 0682). */
export type ClientProvenance = Readonly<{
  source: string; label: string; basis: CustomerSourceBasis; written: string | null; said_by: string | null;
  /** The source says how they came; an invite, a call or a list does not. */
  says_how: boolean; others: readonly string[]; sheets: readonly ClientSheet[];
}>;

export type CrmV2Client360 = Readonly<{
  client: Readonly<{
    id: string; client_code: string; name: string | null;
    phones: readonly Readonly<{ phone: string; kind: string }>[];
    city: string | null; locality: string | null; state: string | null; pincode: string | null;
    customer_type: string | null; segment: string | null; lifecycle_stage: string | null;
    original_source: string | null; first_seen_at: string | null; last_contacted_at: string | null;
    franchise: string | null; verify_status: string | null; do_not_call: boolean | null;
    archived: boolean; archive_reason: string | null; communication_preference: string | null;
    has_birthday: boolean; has_anniversary: boolean;
  }>;
  journey: Readonly<{
    first_interaction_at: string | null; latest_interaction_at: string | null; total: number; counts: CrmV2KindCounts;
    branches_visited: number; follow_ups: number; open_follow_ups: number; last_purchase_at: string | null;
  }>;
  sources: Readonly<{
    original_source: string | null; first_capture_at: string | null; latest_channel: string | null;
    latest_source: string | null; conversion_branch: string | null;
  }>;
  /** Migration 0682; absent before it. */
  provenance?: ClientProvenance | null;
  recent_visit: Readonly<{ occurred_at: string; branch: string | null; outcome: string | null; interaction_code: string }> | null;
  latest_purchase: Readonly<{ occurred_at: string; branch: string | null; outcome: string | null; interaction_code: string }> | null;
  next_follow_up: Readonly<{ code: string; kind: string; due_at: string; reason: string | null; assigned_to: string | null }> | null;
  categories: readonly Readonly<{ category: string; seen: number; bought: number }>[];
  branches: readonly string[];
}>;

/** A code that was merged into another customer: open that one instead. */
export type CrmV2Merged = Readonly<{ merged_into: string }>;

export type CrmV2TimelineFilters = Readonly<{
  kind?: CustomerTimelineFilter;
  /** YYYY-MM-DD, tenant days, inclusive. */
  from?: string | null;
  to?: string | null;
  branch?: string | null;
  order?: "newest" | "oldest";
}>;

export type CrmV2TimelineEntry = CustomerTimelineEntry & Readonly<{
  /** Migration 0569: the profile answers given in this contact. */
  answers?: readonly Readonly<{ key: string; label: string; value: string }>[];
}>;

export type CrmV2TimelinePage = Readonly<{
  timezone: string;
  total: number;
  counts: Readonly<Record<CustomerTimelineFilter, number>>;
  entries: readonly CrmV2TimelineEntry[];
}>;

export const CRM_V2_TIMELINE_PAGE_SIZE = 40;

export async function findCrmV2ByPhone(phone: string): Promise<CrmV2PhoneSearch> {
  const { data, error } = await db().rpc(crmRpc("crm_v2_find_by_phone"), { p_phone: phone });
  if (error) throw error;
  // Shape fixed by migration 0532.
  return data as unknown as CrmV2PhoneSearch;
}

export async function loadCrmV2Client360(clientCode: string): Promise<CrmV2Client360 | CrmV2Merged> {
  const { data, error } = await retryInterruptedRead(() => db().rpc(clientRpc("crm_v2_client_360", clientCode), { p_client_code: clientCode }));
  if (error) throw error;
  // Shape fixed by migration 0532.
  return data as unknown as CrmV2Client360 | CrmV2Merged;
}

/** One of the client's orders, uploaded into an FMS workflow with their number (migration 0636). */
export type CrmClientOrder = Readonly<{
  id: string; title: string; reference: string; workflow: string; status: string; branch: string | null; imported_at: string; completed_at: string | null;
  stage: string | null; assignee: string | null; due_at: string | null; late: boolean | null; can_open: boolean; values: readonly FmsImportedField[];
}>;
export type CrmClientOrders = Readonly<{ total: number; open: number; rows: readonly CrmClientOrder[] }>;
export const CRM_ORDERS_PAGE_SIZE = 25;

export async function loadCrmClientOrders(clientCode: string, offset = 0): Promise<CrmClientOrders> {
  const { data, error } = await retryInterruptedRead(() => db().rpc(clientRpc("crm_v2_client_orders", clientCode), { p_client_code: clientCode, p_offset: offset, p_limit: CRM_ORDERS_PAGE_SIZE }));
  if (error) throw error;
  // Shape fixed by migration 0636.
  return data as unknown as CrmClientOrders;
}

export function isCrmV2Merged<T extends object>(value: T | CrmV2Merged): value is CrmV2Merged {
  return "merged_into" in value && typeof value.merged_into === "string";
}

/** Only the filters that are set are sent, so the server's defaults apply to the rest. */
export function crmV2TimelineFilterPayload(filters: CrmV2TimelineFilters): Record<string, string> {
  const payload: Record<string, string> = {};
  if (filters.kind && filters.kind !== "all") payload.kind = filters.kind;
  if (filters.from) payload.from = filters.from;
  if (filters.to) payload.to = filters.to;
  if (filters.branch) payload.branch = filters.branch;
  if (filters.order === "oldest") payload.order = "oldest";
  return payload;
}

export async function loadCrmV2Timeline(clientCode: string, filters: CrmV2TimelineFilters, offset = 0): Promise<CrmV2TimelinePage> {
  const { data, error } = await retryInterruptedRead(() => db().rpc(clientRpc("crm_v2_timeline", clientCode), {
    p_client_code: clientCode, p_filters: crmV2TimelineFilterPayload(filters) as Json, p_offset: offset, p_limit: CRM_V2_TIMELINE_PAGE_SIZE,
  }));
  if (error) throw error;
  // Shape fixed by migration 0532.
  return data as unknown as CrmV2TimelinePage;
}

// ---------------------------------------------------------------------------
// Phase 2 (migration 0533): Client 360 tabs, follow-ups and remarks.
// ---------------------------------------------------------------------------

export type CrmV2ContactTab = "visits" | "purchases" | "orders" | "forms_fms";
export type CrmV2Tab = CrmV2ContactTab | "enquiries" | "follow_ups" | "appointments" | "family" | "remarks";

/** One contact in Visits, Purchases, Orders or Forms and FMS. */
export type CrmV2ContactRow = Readonly<{
  interaction_code: string; occurred_at: string; date_given: boolean; channel: string; purpose: string;
  outcome: string | null; result: string; notes: string | null; branch: string | null; staff: string | null;
  source_label: string | null; process_name: string | null; fms_stage: string | null; has_interaction_form: boolean;
  bought: boolean; products: readonly Readonly<{ code: string | null; category: string | null; interest: string }>[];
}>;

export type CrmV2EnquiryRow = Readonly<{
  enquiry_code: string; received_at: string | null; source_label: string | null; channel: string | null; lead_source: string | null;
  product_number: string | null; current_stage: string | null; current_status: string | null; outcome: string | null;
  next_stage: string | null; next_due_at: string | null; next_doer_name: string | null; step_count: number | null;
  closed_at: string | null; last_activity_at: string | null;
}>;

export type CrmV2FollowUpRow = Readonly<{
  code: string; kind: string; due_at: string; status: "pending" | "done" | "cancelled"; reason: string | null;
  assigned_to: string | null; overdue: boolean; origin_interaction_code: string | null; closed_at: string | null; created_at: string;
}>;

export type CrmV2AppointmentRow = Readonly<{ code: string; type: string; scheduled_at: string; status: string; branch: string | null }>;

/** A family member (migration 0562 adds the numbers, visits and type). */
export type CrmV2FamilyMember = Readonly<{
  client_code: string; name: string | null; is_main: boolean; is_this: boolean;
  phone?: string | null; billing_phone?: string | null; used_phones?: readonly string[];
  visits?: number; last_visit_at?: string | null; segment?: string | null;
}>;
export type CrmV2IdentityCheck = Readonly<{
  reason: "ambiguous" | "shared_phone_check" | "same_name_check" | "possible_same_person"; created_at: string; other_code: string | null; other_name: string | null;
}>;

export type CrmV2Family = Readonly<{
  household: Readonly<{ household_code: string; members: readonly CrmV2FamilyMember[] }> | null;
  /** Open who-is-who checks this person is in (migration 0562); absent before it. */
  checks?: readonly CrmV2IdentityCheck[];
  referred_by: Readonly<{ client_code: string; name: string | null; relation: string | null }> | null;
  referred_by_entries: readonly Readonly<{ name: string | null; client_code: string | null; created_at: string }>[];
  referrals_given: readonly Readonly<{ name: string | null; client_code: string | null; phone: string | null; created_at: string; branch: string | null }>[];
}>;

export type CrmV2Remark = Readonly<{ id: string; body: string; important: boolean; created_at: string; created_by: string | null; can_withdraw: boolean }>;

type TabRows = {
  visits: CrmV2ContactRow; purchases: CrmV2ContactRow; orders: CrmV2ContactRow; forms_fms: CrmV2ContactRow;
  enquiries: CrmV2EnquiryRow; follow_ups: CrmV2FollowUpRow; appointments: CrmV2AppointmentRow; remarks: CrmV2Remark;
};
export type CrmV2TabPage<T extends keyof TabRows> = Readonly<{ tab: T; total: number; rows: readonly TabRows[T][] }>;

export const CRM_V2_TAB_PAGE_SIZE = 30;

export async function loadCrmV2Tab<T extends keyof TabRows>(clientCode: string, tab: T, offset = 0, limit = CRM_V2_TAB_PAGE_SIZE): Promise<CrmV2TabPage<T>> {
  const { data, error } = await retryInterruptedRead(() => db().rpc(clientRpc("crm_v2_client_tab", clientCode), { p_client_code: clientCode, p_tab: tab, p_offset: offset, p_limit: limit }));
  if (error) throw error;
  // Shape fixed by migration 0533.
  return data as unknown as CrmV2TabPage<T>;
}

export async function loadCrmV2Family(clientCode: string): Promise<CrmV2Family> {
  const { data, error } = await retryInterruptedRead(() => db().rpc(clientRpc("crm_v2_client_tab", clientCode), { p_client_code: clientCode, p_tab: "family" }));
  if (error) throw error;
  // Shape fixed by migration 0533: the family tab answers one object in `rows`.
  return (data as unknown as { rows: CrmV2Family }).rows;
}

/** Who the client is, for the top of the Timeline (migration 0569). Null until that migration is applied, so the Timeline still opens. */
export async function loadCrmClientPersona(clientCode: string): Promise<ClientPersona | null> {
  const { data, error } = await retryInterruptedRead(() => db().rpc(clientRpc("crm_v2_client_tab", clientCode), { p_client_code: clientCode, p_tab: "persona" }));
  if (error?.code === "22023") return null;
  if (error) throw error;
  // Shape fixed by migration 0569: like the family tab, one object in `rows`.
  return (data as unknown as { rows: ClientPersona }).rows;
}

export type CrmV2FollowUpKind = "hot" | "cold" | "three_month" | "call_later" | "retry" | "no_show" | "not_bought" | "other";

export async function createCrmV2FollowUp(request: Readonly<{ clientCode: string; kind: CrmV2FollowUpKind; dueAt: string; reason: string; assignedTo?: string | null }>): Promise<CrmV2FollowUpRow> {
  const { data, error } = await db().rpc(clientRpc("crm_v2_create_follow_up", request.clientCode), {
    p_client_code: request.clientCode, p_kind: request.kind, p_due_at: request.dueAt, p_reason: request.reason, p_assigned_to: request.assignedTo ?? null,
  });
  if (error) throw error;
  return data as unknown as CrmV2FollowUpRow;
}

export async function closeCrmV2FollowUp(code: string, status: "done" | "cancelled", note?: string | null): Promise<void> {
  const { error } = await db().rpc(crmRpc("crm_v2_close_follow_up"), { p_follow_up_code: code, p_status: status, p_note: note ?? null });
  if (error) throw error;
}

export async function addCrmV2Remark(clientCode: string, body: string, important: boolean): Promise<CrmV2Remark> {
  const { data, error } = await db().rpc(clientRpc("crm_v2_add_remark", clientCode), { p_client_code: clientCode, p_body: body, p_important: important });
  if (error) throw error;
  return data as unknown as CrmV2Remark;
}

export async function withdrawCrmV2Remark(id: string, reason?: string | null): Promise<void> {
  const { error } = await db().rpc(crmRpc("crm_v2_withdraw_remark"), { p_remark_id: id, p_reason: reason ?? null });
  if (error) throw error;
}

// ---------------------------------------------------------------------------
// Phase 3 (migration 0534): marketing consent.
// ---------------------------------------------------------------------------

export type CrmV2ConsentStatusRow = Readonly<{
  channel: MarketingConsentChannel; purpose: MarketingConsentPurpose; status: MarketingConsentStatus;
  /** False on the do not contact list, whatever was recorded. */
  allowed: boolean;
  since: string | null; method: MarketingConsentMethod | null; recorded_by: string | null;
}>;

export type CrmV2ConsentHistoryRow = Readonly<{
  id: string; channel: MarketingConsentChannel; purpose: MarketingConsentPurpose; status: MarketingConsentDecision;
  method: MarketingConsentMethod; effective_at: string; recorded_at: string; note: string | null;
  recorded_by: string | null; branch: string | null; batch_id: string;
}>;

export type CrmV2Consent = Readonly<{
  do_not_contact: boolean;
  statuses: readonly CrmV2ConsentStatusRow[];
  history_total: number;
  history: readonly CrmV2ConsentHistoryRow[];
}>;

export async function loadCrmV2Consent(clientCode: string): Promise<CrmV2Consent | CrmV2Merged> {
  const { data, error } = await retryInterruptedRead(() => db().rpc(clientRpc("crm_v2_consent", clientCode), { p_client_code: clientCode }));
  if (error) throw error;
  // Shape fixed by migration 0534.
  return data as unknown as CrmV2Consent | CrmV2Merged;
}

export type CrmV2ConsentDecision = Readonly<{
  clientCode: string;
  channels: readonly MarketingConsentChannel[];
  purposes: readonly MarketingConsentPurpose[];
  status: MarketingConsentDecision;
  method: MarketingConsentMethod;
  /** The instant the customer told us; null means now. */
  effectiveAt?: string | null;
  note?: string | null;
}>;

/** Records one decision for every channel and purpose chosen; answers the customer's consent afterwards. */
export async function recordCrmV2Consent(decision: CrmV2ConsentDecision): Promise<CrmV2Consent> {
  const { data, error } = await db().rpc(clientRpc("crm_v2_record_consent", decision.clientCode), {
    p_client_code: decision.clientCode, p_channels: [...decision.channels], p_purposes: [...decision.purposes],
    p_status: decision.status, p_method: decision.method, p_effective_at: decision.effectiveAt ?? null, p_note: decision.note ?? null,
  });
  if (error) throw error;
  // Shape fixed by migration 0534 (the write answers crm_v2_consent for an unmerged customer).
  return data as unknown as CrmV2Consent;
}

// ---------------------------------------------------------------------------
// CRM V2 customer list (migration 0539): only CRM V2's own customers.
// ---------------------------------------------------------------------------

export type CrmV2ClientRow = Readonly<{
  client_code: string; name: string | null; phone: string | null; first_source: string | null;
  franchise: string | null; branch: string | null; last_activity_at: string | null; activities: number; added_at: string;
}>;
export type CrmV2ClientList = Readonly<{ total: number; rows: readonly CrmV2ClientRow[] }>;

/** CRM V2's own customers, newest activity first; `search` matches a name, part of a number, or a Client ID. */
export async function loadCrmV2Clients(query: Readonly<{ search?: string | null; limit?: number; offset?: number }> = {}): Promise<CrmV2ClientList> {
  const { data, error } = await retryInterruptedRead(() => db().rpc(crmRpc("crm_v2_clients"), {
    p_search: query.search?.trim() || null, p_limit: query.limit ?? 50, p_offset: query.offset ?? 0,
  }));
  if (error) throw error;
  // Shape fixed by migration 0539.
  return (data ?? { total: 0, rows: [] }) as unknown as CrmV2ClientList;
}

/* ---------------------------------------------------------------------------
 * CRM V2 as its own section (migration 0556).
 * ------------------------------------------------------------------------- */

/** One person the walk-in lookup offers, from the CRM on screen only. */
export type CrmV2LookupPerson = Readonly<{
  store: "v2" | "main";
  client_code: string;
  name: string | null;
  phone: string | null;
  city: string | null;
  type: "Client" | "Probable buyer" | "Lead";
  last_contacted_at: string | null;
  verify_status: string | null;
  franchise: string | null;
}>;
export type CrmV2Lookup = Readonly<{ q: string; people: readonly CrmV2LookupPerson[]; phone?: string | null }>;

/** At most three people for a number (from 6 digits), a name (from 2 letters) or an ID. */
export async function lookupCrmV2Walkin(q: string, signal?: AbortSignal): Promise<CrmV2Lookup> {
  const request = db().rpc(crmRpc("crm_v2_walkin_lookup"), { p_q: q });
  const { data, error } = await (signal ? request.abortSignal(signal) : request);
  if (error) throw error;
  // Shape fixed by migration 0556.
  return data as unknown as CrmV2Lookup;
}

/**
 * The customers of the CRM on screen whose mobile starts with these digits, a page at a time (New walk-in dialer).
 * It is that CRM's client list's own search (everyone, also who a saved filter keeps out of All clients), so who may be seen, masked numbers and the search limit are the same.
 */
export async function dialCrmV2Clients(digits: string, offset: number, signal: AbortSignal): Promise<DialPage> {
  const filters = customerListFilterPayload({ ...EMPTY_CUSTOMER_LIST_FILTERS, query: dialQuery(digits), includeDataProblems: true, showKeptOut: true });
  const args = { p_filters: filters, p_limit: DIAL_PAGE_SIZE, p_offset: offset };
  const request = currentCrmStore() === "v1" ? db().rpc("customer_list", args) : db().rpc("crm_v2_customer_list", args);
  const { data, error } = await request.abortSignal(signal);
  if (error) throw error;
  // Shape fixed by migration 0408.
  const page = data as unknown as CustomerListPage;
  return { digits, people: page.rows.map(dialPerson), total: page.total, loaded: offset + page.rows.length };
}

/* ---------------------------------------------------------------------------
 * One timeline entry's whole record (migration 0562).
 * ------------------------------------------------------------------------- */

export type CrmV2ActivityAnswer = Readonly<{
  key: string; label: string | null; type: string | null; section: string | null;
  /** As stored in the submission (numbers masked on the server without full-number access). */
  value: Json | null;
  options: Json | null; validation: Json | null;
  /** Names of the people, stores or departments the answer points to. */
  names: Readonly<Record<string, string>>;
}>;

export type CrmV2Activity = Readonly<{
  activity: Readonly<{
    interaction_code: string; kind: string | null; occurred_at: string; date_given: boolean;
    channel: string; direction: string | null; purpose: string; outcome: string | null; result: string | null;
    successful: boolean | null; non_contact_reason: string | null; notes: string | null;
    branch: string | null; staff: string | null; attended_by: string | null; recorded_by: string | null; assigned_by: string | null;
    process_name: string | null; contact_role: string | null;
    call: Readonly<{ started_at: string | null; duration_seconds: number | null; type: string | null; status: string | null; tag: string | null }> | null;
    products: readonly Readonly<{ code: string | null; category: string | null; interest: string | null }>[];
    follow_ups: readonly Readonly<{ code: string; kind: string; due_at: string; status: string; reason: string | null }>[];
    appointments: readonly Readonly<{ code: string; type: string; scheduled_at: string; status: string }>[];
    parent_interaction_code: string | null;
  }>;
  source: Readonly<{
    source: string | null; label: string | null; module: "walk_in" | "form" | "fms" | "sheet" | "other"; reference: string | null;
    walkin_token: string | null; walkin_registered_at: string | null; walkin_registered_by: string | null;
    fms: Readonly<{ name: string | null; reference: string | null; title: string | null; status: string | null; stage: string | null }> | null;
    submission: Readonly<{
      id: string; form_name: string | null; version: number | null; current_version: number | null; submitted_at: string | null;
      status: string | null; submitted_by: string | null; branch: string | null; sections: Json;
    }> | null;
  }>;
  answers: readonly CrmV2ActivityAnswer[];
  record: Readonly<{ created_at: string; updated_at: string | null; origin: string | null; archived_at: string | null }>;
}>;

export async function loadCrmV2Activity(clientCode: string, interactionCode: string): Promise<CrmV2Activity> {
  const { data, error } = await retryInterruptedRead(() => db().rpc(clientRpc("crm_v2_activity", clientCode), { p_client_code: clientCode, p_interaction_code: interactionCode }));
  if (error) throw error;
  // Shape fixed by migration 0562.
  return data as unknown as CrmV2Activity;
}
