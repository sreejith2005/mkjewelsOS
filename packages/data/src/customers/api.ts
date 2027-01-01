import { retryInterruptedRead } from "@jewelos/api-client/readRetry";
import { isCrmV2Merged, loadCrmV2Client360, type CrmV2Client360, type CrmV2Merged } from "./crmV2";
import type { CustomerColumnSet, CustomerFieldCounts } from "@jewelos/core/customerColumns";
import type { CustomerKeptOutMatch, CustomerSavedFilter, CustomerSavedFilters, CustomerSavedPage, CustomerSavedPreview } from "@jewelos/core/customerSavedFilters";
import type { CustomerFoundPlace, CustomerFoundPlaces } from "@jewelos/core/customerSearchPlaces";
import type { CustomerExportFileType, CustomerExportPurpose, CustomerExportRow, CustomerExportSettings, CustomerMasterExportColumn } from "@jewelos/core/customerExport";
import { getSupabase as db } from "@jewelos/api-client/client";
import { crmRpc } from "./crmStore";
import type { Json } from "@jewelos/api-client";
import type { CrmStore } from "@jewelos/core";
import {
  customerListFilterPayload, type CustomerCallLog, type CustomerSearchScope, type CustomerSearchWhy, type CustomerDataSuggest, type CustomerDataWord, CustomerRejectedWords, type CustomerDataCounts, type CustomerDataTerm, customerDataTermPayload, type CustomerDecisions, type CustomerPlaceLevels, type CustomerEditForm, type CustomerEditValue, type CustomerEditChange, type CustomerEditHistory, type CustomerMergeCandidate, type CustomerMergeCompare, type CustomerMergeResult, type CustomerMergeEntry, type CustomerMergeUndoResult, type CustomerRelationships, type CustomerTimelineSort, type CustomerJourney, type CustomerViewPrefs, type CustomerSourceSummary, type CustomerSourceChoices, type CustomerListFilterOptions, type CustomerListFilters, type CustomerListPage,
  type CustomerTableField,
  type CustomerReviewRule, type CustomerFamilyDetails, type CustomerFamilyLinks, type CustomerRuleReviewOverview, type CustomerRuleReviewPage, type CustomerRuleMergePage, DUP_AI_BATCH,
  verificationOverviewPayload, type CustomerVerification, type CustomerVerifyCandidate, type CustomerVerifyStatus, type CustomerVerifyOutcome, type TrustedSourcePreview, type TrustedSourceScope,
  type TrustedSourcesPage, type VerificationOverview, type VerificationOverviewFilters,
} from "@jewelos/core";

/** One contact on a customer's timeline (public.customer_get_timeline). */
export type CustomerTimelineEntry = Readonly<{
  interaction_id: string;
  interaction_code: string;
  occurred_at: string;
  channel: string;
  direction: string;
  purpose: string;
  outcome: string | null;
  result: "positive" | "negative" | "not_connected" | "neutral";
  successful: boolean;
  non_contact_reason: string | null;
  notes: string | null;
  source: string;
  staff: string | null;
  attended_by: string | null;
  branch: string | null;
  products: readonly Readonly<{ code: string | null; category: string | null; interest: string }>[];
  follow_ups: readonly Readonly<{ code: string; kind: string; due_at: string; status: string }>[];
  appointments: readonly Readonly<{ code: string; type: string; scheduled_at: string; status: string }>[];
  /** Migration 0446: the Runo call log of this call, whether an interaction form was filled, and the sheets it is in. */
  call?: CustomerCallLog | null;
  has_interaction_form?: boolean;
  sheets?: readonly string[];
  /** Migration 0508 (customer_get_timeline_v2): false when the sheet gave no date and the contact is dated when the row was read. */
  date_given?: boolean;
  kind?: CustomerTimelineKind;
  source_label?: string | null;
  /** The form or process this contact came from, and (migration 0569) the FMS and the step. */
  process_name?: string | null;
  fms_stage?: string | null;
  fms?: Readonly<{ name: string | null; reference: string | null; stage: string | null }> | null;
}>;

/** What a contact was (migration 0508): a purchase, a store or exhibition visit, a call, a message, or other. */
export type CustomerTimelineKind = "purchase" | "visit" | "call" | "message" | "other";
export type CustomerTimelineFilter = "all" | CustomerTimelineKind;

/** One page of a customer's Timeline (public.customer_get_timeline_v2): dated contacts first, newest first, then those without a date. */
export type CustomerTimelinePage = Readonly<{
  /** Migration 0548: the order the page was cut in. */
  sort?: CustomerTimelineSort;
  /** Migration 0548: the whole history in a few facts. */
  journey?: CustomerJourney;
  total: number;
  undated: number;
  counts: Readonly<Record<CustomerTimelineFilter, number>>;
  entries: readonly CustomerTimelineEntry[];
}>;

/** The identity card of one customer (public.customer_get_profile). */
export type CustomerProfile = Readonly<{
  client: Readonly<Record<string, string | number | boolean | null>>;
  family: Readonly<{ household_code: string; main_client_id: string | null; members: readonly Readonly<{ client_id: string; client_code: string; name: string | null }>[] }> | null;
  phones: readonly Readonly<{ phone: string; kind: string; source?: string | null; is_valid?: boolean; first_seen_at?: string }>[];
  names: readonly Readonly<{ name: string; source: string | null; first_seen_at?: string; last_seen_at: string }>[];
  identifiers: readonly Readonly<{ type: string; value: string; source?: string | null }>[];
  referred_by: Readonly<{ client_id: string; client_code: string; name: string | null; referral_code?: string | null }> | null;
  field_sources: Readonly<Record<string, Readonly<{ value: string; source: string; observed_at: string }>>>;
  needs_review_count: number;
}>;

export const CUSTOMER_LIST_PAGE_SIZE = 50;

/** Which customer store a Client database reads: the main database, or CRM V2's own (migration 0556). */
export type CustomerStore = "main" | "v2";

const UPDATE_NEEDED = "This needs the latest database update. Ask the owner to apply it, then try again.";
export async function loadCustomerList(filters: CustomerListFilters, page: number, store: CustomerStore = "main", columns: readonly string[] = []): Promise<CustomerListPage> {
  const payload: ReturnType<typeof customerListFilterPayload> = { ...customerListFilterPayload(filters), ...(columns.length ? { columns: [...columns] } : {}) };
  const args = { p_filters: payload as unknown as Json, p_limit: CUSTOMER_LIST_PAGE_SIZE, p_offset: Math.max(0, page) * CUSTOMER_LIST_PAGE_SIZE };
  const { data, error } = await retryInterruptedRead(() => store === "v2" ? db().rpc("crm_v2_customer_list", args) : db().rpc("customer_list", args));
  if (error) throw error;
  // The RPC returns one JSON document whose shape is fixed by migration 0408.
  const list = data as unknown as CustomerListPage;
  // Before migration 0643 the server ignores conditions, columns and column sorts: say so rather than show the wrong clients.
  if (!list?.rules && (columns.length || "filter" in payload || Array.isArray(payload.sort))) throw new Error(UPDATE_NEEDED);
  return list;
}

/** Counts for the list's filters, for the chosen franchise ("" = own, "all", or an id; migration 0433). */
export async function loadCustomerListFilters(franchise = "", store: CustomerStore = "main", everyone = false): Promise<CustomerListFilterOptions> {
  // Everyone, also the clients kept out by a saved filter (0653); the older database does not know the word, so it is sent only when asked.
  const args = { p_franchise: franchise || null, ...(everyone && store !== "v2" ? { p_everyone: true } : {}) };
  const { data, error } = await retryInterruptedRead(() => store === "v2" ? db().rpc("crm_v2_customer_list_filters", args) : db().rpc("customer_list_filters", args));
  if (error) throw error;
  // Shape fixed by migration 0408.
  return data as unknown as CustomerListFilterOptions;
}

export async function loadCustomerProfile(clientId: string): Promise<CustomerProfile> {
  const { data, error } = await db().rpc("customer_get_profile", { p_client_id: clientId });
  if (error) throw error;
  // Shape fixed by migration 0405.
  return data as unknown as CustomerProfile;
}

export const CUSTOMER_TIMELINE_PAGE_SIZE = 50;

export async function loadCustomerTimelinePage(clientId: string, kind: CustomerTimelineFilter = "all", offset = 0, sort: CustomerTimelineSort = "latest"): Promise<CustomerTimelinePage> {
  // The order is sent only when it is not the default, so the call matches the function before 0548 too.
  const args = { p_client_id: clientId, p_kind: kind, p_offset: offset, p_limit: CUSTOMER_TIMELINE_PAGE_SIZE, ...(sort === "earliest" ? { p_sort: sort } : {}) };
  const { data, error } = await retryInterruptedRead(() => db().rpc("customer_get_timeline_v2", args));
  if (error) throw error;
  // Shape fixed by migration 0508.
  return data as unknown as CustomerTimelinePage;
}

export async function loadCustomerTimeline(clientId: string, before: string | null = null): Promise<CustomerTimelineEntry[]> {
  const { data, error } = await db().rpc("customer_get_timeline", { p_client_id: clientId, p_limit: 50, p_before: before });
  if (error) throw error;
  // Shape fixed by migration 0406.
  return data as unknown as CustomerTimelineEntry[];
}

