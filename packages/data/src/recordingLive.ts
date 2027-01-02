import { supabase, type Json } from "@jewelos/api-client";
import { parseRecorderEvents, type ChatPeople, type LiveFeed, type LiveNow, type LiveSettings, type RecorderEvent } from "@jewelos/core";
import { recordingFail } from "./recordingWorkspace";

/** Following a chat while it is recorded, and live alerts (migration 0683). The server checks the person on every read. */
type Answer = PromiseLike<{ data?: Json | null | undefined; error: { message?: string; code?: string } | null }>;
async function read<T>(call: Answer): Promise<T> {
  const { data, error } = await call;
  if (error) recordingFail(error);
  return data as T; // Built field by field by the recording_live_* functions.
}
export const fetchLiveNow = () => read<LiveNow>(supabase.rpc("recording_live_now"));
/** `after`: the `rev` of the last answer, to get only what changed since. */
export const fetchLiveChat = (sessionId: string, after: number) => read<LiveFeed>(supabase.rpc("recording_live_chat", { p_session_id: sessionId, p_after: after }));
/** Names that were said and who decides (migration 0684). */
export const fetchChatPeople = (sessionId: string) => read<ChatPeople>(supabase.rpc("recording_chat_people", { p_session_id: sessionId }));
export const confirmPerson = (sessionId: string, person: number, name: string, ok: boolean) => read<void>(supabase.rpc("recording_confirm_person", { p_session_id: sessionId, p_person: person, p_name: name, p_ok: ok }));
/** What the recorder of a phone did last. A report that fails is sent again with the next one. */
export const reportRecorderEvents = async (deviceId: string, events: readonly RecorderEvent[]): Promise<void> => { await supabase.rpc("recorder_report_events", { p_device_id: deviceId, p_events: events.map(({ at, code }) => ({ at, code })) }); };
export async function fetchDeviceEvents(deviceId: string): Promise<readonly RecorderEvent[]> {
  const found = await read<{ events: unknown }>(supabase.rpc("recording_device_events", { p_device_id: deviceId }));
  return parseRecorderEvents(found?.events);
}
export const answerLiveAlert = (alertId: string, answer: "taken" | "not_useful") => read<void>(supabase.rpc("recording_live_answer", { p_alert_id: alertId, p_answer: answer }));
export const fetchLiveSettings = () => read<LiveSettings>(supabase.rpc("recording_live_settings"));
export const sendLiveTest = () => read<void>(supabase.rpc("recording_live_test"));
export const saveLiveSettings = (input: Readonly<{ enabled: boolean; alerts: boolean; kinds: readonly string[]; toStore: boolean; people: readonly string[]; final: boolean }>) =>
  read<void>(supabase.rpc("recording_live_configure", { p_enabled: input.enabled, p_alerts: input.alerts, p_kinds: [...input.kinds], p_to_store: input.toStore, p_people: [...input.people], p_final: input.final }));
