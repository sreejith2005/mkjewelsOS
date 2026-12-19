/**
 * JewelOS Calling (migration 0588): calls, the after-call sheet, calling lists and the call dashboard, as the
 * signed-in person. A call belongs to the CRM of its client (crmStore.ts chooses); lists and the dashboard to the CRM
 * on screen. Recordings are uploaded by the phone to a signed upload URL made here, and played from a signed URL.
 */
import { getSupabase as db } from "@jewelos/api-client/client";
import { retryInterruptedRead } from "@jewelos/api-client/readRetry";
import type { Json } from "@jewelos/api-client";
import {
  callFilterPayload, callSheetPayload, type CallDashboard, type CallerId, type CallFilters, type CallListAddResult, type CallLists,
  type CallListItem, type CallLogPage, type CallOptions, type CallQueue, type CallRecord, type CallReportEntry, type CallReportResult,
  type CallSaveResult, type CallSheet, type CallStart, type CrmStore, type InteractionCall, type CallListPurpose,
} from "@jewelos/core";
import { clientRpc, crmRpc } from "./crmStore";

export const CALL_RECORDINGS_BUCKET = "call-recordings";

// Shapes fixed by migration 0588.
const as = <T>(value: unknown): T => value as T;

export async function startCall(clientCode: string, options: Readonly<{ phone?: string | null; listItemId?: string | null }> = {}): Promise<CallStart> {
  const { data, error } = await db().rpc(clientRpc("crm_v2_call_start", clientCode), {
    p_client_code: clientCode, p_phone: options.phone ?? null, p_list_item_id: options.listItemId ?? null,
  });
  if (error) throw error;
  return as<CallStart>(data);
}

/** The phone's ended calls, for one CRM. */
export async function reportCalls(entries: readonly CallReportEntry[], store: CrmStore): Promise<readonly CallReportResult[]> {
  const { data, error } = await db().rpc(crmRpc("crm_v2_call_report", store), { p_entries: entries as unknown as Json });
  if (error) throw error;
  return as<{ results: CallReportResult[] }>(data).results;
}

export async function finishCallRecording(callId: string, ok: boolean, store: CrmStore): Promise<string> {
  const { data, error } = await db().rpc(crmRpc("crm_v2_call_recording_done", store), { p_call_id: callId, p_ok: ok });
  if (error) throw error;
  return as<{ recording_status: string }>(data).recording_status;
}

/** A one-time address the phone sends the recording to (the bucket's policy checks the call is the person's). */
export async function callRecordingUploadUrl(path: string): Promise<string> {
  const { data, error } = await db().storage.from(CALL_RECORDINGS_BUCKET).createSignedUploadUrl(path);
  if (error) throw error;
  return data.signedUrl;
}

export async function callRecordingPlayUrl(path: string): Promise<string> {
  const { data, error } = await db().storage.from(CALL_RECORDINGS_BUCKET).createSignedUrl(path, 600);
  if (error) throw error;
  return data.signedUrl;
}

export async function saveCall(callId: string, sheet: CallSheet, store: CrmStore): Promise<CallSaveResult> {
  const { data, error } = await db().rpc(crmRpc("crm_v2_call_save", store), { p_call_id: callId, p_sheet: callSheetPayload(sheet) });
  if (error) throw error;
  return as<CallSaveResult>(data);
}

export async function loadCall(callId: string, store: CrmStore): Promise<CallRecord> {
  const { data, error } = await retryInterruptedRead(() => db().rpc(crmRpc("crm_v2_call_get", store), { p_call_id: callId }));
  if (error) throw error;
  return as<CallRecord>(data);
}

export async function loadInteractionCall(interactionId: string, clientCode: string): Promise<InteractionCall | null> {
  const { data, error } = await retryInterruptedRead(() => db().rpc(clientRpc("crm_v2_call_of_interaction", clientCode), { p_interaction_id: interactionId }));
  if (error) throw error;
  return as<InteractionCall | null>(data);
}

export async function lookUpCaller(phone: string, store: CrmStore): Promise<CallerId | null> {
  const { data, error } = await db().rpc(crmRpc("crm_v2_call_lookup", store), { p_phone: phone });
  if (error) throw error;
  return as<CallerId | null>(data);
}