/** One answer held about a customer, current or superseded. */
export type CustomerAnswer = Readonly<{
  field_key: string; label: string; value: string; source: string; source_label: string;
  observed_at: string; is_current: boolean; needs_review: boolean; has_column: boolean;
}>;
export type CustomerFollowUp = Readonly<{
  code: string; kind: string; due_at: string; status: string; reason: string | null; assigned_to: string | null;
  origin_interaction_code: string | null; closed_at: string | null; closed_by_interaction_code: string | null;
}>;
export type CustomerAppointment = Readonly<{
  code: string; type: string; scheduled_at: string; status: string; branch: string | null;
  origin_interaction_code: string | null; visit_interaction_code: string | null;
}>;
export type CustomerProduct = Readonly<{ code: string | null; category: string | null; interest: string; interaction_code: string; occurred_at: string }>;

/** One standardized field of a customer (migration 0455). */
export type CustomerFieldStandard = Readonly<{
  value: string | readonly string[] | null; code: string | readonly string[] | null; status: string | null;
  readings: readonly Readonly<{ raw: string; source: string | null; observed_at: string; status: string; method: string; value: string | null }>[];
}>;

/** Everything about one customer (public.customer_get_client_page). */
export type CustomerClientPage = CustomerProfile & Readonly<{
  answers: readonly CustomerAnswer[];
  follow_ups: readonly CustomerFollowUp[];
  appointments: readonly CustomerAppointment[];
  products: readonly CustomerProduct[];
  /** What was removed or confirmed by a person; absent before migration 0649. */
  decisions?: CustomerDecisions;
  sheet_rows: readonly Readonly<{ source: string; label: string; rows: number }>[];
  /** The customer's franchise (migration 0433). */
  franchise?: string | null;
  /** Records that may be the same person (migration 0436); absent before it is applied. */
  possibly_same_as?: readonly Readonly<{ client_code: string; name: string | null }>[];
  /** Category keys (migration 0428); absent before it is applied. */
  tags?: readonly string[];
  /** Migration 0527: what has been verified, by whom and how; absent before it is applied. */
  verification?: CustomerVerification;
  archived: boolean;
  archive_reason: string | null;
  /** Migration 0451/0452: bad-data kinds, whether a person moved the customer into the main list, and whether this person may. */
  data_problems?: readonly string[];
  /** Migration 0455: per standardized field, the value used and every reading it came from. */
  standards?: Readonly<Record<string, CustomerFieldStandard>>;
  data_review?: "main" | null;
  data_reviewed_at?: string | null;
  data_reviewed_by?: string | null;
  can_review_data?: boolean;
}>;

/** Everything about one interaction (public.customer_get_interaction_page). */
export type CustomerInteractionPage = Readonly<{
  interaction: Readonly<{
    interaction_id: string; interaction_code: string; occurred_at: string; channel: string; direction: string; purpose: string;
    outcome: string | null; result: CustomerTimelineEntry["result"]; successful: boolean; non_contact_reason: string | null;
    notes: string | null; source: string; source_label: string | null; staff: string | null; staff_as_written: string | null;
    assigned_by: string | null; attended_by: string | null; branch: string | null; store_as_written: string | null;
    contact_role: string | null; customer_type_stated: string | null; process_name: string | null; fms_stage: string | null;
    external_ref: string | null; created_at: string; updated_at: string; archived: boolean; archive_reason: string | null;
    /** Migration 0446. */
    call?: CustomerCallLog | null; has_interaction_form?: boolean; sheets?: readonly string[];
  }>;
  /** Migration 0446: the same call's rows in other sheets. */
  other_sheet_rows?: readonly Readonly<{ source: string; label: string; sheet_row: number | null; status: string }>[];
  client: Readonly<{ client_id: string; client_code: string; name: string | null; phone: string | null; city: string | null }>;
  products: readonly Readonly<{ code: string | null; category: string | null; interest: string }>[];
  follow_ups_created: readonly Readonly<{ code: string; kind: string; due_at: string; status: string; reason: string | null; assigned_to: string | null; closed_by_interaction_code: string | null }>[];
  follow_ups_closed: readonly Readonly<{ code: string; kind: string; due_at: string; origin_interaction_code: string | null }>[];
  appointments_created: readonly Readonly<{ code: string; type: string; scheduled_at: string; status: string; branch: string | null }>[];
  appointments_completed: readonly Readonly<{ code: string; type: string; scheduled_at: string }>[];
  answers: readonly Readonly<{ label: string; value: string }>[];
  sheet_row: Readonly<{
    source: string; label: string | null; sheet_row: number | null; status: string; first_seen_at: string; changed_at: string;
    columns: readonly Readonly<{ header: string; value: string | null; in_sheet: boolean }>[];
  }> | null;
}>;

export async function loadCustomerClientPage(clientCode: string): Promise<CustomerClientPage> {
  const { data, error } = await retryInterruptedRead(() => db().rpc("customer_get_client_page", { p_client_code: clientCode }));
  if (error) throw error;
  // Shape fixed by migration 0413.
  return data as unknown as CustomerClientPage;
}

/** Both halves of the CRM V1 profile, read as one opening (public.customer_client_profile, migration 0648). */
export type CustomerProfileRead = Readonly<{ overview: CrmV2Client360; record: CustomerClientPage }>;

export async function loadCustomerProfileRead(clientCode: string): Promise<CustomerProfileRead | CrmV2Merged> {
  const { data, error } = await retryInterruptedRead(() => db().rpc("customer_client_profile", { p_client_code: clientCode }));
  // Until the migration is applied the page reads the two functions it replaces.
  if (error?.code === "PGRST202") {
    const [overview, record] = await Promise.all([loadCrmV2Client360(clientCode), loadCustomerClientPage(clientCode)]);
    return isCrmV2Merged(overview) ? overview : { overview, record };
  }
  if (error) throw error;
  // Shape fixed by migration 0648.
  return data as unknown as CustomerProfileRead | CrmV2Merged;
}

/** One side of a pair on the "Possibly same person" review (migration 0438). */
export type CustomerReviewSide = Readonly<{
  client_code: string; name: string | null; other_names: readonly string[]; phones: readonly string[];
  franchise: string | null; segment: string | null; city: string | null; first_source: string | null; first_origin: string | null;
  first_seen_at: string | null; last_contacted_at: string | null; interaction_count: number | null; sheet_rows: number;
  /** Migration 0555: not a client but marked a buyer elsewhere. */
  probable_buyer?: boolean;
}>;

/** A pair waiting for a verdict: a flag ("possible") or a join made automatically ("joined", b is the record joined into a). */
export type CustomerReviewItem = Readonly<{
  id: string; kind: "possible" | "joined"; note: string | null; created_at: string;
  a: CustomerReviewSide; b: CustomerReviewSide;
  linking_rows: readonly Readonly<{ source: string; sheet_row: number | null }>[] | null;
}>;

/**
 * Migration 0453: "same_name" pairs two records with the same full name and different numbers;
 * "shared_phone" is one record (a, b null) whose number also carries other_name.
 */
export type CustomerReviewQueueKind = "same_name" | "shared_phone";
export type CustomerReviewQueueItem = Readonly<{
  id: string; kind: CustomerReviewQueueKind; note: string | null; created_at: string;
  a: CustomerReviewSide; b: CustomerReviewSide | null; other_name: string | null; other_name_rows: number | null;
}>;
export type CustomerReviewQueuePage = Readonly<{ total: number; items: readonly CustomerReviewQueueItem[] }>;

export type CustomerReviewResult = Readonly<{ result: "merged" | "kept_separate" | "kept_joined" | "separated" | "kept_names" | "split"; client_code: string | null }>;

/** 25 open checks of one kind, from offset (migration 0453). */
export async function loadCustomerReviewQueue(kind: CustomerReviewQueueKind, offset = 0): Promise<CustomerReviewQueuePage> {
  const { data, error } = await db().rpc("customer_review_queue", { p_kind: kind, p_offset: offset });
  if (error) throw error;
  // Shape fixed by migration 0453.
  return data as unknown as CustomerReviewQueuePage;
}

export async function loadCustomerReviewList(): Promise<CustomerReviewItem[]> {
  const { data, error } = await db().rpc("customer_review_list", {});
  if (error) throw error;
  // Shape fixed by migration 0438.
  return (data ?? []) as unknown as CustomerReviewItem[];
}

export async function decideCustomerReview(reviewId: string, same: boolean): Promise<CustomerReviewResult> {
  const { data, error } = await db().rpc("customer_review_decide", { p_review_id: reviewId, p_same: same });
  if (error) throw error;
  // Shape fixed by migration 0438.
  return data as unknown as CustomerReviewResult;
}

/** Move a customer with a data problem into the main list (main = true) or set them aside again (migration 0452). */
export async function setCustomerDataReview(clientCode: string, main: boolean): Promise<void> {
  const { error } = await db().rpc("customer_set_data_review", { p_client_code: clientCode, p_main: main });
  if (error) throw error;
}

/**
 * A form's client lookup (migration 0441): the known details of the customer with this phone
 * number, keyed as forms ask them, or null; and city, state and country for a pincode.
 */
