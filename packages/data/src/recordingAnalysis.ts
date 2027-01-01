import { supabase, type Json } from "@jewelos/api-client";
import {
  EVIDENCE_PLAYBACK_MAX_MS, joinWav, parseAnalysisSnapshot, parseScoreVersions, readWav, skipWav, wavMs, type WavClip,
  type AnalysisSnapshot, type ReviewAction, type SalesDimensionStatus, type SalesRubricDimension, type ScoreVersions, type SopClause, type SpeakerRole,
} from "@jewelos/core";

/**
 * Store Intelligence review contracts (migration 0379). Every write is an audited
 * server function; failures surface a fixed message, never a server body.
 */
export class AnalysisActionError extends Error {}
const KNOWN: Readonly<Record<string, string>> = {
  recording_reason_required: "Add a short reason first.",
  recording_revision_stale: "Someone corrected this transcript meanwhile. Reload and try again.",
  recording_analysis_disabled: "Analysis is switched off for this business.",
  recording_reprocess_unavailable: "This recording cannot be reprocessed right now (still processing, or audio already removed).",
  recording_retention_expired: "This recording has passed its retention period.",
  recording_sop_needs_second_reviewer: "Another person must approve an SOP version you wrote.",
  recording_invalid_rubric: "Weights must be whole numbers that add up to 100.",
  recording_invalid_sop: "Check the clause IDs, topics and text.",
};
/** Plain JSON data built from typed literals; the server validates every field. */
const asJson = (value: readonly object[]): Json => value as unknown as Json;
function fail(error: { message?: string } | null): never {
  const code = Object.keys(KNOWN).find((key) => error?.message?.includes(key));
  throw new AnalysisActionError(code ? KNOWN[code] : "The action could not be completed. Check your access and try again.");
}

export async function fetchAnalysisSnapshot(sessionId: string, revisionId?: string): Promise<AnalysisSnapshot> {
  const { data, error } = await supabase.rpc("recording_analysis_snapshot", { p_session_id: sessionId, ...(revisionId ? { p_revision_id: revisionId } : {}) });
  if (error) fail(error);
  return parseAnalysisSnapshot(data);
}

export type TranscriptChange = Readonly<{ segment_id: string; speaker?: SpeakerRole; raw_text?: string; display_text?: string | null }>;
export async function correctTranscript(sessionId: string, baseRevisionId: string, changes: readonly TranscriptChange[], reason: string): Promise<void> {
  const { error } = await supabase.rpc("recording_correct_transcript", { p_session_id: sessionId, p_base_revision_id: baseRevisionId, p_changes: asJson(changes), p_reason: reason });
  if (error) fail(error);
}

/** Says who each voice is, for all its lines, and has the review written again (migration 0681). */
export async function nameVoices(sessionId: string, baseRevisionId: string, voices: Readonly<Record<string, SpeakerRole>>): Promise<void> {
  const { error } = await supabase.rpc("recording_name_voices", { p_session_id: sessionId, p_base_revision_id: baseRevisionId, p_voices: voices });
  if (error) fail(error);
}

export type AiCostPart = Readonly<{ stage: "live" | "watch" | "speech" | "read" | "review"; model: string; seconds: number; cost_inr: number | null }>;
export type AiCosts = Readonly<{ total_inr: number | null; parts?: readonly AiCostPart[]; chats?: number }>;
/** What speech to text, translation and review cost before tax: of one chat, or of this month. */
export async function fetchAiCosts(sessionId?: string): Promise<AiCosts> {
  const { data, error } = await supabase.rpc("recording_ai_costs", sessionId ? { p_session_id: sessionId } : {});
  if (error) fail(error);
  return data as unknown as AiCosts; // Built by recording_ai_costs (0681); every field is a number or null.
}

export async function requestRescore(sessionId: string, note: string): Promise<{ alreadyRequested: boolean }> {
  const { data, error } = await supabase.rpc("recording_request_rescore", { p_session_id: sessionId, p_note: note });
  if (error) fail(error);
  return { alreadyRequested: Boolean(data && typeof data === "object" && !Array.isArray(data) && data.already_requested === true) };
}

export async function requestReprocess(sessionId: string, note: string): Promise<void> {
  const { error } = await supabase.rpc("recording_request_reprocess", { p_session_id: sessionId, p_note: note });
  if (error) fail(error);
}

export type DimensionOverride = Readonly<{ key: string; status: SalesDimensionStatus; rating: number | null; reason: string }>;
export async function reviewAnalysis(analysisId: string, action: ReviewAction, note: string | null, overrides?: readonly DimensionOverride[]): Promise<void> {
  const { error } = await supabase.rpc("recording_review_analysis", {
    p_analysis_id: analysisId, p_action: action, ...(note ? { p_note: note } : {}), ...(overrides ? { p_dimension_overrides: asJson(overrides) } : {}),
  });
  if (error) fail(error);
}

