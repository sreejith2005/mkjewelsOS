import { supabase } from "@jewelos/api-client";
import { parseRecordingSession, parseRecordingTicket, parseTranscriptSegment, recordingObject,
  type RecordingOwner, type RecordingSession, type RecordingSnapshot, type RecordingTicket, type CoachingAlert } from "@jewelos/core";

/** Fixed public messages: never render function/server bodies that might contain sensitive data. */
function refused(): never { throw new Error("Recording is unavailable or access was refused. Your session and queued audio have been kept."); }
/** A refusal to start whose reason is known; its message may be shown as it is. */
export class RecordingStartError extends Error { override readonly name = "RecordingStartError"; }
// The codes of supabase/functions/_shared/recorder/boundary.ts. Anything else stays general.
const START_REFUSALS: ReadonlyMap<unknown, string> = new Map([
  ["recorder_not_configured", "Recording is not connected to its server yet. Ask your administrator to check RECORDER_UPLOAD_URL and RECORDER_STREAM_URL in Supabase."],
  ["origin_denied", "Recording is not allowed from this web address. Open JewelOS at its usual address, or ask your administrator."],
  ["recorder_request_denied", "Recording was refused. You may not be on the recording list, or another conversation is still open on this device."],
]);
async function startRefused(error: unknown): Promise<never> {
  const context = error && typeof error === "object" && "context" in error ? error.context : null;
  let code: unknown = null;
  if (context instanceof Response) try { code = recordingObject(await context.json()).error; } catch { /* Not an answer of ours. */ }
  const message = START_REFUSALS.get(code);
  if (message) throw new RecordingStartError(message);
  return refused();
}
export async function startRecordingSession(deviceId: string, requestId: string): Promise<RecordingTicket> {
  const { data, error } = await supabase.functions.invoke("recorder-session", { body: { action: "start", device_id: deviceId, request_id: requestId, consent: true, consent_version: "pilot-v1" } });
  if (error) return startRefused(error); return parseRecordingTicket(data);
}
export async function renewRecordingTicket(session: RecordingOwner): Promise<RecordingTicket> {
  const { data, error } = await supabase.functions.invoke("recorder-session", { body: { action: "ticket", session_id: session.id, device_id: session.device_id } });
  if (error) return startRefused(error); const ticket = parseRecordingTicket(data);
  if (ticket.session.id !== session.id || ticket.session.employee_id !== session.employee_id || ticket.session.device_id !== session.device_id || ticket.session.tenant_id !== session.tenant_id || ticket.session.branch_id !== session.branch_id) throw new Error("Recording scope changed. Ask your administrator to review this session.");
  return ticket;
}
export async function controlRecordingSession(id: string, action: "pause" | "resume" | "stop", lastSequence?: number): Promise<void> {
  const { error } = await supabase.rpc("recorder_control_session", { p_session_id: id, p_action: action, ...(lastSequence === undefined ? {} : { p_last_sequence: lastSequence }) });
  // Without a code nobody answered: no internet. The phone may go on recording then; a refusal stops it.
  if (error && !error.code) throw Object.assign(new Error("offline"), { offline: true });
  if (error) return refused();
}
export async function listRecordingSessions(): Promise<RecordingSession[]> {
  const { data, error } = await supabase.rpc("recorder_list_sessions");
  if (error || !Array.isArray(data)) return refused(); return data.map(parseRecordingSession);
}
export async function recordingSnapshot(id: string): Promise<RecordingSnapshot> {
  const { data, error } = await supabase.rpc("recorder_session_snapshot", { p_session_id: id });
  if (error) return refused(); const value = recordingObject(data);
  if (!Array.isArray(value.segments) || !Array.isArray(value.alerts)) throw new Error("Invalid recording response");
  const alerts: CoachingAlert[] = value.alerts.map((raw) => {
    const alert = recordingObject(raw);
    if (typeof alert.id !== "string" || typeof alert.segment_id !== "string" || typeof alert.message !== "string" || alert.message.length > 1000 || typeof alert.created_at !== "string") throw new Error("Invalid alert response");
    return { id: alert.id, segment_id: alert.segment_id, message: alert.message, created_at: alert.created_at };
  });
  return { session: parseRecordingSession(value.session), segments: value.segments.map(parseTranscriptSegment), alerts };
}