export async function lookupCustomerForForm(kind: "client_phone" | "pincode", value: string): Promise<Readonly<Record<string, string | null>> | null> {
  const { data, error } = kind === "pincode"
    ? await db().rpc("customer_pincode_lookup", { p_pincode: value })
    // Forms look customers up in CRM V2, and CRM V1's own walk-in form in CRM V1 (migration 0566).
    : await db().rpc(crmRpc("crm_form_lookup"), { p_phone: value });
  if (error) throw error;
  // Shape fixed by migrations 0441 and 0560: an object of text values (with the customer's client_code), or null.
  return (data ?? null) as Readonly<Record<string, string | null>> | null;
}

export async function loadCustomerInteractionPage(interactionCode: string): Promise<CustomerInteractionPage> {
  const { data, error } = await db().rpc("customer_get_interaction_page", { p_interaction_code: interactionCode });
  if (error) throw error;
  // Shape fixed by migration 0413.
  return data as unknown as CustomerInteractionPage;
}

export async function loadCustomerTableFields(): Promise<CustomerTableField[]> {
  const { data, error } = await retryInterruptedRead(() => db().rpc("customer_table_fields", {}));
  if (error) throw error;
  // Shape fixed by migration 0454.
  return (data ?? []) as unknown as CustomerTableField[];
}

/** Who to export: what the list matches (minus unticked rows), or only the ticked rows (migration 0480). */
export type CustomerExportPick = Readonly<{ codes?: readonly string[]; exceptCodes?: readonly string[] }>;
export type CustomerExportRowsPage = Readonly<{ rows: CustomerExportRow[]; next: number | null; proof?: CustomerSearchWhy }>;
export type CustomerExportStart = Readonly<{ id: string; name: string; total: number; status: string; columns: readonly CustomerMasterExportColumn[] }>;
export type CustomerExportHistoryItem = Readonly<{
  id: string; name: string; purpose: CustomerExportPurpose; file_type: CustomerExportFileType; customers: number; file_rows: number | null;
  status: "preparing" | "ready" | "downloaded"; requested_at: string; requested_by: string | null; mine: boolean;
  request: Readonly<Record<string, unknown>>; columns: readonly string[]; options: Readonly<Record<string, unknown>>;
  /** The person's own reason (migration 0646); null on someone else's export. */
  reason?: string | null;
}>;

/** Starts an export of the list as it stands. The server checks the permission, every column and the filter again. */
export async function startCustomerExport(input: Readonly<{
  filters: CustomerListFilters; pick: CustomerExportPick; columns: readonly string[]; settings: CustomerExportSettings; name: string;
  /** Add where the data search was found (migration 0646). */
  proof?: boolean;
  /** Why the export is needed, 5-300 characters (migration 0558). */
  reason: string;
}>): Promise<CustomerExportStart> {
  const request = {
    table: {
      // The same rule and order as the list (migration 0643); "recent" is the list's own default.
      sort: "recent",
      ...customerListFilterPayload(input.filters),
      ...(input.pick.codes ? { codes: input.pick.codes } : {}),
      ...(input.pick.exceptCodes?.length ? { except_codes: input.pick.exceptCodes } : {}),
      ...(input.settings.skipDoNotCall ? { skip_do_not_call: true } : {}),
      ...(input.settings.onlyWithPhone ? { only_with_phone: true } : {}),
    },
    columns: input.columns,
    file_type: input.settings.fileType,
    purpose: input.settings.purpose,
    name: input.name,
    reason: input.reason,
    options: { phone_style: input.settings.phoneStyle, every_number: input.settings.everyNumber, ...(input.proof ? { proof: true } : {}) },
  };
  const { data, error } = await db().rpc("customer_export_start", { p_request: request as unknown as Json });
  if (error) throw error;
  // Before migration 0643 the server ignores the list's filters and would export everyone: nothing is read then.
  if (!(data as { rules?: number } | null)?.rules) throw new Error(UPDATE_NEEDED);
  return data as unknown as CustomerExportStart;
}

/** Saves who is in the export, 20,000 at a time; call until done. */
export async function prepareCustomerExport(id: string): Promise<{ prepared: number; total: number; done: boolean }> {
  const { data, error } = await db().rpc("customer_export_prepare", { p_id: id });
  if (error) throw error;
  return data as unknown as { prepared: number; total: number; done: boolean };
}

/** The next customers of an export, after position `after`. */
export async function loadCustomerExportRows(id: string, after: number, limit: number): Promise<CustomerExportRowsPage> {
  const { data, error } = await db().rpc("customer_export_rows", { p_id: id, p_after: after, p_limit: limit });
  if (error) throw error;
  return data as unknown as CustomerExportRowsPage;
}

/** Marks the export downloaded with the number of rows in the file (audited). */
export async function finishCustomerExport(id: string, rows: number): Promise<void> {
  const { error } = await db().rpc("customer_export_finish", { p_id: id, p_rows: rows });
  if (error) throw error;
}

/** Recent exports by everyone allowed to export. */
export async function loadCustomerExportHistory(limit = 20): Promise<CustomerExportHistoryItem[]> {
  const { data, error } = await db().rpc("customer_export_history", { p_limit: limit });
  if (error) throw error;
  return (data ?? []) as unknown as CustomerExportHistoryItem[];
}

/**
 * The values a text or list field holds, most common first (migration 0466):
 * its standard values (with the value they come under) and every answer ever
 * written that is not standardized yet ("@<spelling>", written: true), up to
 * 2,000, searchable.
 */
export type CustomerTableValue = { value: string; count: number; code?: string | null; written?: boolean; parent?: string | null };
export async function loadCustomerTableValues(field: string, query = "", franchise = ""): Promise<CustomerTableValue[]> {
  const { data, error } = await retryInterruptedRead(() => db().rpc("customer_table_values", { p_field: field, p_q: query || null, p_franchise: franchise || null }));
  if (error) throw error;
  return (data ?? []) as unknown as CustomerTableValue[];
}

/* ---------------------------------------------------------------------------
 * Data standards (migration 0455): fields, review queue, rules, reference values.
 * ------------------------------------------------------------------------- */
export type CustomerStdField = Readonly<{
  key: string; label: string; policy: "none" | "reference" | "place"; domain: string | null; multi: boolean; sensitive: boolean;
  output_field: string; meaning: string | null; observations: number; customers: number;
  statuses: Readonly<Record<string, number>>; values: number;
}>;
export type CustomerStdOverview = Readonly<{
  fields: readonly CustomerStdField[];
  jobs: readonly Readonly<{ id: string; field: string; reason: string; status: string; processed: number; clients: number; created_at: string; finished_at: string | null }>[];
  can: Readonly<{ suggest: boolean; approve: boolean; high_impact: boolean; reference: boolean; policies: boolean; reprocess: boolean; rollback: boolean }>;
}>;
export type CustomerRefOption = Readonly<{ code: string; label: string; kind: string | null; parent: string | null; score?: number }>;
export type CustomerStdQueueItem = Readonly<{
  input_key: string; examples: readonly string[]; observations: number; customers: number; status: string; sources: readonly string[];
  rule: Readonly<{ id: string; version: number; status: string; outputs: unknown }> | null;
  candidates: readonly CustomerRefOption[]; suggestions: readonly CustomerRefOption[];
}>;
export type CustomerStdQueue = Readonly<{
  field: string; label: string; domain: string | null; policy: string; total: number; items: readonly CustomerStdQueueItem[];
  /** Migration 0458: spellings not read yet, and whether a whole-field reading is running. */
  still_reading?: number; reading_job?: boolean;
}>;
/** How a value is to be read (public.customer_std_decide). */
export type CustomerStdDecision =
  | Readonly<{ map: string }>
  | Readonly<{ status: "missing" | "invalid" | "ambiguous" | "other" }>
  | Readonly<{ create: Readonly<{ label: string; kind?: string; parent?: string; aliases?: readonly string[] }> }>
  | Readonly<{ move: Readonly<{ field: string; code: string }> }>;
export type CustomerStdRule = Readonly<{
  id: string; input_key: string; source: string | null; outputs: readonly Readonly<{ field: string; code?: string; status?: string; label?: string | null }>[];
  status: string; version: number; reason: string | null; created_by: string | null; created_at: string;
  approved_by: string | null; approved_at: string | null; ended_by: string | null; ended_at: string | null;
}>;
export type CustomerRefValue = Readonly<{
  code: string; label: string; kind: string | null; active: boolean; parent: Readonly<{ code: string; label: string }> | null;
  superseded_by: string | null; aliases: readonly string[]; customers: number; notes: string | null;
}>;

export async function loadCustomerStdOverview(): Promise<CustomerStdOverview> {
  const { data, error } = await db().rpc("customer_std_overview", {});
  if (error) throw error;
  // Shape fixed by migration 0455.
  return data as unknown as CustomerStdOverview;
}

export async function loadCustomerStdQueue(field: string, show = "open", offset = 0, search = ""): Promise<CustomerStdQueue> {
  const { data, error } = await db().rpc("customer_std_queue", { p_field: field, p_show: show, p_offset: offset, p_q: search.trim() || null });
  if (error) throw error;
  return data as unknown as CustomerStdQueue;
}

