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
  /** Null for a call with a number that is not a client (migration 0592): kept in its person's Call log only. */
  client: Readonly<{ code: string; name: string | null; do_not_call: boolean }> | null;
  /** For a number that is not a client: the JewelOS user who has it, if any. */
  contact?: Readonly<{ staff: string | null }> | null;
  /** The person rejected the incoming call (migration 0592). */
  rejected?: boolean;
  staff: string | null; staff_id: string;
  dialed_at: string; started_at: string | null; ended_at: string | null;
  answered: boolean | null; duration_seconds: number | null;
  recording_status: CallRecordingStatus; recording_path: string | null;
  outcome: CallOutcome | null; interest: CallInterest | null; outcome_label: string | null; device_outcome: string;
  notes: string | null; saved_at: string | null; interaction_code: string | null;
  follow_up: CallFollowUp | null;
  list: Readonly<{ id: string; code: string; name: string; form_template_id: string | null; form_name: string | null }> | null;
  list_item_id: string | null; form_submission_id: string | null;
  channel?: "phone" | "whatsapp"; offer?: Readonly<{ id: string; name: string }> | null;
  /** The Forms Library form linked for every call's sheet (migration 0595); a list's own form comes first. */
  /** Since 0624 with `autofill`: which question each call source fills (Calls > Settings). */
  interaction_form?: Readonly<{ id: string; name: string; autofill?: unknown }> | null;
}>;

export type CallStart = Readonly<{ call: CallRecord; dial: string }>;

export type CallListItem = Readonly<{
  id: string; list_id: string; status: "pending" | "done" | "skipped"; position: number; attempts: number;
  last_outcome: CallOutcome | null; last_outcome_label: string | null; next_attempt_at: string | null; skip_reason: string | null;
  assigned_to: string | null; assigned_to_name: string | null;
  client: Readonly<{ code: string; name: string | null; city: string | null; do_not_call: boolean; last_contacted_at: string | null; segment: string | null; phone: string | null;
    first_seen_at?: string | null; first_source?: string | null; interaction_count?: number | null; first_purchase_at?: string | null; last_purchase_at?: string | null;
    birthday?: string | null; anniversary?: string | null; occupation?: string | null; communication_preference?: string | null }>;
  open_follow_up: Readonly<{ kind: CallFollowUpKind; due_at: string; reason: string | null }> | null;
  offer?: Readonly<{ id: string; name: string }> | null;
  recent?: readonly Readonly<{ occurred_at: string; channel: string; outcome: string | null; notes: string | null; staff: string | null; branch: string | null }>[];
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
  can_make: boolean; can_manage: boolean; can_review: boolean; can_upload?: boolean; can_insights?: boolean;
  /** Migration 0591: the calling report's CSV, and Client 360 (CRM access). */
  can_export?: boolean; can_open_clients?: boolean; me: string;
  /** Migration 0595: "Link the interaction form", and the form linked. */
  can_link_form?: boolean; interaction_form?: Readonly<{ id: string; name: string; autofill?: unknown }> | null;
  /** Migration 0596: "Delete calls". */
  can_delete?: boolean;
  staff: readonly Readonly<{ id: string; name: string }>[];
  forms: readonly Readonly<{ id: string; name: string }>[];
  offers?: readonly Readonly<{ id: string; name: string }>[];
}>;

export type CallDashboardPerson = Readonly<{
  staff_id: string; name: string | null; calls: number; outbound: number; outbound_connected: number; inbound: number;
  connected: number; talk_seconds: number; saved: number; interested: number; recordings: number;
  first_call_at: string | null; last_call_at: string | null;
}>;

export type CallDashboard = Readonly<{
  timezone: string; can_review: boolean;
  totals: Readonly<{ calls: number; outbound: number; inbound: number; missed: number; connected: number; outbound_connected: number;
    talk_seconds: number; recordings: number; saved: number; interested: number; follow_ups: number; whatsapp?: number }>;
  people: readonly CallDashboardPerson[];
  outcomes: Readonly<Partial<Record<CallOutcome | "unsaved", number>>>;
  days: readonly Readonly<{ day: string; calls: number; connected: number }>[];
}>;

export type CallLogPage = Readonly<{ total: number; rows: readonly CallRecord[] }>;