export async function fetchScoreVersions(): Promise<ScoreVersions> {
  const { data, error } = await supabase.rpc("recording_list_versions");
  if (error) fail(error);
  return parseScoreVersions(data);
}
export async function createSopVersion(title: string, clauses: readonly SopClause[]): Promise<void> {
  const { error } = await supabase.rpc("recording_create_sop_version", { p_title: title, p_clauses: asJson(clauses) });
  if (error) fail(error);
}
export async function setSopStatus(id: string, status: "approved" | "retired"): Promise<void> {
  const { error } = await supabase.rpc("recording_set_sop_status", { p_sop_version_id: id, p_status: status });
  if (error) fail(error);
}
export async function createRubricVersion(name: string, dimensions: readonly SalesRubricDimension[], minAssessedWeight: number): Promise<void> {
  const { error } = await supabase.rpc("recording_create_rubric_version", { p_name: name, p_dimensions: asJson(dimensions), p_min_assessed_weight: minAssessedWeight });
  if (error) fail(error);
}
export async function activateRubricVersion(id: string): Promise<void> {
  const { error } = await supabase.rpc("recording_activate_rubric_version", { p_rubric_version_id: id });
  if (error) fail(error);
}
export async function configureAnalysis(enabled: boolean): Promise<void> {
  const { error } = await supabase.rpc("recording_configure_analysis", { p_enabled: enabled });
  if (error) fail(error);
}

export type AnalysisSettings = Readonly<{ analysis_enabled: boolean; analysis_job_version: string; can_configure: boolean; can_manage_versions: boolean }>;
export async function fetchAnalysisSettings(): Promise<AnalysisSettings> {
  const { data, error } = await supabase.rpc("recording_analysis_settings");
  if (error) fail(error);
  if (!data || typeof data !== "object" || Array.isArray(data) || typeof data.analysis_enabled !== "boolean" || typeof data.analysis_job_version !== "string"
    || typeof data.can_configure !== "boolean" || typeof data.can_manage_versions !== "boolean") throw new AnalysisActionError("Settings could not be read.");
  return { analysis_enabled: data.analysis_enabled, analysis_job_version: data.analysis_job_version, can_configure: data.can_configure, can_manage_versions: data.can_manage_versions };
}

/**
 * Evidence playback (migration 0381). The server authorizes the reviewer, audits the
 * listen and returns a single-use ticket; the private recorder service exchanges it
 * for that window only. The browser never sees a storage key or signed URL.
 */
async function fetchClip(sessionId: string, startMs: number, endMs: number): Promise<{ blob: Blob; clipStartMs: number }> {
  const unavailable = () => new AnalysisActionError("Audio for this moment is unavailable, has passed its retention period, or access was refused.");
  const { data, error } = await supabase.functions.invoke("recorder-session", { body: { action: "playback", session_id: sessionId, start_ms: Math.round(startMs), end_ms: Math.round(endMs) } });
  if (error || !data || typeof data !== "object" || Array.isArray(data)) throw unavailable();
  const grant = data as Record<string, unknown>;
  const ticket = grant.ticket; const clipStartMs = grant.start_ms; const origin = grant.upload_url;
  if (typeof ticket !== "string" || !/^[0-9a-f]{64}$/.test(ticket) || typeof clipStartMs !== "number" || typeof origin !== "string") throw unavailable();
  let base: URL;
  try { base = new URL(origin); } catch { throw unavailable(); }
  if (base.protocol !== "https:" || base.username || base.password || base.search || base.hash) throw unavailable();
  let response: Response;
  try {
    response = await fetch(new URL("/v1/playback", base), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ticket }), cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer" });
  } catch { throw unavailable(); }
  if (!response.ok || !(response.headers.get("content-type") ?? "").startsWith("audio/wav")) throw unavailable();
  return { blob: await response.blob(), clipStartMs };
}
/** An object URL the caller must revoke. */
export async function fetchEvidenceAudio(sessionId: string, startMs: number, endMs: number): Promise<{ url: string; clipStartMs: number }> {
  const { blob, clipStartMs } = await fetchClip(sessionId, startMs, endMs);
  return { url: URL.createObjectURL(blob), clipStartMs };
}

/** The server grants 60 windows of a minute in ten minutes; a longer chat cannot be put together at once. */
export const DOWNLOAD_MAX_MS = 55 * 60_000;
/** The whole conversation as one WAV file, window by window (0650: needs recording.download_audio and is audited). */
export async function downloadConversationAudio(sessionId: string, durationMs: number, onProgress: (share: number) => void): Promise<Blob> {
  const { error } = await supabase.rpc("recording_download_audio", { p_session_id: sessionId });
  if (error) throw new AnalysisActionError("You are not allowed to download this audio.");
  const clips: WavClip[] = []; let at = 0;
  // Windows snap to stored chunks, so each one starts where the last really ended.
  while (at < durationMs - 100) {
    const { blob, clipStartMs } = await fetchClip(sessionId, at, Math.max(Math.min(at + EVIDENCE_PLAYBACK_MAX_MS, durationMs), at + 2000));
    const clip = skipWav(readWav(await blob.arrayBuffer()), Math.max(0, at - clipStartMs));
    const length = wavMs(clip);
    if (length < 1) break;
    clips.push(clip); at = Math.round(at + length); onProgress(Math.min(1, at / durationMs));
  }
  return new Blob([joinWav(clips)], { type: "audio/wav" });
}
