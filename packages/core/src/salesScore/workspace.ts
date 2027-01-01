import type { SalesOutcome } from "./analysis";
import type { SalesAnalysisStatus, SalesStatusReason } from "./score";

/**
 * Store Intelligence workspace contracts (migration 0383) and the plain words the
 * screens use for them. Every label here is written for sales staff: no
 * "diarization", "triage" or model jargon.
 */

export const CONVERSATION_STAGES = ["recording", "saving", "processing", "ready", "needs_attention"] as const;
export type ConversationStage = (typeof CONVERSATION_STAGES)[number];
export const STAGE_LABEL: Readonly<Record<ConversationStage, string>> = {
  recording: "Recording", saving: "Saving", processing: "Processing", ready: "Ready", needs_attention: "Needs attention",
};
export const SALES_OUTCOMES = ["reported_purchase", "follow_up", "enquiry", "no_purchase", "unknown"] as const satisfies readonly SalesOutcome[];
/** How a conversation ended (0650). The AI suggests it from what was said; what a person sets always wins. */
export const CHAT_OUTCOMES = ["converted", "follow_up", "lost"] as const;
export type ChatOutcome = (typeof CHAT_OUTCOMES)[number];
export const CHAT_OUTCOME_LABEL: Readonly<Record<ChatOutcome, string>> = { converted: "Converted", follow_up: "Follow up", lost: "Lost" };
/** Why a conversation needs attention, as recorded by the server (error_reason). */
export const ATTENTION_REASON: Readonly<Record<string, string>> = {
  processing_retries_exhausted: "We could not turn the audio into text after several tries. A manager can send it again.",
  retention_expired: "This recording was removed after the retention period.",
  worker_lease_expired: "Processing was interrupted and will retry on its own.",
};
export const QUALITY_REASON: Readonly<Record<SalesStatusReason | string, string>> = {
  too_little_speech: "Too little speech to judge",
  analyzer_insufficient: "The conversation could not be judged",
  too_little_assessed_weight: "Too few parts could be scored",
  low_stt_confidence: "Audio was hard to hear",
  speaker_unverified: "We could not tell who was speaking",
  fallback_model: "A backup reviewer was used",
  high_policy_finding: "Possible SOP issue",
  analyzer_low_confidence: "Low confidence",
};

export type ConversationAnalysisSummary = Readonly<{
  id: string; status: SalesAnalysisStatus; review_state: "approve" | "flag" | "unflag" | "edit" | null; score: number | null; manager_scored: boolean;
  title: string | null; summary: string | null; tip: string | null; visit: string | null; buying_for: string | null; occasion: string | null;
  products: readonly string[]; stock_gap: string | null; blocker: string | null; action_count: number; status_reasons: readonly string[];
}>;
export type ConversationCard = Readonly<{
  id: string; employee_id: string; employee_name: string | null; branch_name: string | null;
  created_at: string; capture_ended_at: string | null; status: string; stage: ConversationStage; error_reason: string | null;
  expires_at: string; retention_expired: boolean; duration_ms: number; transcript_ready: boolean; awaiting_review: boolean;
  outcome: ChatOutcome | null; outcome_source: "ai" | "staff" | null; outcome_by: string | null;
  analysis: ConversationAnalysisSummary | null;
  /** Present on the single-card read only. */
  is_reviewer?: boolean; is_own?: boolean; my_notes?: Readonly<Record<string, boolean>>;
}>;
export type ChatSummary = Readonly<{ total: number; average_score: number | null; converted: number; follow_up: number; lost: number; not_scored: number }>;
export type ChatPage = Readonly<{ rows: readonly ConversationCard[]; is_reviewer: boolean; summary: ChatSummary; top: Readonly<{ name: string; average: number }> | null }>;