export type CallFilters = Readonly<{
  from?: string | undefined; to?: string | undefined; staff?: string | undefined; list?: string | undefined;
  direction?: CallDirection | "missed" | "rejected" | undefined; outcome?: CallOutcome | "unsaved" | undefined; recording?: "yes" | undefined; q?: string | undefined;
  offer?: string | undefined; channel?: "phone" | "whatsapp" | undefined;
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
  started_at?: string | null; ended_at?: string | null; duration_seconds?: number; answered?: boolean; rejected?: boolean;
  recording?: Readonly<{ mime: string; bytes: number }> | null;
  /** The phone still looks for the recording (migration 0595): the call is not "without recording" yet. */
  recording_wait?: boolean;
  /** The row of the phone's history that is this call (migration 0657), so no other row is taken for it. */
  log_id?: string;
  /** The SIM of the call, under this phone's own key (app 7, migration 0665). */
  sim?: string;
}>;

export type CallReportResult = Readonly<{
  entry_id: string; action: "upload" | "done" | "dropped"; reason?: string; call_id?: string;
  upload_path?: string | null; mime?: string | null; client_code?: string; needs_outcome?: boolean;
  /** A colleague's number (migration 0595). */
  colleague?: boolean;
  /** The call itself, for one that just ended and waits for its form (migration 0633), so the form opens without asking again. */
  call?: CallRecord | null;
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

// ---------------------------------------------------------------------------------------------------------------------
// Phase 2 (migration 0590): offers, bulk upload, WhatsApp, the calling report, recording reading.
// ---------------------------------------------------------------------------------------------------------------------
export type CallChannel = "phone" | "whatsapp";
export type CallOffer = Readonly<{ id: string; name: string }>;

/** One row of a calling list file. */
export type CallUploadRow = Readonly<{ name: string; phone: string; offer: string; user: string }>;
export type CallUploadFile = Readonly<{ rows: readonly CallUploadRow[]; columns: Readonly<Record<keyof CallUploadRow, string | null>>; problem: string | null }>;

/** Rows sent per request, so a large file never meets the database's time limit. */
export const CALL_UPLOAD_CHUNK = 500;
export const CALL_UPLOAD_MAX_ROWS = 5000;

const COLUMN_NAMES: Readonly<Record<keyof CallUploadRow, readonly string[]>> = {
  name: ["client name", "customer name", "name", "client", "customer", "full name"],
  phone: ["mobile number", "phone number", "client number", "customer number", "contact number", "mobile", "phone", "number", "contact", "whatsapp", "mobile no"],
  offer: ["offer name", "offer", "campaign", "scheme", "promotion"],
  user: ["assigned to", "assign to", "user name", "user", "caller", "crm", "sales person", "salesperson", "employee", "staff", "agent"],
};

/** The cells of a CSV line, with quoted cells ("Shah, Ravi") and doubled quotes inside them. */
export function csvCells(line: string, delimiter: string): string[] {
  const cells: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i]!;
    if (quoted) {
      if (char === "\"" && line[i + 1] === "\"") { cell += "\""; i += 1; }
      else if (char === "\"") quoted = false;
      else cell += char;
    } else if (char === "\"") quoted = true;
    else if (char === delimiter) { cells.push(cell.trim()); cell = ""; }
    else cell += char;
  }
  cells.push(cell.trim());
  return cells;
}

/** Lines of a CSV, keeping line breaks inside quoted cells. */
function csvLines(text: string): string[] {
  const lines: string[] = [];
  let current = "";
  let quoted = false;
  for (const char of text.replace(/^\uFEFF/, "")) {
    if (char === "\"") quoted = !quoted;
    if ((char === "\n" || char === "\r") && !quoted) { if (current.trim()) lines.push(current); current = ""; continue; }
    current += char;
  }
  if (current.trim()) lines.push(current);
  return lines;
}

/**
 * Reads a calling list file (CSV from Excel or Google Sheets; comma, semicolon or tab). The first line names the
 * columns: client name, number, offer and the person to call, in any order and with the usual names. The number is
 * required; the rest may be empty.
 */
