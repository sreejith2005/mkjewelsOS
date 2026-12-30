/**
 * JewelOS Calling (migration 0588): calls, the after-call sheet, calling lists and the call dashboard, as the
 * signed-in person. A call belongs to the CRM of its client (crmStore.ts chooses); lists and the dashboard to the CRM
 * on screen. Recordings are uploaded by the phone to a signed upload URL made here, and played from a signed URL.
 */
import { getSupabase as db } from "@jewelos/api-client/client";
import { retryInterruptedRead } from "@jewelos/api-client/readRetry";
import type { Json } from "@jewelos/api-client";
import {
  CALL_UPLOAD_CHUNK, rotateSpread, type CallAllocationFilters, type CallAllocations, type CallDialMode, type CallDialResult,
  type CallFollowUps, type CallFollowUpWhen, type CallHome, type CallTeam, type WhatsAppCallEntry, type CallInsights, type CallInsightsSetup, type CallPerformance, type CallUploadResult, type CallUploadRow,
  callFilterPayload, callSheetPayload, type CallDashboard, type CallerId, type CallFilters, type CallListAddResult, type CallLists,
  type CallListItem, type CallLogPage, type CallOptions, type CallQueue, type CallRecord, type CallReportEntry, type CallReportResult,
  type CallSaveResult, type CallSheet, type CallStart, type CrmStore, type InteractionCall, type CallListPurpose,
  parseOfficePhoneMissing, parsePhoneHistoryStatus, type OfficePhoneMissing, type PhoneHistoryStatus, parseCallAutofillMapping, type CallAutofillMapping,
  parseCallPhoneProblems, parseCallTeamPhones, type AddedCall, type CallPhoneProblem, type AddedCallsResult, type CallPhoneKind, type CallPhoneStep, type CallTeamPhone,
  type DiagnosedPhone, type MyCallPhone,
  parseCallLogRule, parseOfficeSims, type CallLogRule, type CallLogRuleSetup, type OfficeSimAnswer, type PhoneSim,
} from "@jewelos/core";
import { clientRpc, crmRpc } from "./crmStore";

export const CALL_RECORDINGS_BUCKET = "call-recordings";

// Shapes fixed by migration 0588.
const as = <T>(value: unknown): T => value as T;