const isObject = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const isString = (value: unknown): value is string => typeof value === "string";
const isDate = (value: unknown): value is string => isString(value) && Number.isFinite(Date.parse(value));
const num = (value: unknown): number | null => (value === null || value === undefined ? null : Number.isFinite(Number(value)) ? Number(value) : null);
const text = (value: unknown): string | null => (isString(value) && value.trim() ? value : null);

export function parseConversationCard(raw: unknown): ConversationCard {
  if (!isObject(raw) || !isString(raw.id) || !isString(raw.employee_id) || !isDate(raw.created_at) || !isDate(raw.expires_at)
    || !CONVERSATION_STAGES.some((stage) => stage === raw.stage) || typeof raw.retention_expired !== "boolean" || num(raw.duration_ms) === null) throw new Error("invalid_conversation");
  let analysis: ConversationAnalysisSummary | null = null;
  if (raw.analysis !== null && raw.analysis !== undefined) {
    const a = raw.analysis;
    if (!isObject(a) || !isString(a.id) || !["scored", "needs_review", "insufficient_evidence"].includes(String(a.status))) throw new Error("invalid_conversation_analysis");
    analysis = {
      id: a.id, status: a.status as SalesAnalysisStatus, // Membership checked on the line above.
      review_state: (["approve", "flag", "unflag", "edit"] as const).find((state) => state === a.review_state) ?? null,
      score: num(a.score), manager_scored: a.manager_scored === true, title: text(a.title), summary: text(a.summary), tip: text(a.tip),
      visit: text(a.visit), buying_for: text(a.buying_for), occasion: text(a.occasion), products: Array.isArray(a.products) ? a.products.filter(isString) : [],
      stock_gap: text(a.stock_gap), blocker: text(a.blocker), action_count: num(a.action_count) ?? 0,
      status_reasons: Array.isArray(a.status_reasons) ? a.status_reasons.filter(isString) : [],
    };
  }
  const outcome = CHAT_OUTCOMES.find((value) => value === raw.outcome) ?? null;
  return {
    id: raw.id, employee_id: raw.employee_id, employee_name: text(raw.employee_name), branch_name: text(raw.branch_name), created_at: raw.created_at,
    capture_ended_at: isDate(raw.capture_ended_at) ? raw.capture_ended_at : null, status: String(raw.status),
    stage: raw.stage as ConversationStage, // Membership checked above.
    error_reason: text(raw.error_reason), expires_at: raw.expires_at, retention_expired: raw.retention_expired,
    duration_ms: Number(raw.duration_ms), transcript_ready: raw.transcript_ready === true, awaiting_review: raw.awaiting_review === true,
    outcome, outcome_source: outcome ? (raw.outcome_source === "staff" ? "staff" : "ai") : null, outcome_by: text(raw.outcome_by), analysis,
    ...(typeof raw.is_reviewer === "boolean" ? { is_reviewer: raw.is_reviewer } : {}),
    ...(typeof raw.is_own === "boolean" ? { is_own: raw.is_own } : {}),
    ...(isObject(raw.my_notes) ? { my_notes: Object.fromEntries(Object.entries(raw.my_notes).flatMap(([key, value]) => (typeof value === "boolean" ? [[key, value]] : []))) } : {}),
  };
}
export function parseChatPage(raw: unknown): ChatPage {
  if (!isObject(raw) || !Array.isArray(raw.rows) || !isObject(raw.summary)) throw new Error("invalid_chat_page");
  const s = raw.summary; const top = raw.top;
  return {
    rows: raw.rows.map(parseConversationCard), is_reviewer: raw.is_reviewer === true,
    summary: { ...numbers(s, ["total", "converted", "follow_up", "lost", "not_scored"] as const), average_score: num(s.average_score) },
    top: isObject(top) && isString(top.name) && num(top.average) !== null ? { name: top.name, average: Number(top.average) } : null,
  };
}
/** What a conversation is called: its AI title, else when it took place. */
export function chatTitle(card: ConversationCard): string {
  return card.analysis?.title ?? (card.awaiting_review ? "Waiting for review" : `Chat at ${istTime(card.created_at)}`);
}