export function parseCallUploadCsv(text: string): CallUploadFile {
  const none = { name: null, phone: null, offer: null, user: null };
  const lines = csvLines(text);
  if (lines.length < 2) return { rows: [], columns: none, problem: "The file needs a heading line and at least one row." };
  const head = lines[0]!;
  const delimiter = [",", ";", "\t"].reduce((best, candidate) => (head.split(candidate).length > head.split(best).length ? candidate : best), ",");
  const headers = csvCells(head, delimiter).map((cell) => cell.toLowerCase().replace(/[_.]+/g, " ").replace(/\s+/g, " ").trim());
  const index: Record<keyof CallUploadRow, number> = { name: -1, phone: -1, offer: -1, user: -1 };
  const taken = new Set<number>();
  for (const key of ["phone", "user", "offer", "name"] as const) {
    for (const wanted of COLUMN_NAMES[key]) {
      const found = headers.findIndex((header, at) => !taken.has(at) && header === wanted);
      if (found >= 0) { index[key] = found; taken.add(found); break; }
    }
  }
  const columns = Object.fromEntries((Object.keys(index) as (keyof CallUploadRow)[]).map((key) => [key, index[key] >= 0 ? csvCells(head, delimiter)[index[key]]! : null])) as Record<keyof CallUploadRow, string | null>;
  if (index.phone < 0) return { rows: [], columns, problem: "No column with the mobile number (call it Number, Mobile or Phone)." };
  const rows: CallUploadRow[] = [];
  for (const line of lines.slice(1)) {
    const cells = csvCells(line, delimiter);
    const cell = (key: keyof CallUploadRow) => (index[key] >= 0 ? (cells[index[key]] ?? "").trim() : "");
    if (!cells.some((value) => value)) continue;
    rows.push({ name: cell("name"), phone: cell("phone"), offer: cell("offer"), user: cell("user") });
  }
  if (!rows.length) return { rows, columns, problem: "The file has no rows." };
  if (rows.length > CALL_UPLOAD_MAX_ROWS) return { rows: [], columns, problem: `Upload up to ${CALL_UPLOAD_MAX_ROWS.toLocaleString("en-IN")} rows at a time.` };
  return { rows, columns, problem: null };
}

/** The people who share rows naming nobody, started where the last part stopped, so turns run on across parts. */
export function rotateSpread<T>(people: readonly T[], used: number): T[] {
  if (!people.length) return [];
  const start = used % people.length;
  return [...people.slice(start), ...people.slice(0, start)];
}

/** A thank-you after a call, ready to edit. */
export function thankYouMessage(clientName: string | null, offer: string | null): string {
  const first = (clientName ?? "").trim().split(/\s+/)[0] ?? "";
  return `Thank you for your time${first ? `, ${first}` : ""}. ${offer ? `As we discussed, the ${offer} is on now. ` : ""}We look forward to welcoming you at MK Jewels.`;
}

/** The WhatsApp address of a number (+91 98200 12345 -> https://wa.me/919820012345), with a message if given. */
export function whatsAppLink(dial: string, text?: string | null): string {
  const digits = dial.replace(/\D/g, "");
  return `https://wa.me/${digits}${text?.trim() ? `?text=${encodeURIComponent(text.trim())}` : ""}`;
}

export type CallUploadResult = Readonly<{
  list_id: string; list_code: string; upload_id: string; rows: number; added: number; new_clients: number; skipped: number;
  problems: readonly Readonly<{ row: number; problem: string; value: string }>[];
  by_person: readonly Readonly<{ name: string; count: number }>[];
}>;

export type CallPerformanceRow = Readonly<{
  staff_id: string | null; name: string | null; offer_id?: string | null; offer?: string | null;
  given: number; pending: number; calls: number; list_calls?: number; connected: number; positive: number; clients?: number; visited: number; bought: number;
}>;
export type CallPerformance = Readonly<{ can_review: boolean; rows: readonly CallPerformanceRow[]; people: readonly CallPerformanceRow[]; offers: readonly CallPerformanceRow[] }>;

