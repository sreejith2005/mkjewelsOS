/**
 * Call Diagnostics (migration 0668): what the JewelOS app says about its phone, joined with what the server knows, in plain
 * words. Logging, calling and recording are judged apart: one can work without the others. Never a number of a client, a name
 * from a call, a recording, an address or a secret.
 */
import { CALL_PHONE_ISSUES, type CallPhoneIssueKind } from "./calling";

export type PhonePermission = "granted" | "denied" | "blocked" | "not_asked" | "not_needed";
const PERMISSIONS = { call: "Make calls", phone_state: "Phone", call_log: "Call history", phone_numbers: "SIM numbers", recordings: "Audio files", contacts: "Contacts", notifications: "Notifications" } as const;
type PermissionKey = keyof typeof PERMISSIONS;

export type CallPhoneFacts = Readonly<{
  android: string | null; maker: string | null; model: string | null; app: string | null; bridge: number | null; answeredMs: number | null;
  permissions: Readonly<Partial<Record<PermissionKey, PhonePermission>>>; whatsapp: boolean | null; overlay: boolean | null;
  sim: string | null; sims: number | null; dialer: string | null; logging: boolean | null; registered: boolean | null; running: boolean | null;
  unrestricted: boolean | null; powerSave: boolean | null; restricted: boolean | null; bucket: string | null;
  syncOkAt: string | null; syncError: string | null; syncErrorAt: string | null; waiting: number | null;
  recorder: string | null; recordingFoundAt: string | null; error: Readonly<{ code: string; kind: string | null; at: string | null }> | null;
}>;

const object = (value: unknown): Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const text = (value: unknown): string | null => typeof value === "string" && value ? value : null;
const flag = (value: unknown): boolean | null => typeof value === "boolean" ? value : null;
const count = (value: unknown): number | null => typeof value === "number" && Number.isFinite(value) ? value : null;
/** The app counts milliseconds, the server answers with a time. */
const time = (value: unknown): string | null => typeof value === "number" && value > 0 ? new Date(value).toISOString() : typeof value === "string" && !Number.isNaN(Date.parse(value)) ? value : null;

/** The app's own report (calls.diagnostics) or the one the server kept; null when there is none. */
export function parseCallPhoneFacts(value: unknown): CallPhoneFacts | null {
  const row = object(value);
  if (!Object.keys(row).length) return null;
  const access = object(row.access), service = object(row.service), background = object(row.background), sync = object(row.sync), recorder = object(row.recorder), error = object(row.error), allowed = object(row.permissions);
  const code = text(error.code);
  return {
    android: text(row.android), maker: text(row.maker), model: text(row.model), app: text(row.app), bridge: count(row.bridge), answeredMs: count(row.answered_ms),
    permissions: Object.fromEntries((Object.keys(PERMISSIONS) as PermissionKey[]).flatMap((key) => ["granted", "denied", "blocked", "not_asked", "not_needed"].includes(String(allowed[key])) ? [[key, allowed[key]]] : [])),
    whatsapp: flag(access.notifications), overlay: flag(access.overlay), sim: text(row.sim), sims: count(row.sims), dialer: text(row.dialer), logging: flag(row.logging),
    registered: flag(service.registered), running: flag(service.running), unrestricted: flag(background.unrestricted), powerSave: flag(background.power_save), restricted: flag(background.restricted), bucket: text(background.bucket),
    syncOkAt: time(sync.ok_at), syncError: text(sync.error), syncErrorAt: time(sync.error_at), waiting: count(sync.waiting),
    recorder: text(recorder.state), recordingFoundAt: time(recorder.found_at), error: code ? { code, kind: text(error.kind), at: time(error.at) } : null,
  };
}

const issueKind = (value: unknown): CallPhoneIssueKind | null => typeof value === "string" && Object.hasOwn(CALL_PHONE_ISSUES, value) ? value as CallPhoneIssueKind : null;

/** A person's own phone (calls_my_phone_v1). */
export type MyCallPhone = Readonly<{ problem: CallPhoneIssueKind | null; synced_at: string | null; last_call_at: string | null; waiting: number | null; missing: number | null; refused: number | null; registered: boolean; history: string | null; can_call: boolean }>;
export function parseMyCallPhone(value: unknown): MyCallPhone {
  const row = object(value);
  return { problem: issueKind(row.problem), synced_at: time(row.synced_at), last_call_at: time(row.last_call_at), waiting: count(row.waiting), missing: count(row.missing), refused: count(row.refused),
    registered: row.registered === true, history: text(row.history), can_call: row.can_call === true };
}
/** What to tell the person about their own phone. */
export const MY_PHONE_PROBLEMS: Readonly<Record<CallPhoneIssueKind, string>> = {
  no_office_number: "Your office number is not right in Users. Ask an admin to correct it.", signed_out: "This phone was signed out. Sign out and in again.", old_app: "This JewelOS app is old. Install the update.",
  not_allowed: "Call history is not allowed on this phone.", sim_not_chosen: "Choose which SIM has your official number.", silent: "This phone stopped sending its calls.",
  refused: "Some calls could not be saved. The phone tries again by itself.", missing: "Some calls are missing. The phone is sending them again.",
};

