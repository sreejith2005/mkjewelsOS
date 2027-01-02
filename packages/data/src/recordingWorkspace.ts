import { supabase, type Json } from "@jewelos/api-client";
import {
  followUpPayload, parseActionPage, parseChatPage, parseConversationCard, parseDevicePage, parseFollowUpOptions, parseToday, parseWorkspaceSettings,
  type ActionPage, type ActionState, type ChatFilters, type ChatOutcome, type ChatPage, type ConversationCard, type DevicePage, type FollowUpInput, type FollowUpOptions, type RecorderEvent,
  type TodayView, type WorkspaceSettings,
} from "@jewelos/core";

/**
 * Store Intelligence reads and writes (migrations 0383, 0384, 0650).
 * Errors carry a fixed message and a `kind` the screen can act on; server text is never shown.
 */
export type WorkspaceErrorKind = "denied" | "invalid" | "expired" | "unavailable";
export class WorkspaceError extends Error {
  constructor(message: string, readonly kind: WorkspaceErrorKind) { super(message); }
}
const MESSAGES: Readonly<Record<string, [string, WorkspaceErrorKind]>> = {
  recording_access_own_store: ["This person records chats, so their own store must be ticked.", "invalid"],
  recording_access_store_denied: ["You can only give stores that you oversee yourself.", "denied"],
  recording_review_denied: ["This view is for managers.", "denied"],
  recording_rubric_denied: ["These settings are for administrators and managers.", "denied"],
  recorder_session_denied: ["You do not have access to this conversation.", "denied"],
  recording_action_denied: ["You cannot create a task from this conversation.", "denied"],
  recorder_actor_denied: ["Store Intelligence is not available on your account.", "denied"],
  recording_invalid_filter: ["Those filters could not be used. Clear them and try again.", "invalid"],
  recording_action_not_found: ["That suggestion is no longer available.", "invalid"],
  recording_invalid_due: ["Choose a due date within the next 90 days.", "invalid"],
  recording_retention_expired: ["This conversation has passed its retention period.", "expired"],
  // 0384: follow-ups.
  recording_reason_required: ["Write a short reason for the change.", "invalid"],
  recording_request_reused: ["That request was already used for something else. Refresh and try again.", "invalid"],
  recording_owner_denied: ["You can give a follow-up only to yourself or the salesperson.", "denied"],
  recording_supervisor_denied: ["Choose a branch manager other than yourself and the owner for the coaching reminder.", "denied"],
  recording_flow_not_startable: ["That workflow cannot be started by hand. Choose another or create a task.", "invalid"],
  recording_invalid_follow_up: ["Check the follow-up details and try again.", "invalid"],
  recording_invalid_config: ["Enter an amount above zero, or leave it blank.", "invalid"],
  // 0389: analytics.
  recording_branch_denied: ["You can only see analytics for your own branch.", "denied"],
  // 0650: outcomes, notes, deletion, downloads and devices.
  recording_invalid_outcome: ["Choose Converted, Follow up or Lost.", "invalid"],
  recording_still_open: ["This conversation is still being recorded.", "invalid"],
  recording_note_not_found: ["That note is no longer available.", "invalid"],
  recording_delete_denied: ["You are not allowed to delete this conversation.", "denied"],
  recording_download_denied: ["You are not allowed to download audio.", "denied"],
  recording_live_denied: ["Following chats live is for managers and Directors.", "denied"], // 0683.
  recording_person_changed: ["The name has changed. Look again.", "invalid"], // 0684.
  // 0692: the SOP checklist. The last one is the function's.
  recording_checklist_busy: ["A checklist is being made already.", "invalid"],
  recording_checklist_limit: ["That is enough for today.", "invalid"],
  recording_checklist_document_gone: ["A document was removed in Ask Kiara. Choose again.", "invalid"],
  recording_checklist_too_long: ["Too long together. Choose fewer.", "invalid"],
  recording_checklist: ["Somebody else changed this draft. Open it again.", "invalid"],
  recording_sop_needs_second_reviewer: ["Another person must approve what you wrote.", "denied"],
  recording_analysis_disabled: ["Reviews are switched off in Settings.", "invalid"],
  not_configured: ["The AI key is missing on the server.", "unavailable"],
  recorder_config_denied: ["Only a Super Admin can change this.", "denied"],
  recording_invalid_label: ["Use up to 40 characters for the name.", "invalid"],
};
/** Maps a server error to a WorkspaceError (shared with recordingAnalytics). */
export function recordingFail(error: { message?: string; code?: string } | null): never {
  const key = Object.keys(MESSAGES).find((code) => error?.message?.includes(code));
  if (key) { const [message, kind] = MESSAGES[key]!; throw new WorkspaceError(message, kind); } // key comes from MESSAGES.
  // Module/section refusals arrive as 42501 without one of our codes.
  if (error?.code === "42501") throw new WorkspaceError("Store Intelligence is not available on your account.", "denied");
  throw new WorkspaceError("This could not be loaded. Check your connection and try again.", "unavailable");
}
export function recordingParsed<T>(parse: (raw: unknown) => T, data: unknown): T {
  try { return parse(data); } catch { throw new WorkspaceError("The server sent something unexpected. Refresh and try again.", "unavailable"); }
}