// ---------------------------------------------------------------------------
// Filters live in the URL so a filtered list can be shared and reopened.
export type ChatFilters = Readonly<{
  q?: string; branch_id?: string; employee_id?: string; date_from?: string; date_to?: string; stage?: ConversationStage; outcome?: ChatOutcome | "unknown";
  review?: "waiting" | "flagged"; min_score?: number; max_score?: number; min_minutes?: number; max_minutes?: number;
}>;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Filter key → its name in the address. */
const FILTER_PARAMS = { q: "q", branch_id: "store", employee_id: "employee", date_from: "from", date_to: "to", stage: "stage", outcome: "outcome", review: "review",
  min_score: "min_score", max_score: "max_score", min_minutes: "min_min", max_minutes: "max_min" } as const satisfies Record<keyof ChatFilters, string>;
/** Unknown or malformed parameters are dropped, never sent to the server. */
export function chatFiltersFromQuery(search: string | URLSearchParams): ChatFilters {
  const params = typeof search === "string" ? new URLSearchParams(search) : search;
  const get = (key: keyof ChatFilters) => params.get(FILTER_PARAMS[key])?.trim() || undefined;
  const id = (key: "branch_id" | "employee_id") => { const value = get(key); return value && UUID.test(value) ? value : undefined; };
  const date = (key: "date_from" | "date_to") => { const value = get(key); return value && DATE.test(value) && Number.isFinite(Date.parse(value)) ? value : undefined; };
  const bounded = (key: "min_score" | "max_score" | "min_minutes" | "max_minutes", max: number) => { const value = Number(get(key) ?? NaN); return value >= 0 && value <= max ? value : undefined; };
  const filters: { [K in keyof ChatFilters]: ChatFilters[K] | undefined } = {
    q: get("q")?.slice(0, 100), branch_id: id("branch_id"), employee_id: id("employee_id"), date_from: date("date_from"), date_to: date("date_to"),
    stage: CONVERSATION_STAGES.find((value) => value === get("stage")), outcome: ([...CHAT_OUTCOMES, "unknown"] as const).find((value) => value === get("outcome")),
    review: (["waiting", "flagged"] as const).find((value) => value === get("review")),
    min_score: bounded("min_score", 100), max_score: bounded("max_score", 100), min_minutes: bounded("min_minutes", 240), max_minutes: bounded("max_minutes", 240),
  };
  return Object.fromEntries(Object.entries(filters).filter(([, value]) => value !== undefined)) as ChatFilters; // Only defined, checked fields are left.
}
export function chatFiltersToQuery(filters: ChatFilters): string {
  const params = new URLSearchParams();
  for (const key of Object.keys(FILTER_PARAMS) as (keyof ChatFilters)[]) { const value = filters[key]; if (value !== undefined && value !== "") params.set(FILTER_PARAMS[key], String(value)); }
  const query = params.toString();
  return query ? `?${query}` : "";
}

// ---------------------------------------------------------------------------
// Time helpers. The business runs on India time (IST, no daylight saving).
const IST_OFFSET_MS = 330 * 60 * 1000;
export function istDateKey(value: string | Date): string {
  const time = typeof value === "string" ? Date.parse(value) : value.getTime();
  return new Date(time + IST_OFFSET_MS).toISOString().slice(0, 10);
}
export function istDayLabel(key: string, now: Date = new Date()): string {
  const today = istDateKey(now);
  const yesterday = istDateKey(new Date(now.getTime() - 86_400_000));
  if (key === today) return "Today";
  if (key === yesterday) return "Yesterday";
  return new Date(`${key}T00:00:00Z`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
}
export function groupByIstDay<T extends { created_at: string }>(items: readonly T[], now: Date = new Date()): readonly Readonly<{ key: string; label: string; items: readonly T[] }>[] {
  const groups = new Map<string, T[]>();
  for (const item of items) { const key = istDateKey(item.created_at); groups.set(key, [...(groups.get(key) ?? []), item]); }
  return [...groups.entries()].map(([key, grouped]) => ({ key, label: istDayLabel(key, now), items: grouped }));
}
export function istTime(value: string): string {
  return new Date(value).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" });
}
/** "45 sec", "4 min", "1 h 05 min". */
export function formatDuration(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 60) return `${seconds} sec`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")} min`;
}
/** Hours with one decimal for totals ("3.5 h"), minutes below an hour. */
export function formatRecordedTotal(ms: number): string {
  if (ms < 3_600_000) return formatDuration(ms);
  return `${(ms / 3_600_000).toFixed(1)} h`;
}