/** One phone in Call Diagnostics (calls_diagnostics_v1). */
export type DiagnosedPhone = Readonly<{
  id: string; person: string | null; department: string | null; registered: boolean; canOpen: boolean; canCall: boolean; history: string | null; problem: CallPhoneIssueKind | null; appVersion: number | null;
  facts: CallPhoneFacts | null; factsAt: string | null; seenAt: string | null; recordingAt: string | null;
  sync: Readonly<{ at: string | null; lastCallAt: string | null; waiting: number | null; onPhone: number | null; missing: number | null; refused: number | null; callLog: boolean | null; logging: boolean | null; battery: boolean | null }> | null;
}>;
export function parseDiagnosedPhones(value: unknown): readonly DiagnosedPhone[] {
  return (Array.isArray(value) ? value : []).flatMap((item: unknown) => {
    const row = object(item), sync = object(row.sync), id = text(row.id);
    return id ? [{
      id, person: text(row.name), department: text(row.department), registered: row.registered === true, canOpen: row.can_open === true, canCall: row.can_call === true, history: text(row.history), problem: issueKind(row.problem),
      appVersion: count(row.app_version), facts: parseCallPhoneFacts(row.facts), factsAt: time(row.facts_at), seenAt: time(row.seen_at), recordingAt: time(row.recording_at),
      sync: row.sync ? { at: time(sync.at), lastCallAt: time(sync.last_call_at), waiting: count(sync.waiting), onPhone: count(sync.on_phone), missing: count(sync.missing), refused: count(sync.refused), callLog: flag(sync.call_log), logging: flag(sync.logging), battery: flag(sync.battery) } : null,
    }] : [];
  });
}
/** The phone in hand, from its own report and what the server says about its person. */
export function diagnosedFromHere(facts: CallPhoneFacts | null, mine: MyCallPhone | null, version: number, now = new Date().toISOString()): DiagnosedPhone {
  return { id: "here", person: null, department: null, registered: mine?.registered ?? facts?.registered ?? false, canOpen: true, canCall: !!mine?.can_call, history: mine?.history ?? null, problem: mine?.problem ?? null, appVersion: facts?.bridge ?? (version || null),
    facts, factsAt: facts ? now : null, seenAt: now, recordingAt: null,
    sync: mine?.synced_at ? { at: mine.synced_at, lastCallAt: mine.last_call_at, waiting: mine.waiting, onPhone: null, missing: mine.missing, refused: mine.refused, callLog: null, logging: null, battery: null } : null };
}

const ERRORS: Readonly<Record<string, string>> = {
  no_answer: "The app did not answer", not_answered: "Android's question was not answered", permission_denied: "Not allowed in Android", permission_blocked: "Refused in Android for good", activity_required: "JewelOS was not open on the screen",
  no_dialer: "The phone has no dialler app", calls_unavailable: "The app has no calling part", unsupported_device: "Not an Android phone", no_whatsapp: "WhatsApp is not installed", no_recording: "The call has no recording",
  unknown_entry: "The call is no longer on the phone", upload_failed: "A recording could not be sent", command_rejected: "The app refused the request", no_network: "No internet", timeout: "The connection was too slow",
  unreadable_answer: "The server's answer could not be read", not_allowed: "Android refused it", failed: "It failed",
};
export function callErrorText(code: string): string { return ERRORS[code] ?? (code.startsWith("server_") ? `The server refused it (${code.slice(7)})` : "Something failed"); }

const HISTORY: Readonly<Record<string, string>> = { ok: "Registered", off: "This person's calls are not logged", no_office_number: "No office number in Users", same_as_personal: "The office number is the personal number", shared: "Shared office number, nobody named for it" };
const PERMISSION_TEXT: Readonly<Record<PhonePermission, string>> = { granted: "Allowed", denied: "Refused, can be asked again", blocked: "Refused for good: only Android settings can allow it", not_asked: "Not asked yet", not_needed: "Not needed on this phone" };