export async function decideCustomerStd(field: string, inputKey: string, decision: CustomerStdDecision, reason: string | null): Promise<{ rule_id: string; status: "approved" | "draft"; customers: number }> {
  // The decision is plain JSON; the server checks it against the field, its values and the person's permissions.
  const { data, error } = await db().rpc("customer_std_decide", { p_field: field, p_input_key: inputKey, p_decision: JSON.parse(JSON.stringify(decision)) as Json, p_reason: reason });
  if (error) throw error;
  return data as unknown as { rule_id: string; status: "approved" | "draft"; customers: number };
}

export async function loadCustomerStdRules(field: string, offset = 0): Promise<CustomerStdRule[]> {
  const { data, error } = await db().rpc("customer_std_rules", { p_field: field, p_offset: offset });
  if (error) throw error;
  return (data ?? []) as unknown as CustomerStdRule[];
}

export async function endCustomerStdRule(ruleId: string, reason: string): Promise<void> {
  const { error } = await db().rpc("customer_std_end_rule", { p_rule_id: ruleId, p_reason: reason });
  if (error) throw error;
}

export async function reviewCustomerStdDraft(ruleId: string, approve: boolean): Promise<void> {
  const { error } = await db().rpc("customer_std_review_draft", { p_rule_id: ruleId, p_approve: approve });
  if (error) throw error;
}

export async function setCustomerStdPolicy(field: string, policy: "none" | "reference", multi = false): Promise<void> {
  const { error } = await db().rpc("customer_std_set_policy", { p_field: field, p_policy: policy, p_multi: multi });
  if (error) throw error;
}

export async function reprocessCustomerStd(field: string): Promise<void> {
  const { error } = await db().rpc("customer_std_reprocess", { p_field: field });
  if (error) throw error;
}

export async function loadCustomerRefValues(domain: string, query = "", offset = 0): Promise<{ total: number; items: CustomerRefValue[] }> {
  const { data, error } = await db().rpc("customer_ref_values", { p_domain: domain, p_q: query || null, p_offset: offset });
  if (error) throw error;
  return data as unknown as { total: number; items: CustomerRefValue[] };
}

/** create / rename / alias / remove_alias / deactivate / activate / merge a reference value. */
export async function saveCustomerRefValue(request: Readonly<Record<string, string | null | undefined>>): Promise<{ code: string }> {
  const clean = Object.fromEntries(Object.entries(request).filter(([, value]) => value !== undefined && value !== null && value !== ""));
  const { data, error } = await db().rpc("customer_ref_save", { p_request: clean as unknown as Json });
  if (error) throw error;
  return data as unknown as { code: string };
}

/** One AI suggestion waiting for a person (migration 0462). */
export type CustomerStdAiValue = Readonly<{ code: string; label: string; kind: string | null; path: string | null }>;
export type CustomerStdAiOutput = Readonly<{
  field: string;
  value?: CustomerStdAiValue | null;
  create?: Readonly<{ label: string; kind: string | null; parent: string | null }>;
  parent?: CustomerStdAiValue | null;
  /** A detail kept from the answer ("Quantity 3", migration 0464). */
  text?: string;
  status?: string;
}>;
export type CustomerStdAiSuggestion = Readonly<{
  id: string; field: string; input_key: string; customers: number; examples: readonly string[]; sheets: readonly string[];
  confidence: number; reason: string | null; outputs: readonly CustomerStdAiOutput[];
  /** Migration 0464: why it was not applied, and the decision it would replace. */
  why_review?: string | null; replaces?: readonly CustomerStdAiOutput[] | null;
  /** Migration 0467: the field, for the one list of all fields. */
  field_label?: string; field_policy?: "place" | "reference"; field_domain?: string | null;
}>;
export type CustomerStdAiSuggestions = Readonly<{
  /** Migration 0463: rules the AI applied, and open spellings it has not read in the last week. */
  applied?: number; unread?: number;
  total: number; sure: number; check: number; shown: number; sure_ids: readonly string[];
  by_field: Readonly<Record<string, Readonly<{ label: string; count: number }>>>;
  /** Migration 0468: fields the AI is still reading (spellings left; first reading of a field still running). */
  reading?: readonly Readonly<{ field: string; label: string; spellings: number; reading: boolean }>[];
  items: readonly CustomerStdAiSuggestion[];
}>;

export async function loadCustomerStdAiSuggestions(field: string | null, band: "all" | "sure" | "check" = "all", offset = 0, search = "", limit = 50): Promise<CustomerStdAiSuggestions> {
  const { data, error } = await db().rpc("customer_std_ai_suggestions", { p_field: field, p_band: band, p_offset: offset, p_q: search.trim() || null, p_limit: limit });
  if (error) throw error;
  return data as unknown as CustomerStdAiSuggestions;
}

export async function reviewCustomerStdAi(ids: readonly string[], approve: boolean): Promise<{ done: number; skipped: number; why_skipped: Record<string, number> }> {
  const { data, error } = await db().rpc("customer_std_ai_review", { p_rule_ids: [...ids], p_approve: approve });
  if (error) throw error;
  return data as unknown as { done: number; skipped: number; why_skipped: Record<string, number> };
}

/** One batch of suggestions from the customer-std-ai Edge Function, run as the signed-in person. */
export async function askCustomerStdAi(field: string): Promise<{ proposed: number; applied: number; skipped: number; left: number; done: boolean }> {
  const { data, error } = await db().functions.invoke("customer-std-ai", { body: { field, auto: true } });
  if (error) {
    const context = (error as { context?: unknown }).context;
    let message = "AI suggestions are unavailable right now.";
    if (context instanceof Response) {
      try { message = ((await context.json()) as { error?: string }).error ?? message; } catch { /* keep the plain message */ }
    }
    throw new Error(message);
  }
  return data as { proposed: number; applied: number; skipped: number; left: number; done: boolean };
}

/** The server clean-up (migration 0464): its state and counts, for all fields or one. */
export type CustomerStdAiProgress = Readonly<{
  enabled: boolean; started_at: string | null; paused_at: string | null; started_by: string | null;
  /** Migration 0467: the minute job is filling the queue; counts are from counted_at. */
  preparing?: boolean; counted_at?: string | null;
  /** Migration 0473: each provider's state, and the recent problems. */
  providers?: Readonly<Record<string, Readonly<{ kind: string; message?: string | null; since?: string | null; until?: string | null; wait_minutes?: number }>>>;
  problems?: readonly Readonly<{ at: string; provider: string; kind: string; status: number | null; message: string | null }>[];
  recent_failed?: number;
  /** Migration 0483: when the AI stopped by itself because nothing was left; what it used. */
  finished_at?: string | null;
  usage?: Readonly<{ today_batches: number; today_tokens: number; month_batches: number; month_tokens: number }>;
  last_run_at: string | null; last_error: string | null; calls_today: number; daily_calls: number;
  spellings: number; spellings_clean: number; answers: number; answers_clean: number;
  waiting: number; asking: number; review: number; failed: number; rechecks: number;
  auto_applied: number; moved: number; enriched: number; customers: number; customers_waiting: number;
}>;

export async function loadCustomerStdAiProgress(field: string | null = null): Promise<CustomerStdAiProgress> {
  const { data, error } = await db().rpc("customer_std_ai_progress", { p_field: field });
  if (error) throw error;
  return data as unknown as CustomerStdAiProgress;
}

/** "Ask the AI for these N" (on) or "Pause the AI" (off). */
export async function setCustomerStdAi(on: boolean): Promise<{ enabled: boolean; queued: number; rechecks: number }> {
  const { data, error } = await db().rpc("customer_std_ai_auto", { p_on: on });
  if (error) throw error;
  return data as unknown as { enabled: boolean; queued: number; rechecks: number };
}

/** Clean up by rules (migration 0482): what the rule engine found per field, before and after it is switched on. */
export type CustomerStdRulesField = Readonly<{
  field: string; label: string;
  /** Found by rules, not applied yet (the preview). */
  resolved: number; resolved_customers: number;
  /** Applied as rules. */
  applied: number; applied_customers: number;
  /** A person decides (two meanings, a close but unsure match, community or gender). Never sent to the AI. */
  review: number; review_customers: number;
  /** Nothing local fits: only these may go to the AI, when a person starts it. */
  ai: number; ai_customers: number;
  examples: readonly Readonly<{ spelling: string; customers: number; method: string | null; means: string | null }>[];
  /** Migration 0486: the biggest spellings left for the AI (deciding them yourself is free). */
  ai_examples?: readonly Readonly<{ spelling: string; written: string | null; customers: number }>[];
  /** Migration 0486: decisions in force, by who made them. */
  decided?: Readonly<{ rule: number; ai: number; person: number }>;
}>;
export type CustomerStdRulesOverview = Readonly<{
  rules_auto: boolean; rules_auto_at: string | null; version: number;
  /** Spellings the rules have not looked at yet. */
  waiting: number;
  fields: readonly CustomerStdRulesField[];
}>;

export async function loadCustomerStdRulesOverview(): Promise<CustomerStdRulesOverview> {
  const { data, error } = await db().rpc("customer_std_rules_overview");
  if (error) throw error;
  return data as unknown as CustomerStdRulesOverview;
}

/** "Apply all N rule fixes" (on) or "Stop" (off). Needs customers.approve_mappings. */
export async function setCustomerStdRulesAuto(on: boolean): Promise<{ rules_auto: boolean }> {
  const { data, error } = await db().rpc("customer_std_rules_auto", { p_on: on });
  if (error) throw error;
  return data as unknown as { rules_auto: boolean };
}

