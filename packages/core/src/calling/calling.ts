/**
 * JewelOS Calling (migration 0588, docs/CALLING.md): calls from the Android app over the caller's own SIM, the
 * after-call sheet, calling lists and the call dashboard. These are the shared rules and shapes; the server checks
 * everything again.
 */
import type { Json } from "../database.types";

export const CALL_OUTCOMES = ["connected", "call_back", "no_answer", "busy", "switched_off", "not_reachable", "wrong_number"] as const;
export type CallOutcome = (typeof CALL_OUTCOMES)[number];

export const CALL_INTERESTS = ["hot", "warm", "cold", "not_interested"] as const;
export type CallInterest = (typeof CALL_INTERESTS)[number];

export const CALL_LIST_PURPOSES = ["follow_up", "enquiry", "offer", "not_bought", "birthday", "anniversary", "exhibition", "referral", "other"] as const;
export type CallListPurpose = (typeof CALL_LIST_PURPOSES)[number];

/** The follow-up kinds of customer.follow_ups (migration 0406). */
export type CallFollowUpKind = "hot" | "cold" | "three_month" | "call_later" | "retry" | "no_show" | "not_bought" | "other";

export type CallDirection = "outbound" | "inbound";
export type CallStatus = "dialing" | "ended" | "saved";
export type CallRecordingStatus = "none" | "pending" | "uploaded" | "failed" | "not_found";

/** Seconds the queue counts down before it dials the next client (Runo's auto-dial). */
export const AUTO_DIAL_SECONDS = 5;

/** A calling list tries a client this many times before it gives up (the server decides; this is for the screens). */
export const CALL_LIST_MAX_ATTEMPTS = 3;

/** The two outcomes where the client was reached. */
export function isConnectedOutcome(outcome: CallOutcome | null | undefined): boolean {
  return outcome === "connected" || outcome === "call_back";
}

export function callOutcomeLabel(outcome: CallOutcome | null | undefined): string {
  switch (outcome) {
    case "connected": return "Connected";
    case "call_back": return "Asked to call back";
    case "no_answer": return "No answer";
    case "busy": return "Busy";
    case "switched_off": return "Switched off";
    case "not_reachable": return "Not reachable";
    case "wrong_number": return "Wrong number";
    default: return "Not saved";
  }
}

export function callInterestLabel(interest: CallInterest | null | undefined): string | null {
  switch (interest) {
    case "hot": return "Hot";
    case "warm": return "Warm";
    case "cold": return "Cold";
    case "not_interested": return "Not interested";
    default: return null;
  }
}

export function callListPurposeLabel(purpose: CallListPurpose): string {
  switch (purpose) {
    case "follow_up": return "Follow-up";
    case "enquiry": return "Enquiry";
    case "offer": return "Offer";
    case "not_bought": return "Not bought";
    case "birthday": return "Birthday";
    case "anniversary": return "Anniversary";
    case "exhibition": return "Exhibition";
    case "referral": return "Referral";
    default: return "Other";
  }
}

/** The outcome the phone's report suggests, so the sheet opens on the likely answer. */
export function suggestedOutcome(call: Readonly<{ answered: boolean | null; duration_seconds: number | null }>): CallOutcome | null {
  if (call.answered === null) return null;
  return call.answered && (call.duration_seconds ?? 0) > 0 ? "connected" : "no_answer";
}

/**
 * The follow-up the sheet offers for an outcome: a hot client in two days, a warm one in a week, a cold one in three
 * months, "call back" and not reached later today (in two hours, at least the next hour), interested-not and a wrong
 * number none. People can change or remove it.
 */
export function suggestedFollowUp(outcome: CallOutcome | null, interest: CallInterest | null, now: Date = new Date()): Readonly<{ kind: CallFollowUpKind; dueAt: Date }> | null {
  const at = (hours: number) => new Date(now.getTime() + hours * 3_600_000);
  const days = (count: number, hour = 11) => {
    // 11:00 in India, `count` days from today there.
    const india = new Date(now.getTime() + 330 * 60_000);
    const day = Date.UTC(india.getUTCFullYear(), india.getUTCMonth(), india.getUTCDate() + count, hour, 0) - 330 * 60_000;
    return new Date(day);
  };
  if (!outcome || outcome === "wrong_number") return null;
  if (outcome === "call_back") return { kind: "call_later", dueAt: at(2) };
  if (!isConnectedOutcome(outcome)) return { kind: "retry", dueAt: at(2) };
  switch (interest) {
    case "hot": return { kind: "hot", dueAt: days(2) };
    case "warm": return { kind: "call_later", dueAt: days(7) };
    case "cold": return { kind: "three_month", dueAt: days(90) };
    case "not_interested": return null;
    default: return null;
  }
}