/** The calling report as CSV, with no customer details (counts only). */
export function callPerformanceCsv(report: CallPerformance): string {
  const cell = (value: string | number | null | undefined) => {
    const text = value === null || value === undefined ? "" : String(value);
    return /[",\n]/.test(text) ? `"${text.replace(/"/g, "\"\"")}"` : text;
  };
  const head = ["Person", "Offer", "Clients given", "Still to call", "Calls", "Calls from the list", "Connected", "Positive", "Visited after the call", "Bought after the call"];
  const lines = report.rows.map((row) => [row.name ?? "Nobody", row.offer ?? "No offer", row.given, row.pending, row.calls, row.list_calls ?? 0, row.connected, row.positive, row.visited, row.bought].map(cell).join(","));
  return [head.join(","), ...lines].join("\n");
}

export type CallInsightRow = Readonly<{
  call: CallRecord;
  ai: Readonly<{ interest: "hot" | "warm" | "cold" | "not_interested" | "unknown" | null; outcome: string | null; visit_intent: boolean | null; visit_when: string | null;
    summary: string | null; evidence: readonly string[]; signals: readonly string[]; transcript: string | null; engine: string | null; read_at: string }>;
  interested: boolean; differs: boolean; unsaved: boolean;
}>;
export type CallInsights = Readonly<{
  counts: Readonly<{ all: number; interested: number; differs: number; unsaved: number; highlighted: number }>;
  total: number; rows: readonly CallInsightRow[];
}>;
export type CallInsightsSetup = Readonly<{ enabled: boolean; queued: number; counts: Readonly<Partial<Record<"pending" | "processing" | "done" | "failed" | "skipped", number>>> }>;

// ---------------------------------------------------------------------------------------------------------------------
// Calls as a section of its own (migration 0591, owner brief 2026-12-21), on the CRM V1 client database.
// ---------------------------------------------------------------------------------------------------------------------
export const CALLS_PATH = "/calls";
/** "settings" (migration 0596): the interaction form, for people with "Link the interaction form". */
export const CALLS_TABS = ["home", "allocations", "log", "follow_ups", "team", "diagnostics", "lists", "insights", "settings"] as const;
export type CallsTab = (typeof CALLS_TABS)[number];

/** The section's address for one tab (Home has none). */
export function callsTabPath(tab: CallsTab): string {
  return tab === "home" ? CALLS_PATH : `${CALLS_PATH}?tab=${tab}`;
}

/** The tab an address asks for; an unknown one is Home. */
export function callsTabOf(search: string): CallsTab {
  const tab = new URLSearchParams(search).get("tab");
  return (CALLS_TABS as readonly string[]).includes(tab ?? "") ? tab as CallsTab : "home";
}

export const CALL_PERIODS = [
  { value: "today", label: "Today" }, { value: "yesterday", label: "Yesterday" }, { value: "7d", label: "Last 7 days" }, { value: "30d", label: "Last 30 days" },
] as const;
export type CallPeriod = (typeof CALL_PERIODS)[number]["value"];

/** A whole percentage of a total, or null when there is nothing to divide. */
export function percentOf(part: number, total: number): number | null {
  return connectRate(total, part);
}

export type CallHome = Readonly<{
  period: Readonly<{ from: string; to: string }>; can_review: boolean; team: boolean; staff: string | null;
  totals: Readonly<{ calls: number; outbound: number; inbound: number; whatsapp: number; connected: number; not_connected: number; missed: number;
    talk_seconds: number; avg_talk_seconds: number; saved: number; unsaved: number; not_clients?: number; rejected?: number }>;
  /** Clients called in the period, by where their latest call left them. */
  customers: Readonly<{ total: number; interested: number; in_progress: number; won: number; lost: number; not_reached: number; unsaved: number }>;
  open: Readonly<{ allocations: number; follow_ups: number; missed: number; unsaved: number }>;
  offers: readonly Readonly<{ offer_id: string; name: string; calls: number; connected: number; interested: number; pending: number }>[];
  days: readonly Readonly<{ day: string; calls: number; connected: number }>[];
}>;

export type CallAllocation = CallListItem & Readonly<{ list_name: string; added_at: string; added_by_name: string | null }>;
export type CallAllocations = Readonly<{
  total: number; rows: readonly CallAllocation[];
  lists: readonly Readonly<{ id: string; name: string; pending: number }>[];
  /** Calls made that wait for the after-call sheet. */
  unsaved: readonly CallRecord[];
}>;
export type CallAllocationFilters = Readonly<{ q?: string | undefined; list?: string | undefined; offer?: string | undefined; staff?: string | undefined }>;

export type CallFollowUpRow = Readonly<{
  id: string; code: string; kind: CallFollowUpKind; due_at: string; reason: string | null; overdue: boolean;
  client: Readonly<{ code: string; name: string | null; city: string | null; do_not_call: boolean; phone: string | null }>;
}>;
export type CallFollowUps = Readonly<{ counts: Readonly<{ overdue: number; today: number; upcoming: number }>; rows: readonly CallFollowUpRow[] }>;
export type CallFollowUpWhen = "due" | "upcoming" | "all";

export type CallDialMode = "lookup" | "call" | "log" | "log_out";
export type CallDialResult = Readonly<{
  found: boolean; created?: boolean;
  client?: Readonly<{ code: string; name: string | null; city: string | null; do_not_call: boolean; last_contacted_at: string | null }>;
  call?: CallRecord; dial?: string;
}>;

export type CallTeamRow = Readonly<{
  id: string; name: string; assigned: number; called: number; pending: number; calls: number; connected: number; not_connected: number;
  interested: number; talk_seconds: number; whatsapp: number; missed: number; unsaved: number; follow_ups_due: number; last_call_at: string | null;
}>;
export type CallTeam = Readonly<{ period: Readonly<{ from: string; to: string }>; rows: readonly CallTeamRow[]; totals: Omit<CallTeamRow, "id" | "name" | "last_call_at"> }>;

/** A WhatsApp call the Android app saw in WhatsApp's notifications (Android only). */
export type WhatsAppCallEntry = Readonly<{
  entry_id: string; direction: CallDirection; phone: string | null; started_at: string; ended_at: string; duration_seconds: number; answered: boolean; sim?: string;
}>;

/** Digits typed on the dial pad as a number to look up: a 10-digit Indian mobile, or + and 8 to 15 digits. */
export function dialableNumber(typed: string): string | null {
  const plus = typed.trim().startsWith("+");
  const digits = typed.replace(/\D/g, "");
  if (plus) return digits.length >= 8 && digits.length <= 15 ? `+${digits}` : null;
  if (/^0?[6-9]\d{9}$/.test(digits)) return `+91${digits.slice(-10)}`;
  if (/^91[6-9]\d{9}$/.test(digits)) return `+${digits}`;
  return null;
}

/** How a call is named in a list: the client, a colleague (migration 0592), or the number. */
export function callPartyName(call: Pick<CallRecord, "client" | "contact" | "phone">): string {
  if (call.client) return call.client.name ?? call.client.code;
  if (call.contact?.staff) return `JewelOS: ${call.contact.staff}`;
  return call.phone.startsWith("+") || !/^\d+$/.test(call.phone) ? call.phone : `+${call.phone}`;
}

/**
 * Whether the person's phone history is taken (migrations 0615, 0616): "on" only with "Take calls from the phone's
 * history" and an office phone number in Users (any official number, 0628, that is not also their Personal mobile).
 */
export type PhoneHistoryState = "on" | "off" | "no_office_number" | "same_as_personal";
export type PhoneHistoryStatus = Readonly<{ status: PhoneHistoryState; officeNumber: string | null; /** Only calls on a SIM with an official number (migration 0665). */ byNumber?: true }>;

/** Reads calls_phone_history_status; anything unexpected is "off", so nothing is taken from the phone. */
export function parsePhoneHistoryStatus(value: unknown): PhoneHistoryStatus {
  const row = value !== null && typeof value === "object" ? value as Record<string, unknown> : {};
  const status = row.status === "on" || row.status === "no_office_number" || row.status === "same_as_personal" ? row.status : "off";
  return { status, officeNumber: status === "on" && typeof row.office_number === "string" ? row.office_number : null, ...(row.rule === "official_number" ? { byNumber: true as const } : {}) };
}

/** Whose phones' calls are taken (migration 0665): people chosen in Permission management, or calls on official numbers' SIMs. */
export type CallLogRule = "designation" | "official_number";
/** A SIM as the phone names it: a key that means nothing elsewhere, and its number where the SIM tells it. */
export type PhoneSim = Readonly<{ key: string; label: string; number?: string }>;
/** Whether each SIM has one of the person's official numbers; null while the person has not been asked. */
export type OfficeSims = Readonly<Record<string, boolean | null>>;
export type OfficeSimAnswer = Readonly<{ sims: OfficeSims; numbers: readonly Readonly<{ id: string; number: string }>[] }>;
const objectOf = (value: unknown): Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
export function parsePhoneSims(value: unknown): readonly PhoneSim[] {
  const list = objectOf(value).sims;
  return (Array.isArray(list) ? list : []).flatMap((item: unknown) => {
    const row = objectOf(item);
    return typeof row.key === "string" && /^[0-9a-f]{24}$/.test(row.key) ? [{ key: row.key, label: typeof row.label === "string" && row.label ? row.label : "SIM", ...(typeof row.number === "string" ? { number: row.number } : {}) }] : [];
  });
}
export function parseOfficeSims(value: unknown): OfficeSimAnswer {
  const row = objectOf(value);
  return {
    sims: Object.fromEntries(Object.entries(objectOf(row.sims)).map(([key, office]) => [key, typeof office === "boolean" ? office : null])),
    numbers: (Array.isArray(row.numbers) ? row.numbers : []).flatMap((item: unknown) => { const number = objectOf(item); return typeof number.id === "string" && typeof number.number === "string" ? [{ id: number.id, number: number.number }] : []; }),
  };
}
/** Every SIM in the phone has an official number: then a call whose SIM Android does not name has one too. */
export function allOfficeSims(sims: OfficeSims): boolean { const all = Object.values(sims); return all.length > 0 && all.every((office) => office === true); }
/**
 * What becomes of a call the phone found by itself: "take" it (with this SIM), "drop" it (another SIM's: it never leaves the
 * phone), or "wait" until its SIM is known.
 */
export function officeSimOf(call: Readonly<{ sim?: string | undefined; channel?: string | undefined }>, sims: OfficeSims): Readonly<{ act: "take"; sim: string } | { act: "drop" | "wait" }> {
  if (call.sim === "none") return { act: "drop" };
  if (call.sim) { const office = sims[call.sim]; return office === true ? { act: "take", sim: call.sim } : { act: office === false ? "drop" : "wait" }; }
  const [first] = Object.keys(sims);
  if (first && allOfficeSims(sims)) return { act: "take", sim: first };
  // WhatsApp names no SIM: on a phone with a personal SIM its calls stay there.
  return { act: call.channel === "whatsapp" && first && Object.values(sims).every((office) => office !== null) ? "drop" : "wait" };
}

/** A number that is both on the profile and in the official list names its person twice; once is enough. */
const onePerName = <T extends Readonly<{ name: string }>>(users: readonly T[]): T[] => users.filter((user, index) => users.findIndex((other) => other.name === user.name) === index);
/** An official number in Calls > Settings: its switch, who uses it and whether its SIM was found. */
export type CallNumberUserState = "sim" | "chosen" | "waiting" | "personal" | "no_access";
export const CALL_NUMBER_STATES: Readonly<Record<CallNumberUserState, string>> = {
  sim: "SIM found", chosen: "SIM chosen on the phone", waiting: "Waiting for their phone", personal: "Also their personal number, not logged", no_access: "Cannot open Calls, not logged",
};
export type CallLogNumber = Readonly<{ phone: string; owner: string; on: boolean; users: readonly Readonly<{ name: string; state: CallNumberUserState }>[] }>;
export type CallLogRuleSetup = Readonly<{ rule: CallLogRule; oldApps: number; unmatched: number; numbers: readonly CallLogNumber[] }>;
export function parseCallLogRule(value: unknown): CallLogRuleSetup {
  const row = objectOf(value);
  return {
    rule: row.rule === "official_number" ? "official_number" : "designation", oldApps: typeof row.old_apps === "number" ? row.old_apps : 0, unmatched: typeof row.unmatched === "number" ? row.unmatched : 0,
    numbers: (Array.isArray(row.numbers) ? row.numbers : []).flatMap((item: unknown) => {
      const number = objectOf(item);
      return typeof number.phone === "string" ? [{ phone: number.phone, owner: typeof number.owner === "string" ? number.owner : "", on: number.on === true,
        users: onePerName((Array.isArray(number.users) ? number.users : []).flatMap((entry: unknown) => { const user = objectOf(entry); return typeof user.name === "string" ? [{ name: user.name, state: typeof user.state === "string" && Object.hasOwn(CALL_NUMBER_STATES, user.state) ? user.state as CallNumberUserState : "waiting" as const }] : []; })) }] : [];
    }),
  };
}

/** Why a phone is not read: no official number, only the personal one, or a department or designation phone with nobody named for it (0628). */
export type OfficePhoneMissing = "none" | "same_as_personal" | "shared";
/** People with no office phone in Users (calls_office_phone_missing), for Who has access. */
export function parseOfficePhoneMissing(value: unknown): ReadonlyMap<string, OfficePhoneMissing> {
  const map = new Map<string, OfficePhoneMissing>();
  for (const item of Array.isArray(value) ? value : []) {
    const row = item !== null && typeof item === "object" ? item as Record<string, unknown> : {};
    if (typeof row.id === "string") map.set(row.id, row.status === "same_as_personal" || row.status === "shared" ? row.status : "none");
  }
  return map;
}

/** What kind of phone or browser the person uses JewelOS on (migration 0633). */
export type CallPhoneKind = "android_app" | "android_browser" | "iphone" | "computer";
/** The steps of "Allow call logging", in the order Android is asked. */
export const CALL_PHONE_STEPS = ["calls", "recordings", "whatsapp", "popup", "recorder"] as const;
export type CallPhoneStep = (typeof CALL_PHONE_STEPS)[number];
export const CALL_PHONE_STEP_LABELS: Readonly<Record<CallPhoneStep, string>> = {
  calls: "Call history", recordings: "Call recordings", whatsapp: "WhatsApp calls", popup: "Call form over any screen", recorder: "Phone app recording",
};
const CALL_PHONE_STATUS = {
  ready: "Working", partly: "Working, not everything allowed",
  not_allowed: "Call history not allowed on the phone", old_app: "Old app, needs the update", not_opened: "App not opened for 3 days",
  iphone: "iPhone, calls are added by hand", browser_only: "Uses the browser, app not installed", not_seen: "App not opened yet",
  no_office_number: "No office phone number in Users", same_as_personal: "Office number is the personal number",
  shared_number: "Shared office number, nobody named for it", not_chosen: "Not chosen for call history",
  sim_not_chosen: "Official SIM not chosen on the phone", no_office_sim: "No official SIM in this phone",
  no_right: "Not set up for calls", not_reported: "Has the app, waiting for it to be opened again",
} as const;
export type CallPhoneStatus = keyof typeof CALL_PHONE_STATUS;
/** Where a person uses JewelOS (migration 0651): the Android app, a phone's browser, only a computer, signed in from an unknown place, or never. */
export const CALL_PHONE_PLACES = { app: "On the app", phone_browser: "Phone browser", computer: "Computer only", unknown: "Signed in, device not known yet", none: "Never signed in" } as const;
export type CallPhonePlace = keyof typeof CALL_PHONE_PLACES;
/** One employee in Team > Phones: where they use JewelOS, whether their phone hands over its calls, and if not, why. */
export type CallTeamPhone = Readonly<{
  id: string; name: string; department: string | null; status: CallPhoneStatus; missing: readonly CallPhoneStep[]; seen_at: string | null; last_call_at: string | null; place: CallPhonePlace;
  /** Alerts are allowed on a phone or browser of theirs. */
  alerts: boolean;
  /** What stops the calls now, and what the app in the background said last (migration 0657); null before app 6. */
  issue: CallPhoneIssueKind | null; battery: boolean | null; checked_at: string | null; calls_on_phone: number | null; missing_calls: number | null;
}>;

/** What stops a person's calls (migration 0657, customer.call_phone_issues), and what to do about it. */
export const CALL_PHONE_ISSUES = {
  no_office_number: ["The office phone number is not right", "Set the office number in Users."],
  signed_out: ["Signed out of the app", "Ask them to sign in on their phone again."],
  old_app: ["Old app", "Ask them to open JewelOS and install the update."],
  not_allowed: ["Call history is not allowed on the phone", "Ask them to open JewelOS and press Allow."],
  sim_not_chosen: ["The official SIM is not chosen on the phone", "Ask them to open JewelOS and choose it."],
  silent: ["The phone has not answered for an hour", "It is off, has no internet, or the phone stopped JewelOS. Ask them to open JewelOS."],
  refused: ["Some calls could not be saved", "The phone keeps trying by itself."],
  missing: ["Some calls are missing", "The phone is sending them again."],
} as const satisfies Readonly<Record<string, readonly [problem: string, remedy: string]>>;
export type CallPhoneIssueKind = keyof typeof CALL_PHONE_ISSUES;
/** What to tell the person about their own phone. */
export const MY_PHONE_PROBLEMS: Readonly<Record<CallPhoneIssueKind, string>> = {
  no_office_number: "Your office number is not right in Users. Ask an admin to correct it.", signed_out: "This phone was signed out. Sign out and in again.", old_app: "This JewelOS app is old. Install the update.",
  not_allowed: "Call history is not allowed on this phone.", sim_not_chosen: "Choose which SIM has your official number.", silent: "This phone stopped sending its calls.",
  refused: "Some calls could not be saved. The phone tries again by itself.", missing: "Some calls are missing. The phone is sending them again.",
};
/** The first app that reports about its phone, for Call Diagnostics (migration 0668). */
export const DIAGNOSTICS_APP_VERSION = 8;
export type CallPhoneProblem = Readonly<{ id: string; person_id: string; name: string; department: string | null; kind: CallPhoneIssueKind; since: string }>;
const phoneIssueKind = (value: unknown): CallPhoneIssueKind | null => typeof value === "string" && Object.hasOwn(CALL_PHONE_ISSUES, value) ? value as CallPhoneIssueKind : null;
/** Reads calls_phone_problems_v1; a kind this app does not know yet is left out. */
export function parseCallPhoneProblems(value: unknown): readonly CallPhoneProblem[] {
  return (Array.isArray(value) ? value : []).flatMap((item: unknown) => {
    const row = item !== null && typeof item === "object" ? item as Record<string, unknown> : {};
    const kind = phoneIssueKind(row.kind);
    return kind && typeof row.id === "string" && typeof row.person_id === "string" && typeof row.name === "string" && typeof row.since === "string"
      ? [{ id: row.id, person_id: row.person_id, name: row.name, department: typeof row.department === "string" ? row.department : null, kind, since: row.since }] : [];
  });
}
export function callPhoneWorks(phone: Pick<CallTeamPhone, "status"> & Partial<Pick<CallTeamPhone, "issue">>): boolean { return (phone.status === "ready" || phone.status === "partly") && !phone.issue; }
/** What to show about a phone; for a phone with steps left, which ones. */
export function callPhoneLabel(phone: Pick<CallTeamPhone, "status" | "missing">): string {
  return phone.status === "partly" && phone.missing.length ? `Not allowed: ${phone.missing.map((step) => CALL_PHONE_STEP_LABELS[step]).join(", ")}` : CALL_PHONE_STATUS[phone.status];
}
/** Reads calls_team_phones; a status this app does not know yet is shown as not opened. */
export function parseCallTeamPhones(value: unknown): readonly CallTeamPhone[] {
  return (Array.isArray(value) ? value : []).flatMap((item: unknown) => {
    const row = item !== null && typeof item === "object" ? item as Record<string, unknown> : {};
    if (typeof row.id !== "string" || typeof row.name !== "string") return [];
    const text = (key: string) => typeof row[key] === "string" ? row[key] : null;
    const status = text("status"); const placed = text("place");
    return [{
      id: row.id, name: row.name, department: text("department"), status: status && Object.hasOwn(CALL_PHONE_STATUS, status) ? status as CallPhoneStatus : "not_seen",
      missing: CALL_PHONE_STEPS.filter((step) => Array.isArray(row.missing) && row.missing.includes(step)), seen_at: text("seen_at"), last_call_at: text("last_call_at"),
      place: placed && Object.hasOwn(CALL_PHONE_PLACES, placed) ? placed as CallPhonePlace : "unknown", alerts: row.alerts === true,
      issue: phoneIssueKind(row.issue), battery: typeof row.battery === "boolean" ? row.battery : null, checked_at: text("checked_at"),
      calls_on_phone: typeof row.calls_on_phone === "number" ? row.calls_on_phone : null, missing_calls: typeof row.missing_calls === "number" ? row.missing_calls : null,
    }];
  });
}

/** Calls a person adds themselves (migration 0633), for a phone that cannot hand over its own. */
export const ADDED_CALL_LIMIT = 20;
export type AddedCallKind = "outgoing" | "incoming" | "missed" | "no_answer";
export type AddedCall = Readonly<{ phone: string; name: string | null; kind: AddedCallKind; channel: "phone" | "whatsapp"; started_at: string; duration_seconds: number }>;
export type AddedCallsResult = Readonly<{ added: number; known: number; new_clients: number }>;
/** "Added 3 calls. 1 was already in the log." */
export function addedCallsMessage(result: AddedCallsResult): string {
  const known = result.known ? `${result.known} ${result.known === 1 ? "was" : "were"} already in the log.` : "";
  return [result.added ? `Added ${result.added} ${result.added === 1 ? "call" : "calls"}.` : "", known].filter(Boolean).join(" ");
}
