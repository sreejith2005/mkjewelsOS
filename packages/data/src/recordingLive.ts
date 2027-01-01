import { supabase, type Json } from "@jewelos/api-client";
import type { LiveFeed, LiveNow, LiveSettings } from "@jewelos/core";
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
export const answerLiveAlert = (alertId: string, answer: "taken" | "not_useful") => read<void>(supabase.rpc("recording_live_answer", { p_alert_id: alertId, p_answer: answer }));
export const fetchLiveSettings = () => read<LiveSettings>(supabase.rpc("recording_live_settings"));
export const sendLiveTest = () => read<void>(supabase.rpc("recording_live_test"));
export const saveLiveSettings = (input: Readonly<{ enabled: boolean; alerts: boolean; kinds: readonly string[]; toStore: boolean; people: readonly string[]; final: boolean }>) =>
  read<void>(supabase.rpc("recording_live_configure", { p_enabled: input.enabled, p_alerts: input.alerts, p_kinds: [...input.kinds], p_to_store: input.toStore, p_people: [...input.people], p_final: input.final }));