/** Connected calls out of outgoing calls, as a whole percentage; null with no calls. */
export function connectRate(outbound: number, connected: number): number | null {
  if (!Number.isFinite(outbound) || outbound <= 0) return null;
  return Math.round((Math.max(0, connected) / outbound) * 100);
}

/** 3725 -> "1 h 2 min"; 125 -> "2 min 5 s"; 0 -> "0 min". For talk-time totals. */
export function talkTimeLabel(seconds: number | null | undefined): string {
  const whole = Math.max(0, Math.round(seconds ?? 0));
  const hours = Math.floor(whole / 3600), minutes = Math.floor((whole % 3600) / 60), rest = whole % 60;
  if (hours) return `${hours} h${minutes ? ` ${minutes} min` : ""}`;
  if (minutes) return `${minutes} min${rest ? ` ${rest} s` : ""}`;
  return rest ? `${rest} s` : "0 min";
}

/** Client IDs and numbers pasted into "Add clients", one per line or separated by commas; repeats once. */
export function parseCallListEntries(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of text.split(/[\n,;\t]+/)) {
    const entry = raw.trim();
    if (!entry) continue;
    const key = /^mk/i.test(entry) ? entry.toUpperCase() : entry.replace(/\D/g, "");
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(/^mk/i.test(entry) ? entry.toUpperCase() : entry);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// Shapes the calling functions return (migration 0588).
// ---------------------------------------------------------------------------------------------------------------------
export type CallFollowUp = Readonly<{ code: string; kind: CallFollowUpKind; due_at: string; status: string }>;

export type CallRecord = Readonly<{
  id: string; code: string; direction: CallDirection; status: CallStatus; phone: string;
  client: Readonly<{ code: string; name: string | null; do_not_call: boolean }>;
  staff: string | null; staff_id: string;
  dialed_at: string; started_at: string | null; ended_at: string | null;
  answered: boolean | null; duration_seconds: number | null;
  recording_status: CallRecordingStatus; recording_path: string | null;
  outcome: CallOutcome | null; interest: CallInterest | null; outcome_label: string | null; device_outcome: string;
  notes: string | null; saved_at: string | null; interaction_code: string | null;
  follow_up: CallFollowUp | null;
  list: Readonly<{ id: string; code: string; name: string; form_template_id: string | null; form_name: string | null }> | null;
  list_item_id: string | null; form_submission_id: string | null;
}>;

export type CallStart = Readonly<{ call: CallRecord; dial: string }>;

export type CallListItem = Readonly<{
  id: string; list_id: string; status: "pending" | "done" | "skipped"; position: number; attempts: number;
  last_outcome: CallOutcome | null; last_outcome_label: string | null; next_attempt_at: string | null; skip_reason: string | null;
  assigned_to: string | null; assigned_to_name: string | null;
  client: Readonly<{ code: string; name: string | null; city: string | null; do_not_call: boolean; last_contacted_at: string | null; segment: string | null; phone: string | null }>;
  open_follow_up: Readonly<{ kind: CallFollowUpKind; due_at: string; reason: string | null }> | null;
}>;

export type CallQueue = Readonly<{
  next: CallListItem | null;
  upcoming: readonly CallListItem[];
  lists: readonly Readonly<{ id: string; name: string; pending: number; due: number }>[];
  today: Readonly<{ calls: number; connected: number; talk_seconds: number; unsaved: number }>;
  unsaved: readonly CallRecord[];
}>;

export type CallSaveResult = Readonly<{ call: CallRecord; next: CallListItem | null }>;

export type CallList = Readonly<{
  id: string; code: string; name: string; purpose: CallListPurpose; status: "active" | "paused" | "closed"; notes: string | null; version: number;
  form_template_id: string | null; form_name: string | null; created_by: string | null; created_at: string;
  total: number; pending: number; done: number; skipped: number; mine_pending: number; callers: number;
}>;

export type CallLists = Readonly<{ can_manage: boolean; lists: readonly CallList[] }>;

export type CallListAddResult = Readonly<{ added: number; already: number; do_not_call: number; not_found: readonly string[] }>;

export type CallOptions = Readonly<{
  can_make: boolean; can_manage: boolean; can_review: boolean; me: string;
  staff: readonly Readonly<{ id: string; name: string }>[];
  forms: readonly Readonly<{ id: string; name: string }>[];
}>;

export type CallDashboardPerson = Readonly<{
  staff_id: string; name: string | null; calls: number; outbound: number; outbound_connected: number; inbound: number;
  connected: number; talk_seconds: number; saved: number; interested: number; recordings: number;
  first_call_at: string | null; last_call_at: string | null;
}>;

export type CallDashboard = Readonly<{
  timezone: string; can_review: boolean;
  totals: Readonly<{ calls: number; outbound: number; inbound: number; missed: number; connected: number; outbound_connected: number;
    talk_seconds: number; recordings: number; saved: number; interested: number; follow_ups: number }>;
  people: readonly CallDashboardPerson[];
  outcomes: Readonly<Partial<Record<CallOutcome | "unsaved", number>>>;
  days: readonly Readonly<{ day: string; calls: number; connected: number }>[];
}>;

export type CallLogPage = Readonly<{ total: number; rows: readonly CallRecord[] }>;

export type CallFilters = Readonly<{
  from?: string | undefined; to?: string | undefined; staff?: string | undefined; list?: string | undefined;
  direction?: CallDirection | "missed" | undefined; outcome?: CallOutcome | "unsaved" | undefined; recording?: "yes" | undefined; q?: string | undefined;
}>;

export type CallerId = Readonly<{
  client: Readonly<{ code: string; name: string | null; city: string | null; segment: string | null; last_contacted_at: string | null; last_purchase_at: string | null }>;
  last_contact: Readonly<{ occurred_at: string; channel: string; outcome: string | null; staff: string | null }> | null;
  open_follow_up: Readonly<{ kind: CallFollowUpKind; due_at: string; reason: string | null }> | null;
}>;

export type InteractionCall = Readonly<{
  id: string; code: string; direction: CallDirection; answered: boolean | null; duration_seconds: number | null;
  recording_status: CallRecordingStatus; can_play: boolean; recording_path: string | null;
}>;

/** One ended call the phone reports (crm_*_call_report). */
export type CallReportEntry = Readonly<{
  entry_id: string; call_id?: string | null; direction: CallDirection; phone?: string | null;
  started_at?: string | null; ended_at?: string | null; duration_seconds?: number; answered?: boolean;
  recording?: Readonly<{ mime: string; bytes: number }> | null;
}>;

export type CallReportResult = Readonly<{
  entry_id: string; action: "upload" | "done" | "dropped"; reason?: string; call_id?: string;
  upload_path?: string | null; mime?: string | null; client_code?: string; needs_outcome?: boolean;
}>;

/** The after-call sheet as the server takes it. */
export type CallSheet = Readonly<{
  outcome: CallOutcome; interest?: CallInterest | null; notes?: string | null;
  follow_up?: Readonly<{ kind: CallFollowUpKind; due_at: string; reason?: string | null }> | null;
  form_submission_id?: string | null;
}>;

/** The sheet as JSON for the server: absent parts are left out. */
export function callSheetPayload(sheet: CallSheet): Json {
  const payload: Record<string, Json> = { outcome: sheet.outcome };
  if (sheet.interest && isConnectedOutcome(sheet.outcome)) payload.interest = sheet.interest;
  const notes = sheet.notes?.trim();
  if (notes) payload.notes = notes;
  if (sheet.follow_up) payload.follow_up = { kind: sheet.follow_up.kind, due_at: sheet.follow_up.due_at, ...(sheet.follow_up.reason?.trim() ? { reason: sheet.follow_up.reason.trim() } : {}) };
  if (sheet.form_submission_id) payload.form_submission_id = sheet.form_submission_id;
  return payload;
}

/** Only the filters that are set go to the server. */
export function callFilterPayload(filters: CallFilters): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(filters)) if (typeof value === "string" && value.trim()) out[key] = value.trim();
  return out;
}