export type PhoneCheckState = "ok" | "bad" | "warn" | "unknown";
export type PhoneCheck = Readonly<{ key: string; label: string; state: PhoneCheckState; says: string; at?: string | null; fix?: string }>;
const HOUR = 3_600_000;
const since = (at: string | null | undefined, now: number): number => at ? now - Date.parse(at) : Infinity;

/** "Samsung SM-A356E". */
export function callPhoneModel(facts: CallPhoneFacts | null): string { return facts?.model ? [facts.maker && facts.maker.charAt(0).toUpperCase() + facts.maker.slice(1), facts.model].filter(Boolean).join(" ") : ""; }

/** The first app that reports about itself. */
export const DIAGNOSTICS_APP_VERSION = 8;
/** Samsung's own name for it: an app it puts to sleep gets no time in the background. */
const asleep = (facts: CallPhoneFacts | null): boolean => facts?.restricted === true || (facts?.unrestricted !== true && (facts?.bucket === "rare" || facts?.bucket === "restricted"));
const wake = (facts: CallPhoneFacts | null): string => facts?.maker?.toLowerCase() === "samsung"
  ? "Android settings > Apps > JewelOS > Battery > Unrestricted. Then Settings > Battery > Background usage limits: take JewelOS out of the sleeping apps." : "Android settings > Apps > JewelOS > Battery > Unrestricted.";

/** Logging, calling and recording, each by itself. */
export function callPhoneVerdicts(phone: DiagnosedPhone, now = Date.now()): readonly PhoneCheck[] {
  const { facts, sync } = phone; const can = facts?.permissions ?? {};
  const history = can.call_log ? can.call_log === "granted" && can.phone_state === "granted" : sync?.callLog ?? null;
  const logging: Omit<PhoneCheck, "key" | "label"> = phone.history && phone.history !== "ok" ? { state: phone.history === "off" ? "unknown" : "bad", says: HISTORY[phone.history] ?? "Not registered" }
    : phone.problem ? { state: "bad", says: CALL_PHONE_ISSUES[phone.problem][0], fix: CALL_PHONE_ISSUES[phone.problem][1] }
    : !phone.registered ? { state: "bad", says: "The phone is signed out", fix: "Sign in on the phone again." }
    : history === false ? { state: "bad", says: "Call history is not allowed", fix: "Open JewelOS on the phone and press Allow." }
    : since(sync?.at, now) > 2 * HOUR ? { state: "bad", says: sync ? "The phone stopped sending calls" : "Nothing has arrived from this phone yet", at: sync?.at ?? null, fix: "Open JewelOS on the phone and press Retry Connection." }
    : { state: "ok", says: "Calls arrive", at: sync?.at ?? null };
  const calling: Omit<PhoneCheck, "key" | "label"> = !phone.canCall ? { state: "unknown", says: "This person does not have the Make calls permission", fix: "Give Make calls in Permission management, if they should call from JewelOS." }
    : facts?.sim && facts.sim !== "ready" && facts.sim !== "unknown" ? { state: "bad", says: facts.sim === "locked" ? "The SIM is locked" : "No SIM in the phone" }
    : can.call && can.call !== "granted" ? { state: "warn", says: "Opens the dial pad, the person presses Call", fix: "Allow Phone in Android settings to call with one press." }
    : { state: facts ? "ok" : "unknown", says: facts ? "Calls start from JewelOS" : "Allowed in JewelOS" };
  const seen = facts?.recordingFoundAt ?? phone.recordingAt;
  const recording: Omit<PhoneCheck, "key" | "label"> = facts?.dialer === "google" ? { state: "unknown", says: "Not available: Google's Phone app keeps its recordings" }
    : can.recordings && can.recordings !== "granted" ? { state: "warn", says: "JewelOS may not read audio files", fix: "Allow Music and audio in Android settings." }
    : facts?.recorder === "missing" ? { state: "warn", says: "The last calls have no recording", at: seen, fix: "Switch Auto record calls on in the Phone app's settings. Not every phone offers it." }
    : seen ? { state: "ok", says: "Recordings found", at: seen } : { state: "unknown", says: "No recording seen yet, so it is not known whether this phone records" };
  return [{ key: "logging", label: "Call logging", ...logging }, { key: "calling", label: "Calling from JewelOS", ...calling }, { key: "recording", label: "Recording", ...recording }];
}