// ---------------------------------------------------------------------------
const arrived = (card: ConversationCard) => (card.duration_ms ? `${formatDuration(card.duration_ms)} has` : "nothing has");
/** One plain status line for a conversation card. */
export type ConversationStatusText = Readonly<{ label: string; tone: "neutral" | "progress" | "success" | "attention"; detail: string | null }>;
export function conversationStatus(card: ConversationCard): ConversationStatusText {
  if (card.retention_expired) return { label: "Removed", tone: "neutral", detail: "Audio and transcript were removed after the retention period." };
  switch (card.stage) {
    case "recording": return { label: card.status === "paused" ? "Paused" : "Recording", tone: "progress", detail: `${card.status === "paused" ? "Paused" : "Being recorded now"}. The text and the review come after Finish and save.` };
    case "saving": return { label: "Saving", tone: "progress", detail: `The recording is still being sent: ${arrived(card)} arrived so far.` };
    case "processing": return card.transcript_ready
      ? { label: "Processing", tone: "progress", detail: "Saved completely. The review is being prepared." }
      : { label: "Processing", tone: "progress", detail: "Saved completely. The audio is being turned into text; the review follows." };
    case "needs_attention":
      // Nobody pressed Finish, or its audio is still on the way: the device that recorded it has the rest.
      if (!card.capture_ended_at && card.error_reason === "capture_interrupted") return { label: "Not finished", tone: "attention", detail: `This recording is not finished: ${arrived(card)} arrived so far. Open JewelOS on the device that recorded it. It sends the rest by itself; then press Finish and save there.` };
      return { label: "Needs attention", tone: "attention", detail: ATTENTION_REASON[card.error_reason ?? ""] ?? "Something went wrong with this recording. Open it for details." };
    case "ready":
      if (card.awaiting_review) return { label: "Ready", tone: "success", detail: "Your manager is reviewing the summary." };
      if (!card.transcript_ready) return { label: "Ready", tone: "success", detail: "Saved. No speech was found to transcribe." };
      return { label: "Ready", tone: "success", detail: null };
  }
}
/** One scale for a conversation, a person and a store. */
export type ScoreBand = "excellent" | "good" | "average" | "below";
export function scoreBand(score: number): ScoreBand {
  return score >= 80 ? "excellent" : score >= 65 ? "good" : score >= 50 ? "average" : "below";
}
export const SCORE_BAND_LABEL: Readonly<Record<ScoreBand, string>> = { excellent: "Excellent", good: "Good", average: "Average", below: "Below average" };