/** Names to check (migration 0484): main names with a doubt, why, and a safe suggestion when there is one. */
export type CustomerNameReason = "two_people" | "address_or_shop" | "digits" | "symbols" | "too_long" | "other_script" | "nothing_left";
export type CustomerNameReviewItem = Readonly<{
  id: string; client_code: string; name: string; reason: CustomerNameReason; suggestion: string | null; source: string | null;
  other_names: readonly string[];
}>;
export type CustomerNameReview = Readonly<{
  reasons: Readonly<Partial<Record<CustomerNameReason, number>>>;
  /** Names fixed by rule (dates, INSTA / WALK-IN, a repeat removed). */
  tidied: number;
  items: readonly CustomerNameReviewItem[];
}>;

export async function loadCustomerNameReview(reason: CustomerNameReason | null = null, offset = 0): Promise<CustomerNameReview> {
  const { data, error } = await db().rpc("customer_name_review", { p_reason: reason, p_offset: offset });
  if (error) throw error;
  return data as unknown as CustomerNameReview;
}

/** "Keep as written" (name null) or a corrected name, which becomes the main name. Needs customers.review_data. */
export async function decideCustomerName(id: string, name: string | null): Promise<{ client_code: string; name: string }> {
  const { data, error } = await db().rpc("customer_name_decide", { p_id: id, p_name: name });
  if (error) throw error;
  return data as unknown as { client_code: string; name: string };
}

/** Clean up data as one table (migration 0488): every spelling, its step, what it means and who fixed it. */
export type CustomerStdBoardStatus = "done" | "rule_ready" | "check" | "ai" | "waiting";
export type CustomerStdBoardFilter = "todo" | "all" | CustomerStdBoardStatus;
export type CustomerStdBoardItem = Readonly<{
  field: string; field_label: string; field_policy: string; field_domain: string | null;
  input_key: string; written: string | null; customers: number;
  status: CustomerStdBoardStatus;
  /** rule, ai, person or list: who made the decision in force, or the suggestion waiting. */
  by: "rule" | "ai" | "person" | "list" | null;
  rule_id: string | null; draft_id: string | null;
  means: string | null;
  options: readonly Readonly<{ code: string; label: string; path: string | null }>[] | null;
  note: string | null;
}>;
export type CustomerStdBoard = Readonly<{
  counts: Readonly<Partial<Record<CustomerStdBoardStatus, number>>>;
  customers: Readonly<Partial<Record<CustomerStdBoardStatus, number>>>;
  done_by: Readonly<Partial<Record<"rule" | "ai" | "person" | "list", number>>>;
  fields: readonly Readonly<{ field: string; label: string; todo: number }>[];
  total: number;
  /** Migration 0490: whether rule fixes apply by themselves. */
  rules_auto?: boolean;
  /** Migration 0489: rows the filter shows that can be approved (rule fixes ready and suggestions waiting). */
  approvable?: number;
  items: readonly CustomerStdBoardItem[];
}>;
export type CustomerStdBoardKey = Readonly<{ field: string; input_key: string; status: CustomerStdBoardStatus; draft_id: string | null; by: CustomerStdBoardItem["by"] }>;

/** Every approvable row the filter shows (up to 5,000), for "Approve all N shown" (migration 0489). */
export async function loadCustomerStdBoardKeys(status: CustomerStdBoardFilter, field: string | null, search: string): Promise<CustomerStdBoardKey[]> {
  const { data, error } = await db().rpc("customer_std_board_keys", { p_status: status, p_field: field, p_q: search.trim() || null });
  if (error) throw error;
  return data as unknown as CustomerStdBoardKey[];
}

/** Apply up to 100 rule fixes at once (migration 0489). */
export async function applyCustomerStdRuleFixes(items: readonly Readonly<{ field: string; input_key: string }>[]): Promise<{ done: number; skipped: number }> {
  const { data, error } = await db().rpc("customer_std_rules_apply_many", { p_items: items.map((item) => ({ field: item.field, input_key: item.input_key })) });
  if (error) throw error;
  return data as unknown as { done: number; skipped: number };
}

export async function loadCustomerStdBoard(status: CustomerStdBoardFilter, field: string | null, search: string, offset = 0): Promise<CustomerStdBoard> {
  const { data, error } = await db().rpc("customer_std_board", { p_status: status, p_field: field, p_q: search.trim() || null, p_offset: offset });
  if (error) throw error;
  return data as unknown as CustomerStdBoard;
}

/** Apply one rule fix now (needs customers.approve_mappings). */
export async function applyCustomerStdRuleFix(field: string, inputKey: string): Promise<{ rule_id: string }> {
  const { data, error } = await db().rpc("customer_std_rules_apply_one", { p_field: field, p_input_key: inputKey });
  if (error) throw error;
  return data as unknown as { rule_id: string };
}

/** Edit: a person says what the spelling means instead of the AI's suggestion. */
export async function editCustomerStdAi(ruleId: string, decision: CustomerStdDecision): Promise<{ rule_id: string; status: "approved" | "draft" }> {
  const { data, error } = await db().rpc("customer_std_ai_edit", { p_rule_id: ruleId, p_decision: JSON.parse(JSON.stringify(decision)) as Json });
  if (error) throw error;
  return data as unknown as { rule_id: string; status: "approved" | "draft" };
}

/** Every suggestion the list shows (up to 5,000), for "Approve all" (migration 0467). */
export async function loadCustomerStdAiSuggestionIds(field: string | null, band: "all" | "sure" | "check" = "all", search = ""): Promise<string[]> {
  const { data, error } = await db().rpc("customer_std_ai_suggestion_ids", { p_field: field, p_band: band, p_q: search.trim() || null });
  if (error) throw error;
  return (data ?? []) as unknown as string[];
}

// ---------------------------------------------------------------------------
// Verified customer data (migration 0527)
// ---------------------------------------------------------------------------

/** Verify a customer from inside a form: a CRM V2 customer (migration 0560; the main database only when linked). */
export async function verifyCustomerInForm(clientId: string, phone: string | null, outcome: CustomerVerifyOutcome, fields: readonly string[], note: string | null, formTemplateId: string | null, store?: CrmStore): Promise<CustomerVerification> {
  const { data, error } = await db().rpc(crmRpc("crm_form_verify", store), { p_client_id: clientId, p_phone: phone, p_outcome: outcome, p_fields: [...fields], p_note: note, p_form_template_id: formTemplateId });
  if (error) throw error;
  // Same shape as customer_verify (customer.client_verification_json).
  return data as unknown as CustomerVerification;
}

/** Record what a check of one customer's number found. Returns the customer's verification as it now stands. */
export async function verifyCustomer(clientId: string, phone: string | null, outcome: CustomerVerifyOutcome, fields: readonly string[], note: string | null, formTemplateId: string | null = null): Promise<CustomerVerification> {
  const { data, error } = await db().rpc("customer_verify", { p_client_id: clientId, p_phone: phone, p_outcome: outcome, p_fields: [...fields], p_note: note, p_form_template_id: formTemplateId });
  if (error) throw error;
  // Shape fixed by migration 0527 (customer.client_verification_json).
  return data as unknown as CustomerVerification;
}

export async function withdrawCustomerVerification(id: string, reason: string | null): Promise<CustomerVerification> {
  const { data, error } = await db().rpc("customer_verify_withdraw", { p_verification_id: id, p_reason: reason });
  if (error) throw error;
  // Shape fixed by migration 0527.
  return data as unknown as CustomerVerification;
}

export async function loadTrustedSources(): Promise<TrustedSourcesPage> {
  const { data, error } = await retryInterruptedRead(() => db().rpc("customer_trusted_sources", {}));
  if (error) throw error;
  // Shape fixed by migration 0527.
  return data as unknown as TrustedSourcesPage;
}

/** Ask for (or read) the impact of trusting a sheet; the background counts it. */
export async function previewTrustedSource(source: string): Promise<TrustedSourcePreview> {
  const { data, error } = await db().rpc("customer_trusted_source_preview", { p_source: source });
  if (error) throw error;
  // Shape fixed by migration 0527.
  return data as unknown as TrustedSourcePreview;
}

export async function setTrustedSource(source: string, fields: readonly string[], scope: TrustedSourceScope, note: string | null): Promise<TrustedSourcesPage> {
  const { data, error } = await db().rpc("customer_trusted_source_set", { p_source: source, p_fields: [...fields], p_scope: scope, p_note: note });
  if (error) throw error;
  // Shape fixed by migration 0527.
  return data as unknown as TrustedSourcesPage;
}

export async function removeTrustedSource(source: string, note: string | null): Promise<TrustedSourcesPage> {
  const { data, error } = await db().rpc("customer_trusted_source_remove", { p_source: source, p_note: note });
  if (error) throw error;
  // Shape fixed by migration 0527.
  return data as unknown as TrustedSourcesPage;
}

export async function loadVerificationOverview(filters: VerificationOverviewFilters): Promise<VerificationOverview> {
  const { data, error } = await retryInterruptedRead(() => db().rpc("customer_verification_overview", { p_filters: verificationOverviewPayload(filters) }));
  if (error) throw error;
  // Shape fixed by migration 0527.
  return data as unknown as VerificationOverview;
}