/** Everything about one phone, in the order to look at it. */
export function callPhoneChecks(phone: DiagnosedPhone, now = Date.now()): readonly PhoneCheck[] {
  const { facts, sync } = phone; const old = (phone.appVersion ?? 0) < DIAGNOSTICS_APP_VERSION;
  const unknown = old ? "This app is too old to say" : "Not reported yet";
  const yes = (value: boolean | null | undefined, ok: string, bad: string, state: PhoneCheckState = "bad"): Pick<PhoneCheck, "state" | "says"> => value === true ? { state: "ok", says: ok } : value === false ? { state, says: bad } : { state: "unknown", says: unknown };
  const failure = facts?.error ?? (facts?.syncError ? { code: facts.syncError, kind: null, at: facts.syncErrorAt } : null);
  const limited = asleep(facts);
  return [
    { key: "phone", label: "Phone", state: facts?.model ? "ok" : "unknown", says: facts?.model ? `${callPhoneModel(facts)}, Android ${facts.android ?? "?"}` : unknown },
    { key: "app", label: "App version", state: phone.appVersion === null ? "unknown" : old ? "warn" : "ok", says: facts?.app ? `${facts.app} (calling part ${phone.appVersion ?? "?"})` : phone.appVersion ? `Calling part ${phone.appVersion}` : "Not known", ...(old && phone.appVersion !== null ? { fix: "Install the newest JewelOS app." } : {}) },
    { key: "bridge", label: "App connection", ...(facts ? { state: "ok" as const, says: facts.answeredMs !== null ? `Answered in ${facts.answeredMs} ms` : "Answered", at: phone.factsAt } : { state: "unknown" as const, says: unknown }) },
    { key: "service", label: "Calling service", ...(!phone.registered ? { state: "bad" as const, says: "Not registered: the phone is signed out" } : yes(facts?.running, "Running in the background", "Not running", since(sync?.at, now) < HOUR ? "warn" : "bad")) },
    { key: "office", label: "Office phone", state: phone.history === "ok" ? "ok" : phone.history === "off" || !phone.history ? "unknown" : "bad", says: HISTORY[phone.history ?? ""] ?? "Not known" },
    { key: "access", label: "Allowed in JewelOS", state: phone.canOpen && phone.canCall ? "ok" : "warn", says: phone.canOpen ? phone.canCall ? "Calls, Make calls" : "Calls. Not Make calls" : "Cannot open Calls" },
    { key: "sim", label: "SIM", state: facts?.sim === "ready" ? "ok" : facts?.sim && facts.sim !== "unknown" ? "bad" : "unknown", says: facts?.sim === "ready" ? facts.sims && facts.sims > 1 ? `${facts.sims} SIMs ready` : "Ready" : facts?.sim === "locked" ? "Locked" : facts?.sim === "none" ? "No SIM" : facts?.sim === "no_telephony" ? "This device cannot make calls" : unknown },
    ...(Object.keys(PERMISSIONS) as PermissionKey[]).map((key): PhoneCheck => { const value = facts?.permissions[key]; const need = key === "phone_state" || key === "call_log";
      return { key: `may_${key}`, label: `Android: ${PERMISSIONS[key]}`, state: !value ? "unknown" : value === "granted" || value === "not_needed" ? "ok" : need ? "bad" : "warn", says: value ? PERMISSION_TEXT[value] : unknown }; }),
    { key: "whatsapp", label: "WhatsApp calls", ...yes(facts?.whatsapp, "Allowed", "Notification access is off", "warn") },
    { key: "overlay", label: "Form over any screen", ...yes(facts?.overlay, "Allowed", "Not allowed", "warn") },
    { key: "battery", label: "Battery", ...(limited ? { state: "bad" as const, says: "The phone puts JewelOS to sleep", fix: wake(facts) } : yes(facts?.unrestricted ?? sync?.battery, "Unrestricted", "Limited, so calls can come late", "warn")), ...(!limited && (facts?.unrestricted ?? sync?.battery) === false ? { fix: wake(facts) } : {}) },
    { key: "sync", label: "Call log sync", state: since(sync?.at, now) < HOUR && !sync?.refused && !sync?.missing ? "ok" : sync ? "warn" : "bad", at: sync?.at ?? null,
      says: sync ? [sync.waiting ? `${sync.waiting} waiting` : null, sync.missing ? `${sync.missing} missing` : null, sync.refused ? `${sync.refused} refused` : null].filter(Boolean).join(", ") || "Up to date" : "Nothing has arrived" },
    { key: "error", label: "Last error", state: failure ? "warn" : facts ? "ok" : "unknown", says: failure ? `${failure.code}: ${callErrorText(failure.code)}` : facts ? "None" : unknown, at: failure?.at ?? null },
  ];
}