// ---------------------------------------------------------------------------
export type NextAction = Readonly<{ session_id: string; analysis_id: string; action_index: number; action: string; reason: string | null; created_at: string }>;
export type TodayCounts = Readonly<{ total: number; recording: number; saving: number; processing: number; ready: number; needs_attention: number; recorded_ms: number }>;
export type TodayView = Readonly<{
  pilot_enabled: boolean; has_capture_permission: boolean; can_record: boolean; analysis_enabled: boolean; retention_days: number; consent_version: string; is_reviewer: boolean;
  today: TodayCounts; recent: readonly ConversationCard[];
  coaching: Readonly<{ reviewed: number; average_score: number | null; strength: Readonly<{ label: string; average: number }> | null; focus: Readonly<{ label: string; average: number }> | null; tip: Readonly<{ text: string; reason: string | null }> | null }>;
  next_actions: readonly NextAction[]; review_queue: number | null;
}>;
const label = (value: unknown) => (isObject(value) && isString(value.label) && num(value.average) !== null ? { label: value.label, average: Number(value.average) } : null);
export function parseToday(raw: unknown): TodayView {
  if (!isObject(raw) || typeof raw.can_record !== "boolean" || !isObject(raw.today) || !Array.isArray(raw.recent) || !Array.isArray(raw.next_actions) || !isObject(raw.coaching)) throw new Error("invalid_today");
  const t = raw.today; const c = raw.coaching;
  const count = (key: string) => num(t[key]) ?? 0;
  return {
    pilot_enabled: raw.pilot_enabled === true, has_capture_permission: raw.has_capture_permission === true, can_record: raw.can_record,
    analysis_enabled: raw.analysis_enabled === true, retention_days: num(raw.retention_days) ?? 7, consent_version: isString(raw.consent_version) ? raw.consent_version : "pilot-v1",
    is_reviewer: raw.is_reviewer === true,
    today: { total: count("total"), recording: count("recording"), saving: count("saving"), processing: count("processing"), ready: count("ready"), needs_attention: count("needs_attention"), recorded_ms: count("recorded_ms") },
    recent: raw.recent.map(parseConversationCard),
    coaching: {
      reviewed: num(c.reviewed) ?? 0, average_score: num(c.average_score), strength: label(c.strength), focus: label(c.focus),
      tip: isObject(c.tip) && isString(c.tip.text) ? { text: c.tip.text, reason: isString(c.tip.reason) ? c.tip.reason : null } : null,
    },
    next_actions: raw.next_actions.flatMap((item) => isObject(item) && isString(item.session_id) && isString(item.analysis_id) && num(item.action_index) !== null && isString(item.action) && isDate(item.created_at)
      ? [{ session_id: item.session_id, analysis_id: item.analysis_id, action_index: Number(item.action_index), action: item.action, reason: isString(item.reason) ? item.reason : null, created_at: item.created_at }] : []),
    review_queue: num(raw.review_queue),
  };
}

// ---------------------------------------------------------------------------
// Action items (0650): every suggested next action and what happened to it.
export const ACTION_STATES = ["open", "assigned", "done"] as const;
export type ActionState = (typeof ACTION_STATES)[number];
export const ACTION_STATE_LABEL: Readonly<Record<ActionState, string>> = { open: "To do", assigned: "Assigned", done: "Done" };
export type ActionTiming = "today" | "this_week" | "later";
export const ACTION_TIMING_LABEL: Readonly<Record<ActionTiming, string>> = { today: "Do today", this_week: "This week", later: "Later" };
export type ActionItem = Readonly<{
  session_id: string; created_at: string; employee_name: string | null; branch_name: string | null; title: string | null; analysis_id: string; action_index: number;
  action: string; reason: string | null; channel: string | null; timing: ActionTiming | null; state: ActionState; marked: boolean;
  task_id: string | null; fms_instance_id: string | null; owner_name: string | null; due_at: string | null;
}>;
export type ActionPage = Readonly<{ is_reviewer: boolean; counts: Readonly<Record<ActionState | "overdue", number>>; rows: readonly ActionItem[] }>;
export const actionTiming = (value: unknown): ActionTiming | null => (["today", "this_week", "later"] as const).find((item) => item === value) ?? null;
export function parseActionPage(raw: unknown): ActionPage {
  if (!isObject(raw) || !Array.isArray(raw.rows) || !isObject(raw.counts)) throw new Error("invalid_action_page");
  return {
    is_reviewer: raw.is_reviewer === true, counts: numbers(raw.counts, ["open", "assigned", "done", "overdue"] as const),
    rows: raw.rows.map((r) => {
      const state = isObject(r) ? ACTION_STATES.find((value) => value === r.state) : undefined;
      if (!isObject(r) || !state || !isString(r.session_id) || !isString(r.analysis_id) || !isString(r.action) || !isDate(r.created_at) || num(r.action_index) === null) throw new Error("invalid_action_item");
      return { session_id: r.session_id, created_at: r.created_at, employee_name: text(r.employee_name), branch_name: text(r.branch_name), title: text(r.title), analysis_id: r.analysis_id,
        action_index: Number(r.action_index), action: r.action, reason: text(r.reason), channel: text(r.channel), timing: actionTiming(r.timing), state, marked: r.marked === true,
        task_id: text(r.task_id), fms_instance_id: text(r.fms_instance_id), owner_name: text(r.owner_name), due_at: isDate(r.due_at) ? r.due_at : null };
    }),
  };
}