/** The customers holding a number typed in a form, for the "Verify this customer" box (migration 0529). */
export async function lookupCustomerForVerify(phone: string, store?: CrmStore): Promise<CustomerVerifyCandidate[]> {
  // Inside a form this is a CRM V2 customer (migration 0560); the main database only when linked. A call's form
  // reads the call's CRM (0624), never the other one.
  const { data, error } = await db().rpc(crmRpc("crm_form_verify_lookup", store), { p_phone: phone });
  if (error) throw error;
  // Shape fixed by migration 0529: a JSON array.
  return (Array.isArray(data) ? data : []) as unknown as CustomerVerifyCandidate[];
}

/** Verified status per customer code, for lists outside the Client database (at most 200 codes; unchecked customers are left out). */
export async function loadCustomerVerifyStatuses(codes: readonly string[]): Promise<Readonly<Record<string, CustomerVerifyStatus>>> {
  const unique = [...new Set(codes.filter(Boolean))].slice(0, 200);
  if (!unique.length) return {};
  const { data, error } = await retryInterruptedRead(() => db().rpc("customer_verify_statuses", { p_codes: unique }));
  if (error) throw error;
  // Shape fixed by migration 0529: code -> status.
  return (data ?? {}) as unknown as Readonly<Record<string, CustomerVerifyStatus>>;
}

// ---------------------------------------------------------------------------
// Review duplicates by rule (migration 0537): decisions only, never merges or separations
// ---------------------------------------------------------------------------
export type CustomerRuleAction = "approve" | "reject" | "accept_ai" | "same" | "different" | "not_a_person" | "family";

export async function loadCustomerRuleReview(): Promise<CustomerRuleReviewOverview> {
  const { data, error } = await retryInterruptedRead(() => db().rpc("customer_rule_review_overview", {}));
  if (error) throw error;
  // Shape fixed by migration 0537.
  return data as unknown as CustomerRuleReviewOverview;
}

export async function loadCustomerRuleItems(rule: CustomerReviewRule, view: "open" | "rejected", offset: number, limit: number): Promise<CustomerRuleReviewPage> {
  const { data, error } = await retryInterruptedRead(() => db().rpc("customer_rule_review_items", { p_rule: rule, p_view: view, p_offset: offset, p_limit: limit }));
  if (error) throw error;
  // Shape fixed by migration 0537.
  return data as unknown as CustomerRuleReviewPage;
}

/** Decide ticked cases (at most 1,000). Returns how many were decided and the batch, for Undo. */
export async function decideCustomerRuleItems(ids: readonly string[], action: CustomerRuleAction, batch: string | null = null,
  family: CustomerFamilyDetails | null = null): Promise<{ done: number; batch: string }> {
  // Migration 0571: a "family" decision carries the relation and whether the person is sure.
  const { data, error } = await db().rpc("customer_rule_review_decide", {
    p_ids: [...ids], p_action: action, p_batch: batch, p_family: action === "family" && family ? { relation: family.relation, sure: family.sure } : null,
  });
  if (error) throw error;
  // Shape fixed by migration 0537.
  return data as unknown as { done: number; batch: string };
}

/** Approve or reject every open suggestion of a rule, 2,000 at a time; onProgress after each step. */
export async function decideCustomerRule(rule: CustomerReviewRule, action: "approve" | "reject", onProgress?: (done: number, remaining: number) => void): Promise<{ done: number; batch: string | null }> {
  let batch: string | null = null;
  let done = 0;
  for (;;) {
    const { data, error } = await db().rpc("customer_rule_review_decide_rule", { p_rule: rule, p_action: action, p_batch: batch });
    if (error) throw error;
    // Shape fixed by migration 0537.
    const step = data as unknown as { done: number; remaining: number; batch: string | null };
    batch = step.batch ?? batch;
    done += step.done;
    onProgress?.(done, step.remaining);
    if (step.done === 0 || step.remaining === 0) return { done, batch };
  }
}

/** Undo a batch: every case in it opens again. */
export async function undoCustomerRuleBatch(batch: string): Promise<number> {
  let undone = 0;
  for (;;) {
    const { data, error } = await db().rpc("customer_rule_review_undo", { p_batch: batch });
    if (error) throw error;
    // Shape fixed by migration 0537.
    const step = data as unknown as { undone: number; remaining: number };
    undone += step.undone;
    if (step.remaining === 0 || step.undone === 0) return undone;
  }
}

/**
 * Ask the AI about ticked cases (migration 0538), 40 at a time through the
 * customer-dup-ai Edge Function, run as the signed-in person. It only stores
 * suggestions; nothing is decided. Stops at the daily limit.
 */
export async function askCustomerDupAi(ids: readonly string[], onProgress?: (done: number) => void): Promise<{ suggested: number; asked: number; leftToday: number | null; stopped: string | null }> {
  let suggested = 0; let asked = 0; let leftToday: number | null = null;
  for (let i = 0; i < ids.length; i += DUP_AI_BATCH) {
    const { data, error } = await db().functions.invoke("customer-dup-ai", { body: { ids: ids.slice(i, i + DUP_AI_BATCH) } });
    if (error) {
      // The Edge Function answers with { error, code }; a stop after some batches keeps what was suggested.
      const context = (error as { context?: unknown }).context;
      let message = "AI suggestions are unavailable right now.";
      if (context instanceof Response) {
        try { message = ((await context.json()) as { error?: string }).error ?? message; } catch { /* keep the plain message */ }
      }
      if (asked > 0) return { suggested, asked, leftToday, stopped: message };
      throw new Error(message);
    }
    // Shape fixed by the customer-dup-ai function.
    const step = data as { suggested?: number; cases?: number; left_today?: number };
    suggested += step.suggested ?? 0; asked += step.cases ?? 0; leftToday = step.left_today ?? leftToday;
    onProgress?.(asked);
    if ((step.cases ?? 0) === 0) break;
  }
  return { suggested, asked, leftToday, stopped: null };
}

export async function loadCustomerRuleMergeItems(view: "ready" | "merged", offset: number, limit: number): Promise<CustomerRuleMergePage> {
  const { data, error } = await retryInterruptedRead(() => db().rpc("customer_rule_merge_items", { p_view: view, p_offset: offset, p_limit: limit }));
  if (error) throw error;
  // Shape fixed by migration 0538.
  return data as unknown as CustomerRuleMergePage;
}

/** A call the database stopped at its time limit (it was undone whole, so it can be sent again). */
function isTimeout(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && (error as { code?: unknown }).code === "57014";
}

/**
 * Sends pairs a few per call, so each call ends well inside the database's time limit (a merge moves every
 * number, name, answer, sheet row and visit). A call that still runs out of time is sent again one pair at a
 * time: a call is one transaction, so nothing of it was kept.
 */
async function inSmallCalls(ids: readonly string[], size: number, send: (ids: readonly string[]) => Promise<number>, onProgress?: (processed: number) => void): Promise<number> {
  let total = 0;
  let processed = 0;
  for (let i = 0; i < ids.length; i += size) {
    const chunk = ids.slice(i, i + size);
    try {
      total += await send(chunk);
    } catch (error) {
      if (!isTimeout(error) || chunk.length === 1) throw error;
      for (const id of chunk) total += await send([id]);
    }
    processed += chunk.length;
    onProgress?.(processed);
  }
  return total;
}

/** Merge pairs confirmed as the same person (at most 50 a call on the server; 5 are sent at once). Each merge can be undone. */
export async function mergeCustomerRulePairs(ids: readonly string[], onProgress?: (processed: number) => void): Promise<number> {
  return inSmallCalls(ids, 5, async (chunk) => {
    const { data, error } = await db().rpc("customer_rule_merge", { p_ids: [...chunk] });
    if (error) throw error;
    // Shape fixed by migration 0538.
    return (data as unknown as { merged: number }).merged;
  }, onProgress);
}

/** Undo merges (at most 20 a call on the server; 5 are sent at once). */
export async function unmergeCustomerRulePairs(ids: readonly string[]): Promise<number> {
  return inSmallCalls(ids, 5, async (chunk) => {
    const { data, error } = await db().rpc("customer_rule_unmerge", { p_ids: [...chunk] });
    if (error) throw error;
    // Shape fixed by migration 0538.
    return (data as unknown as { undone: number }).undone;
  });
}

/* ---------------------------------------------------------------------------
 * Customer search (migrations 0541-0543): "Search all data".
 * ------------------------------------------------------------------------- */
/** As you type: words that start with the text, similar spellings and cleaned values (from two letters). */
export async function loadCustomerDataSuggest(text: string): Promise<CustomerDataSuggest> {
  const { data, error } = await retryInterruptedRead(() => db().rpc("customer_search_data_suggest", { p_text: text }));
  if (error) throw error;
  // Shape fixed by migration 0543.
  return data as unknown as CustomerDataSuggest;
}

/** Every spelling one "like" term reaches, with its customers. */
export async function loadCustomerDataWords(text: string): Promise<CustomerDataWord[]> {
  const { data, error } = await retryInterruptedRead(() => db().rpc("customer_search_data_words", { p_text: text }));
  if (error) throw error;
  // Shape fixed by migration 0543.
  return (data ?? []) as unknown as CustomerDataWord[];
}

