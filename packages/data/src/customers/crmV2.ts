/**
 * CRM V2 reads (migration 0532). Owner decision 2026-12-10: CRM V2 is new
 * screens over the one customer master, so these read the same customer data
 * as the Client database, as the signed-in person, and need `crm.view` and
 * `crm.version_two`. Nothing here writes; walk-ins use the existing walk-in
 * register (crmWorkspace.ts).
 */
import { getSupabase as db } from "@jewelos/api-client/client";
import { retryInterruptedRead } from "@jewelos/api-client/readRetry";
import type { Json } from "@jewelos/api-client";
import type { CustomerTimelineEntry, CustomerTimelineFilter } from "./api";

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

export type CrmV2TimelineEntry = CustomerTimelineEntry & Readonly<{ process_name?: string | null; fms_stage?: string | null }>;

export type CrmV2TimelinePage = Readonly<{
  timezone: string;
  total: number;
  counts: Readonly<Record<CustomerTimelineFilter, number>>;
  entries: readonly CrmV2TimelineEntry[];
}>;

export const CRM_V2_TIMELINE_PAGE_SIZE = 40;

export async function findCrmV2ByPhone(phone: string): Promise<CrmV2PhoneSearch> {
  const { data, error } = await db().rpc("crm_v2_find_by_phone", { p_phone: phone });
  if (error) throw error;
  // Shape fixed by migration 0532.
  return data as unknown as CrmV2PhoneSearch;
}

export async function loadCrmV2Client360(clientCode: string): Promise<CrmV2Client360 | CrmV2Merged> {
  const { data, error } = await retryInterruptedRead(() => db().rpc("crm_v2_client_360", { p_client_code: clientCode }));
  if (error) throw error;
  // Shape fixed by migration 0532.
  return data as unknown as CrmV2Client360 | CrmV2Merged;
}

export function isCrmV2Merged(value: CrmV2Client360 | CrmV2Merged): value is CrmV2Merged {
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
  const { data, error } = await retryInterruptedRead(() => db().rpc("crm_v2_timeline", {
    p_client_code: clientCode, p_filters: crmV2TimelineFilterPayload(filters) as Json, p_offset: offset, p_limit: CRM_V2_TIMELINE_PAGE_SIZE,
  }));
  if (error) throw error;
  // Shape fixed by migration 0532.
  return data as unknown as CrmV2TimelinePage;
}