// ---------------------------------------------------------------------------
// Device tracking (0650). Online = in contact within 15 minutes; a quiet phone may simply be closed.
export const RECORDING_STATES_LABEL = { recording: "Recording", paused: "Paused", saving: "Saving", interrupted: "Interrupted", idle: "Not recording" } as const;
export type DeviceRecording = keyof typeof RECORDING_STATES_LABEL;
export type DeviceRow = Readonly<{
  device_id: string; name: string | null; code: string; employee_name: string; branch_name: string; can_manage: boolean; online: boolean; recording: DeviceRecording;
  online_ms: number; recorded_ms: number; sessions: number; battery_percent: number | null; battery_charging: boolean; battery_at: string | null; last_seen_at: string; open_session_id: string | null;
}>;
export type DevicePage = Readonly<{
  total: number; rows: readonly DeviceRow[];
  summary: Readonly<{ devices: number; active: number; moderate: number; none: number; average_recorded_ms: number; online: number; interrupted: number; top: string | null }>;
}>;
export function parseDevicePage(raw: unknown): DevicePage {
  if (!isObject(raw) || !Array.isArray(raw.rows) || num(raw.total) === null || !isObject(raw.summary)) throw new Error("invalid_devices");
  return {
    total: Number(raw.total),
    summary: { ...numbers(raw.summary, ["devices", "active", "moderate", "none", "average_recorded_ms", "online", "interrupted"] as const), top: text(raw.summary.top) },
    rows: raw.rows.map((r) => {
      if (!isObject(r) || !isString(r.device_id) || !isDate(r.last_seen_at) || !isString(r.recording) || !(r.recording in RECORDING_STATES_LABEL)) throw new Error("invalid_device");
      return { device_id: r.device_id, name: text(r.name), code: text(r.code) ?? "", employee_name: text(r.employee_name) ?? "Salesperson", branch_name: text(r.branch_name) ?? "", can_manage: r.can_manage === true,
        online: r.online === true, recording: r.recording as DeviceRecording, // Checked above.
        online_ms: num(r.online_ms) ?? 0, recorded_ms: num(r.recorded_ms) ?? 0, sessions: num(r.sessions) ?? 0, battery_percent: num(r.battery_percent), battery_charging: r.battery_charging === true,
        battery_at: isDate(r.battery_at) ? r.battery_at : null, last_seen_at: r.last_seen_at, open_session_id: text(r.open_session_id) };
    }),
  };
}
/** "just now", "4 min ago", "2 h ago", "3 Nov". */
export function relativeTime(value: string, now: Date = new Date()): string {
  const minutes = Math.floor((now.getTime() - Date.parse(value)) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} h ago`;
  return new Date(value).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" });
}

function numbers<K extends string>(raw: unknown, keys: readonly K[]): Record<K, number> {
  const value = isObject(raw) ? raw : {};
  return Object.fromEntries(keys.map((key) => [key, num(value[key]) ?? 0])) as Record<K, number>; // Every key filled above.
}

export type NamedRef = Readonly<{ id: string; name: string }>;
export type WorkspaceSettings = Readonly<{
  can_configure: boolean; can_manage_versions: boolean;
  config: Readonly<{ enabled: boolean; retention_days: number; coaching_enabled: boolean; analysis_enabled: boolean; analysis_job_version: string; consent_version: string; employees: readonly NamedRef[]; branches: readonly NamedRef[] }>;
  choices: Readonly<{ employees: readonly Readonly<NamedRef & { branch_id: string | null }>[]; branches: readonly NamedRef[] }> | null;
  devices: Readonly<{ registered: number; seen_last_day: number }>;
  health: Readonly<{ transcription_waiting: number; transcription_failed_7d: number; analysis_waiting: number; analysis_failed_7d: number; oldest_waiting_at: string | null; last_transcript_at: string | null; last_analysis_at: string | null }>;
  models: readonly Readonly<{ provider: string; model: string; analyses: number; backup_used: number }>[];
  cost_tracked: boolean;
  /** Average sale value, used only for the estimated figures. */
  ticket: Readonly<{ inr: number | null; can_change: boolean }>;
}>;
const refs = (raw: unknown): NamedRef[] => (Array.isArray(raw) ? raw.flatMap((r) => (isObject(r) && isString(r.id) && isString(r.name) ? [{ id: r.id, name: r.name }] : [])) : []);
export function parseWorkspaceSettings(raw: unknown): WorkspaceSettings {
  if (!isObject(raw) || !isObject(raw.config) || typeof raw.can_configure !== "boolean") throw new Error("invalid_settings");
  const c = raw.config; const h = isObject(raw.health) ? raw.health : {}; const ch = raw.choices;
  return {
    can_configure: raw.can_configure, can_manage_versions: raw.can_manage_versions === true,
    config: {
      enabled: c.enabled === true, retention_days: num(c.retention_days) ?? 7, coaching_enabled: c.coaching_enabled === true, analysis_enabled: c.analysis_enabled === true,
      analysis_job_version: isString(c.analysis_job_version) ? c.analysis_job_version : "mk-sales-v1", consent_version: isString(c.consent_version) ? c.consent_version : "pilot-v1",
      employees: refs(c.employees), branches: refs(c.branches),
    },
    choices: isObject(ch) ? {
      employees: Array.isArray(ch.employees) ? ch.employees.flatMap((e) => (isObject(e) && isString(e.id) && isString(e.name) ? [{ id: e.id, name: e.name, branch_id: isString(e.branch_id) ? e.branch_id : null }] : [])) : [],
      branches: refs(ch.branches),
    } : null,
    devices: numbers(raw.devices, ["registered", "seen_last_day"] as const),
    health: {
      ...numbers(h, ["transcription_waiting", "transcription_failed_7d", "analysis_waiting", "analysis_failed_7d"] as const),
      oldest_waiting_at: isDate(h.oldest_waiting_at) ? h.oldest_waiting_at : null, last_transcript_at: isDate(h.last_transcript_at) ? h.last_transcript_at : null,
      last_analysis_at: isDate(h.last_analysis_at) ? h.last_analysis_at : null,
    },
    models: Array.isArray(raw.models) ? raw.models.flatMap((m) => (isObject(m) && isString(m.model) ? [{ provider: String(m.provider), model: m.model, analyses: num(m.analyses) ?? 0, backup_used: num(m.backup_used) ?? 0 }] : [])) : [],
    cost_tracked: raw.cost_tracked === true,
    ticket: { inr: num(isObject(raw.crm_outcomes) ? raw.crm_outcomes.estimated_ticket_inr : null), can_change: isObject(raw.crm_outcomes) && raw.crm_outcomes.can_change === true },
  };
}
/** The fixed redaction rules (recording_redact, 0379), described for people. */
export const REDACTION_RULES: readonly string[] = [
  "Email addresses", "UPI IDs", "PAN numbers", "Card numbers", "Aadhaar numbers", "Indian phone numbers",
];