/** The company's "Not the same" words of a typed word (0638). */
export async function loadCustomerRejectedWords(text: string): Promise<CustomerRejectedWords> {
  const { data, error } = await retryInterruptedRead(() => db().rpc("customer_search_rejected_words", { p_text: text }));
  if (error) throw error;
  // Shape fixed by migration 0638.
  return data as unknown as CustomerRejectedWords;
}

/** "Not the same" for the whole company, or take it back (audited; needs "Manage reference values"). */
export async function rejectCustomerSearchWord(typed: string, word: string, undo = false): Promise<void> {
  const { error } = await db().rpc("customer_search_reject_word", { p_typed: typed, p_word: word, p_undo: undo });
  if (error) throw error;
}

/** Exact counts for the chosen terms: customers, per kind of fact and per level. */
export async function loadCustomerDataCounts(terms: readonly CustomerDataTerm[], franchise = "", includeDataProblems = false, within: CustomerListFilters | null = null): Promise<CustomerDataCounts> {
  const { data, error } = await retryInterruptedRead(() => db().rpc("customer_search_data_counts", {
    p_terms: terms.map(customerDataTermPayload), p_franchise: franchise || null, p_include_data_problems: includeDataProblems,
    // Inside a saved filter, or among everyone (0653).
    ...(within ? { p_request: customerListFilterPayload(within) as unknown as Json } : {}),
  }));
  if (error) throw error;
  // Shape fixed by migration 0543.
  return data as unknown as CustomerDataCounts;
}

/* ---------------------------------------------------------------------------
 * Saved filters (migration 0653).
 * ------------------------------------------------------------------------- */
export async function loadCustomerSavedFilters(): Promise<CustomerSavedFilters> {
  const { data, error } = await retryInterruptedRead(() => db().rpc("customer_saved_filters", {}));
  if (error) throw error;
  // Shapes below are fixed by migration 0653.
  return data as unknown as CustomerSavedFilters;
}
/** Today's counts of up to five; null for one that does not work any more. */
export async function loadCustomerSavedCounts(ids: readonly string[], franchise = ""): Promise<Record<string, number | null>> {
  const { data, error } = await retryInterruptedRead(() => db().rpc("customer_saved_filter_counts", { p_ids: [...ids].slice(0, 5), p_franchise: franchise || null }));
  if (error) throw error;
  return data as unknown as Record<string, number | null>;
}
/** What saving this request would do; with an id, what changing that filter would. */
export async function previewCustomerSavedFilter(request: Readonly<Record<string, unknown>>, id: string | null = null): Promise<CustomerSavedPreview> {
  const { data, error } = await db().rpc("customer_saved_filter_preview", { p_request: request as unknown as Json, p_id: id });
  if (error) throw error;
  return data as unknown as CustomerSavedPreview;
}
export type CustomerSavedInput = Readonly<{ id?: string; version?: number; name?: string; request?: Readonly<Record<string, unknown>>; shared?: boolean; keep_out?: boolean; keep_buyers?: boolean; /** Clients counted just now: a small filter takes effect at once. */ expect?: number }>;
export async function saveCustomerSavedFilter(input: CustomerSavedInput): Promise<CustomerSavedFilter> {
  const { data, error } = await db().rpc("customer_saved_filter_save", { p_filter: input as unknown as Json });
  if (error) throw error;
  return data as unknown as CustomerSavedFilter;
}
/** Deletes it, or puts back the version given. */
export async function revertCustomerSavedFilter(id: string, version: number, to: number | null = null): Promise<CustomerSavedFilter> {
  const { data, error } = await db().rpc("customer_saved_filter_revert", { p_id: id, p_version: version, p_to: to });
  if (error) throw error;
  return data as unknown as CustomerSavedFilter;
}
export async function loadCustomerSavedPage(id: string): Promise<CustomerSavedPage> {
  const { data, error } = await retryInterruptedRead(() => db().rpc("customer_saved_filter_page", { p_id: id }));
  if (error) throw error;
  return data as unknown as CustomerSavedPage;
}
export async function acceptCustomerSavedPlaces(id: string): Promise<void> {
  const { error } = await db().rpc("customer_saved_filter_accept", { p_id: id });
  if (error) throw error;
}
/** "Add to" (true), "Remove from" (false), or take that back (null), for single clients. */
export async function chooseCustomerSavedFilter(id: string, codes: readonly string[], added: boolean | null): Promise<number> {
  const { data, error } = await db().rpc("customer_saved_filter_choose", { p_id: id, p_codes: [...codes], p_added: added });
  if (error) throw error;
  return (data as unknown as { changed: number }).changed;
}
/** Matches of this search that saved filters keep out of All clients. */
export async function loadCustomerKeptOutMatches(filters: CustomerListFilters): Promise<CustomerKeptOutMatch[]> {
  const { data, error } = await retryInterruptedRead(() => db().rpc("customer_kept_out_matches", { p_request: customerListFilterPayload(filters) as unknown as Json }));
  if (error) throw error;
  return data as unknown as CustomerKeptOutMatch[];
}
/** The saved filters that keep these clients out, by client ID; null stands for a name this person may not see. */
export async function loadCustomerKeptOutTags(codes: readonly string[]): Promise<Record<string, (string | null)[]>> {
  const { data, error } = await db().rpc("customer_kept_out_tags", { p_codes: [...codes].slice(0, 200) });
  if (error) throw error;
  return data as unknown as Record<string, (string | null)[]>;
}

/** "Found in" (0652): every place the search matched among the clients of the list, with who is only there. */
export async function loadCustomerFoundPlaces(filters: CustomerListFilters): Promise<CustomerFoundPlaces> {
  const { data, error } = await retryInterruptedRead(() => db().rpc("customer_search_places", { p_request: customerListFilterPayload(filters) as unknown as Json }));
  if (error) throw error;
  // Shape fixed by migration 0652.
  return data as unknown as CustomerFoundPlaces;
}

/** One place opened: a few examples and, for one sheet, the different texts when they are few. */
export async function loadCustomerFoundPlace(filters: CustomerListFilters, term: number, place: string, source: string | null = null): Promise<CustomerFoundPlace> {
  const { data, error } = await retryInterruptedRead(() => db().rpc("customer_search_place", { p_request: customerListFilterPayload(filters) as unknown as Json, p_term: term, p_place: place, p_source: source }));
  if (error) throw error;
  // Shape fixed by migration 0652.
  return data as unknown as CustomerFoundPlace;
}

/** Why each shown customer matched the chosen terms (up to 100 codes). */
export async function loadCustomerDataWhy(terms: readonly CustomerDataTerm[], codes: readonly string[], scope: CustomerSearchScope | "" = ""): Promise<CustomerSearchWhy> {
  if (!codes.length || !terms.length) return {};
  const { data, error } = await retryInterruptedRead(() => db().rpc("customer_search_data_why", {
    p_terms: terms.map(customerDataTermPayload), p_codes: [...codes].slice(0, 100), p_scopes: scope ? [scope] : null,
  }));
  if (error) throw error;
  // Shape fixed by migration 0543.
  return (data ?? {}) as unknown as CustomerSearchWhy;
}

/* ---------------------------------------------------------------------------
 * Editing a customer (migration 0545).
 * ------------------------------------------------------------------------- */
export async function loadCustomerEditForm(clientCode: string): Promise<CustomerEditForm> {
  const { data, error } = await db().rpc("customer_edit_form", { p_client_code: clientCode });
  if (error) throw error;
  // Shape fixed by migration 0545.
  return data as unknown as CustomerEditForm;
}

export async function loadCustomerEditValues(field: string, query = ""): Promise<CustomerEditValue[]> {
  const { data, error } = await retryInterruptedRead(() => db().rpc("customer_edit_values", { p_field: field, p_q: query || null }));
  if (error) throw error;
  // Shape fixed by migration 0545.
  return (data ?? []) as unknown as CustomerEditValue[];
}

/** Saves every change in one transaction; refused when someone else saved since `version`. */
export async function saveCustomerEdits(clientCode: string, version: number, changes: readonly CustomerEditChange[], reason: string): Promise<{ version: number; saved: number }> {
  const { data, error } = await db().rpc("customer_save_edits", {
    p_client_code: clientCode, p_version: version, p_changes: changes as unknown as Json, p_reason: reason.trim() || null,
  });
  if (error) throw error;
  // Shape fixed by migration 0545.
  return data as unknown as { version: number; saved: number };
}

/** Everything one save changed is again as that save found it (migration 0649). */
export async function undoCustomerSave(clientCode: string, saved: number, version: number): Promise<{ version: number }> {
  const { data, error } = await db().rpc("customer_undo_save", { p_client_code: clientCode, p_saved: saved, p_version: version });
  if (error) throw error;
  // Shape fixed by migration 0649.
  return data as unknown as { version: number };
}

/** What a place, or the place of a PIN code, lies in; null when it is not known (migration 0649). */
export async function loadCustomerPlaceLevels(code: string | null, pincode: string | null = null): Promise<CustomerPlaceLevels | null> {
  const { data, error } = await retryInterruptedRead(() => db().rpc("customer_place_levels", { p_code: code, p_pincode: pincode }));
  if (error) throw error;
  // Shape fixed by migration 0649.
  return data as unknown as CustomerPlaceLevels | null;
}

/** "Use the sheet value again": ends one field or classification correction. */
export async function revertCustomerEdit(correctionId: string, version: number): Promise<{ version: number }> {
  const { data, error } = await db().rpc("customer_revert_edit", { p_correction_id: correctionId, p_version: version });
  if (error) throw error;
  // Shape fixed by migration 0545.
  return data as unknown as { version: number };
}

