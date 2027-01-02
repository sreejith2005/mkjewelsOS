import { supabase, type Json } from "@jewelos/api-client";
import type { ChatPeople, DayPerson, LiveFeed, LiveNow, LiveSettings, PastAlerts, RecorderEvent, SiAccess, SiAccessLevel, SiMe } from "@jewelos/core";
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
/** Codes and times only: recorder_report_events takes nothing else. */
export const fetchDeviceEvents = async (deviceId: string) => (await read<{ events: readonly RecorderEvent[] }>(supabase.rpc("recording_device_events", { p_device_id: deviceId }))).events;
export const answerLiveAlert = (alertId: string, answer: "taken" | "not_useful") => read<void>(supabase.rpc("recording_live_answer", { p_alert_id: alertId, p_answer: answer }));
/** One person goes: every open alert of the chat is answered for the others. */
export const stepIn = (sessionId: string) => read<number>(supabase.rpc("recording_live_step_in", { p_session_id: sessionId }));
export const fetchSiMe = () => read<SiMe>(supabase.rpc("recording_me"));
export const saveMyAlerts = (asked: boolean, mutedUntil: string | null) => read<SiMe>(supabase.rpc("recording_live_mine", { p_asked: asked, p_muted_until: mutedUntil as string })); // The SQL argument accepts NULL; the generated type marks it required.
export const fetchPastAlerts = (offset: number) => read<PastAlerts>(supabase.rpc("recording_live_history", { p_offset: offset }));
export const fetchDay = async () => (await read<{ people: readonly DayPerson[] }>(supabase.rpc("recording_day"))).people;
/** Store Intelligence on a person's page in Users. `level` null: the role decides again. */
export const fetchSiAccess = (profileId: string) => read<SiAccess>(supabase.rpc("recording_access_get", { p_profile_id: profileId }));
export const saveSiAccess = (profileId: string, level: SiAccessLevel | null, stores: readonly string[]) => read<SiAccess>(supabase.rpc("recording_access_set", { p_profile_id: profileId, p_level: level as string, p_branch_ids: [...stores] })); // As above.
export const saveLivePhone = (lockNames: boolean, leftOut: boolean) => read<void>(supabase.rpc("recording_live_phone_settings", { p_lock_names: lockNames, p_left_out_on_phone: leftOut }));
export const fetchLiveSettings = () => read<LiveSettings>(supabase.rpc("recording_live_settings"));
export const sendLiveTest = () => read<void>(supabase.rpc("recording_live_test"));
export const saveLiveSettings = (input: Readonly<{ enabled: boolean; alerts: boolean; kinds: readonly string[]; toStore: boolean; people: readonly string[]; final: boolean }>) =>
  read<void>(supabase.rpc("recording_live_configure", { p_enabled: input.enabled, p_alerts: input.alerts, p_kinds: [...input.kinds], p_to_store: input.toStore, p_people: [...input.people], p_final: input.final }));