export const CHATS_PER_PAGE = 20;
export type ChatSort = "newest" | "best" | "lowest";
/** One page with the figures for everything the filters match. */
export async function fetchChatPage(filters: ChatFilters, offset = 0, limit = CHATS_PER_PAGE, sort: ChatSort = "newest"): Promise<ChatPage> {
  // Plain JSON built from validated filter fields; the server re-validates every key.
  const { data, error } = await supabase.rpc("recording_chats_page", { p_filters: { ...filters, ...(sort === "newest" ? {} : { sort }) } as Json, p_offset: offset, p_limit: limit });
  if (error) recordingFail(error);
  return recordingParsed(parseChatPage, data);
}
export async function fetchConversationCard(sessionId: string): Promise<ConversationCard> {
  const { data, error } = await supabase.rpc("recording_conversation_card", { p_session_id: sessionId });
  if (error) recordingFail(error);
  return recordingParsed(parseConversationCard, data);
}
export async function fetchToday(): Promise<TodayView> {
  const { data, error } = await supabase.rpc("recording_today");
  if (error) recordingFail(error);
  return recordingParsed(parseToday, data);
}
export type ActionQuery = Readonly<{ state?: ActionState; branch_id?: string; employee_id?: string; session_id?: string }>;
export async function fetchActionItems(query: ActionQuery, offset = 0, limit = 20): Promise<ActionPage> {
  const { data, error } = await supabase.rpc("recording_action_items", { p_filters: query as Json, p_offset: offset, p_limit: limit });
  if (error) recordingFail(error);
  return recordingParsed(parseActionPage, data);
}
/** from, to, and optionally branch_ids and employee_ids. */
export type DeviceQuery = Readonly<Record<string, string | readonly string[]>>;
export async function fetchDeviceOverview(query: DeviceQuery, state: "online" | "offline" | null, offset = 0, limit = 20): Promise<DevicePage> {
  const { data, error } = await supabase.rpc("recording_devices_overview", { p_filters: query as Json, ...(state ? { p_state: state } : {}), p_offset: offset, p_limit: limit });
  if (error) recordingFail(error);
  return recordingParsed(parseDevicePage, data);
}
async function write(call: PromiseLike<{ error: { message?: string; code?: string } | null }>): Promise<void> {
  const { error } = await call;
  if (error) recordingFail(error);
}
export const setChatOutcome = (sessionId: string, outcome: ChatOutcome) => write(supabase.rpc("recording_set_outcome", { p_session_id: sessionId, p_outcome: outcome }));
export const markActionDone = (analysisId: string, index: number, done: boolean) => write(supabase.rpc("recording_mark_action", { p_analysis_id: analysisId, p_action_index: index, p_done: done }));
/** Whether a coaching note helped; null clears the answer. */
export const rateCoachingNote = (analysisId: string, checkKey: string, helpful: boolean | null) =>
  write(supabase.rpc("recording_rate_note", { p_analysis_id: analysisId, p_check_key: checkKey, p_helpful: helpful as boolean })); // The SQL argument accepts NULL; the generated type marks it required.