export async function loadCustomerEditHistory(clientCode: string): Promise<CustomerEditHistory> {
  const { data, error } = await retryInterruptedRead(() => db().rpc("customer_edit_history", { p_client_code: clientCode }));
  if (error) throw error;
  // Shape fixed by migration 0545.
  return data as unknown as CustomerEditHistory;
}

// Migration 0546: merge two customers from a customer's page.
export async function loadCustomerMergeCandidates(clientCode: string, q: string): Promise<CustomerMergeCandidate[]> {
  const { data, error } = await db().rpc("customer_merge_candidates", { p_client_code: clientCode, p_q: q });
  if (error) throw error;
  // Shape fixed by migration 0546.
  return (data ?? []) as unknown as CustomerMergeCandidate[];
}

export async function loadCustomerMergeCompare(codeA: string, codeB: string): Promise<CustomerMergeCompare> {
  const { data, error } = await retryInterruptedRead(() => db().rpc("customer_merge_compare", { p_code_a: codeA, p_code_b: codeB }));
  if (error) throw error;
  // Shape fixed by migration 0546.
  return data as unknown as CustomerMergeCompare;
}

export async function mergeCustomers(keepCode: string, removeCode: string, take: readonly string[], reason: string | null): Promise<CustomerMergeResult> {
  const { data, error } = await db().rpc("customer_merge", { p_keep_code: keepCode, p_remove_code: removeCode, p_take: [...take], p_reason: reason });
  if (error) throw error;
  // Shape fixed by migration 0546.
  return data as unknown as CustomerMergeResult;
}

export async function loadCustomerMerges(clientCode: string): Promise<CustomerMergeEntry[]> {
  const { data, error } = await retryInterruptedRead(() => db().rpc("customer_merges", { p_client_code: clientCode }));
  if (error) throw error;
  // Shape fixed by migration 0546.
  return (data ?? []) as unknown as CustomerMergeEntry[];
}

export async function undoCustomerMerge(change: string): Promise<CustomerMergeUndoResult> {
  const { data, error } = await db().rpc("customer_merge_undo", { p_change: change });
  if (error) throw error;
  // Shape fixed by migration 0546.
  return data as unknown as CustomerMergeUndoResult;
}

// Migration 0547: family and referrals with evidence.
export async function loadCustomerRelationships(clientCode: string): Promise<CustomerRelationships> {
  const { data, error } = await retryInterruptedRead(() => db().rpc("customer_relationships", { p_client_code: clientCode }));
  if (error) throw error;
  // Shape fixed by migration 0547.
  return data as unknown as CustomerRelationships;
}

/** Family decided in Review duplicates, stored on the customer (migration 0571). */
export async function loadCustomerFamilyLinks(clientCode: string): Promise<CustomerFamilyLinks> {
  const { data, error } = await retryInterruptedRead(() => db().rpc("customer_family_links", { p_client_code: clientCode }));
  if (error) throw error;
  // Shape fixed by migration 0571.
  return data as unknown as CustomerFamilyLinks;
}

/** Set a family link's relation once known (or mark it a guess), or take the link back. */
export async function updateCustomerFamilyLink(linkId: string, details: CustomerFamilyDetails | null): Promise<void> {
  const { error } = await db().rpc("customer_family_link_update", details
    ? { p_link: linkId, p_relation: details.relation, p_sure: details.sure, p_remove: false }
    : { p_link: linkId, p_relation: "unknown", p_remove: true });
  if (error) throw error;
}

export async function changeCustomerFamily(clientCode: string, action: "add" | "remove" | "confirm", otherCode: string, reason: string | null): Promise<{ change: string }> {
  const { data, error } = await db().rpc("customer_family_change", { p_client_code: clientCode, p_action: action, p_other_code: otherCode, p_reason: reason });
  if (error) throw error;
  // Shape fixed by migration 0547.
  return data as unknown as { change: string };
}

export async function setCustomerReferrer(clientCode: string, referrerCode: string | null, reason: string | null): Promise<{ change: string }> {
  const { data, error } = await db().rpc("customer_referrer_set", { p_client_code: clientCode, p_referrer_code: referrerCode, p_reason: reason });
  if (error) throw error;
  // Shape fixed by migration 0547.
  return data as unknown as { change: string };
}

export async function undoCustomerRelationshipEdit(editId: string): Promise<CustomerMergeUndoResult> {
  const { data, error } = await db().rpc("customer_relationship_undo", { p_edit: editId });
  if (error) throw error;
  // Shape fixed by migration 0547.
  return data as unknown as CustomerMergeUndoResult;
}

// Migration 0548: each person's view of the customer page, and the sources of a customer.
export async function loadCustomerViewPrefs(): Promise<CustomerViewPrefs> {
  const { data, error } = await retryInterruptedRead(() => db().rpc("customer_view_prefs"));
  if (error) throw error;
  // Shape fixed by migration 0548.
  return (data ?? {}) as unknown as CustomerViewPrefs;
}

/** "My sets" (migration 0645): replaces the whole list and returns it as saved. */
export async function saveCustomerColumnSets(sets: readonly CustomerColumnSet[]): Promise<CustomerColumnSet[]> {
  const { data, error } = await db().rpc("customer_column_sets_save", { p_sets: sets as unknown as Json });
  if (error) throw error;
  return data as unknown as CustomerColumnSet[];
}

/** How many clients of the list have something in each field (migration 0645). */
export async function loadCustomerFieldCounts(filters: CustomerListFilters): Promise<CustomerFieldCounts> {
  const { data, error } = await retryInterruptedRead(() => db().rpc("customer_field_counts", { p_request: customerListFilterPayload(filters) as unknown as Json }));
  if (error) throw error;
  return data as unknown as CustomerFieldCounts;
}

/** Every standard source and every sheet with its clients (migration 0681), over the same clients as the list's other filters. */
export async function loadCustomerSourceChoices(franchise: string, everyone = false): Promise<CustomerSourceChoices> {
  const { data, error } = await retryInterruptedRead(() => db().rpc("customer_source_choices", { p_franchise: franchise || null, p_everyone: everyone }));
  if (error) throw error;
  return data as unknown as CustomerSourceChoices;
}

export async function saveCustomerViewPrefs(prefs: CustomerViewPrefs): Promise<CustomerViewPrefs> {
  const { data, error } = await db().rpc("customer_view_prefs_save", { p_prefs: prefs as unknown as Json });
  if (error) throw error;
  // Shape fixed by migration 0548.
  return data as unknown as CustomerViewPrefs;
}

export async function loadCustomerSourcesSummary(clientCode: string): Promise<CustomerSourceSummary[]> {
  const { data, error } = await retryInterruptedRead(() => db().rpc("customer_sources_summary", { p_client_code: clientCode }));
  if (error) throw error;
  // Shape fixed by migration 0548.
  return (data ?? []) as unknown as CustomerSourceSummary[];
}

/* ---------------------------------------------------------------------------
 * Deleting clients and putting them back (migration 0661).
 * ------------------------------------------------------------------------- */
export type CustomerDeletePreview = Readonly<{ clients: number; too_many: boolean; limit: number; buyers: number; visited: number; follow_ups: number; names: readonly string[] }>;
export type CustomerDeletion = Readonly<{ id: string; at: string; by: string | null; reason: string | null; clients: number; still_deleted: number; people: readonly Readonly<{ code: string; name: string | null }>[] }>;

/** The ticked clients, or every match of the list but the unticked ones, as the server reads them. */
export function customerDeleteRequest(filters: CustomerListFilters | null, codes: readonly string[]): Json {
  if (!filters) return { franchise: "all", include_data_problems: true, show_kept_out: true, codes: [...codes] };
  const { sort: _sort, columns: _columns, ...request } = customerListFilterPayload(filters) as Record<string, Json>;
  return { ...request, ...(codes.length ? { except_codes: [...codes] } : {}) };
}
export async function previewCustomerDelete(request: Json): Promise<CustomerDeletePreview> {
  const { data, error } = await db().rpc("customer_delete_preview", { p_request: request });
  if (error) throw error;
  return data as unknown as CustomerDeletePreview;
}
/** `expect` is the number the person agreed to; when the list has changed since, nothing is deleted. */
export async function deleteCustomers(request: Json, expect: number, keepBuyers: boolean, reason: string): Promise<{ id: string; deleted: number }> {
  const { data, error } = await db().rpc("customer_delete_clients", { p_request: request, p_expect: expect, p_keep_buyers: keepBuyers, p_reason: reason.trim() || null });
  if (error) throw error;
  return data as unknown as { id: string; deleted: number };
}
export async function restoreCustomers(deletion: string | null, codes: readonly string[] | null = null): Promise<number> {
  const { data, error } = await db().rpc("customer_restore_clients", { p_deletion: deletion, p_codes: codes ? [...codes] : null });
  if (error) throw error;
  return (data as unknown as { restored: number }).restored;
}
export async function loadCustomerDeletions(): Promise<readonly CustomerDeletion[]> {
  const { data, error } = await retryInterruptedRead(() => db().rpc("customer_deletions", {}));
  if (error) throw error;
  return data as unknown as readonly CustomerDeletion[];
}