export async function loadCallQueue(listId?: string | null): Promise<CallQueue> {
  const { data, error } = await retryInterruptedRead(() => db().rpc(crmRpc("crm_v2_call_queue"), { p_list_id: listId ?? null }));
  if (error) throw error;
  return as<CallQueue>(data);
}

export async function skipCallListItem(itemId: string, reason?: string | null): Promise<void> {
  const { error } = await db().rpc(crmRpc("crm_v2_call_skip"), { p_item_id: itemId, p_reason: reason ?? null });
  if (error) throw error;
}

export async function loadCallLists(status: "open" | "closed" | "all" = "open"): Promise<CallLists> {
  const { data, error } = await retryInterruptedRead(() => db().rpc(crmRpc("crm_v2_call_lists"), { p_filters: { status } }));
  if (error) throw error;
  return as<CallLists>(data);
}

export type CallListDraft = Readonly<{
  id?: string | null; version?: number | null; name: string; purpose: CallListPurpose;
  formTemplateId?: string | null; status?: "active" | "paused" | "closed"; notes?: string | null;
}>;

export async function saveCallList(draft: CallListDraft): Promise<{ id: string; code: string; version: number }> {
  const { data, error } = await db().rpc(crmRpc("crm_v2_call_list_save"), { p_list: {
    ...(draft.id ? { id: draft.id } : {}), ...(draft.version ? { version: draft.version } : {}),
    name: draft.name.trim(), purpose: draft.purpose, form_template_id: draft.formTemplateId ?? null,
    status: draft.status ?? "active", notes: draft.notes?.trim() || null,
  } });
  if (error) throw error;
  return as<{ id: string; code: string; version: number }>(data);
}

export async function addToCallList(listId: string, entries: readonly string[], assignees?: readonly string[] | null): Promise<CallListAddResult> {
  const { data, error } = await db().rpc(crmRpc("crm_v2_call_list_add"), {
    p_list_id: listId, p_entries: [...entries], p_assignees: assignees?.length ? [...assignees] : null,
  });
  if (error) throw error;
  return as<CallListAddResult>(data);
}

export async function loadCallListItems(listId: string, status: "all" | "pending" | "done" | "skipped", offset = 0, limit = 50): Promise<{ total: number; rows: CallListItem[] }> {
  const { data, error } = await retryInterruptedRead(() => db().rpc(crmRpc("crm_v2_call_list_items"), { p_list_id: listId, p_filters: { status }, p_offset: offset, p_limit: limit }));
  if (error) throw error;
  return as<{ total: number; rows: CallListItem[] }>(data);
}

export async function assignCallListItems(listId: string, itemIds: readonly string[], change: Readonly<{ assignee: string } | { remove: true }>): Promise<number> {
  const { data, error } = await db().rpc(crmRpc("crm_v2_call_list_assign"), {
    p_list_id: listId, p_item_ids: [...itemIds],
    p_assignee: "assignee" in change ? change.assignee : null, p_remove: "remove" in change,
  });
  if (error) throw error;
  return as<{ changed: number }>(data).changed;
}

export async function loadCallDashboard(filters: CallFilters): Promise<CallDashboard> {
  const { data, error } = await retryInterruptedRead(() => db().rpc(crmRpc("crm_v2_call_dashboard"), { p_filters: callFilterPayload(filters) }));
  if (error) throw error;
  return as<CallDashboard>(data);
}

export async function loadCallLog(filters: CallFilters, offset = 0, limit = 50): Promise<CallLogPage> {
  const { data, error } = await retryInterruptedRead(() => db().rpc(crmRpc("crm_v2_call_log"), { p_filters: callFilterPayload(filters), p_offset: offset, p_limit: limit }));
  if (error) throw error;
  return as<CallLogPage>(data);
}

export async function loadCallOptions(): Promise<CallOptions> {
  const { data, error } = await retryInterruptedRead(() => db().rpc(crmRpc("crm_v2_call_options"), {}));
  if (error) throw error;
  return as<CallOptions>(data);
}