export async function startCall(clientCode: string, options: Readonly<{ phone?: string | null; listItemId?: string | null; channel?: "phone" | "whatsapp" }> = {}): Promise<CallStart> {
  const { data, error } = await db().rpc(clientRpc("crm_v2_call_start", clientCode), {
    p_client_code: clientCode, p_phone: options.phone ?? null, p_list_item_id: options.listItemId ?? null, p_channel: options.channel ?? "phone",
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

/** The person's own phone-history state (0616): taken only with the permission and an office phone in Users. */
export async function loadPhoneHistoryStatus(): Promise<PhoneHistoryStatus> {
  const { data, error } = await retryInterruptedRead(() => db().rpc("calls_phone_history_status"));
  if (error) throw error;
  return parsePhoneHistoryStatus(data);
}

/** Tells the server which SIMs this phone has and, with `choices`, which of them the person says is official (migration 0665). */
export async function officeSims(sims: readonly PhoneSim[], choices?: Readonly<Record<string, string | null>>): Promise<OfficeSimAnswer> {
  const { data, error } = await db().rpc("calls_sims_v1", { p_sims: sims as unknown as Json, ...(choices ? { p_choices: choices as Json } : {}) });
  if (error) throw error;
  return parseOfficeSims(data);
}

/** Calls > Settings: whose calls are taken (people who manage permissions). Null for anybody else, and before migration 0665. */
export async function loadCallLogRule(): Promise<CallLogRuleSetup | null> {
  const { data, error } = await retryInterruptedRead(() => db().rpc("calls_log_rule_v1"));
  if (error) { if (error.code === "42501" || error.code === "PGRST202") return null; throw error; }
  return parseCallLogRule(data);
}
export async function saveCallLogRule(rule: CallLogRule): Promise<void> {
  const { error } = await db().rpc("calls_log_rule_save_v1", { p_rule: rule });
  if (error) throw error;
}
/** One official number's switch, or `askAgain`: its people choose their SIM anew. */
export async function saveCallLogNumber(phone: string, change: Readonly<{ on: boolean } | { askAgain: true }>): Promise<void> {
  const { error } = await db().rpc("calls_log_number_save_v1", { p_phone: phone, ...("on" in change ? { p_on: change.on } : { p_ask_again: true }) });
  if (error) throw error;
}

/** Who has no office phone in Users (people who manage permissions only). */
export async function loadOfficePhoneMissing(): Promise<ReadonlyMap<string, OfficePhoneMissing>> {
  const { data, error } = await retryInterruptedRead(() => db().rpc("calls_office_phone_missing"));
  if (error) throw error;
  return parseOfficePhoneMissing(data);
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

// ---------------------------------------------------------------------------------------------------------------------
// Migration 0590: bulk upload, WhatsApp messages, the calling report, recording reading.
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Uploads a calling list file in parts of 500 rows (the first part makes the list when it is new), so a large file
 * never meets the database's time limit. Turns for rows naming nobody run on across the parts.
 */
export async function uploadCallList(request: Readonly<{ list: Readonly<{ id: string } | { name: string; purpose: string }>; fileName: string;
  rows: readonly CallUploadRow[]; spread: readonly string[]; onProgress?: (done: number, total: number) => void }>): Promise<CallUploadResult> {
  let listId = "id" in request.list ? request.list.id : null;
  let unassigned = 0;
  let total = null as CallUploadResult | null;
  for (let start = 0; start < request.rows.length; start += CALL_UPLOAD_CHUNK) {
    const part = request.rows.slice(start, start + CALL_UPLOAD_CHUNK);
    const list = listId ? { id: listId, file_name: request.fileName } : { ...request.list, file_name: request.fileName };
    const { data, error } = await db().rpc(crmRpc("crm_v2_call_upload"), {
      p_list: list as unknown as Json, p_rows: part as unknown as Json, p_spread: request.spread.length ? rotateSpread(request.spread, unassigned) : null,
    });
    if (error) throw error;
    const result = data as unknown as CallUploadResult;
    listId = result.list_id;
    unassigned += part.filter((row) => !row.user.trim()).length;
    // Row numbers count from the start of the file.
    const problems = result.problems.map((problem) => ({ ...problem, row: problem.row + start }));
    const previous: CallUploadResult | null = total;
    const byPerson = new Map<string, number>((previous?.by_person ?? []).map((item) => [item.name, item.count]));
    for (const item of result.by_person) byPerson.set(item.name, (byPerson.get(item.name) ?? 0) + item.count);
    total = {
      ...result, rows: (previous?.rows ?? 0) + result.rows, added: (previous?.added ?? 0) + result.added, new_clients: (previous?.new_clients ?? 0) + result.new_clients,
      skipped: (previous?.skipped ?? 0) + result.skipped, problems: [...(previous?.problems ?? []), ...problems],
      by_person: [...byPerson].map(([name, count]) => ({ name, count })).sort((a, b) => a.name.localeCompare(b.name)),
    };
    request.onProgress?.(Math.min(start + CALL_UPLOAD_CHUNK, request.rows.length), request.rows.length);
  }
  if (!total) throw new Error("The file has no rows.");
  return total;
}

/** Records a WhatsApp message on the client's Timeline; returns the number to open WhatsApp on. */
export async function logWhatsAppMessage(clientCode: string, text: string, callId?: string | null): Promise<{ dial: string }> {
  const { data, error } = await db().rpc(clientRpc("crm_v2_call_message", clientCode), { p_client_code: clientCode, p_text: text, p_call_id: callId ?? null });
  if (error) throw error;
  return data as unknown as { dial: string };
}

export async function loadCallPerformance(filters: CallFilters): Promise<CallPerformance> {
  const { data, error } = await retryInterruptedRead(() => db().rpc(crmRpc("crm_v2_call_performance"), { p_filters: callFilterPayload(filters) }));
  if (error) throw error;
  return data as unknown as CallPerformance;
}

export async function loadCallInsightsSetup(enabled?: boolean): Promise<CallInsightsSetup> {
  const { data, error } = await db().rpc(crmRpc("crm_v2_call_insights_setup"), { p_enabled: enabled ?? null });
  if (error) throw error;
  return data as unknown as CallInsightsSetup;
}

export async function loadCallInsights(filters: CallFilters & Readonly<{ show?: string }>, offset = 0, limit = 50): Promise<CallInsights> {
  const { data, error } = await retryInterruptedRead(() => db().rpc(crmRpc("crm_v2_call_insights"), { p_filters: callFilterPayload(filters), p_offset: offset, p_limit: limit }));
  if (error) throw error;
  return data as unknown as CallInsights;
}

// ---------------------------------------------------------------------------------------------------------------------
// Migration 0591: the Calls section, always on the CRM V1 client database.
// ---------------------------------------------------------------------------------------------------------------------
const CALLS_STORE: CrmStore = "v1";

export async function loadCallHome(filters: Readonly<Record<string, string | boolean | undefined>>): Promise<CallHome> {
  const { data, error } = await retryInterruptedRead(() => db().rpc(crmRpc("crm_v2_call_home", CALLS_STORE), { p_filters: filters as Json }));
  if (error) throw error;
  return as<CallHome>(data);
}

export async function loadCallAllocations(filters: CallAllocationFilters, offset = 0, limit = 50): Promise<CallAllocations> {
  const payload = Object.fromEntries(Object.entries(filters).filter(([, value]) => typeof value === "string" && value.trim()));
  const { data, error } = await retryInterruptedRead(() => db().rpc(crmRpc("crm_v2_call_allocations", CALLS_STORE), { p_filters: payload as Json, p_offset: offset, p_limit: limit }));
  if (error) throw error;
  return as<CallAllocations>(data);
}

export async function loadCallFollowUps(when: CallFollowUpWhen, offset = 0, limit = 50): Promise<CallFollowUps> {
  const { data, error } = await retryInterruptedRead(() => db().rpc(crmRpc("crm_v2_call_follow_ups", CALLS_STORE), { p_when: when, p_offset: offset, p_limit: limit }));
  if (error) throw error;
  return as<CallFollowUps>(data);
}

/** The dial pad: who has a number, call it (a name makes it a client first), or log a call received elsewhere. */
export async function dialNumber(phone: string, mode: CallDialMode, options: Readonly<{ name?: string | null; channel?: "phone" | "whatsapp" }> = {}): Promise<CallDialResult> {
  const { data, error } = await db().rpc(crmRpc("crm_v2_call_dial", CALLS_STORE), {
    p_phone: phone, p_name: options.name ?? null, p_mode: mode, p_channel: options.channel ?? "phone",
  });
  if (error) throw error;
  return as<CallDialResult>(data);
}

export async function loadCallTeam(filters: Readonly<Record<string, string | undefined>>): Promise<CallTeam> {
  const { data, error } = await retryInterruptedRead(() => db().rpc(crmRpc("crm_v2_call_team", CALLS_STORE), { p_filters: filters as Json }));
  if (error) throw error;
  return as<CallTeam>(data);
}

/** Whose phone hands over its calls and whose does not (migration 0633, "Review calls"). */
export async function loadCallTeamPhones(): Promise<readonly CallTeamPhone[]> {
  const { data, error } = await retryInterruptedRead(() => db().rpc("calls_team_phones"));
  if (error) throw error;
  return parseCallTeamPhones(data);
}

/**
 * People whose calls do not come and why (migration 0657), for "Told when a phone's calls stop". Once a day per person, on
 * whichever device asks first (0665): after that the answer is empty until tomorrow.
 */
export async function loadDailyCallPhoneProblems(): Promise<readonly CallPhoneProblem[]> {
  const { data, error } = await db().rpc("calls_phone_daily_alert_v1");
  if (error) throw error;
  return parseCallPhoneProblems(data);
}

/** Tells the server what this person's phone allows, for Team > Phones. Never a number. */
export async function reportCallPhone(phone: Readonly<{ deviceId: string; kind: CallPhoneKind; appVersion: number | null; setup: Partial<Record<CallPhoneStep, boolean>> }>): Promise<void> {
  const { error } = await db().rpc("calls_phone_seen", {
    p_device_id: phone.deviceId, p_kind: phone.kind, p_setup: phone.setup, ...(phone.appVersion === null ? {} : { p_app_version: phone.appVersion }),
  });
  if (error) throw error;
}

/** What the app says about its phone, for Call Diagnostics (migration 0668). The server keeps only what it lists: never a number. */
export async function reportCallPhoneFacts(deviceId: string, facts: Readonly<Record<string, unknown>>, pushDeviceId: string | null): Promise<void> {
  const { error } = await db().rpc("calls_phone_facts_v1", { p_device_id: deviceId, p_facts: facts as Json, ...(pushDeviceId ? { p_push_device_id: pushDeviceId } : {}) });
  if (error) throw error;
}
/** Whether this person's own phone hands its calls over (migration 0668). */
export async function loadMyCallPhone(): Promise<MyCallPhone> {
  const { data, error } = await retryInterruptedRead(() => db().rpc("calls_my_phone_v1"));
  if (error) throw error;
  // Shape fixed by migration 0668.
  return as<MyCallPhone>(data);
}
/** Every phone with the app, for people who review calls (migration 0668). */
export async function loadDiagnosedPhones(): Promise<readonly DiagnosedPhone[]> {
  const { data, error } = await retryInterruptedRead(() => db().rpc("calls_diagnostics_v1"));
  if (error) throw error;
  // Shape fixed by migration 0668.
  return as<readonly DiagnosedPhone[]>(data);
}

/** Calls the person adds themselves, up to ADDED_CALL_LIMIT (CRM V1). */
export async function addCalls(calls: readonly AddedCall[]): Promise<AddedCallsResult> {
  const { data, error } = await db().rpc(crmRpc("crm_v2_call_add", CALLS_STORE), { p_calls: calls as unknown as Json });
  if (error) throw error;
  return as<AddedCallsResult>(data);
}

/** WhatsApp calls the Android app saw (CRM V1). */
export async function reportWhatsAppCalls(entries: readonly WhatsAppCallEntry[]): Promise<readonly CallReportResult[]> {
  const { data, error } = await db().rpc(crmRpc("crm_v2_call_report_whatsapp", CALLS_STORE), { p_entries: entries as unknown as Json });
  if (error) throw error;
  return as<{ results: CallReportResult[] }>(data).results;
}

// Migration 0592.
/** "Save as client": the number of the person's own call becomes a CRM V1 client. */
export async function makeCallClient(callId: string, name: string): Promise<CallRecord> {
  const { data, error } = await db().rpc(crmRpc("crm_v2_call_make_client", CALLS_STORE), { p_call_id: callId, p_name: name });
  if (error) throw error;
  return as<CallRecord>(data);
}

/** The number to open WhatsApp on, without logging a call (what happened is asked afterwards). */
export async function whatsAppNumber(clientCode: string): Promise<{ dial: string }> {
  const { data, error } = await db().rpc(clientRpc("crm_v2_call_whatsapp_open", clientCode), { p_client_code: clientCode });
  if (error) throw error;
  return as<{ dial: string }>(data);
}

// Migration 0595.
/** Links the Forms Library form every call's sheet opens (null to unlink). */
export async function linkInteractionForm(formTemplateId: string | null): Promise<Readonly<{ id: string; name: string; autofill?: unknown }> | null> {
  const { data, error } = await db().rpc(crmRpc("crm_v2_call_link_form", CALLS_STORE), { p_form_template_id: formTemplateId });
  if (error) throw error;
  return as<{ interaction_form: Readonly<{ id: string; name: string; autofill?: unknown }> | null }>(data).interaction_form;
}

// Migration 0624.
/** Saves which question of the linked interaction form each call source fills (a question key, or null for None). */
export async function saveInteractionFormAutofill(formTemplateId: string, mapping: CallAutofillMapping): Promise<CallAutofillMapping> {
  const { data, error } = await db().rpc("calls_save_form_autofill", { p_form_template_id: formTemplateId, p_mapping: mapping as Json });
  if (error) throw error;
  return parseCallAutofillMapping((data as { autofill?: unknown } | null)?.autofill);
}

// Migration 0596.
/** Deletes calls (up to 200) with their Timeline entries; returns how many were deleted. */
export async function deleteCalls(callIds: readonly string[]): Promise<number> {
  const { data, error } = await db().rpc(crmRpc("crm_v2_call_delete", CALLS_STORE), { p_call_ids: [...callIds] });
  if (error) throw error;
  return as<{ deleted: number }>(data).deleted;
}