export const deleteConversation = (sessionId: string, reason: string) => write(supabase.rpc("recording_delete_session", { p_session_id: sessionId, p_reason: reason }));
export const nameRecordingDevice = (deviceId: string, label: string) => write(supabase.rpc("recording_name_device", { p_device_id: deviceId, p_label: label }));
/** The phone's own battery, sent while the recorder is open. Never blocks or fails a recording. */
export async function reportDeviceBattery(deviceId: string, percent: number, charging: boolean): Promise<void> {
  await supabase.rpc("recorder_report_device", { p_device_id: deviceId, p_battery: Math.round(percent), p_charging: charging });
}
/** What the recorder of this phone did last; the server takes codes and times only. A report that fails is sent again with the next one. */
export async function reportRecorderEvents(deviceId: string, events: readonly RecorderEvent[]): Promise<void> {
  await supabase.rpc("recorder_report_events", { p_device_id: deviceId, p_events: events.map(({ at, code }) => ({ at, code })) });
}
export async function fetchWorkspaceSettings(): Promise<WorkspaceSettings> {
  const { data, error } = await supabase.rpc("recording_workspace_settings");
  if (error) recordingFail(error);
  return recordingParsed(parseWorkspaceSettings, data);
}
/** Recording access (0377 recorder_configure, Super Admin only; audited server-side). */
export async function saveRecordingAccess(input: Readonly<{ enabled: boolean; employeeIds: readonly string[]; branchIds: readonly string[]; retentionDays: number; coachingEnabled: boolean }>): Promise<void> {
  const { error } = await supabase.rpc("recorder_configure", {
    p_enabled: input.enabled, p_employee_ids: [...input.employeeIds], p_branch_ids: [...input.branchIds], p_retention_days: input.retentionDays, p_coaching_enabled: input.coachingEnabled,
  });
  if (error) throw new WorkspaceError(error.message?.includes("recorder_invalid_config") ? "Check the people, branches and retention days (1 to 90)." : "Only a Super Admin can change recording access.", error.message?.includes("recorder_invalid_config") ? "invalid" : "denied");
}

export async function fetchFollowUpOptions(sessionId: string): Promise<FollowUpOptions> {
  const { data, error } = await supabase.rpc("recording_follow_up_options", { p_session_id: sessionId });
  if (error) recordingFail(error);
  return recordingParsed(parseFollowUpOptions, data);
}
export type FollowUpResult = Readonly<{ followUpId: string | null; taskId: string | null; fmsInstanceId: string | null; fmsReference: string | null; alreadyCreated: boolean }>;
/** One Task (or one manual FMS run) per suggestion; a repeat, retry or rescore returns the existing one. */
export async function createFollowUp(input: FollowUpInput): Promise<FollowUpResult> {
  const { data, error } = await supabase.rpc("recording_create_follow_up", { p_input: followUpPayload(input) });
  if (error) {
    // The task / FMS contracts' own refusals (section off, authoring scope) carry no recording code.
    if (!Object.keys(MESSAGES).some((code) => error.message?.includes(code))) throw new WorkspaceError("The follow-up could not be created. You may not be allowed to create this task or start this workflow.", "denied");
    recordingFail(error);
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new WorkspaceError("The follow-up could not be confirmed. Refresh to check.", "unavailable");
  const text = (value: unknown) => (typeof value === "string" ? value : null);
  if (!text(data.task_id) && !text(data.fms_instance_id)) throw new WorkspaceError("The follow-up could not be confirmed. Refresh to check.", "unavailable");
  return { followUpId: text(data.follow_up_id), taskId: text(data.task_id), fmsInstanceId: text(data.fms_instance_id), fmsReference: text(data.fms_reference), alreadyCreated: data.already_created === true };
}
/** The average sale value behind the estimated figures (Super Admin / Admin; audited). */
export async function saveAverageSale(inr: number | null): Promise<void> {
  // The attribution window belonged to the CRM comparison that is gone; its stored value stays as it was by default.
  const { error } = await supabase.rpc("recording_configure_crm_outcomes", { p_attribution_days: 30, p_estimated_ticket_inr: inr as number }); // Accepts NULL ("no estimate").
  if (error) recordingFail(error);
}
