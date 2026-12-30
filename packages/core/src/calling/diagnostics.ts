/**
 * Call Diagnostics (migration 0668): what the JewelOS app says about its phone, joined with what the server knows, in plain
 * words. Logging, calling and recording are judged apart: one can work without the others. Never a number of a client, a name
 * from a call, a recording, an address or a secret.
 */
import { CALL_PHONE_ISSUES, DIAGNOSTICS_APP_VERSION, type CallPhoneIssueKind } from "./calling";

export type PhonePermission = "granted" | "denied" | "blocked" | "not_asked" | "not_needed";
const PERMISSIONS = { call: "Make calls", phone_state: "Phone", call_log: "Call history", phone_numbers: "SIM numbers", recordings: "Audio files", contacts: "Contacts", notifications: "Notifications" } as const;
type PermissionKey = keyof typeof PERMISSIONS;
/** The app counts milliseconds, the server answers with a time. */
type Moment = string | number | null;
/** An older app leaves out what it cannot say. */
type Said<T> = T | undefined;

/** The app's own report (calls.diagnostics) or the one the server kept (customer.phone_facts). What a phone did not say is absent. */
export type CallPhoneFacts = Readonly<{
  android?: Said<string>; maker?: Said<string>; model?: Said<string>; app?: Said<string>; answered_ms?: Said<number>;
  permissions?: Readonly<Partial<Record<PermissionKey, Said<PhonePermission>>>>; access?: Said<Readonly<{ notifications?: Said<boolean>; overlay?: Said<boolean> }>>;
  sim?: Said<string>; sims?: number | null; dialer?: Said<string>; service?: Readonly<{ registered?: Said<boolean>; running?: Said<boolean> }>;
  background?: Readonly<{ unrestricted?: Said<boolean>; restricted?: Said<boolean>; bucket?: Said<string> }>; sync?: Readonly<{ error?: string | null; error_at?: Moment }>;
  recorder?: Readonly<{ state?: Said<string>; found_at?: Moment }>; error?: Readonly<{ code: string; at?: Moment }>;
}>;
/** A person's own phone (calls_my_phone_v1). */
export type MyCallPhone = Readonly<{ problem: CallPhoneIssueKind | null; synced_at: string | null; last_call_at: string | null; waiting: number | null; missing: number | null; refused: number | null; registered: boolean; history: string | null; can_call: boolean }>;
/** One phone (calls_diagnostics_v1). */
export type DiagnosedPhone = Readonly<{
  id: string; name: string | null; department: string | null; registered: boolean; can_open: boolean; can_call: boolean; history: string | null; problem: CallPhoneIssueKind | null; app_version: number | null;
  facts: CallPhoneFacts | null; facts_at: string | null; seen_at: string | null; recording_at: string | null;
  sync: Readonly<{ at: string; waiting: number | null; missing: number | null; refused: number | null; call_log?: boolean; battery?: boolean }> | null;
}>;

/** The phone in hand, from its own report and what the server says about its person. */
export function diagnosedFromHere(facts: CallPhoneFacts | null, mine: MyCallPhone | null, version: number, now = new Date().toISOString()): DiagnosedPhone {
  return { id: "here", name: null, department: null, registered: mine?.registered ?? facts?.service?.registered ?? false, can_open: true, can_call: !!mine?.can_call, history: mine?.history ?? null, problem: mine?.problem ?? null,
    app_version: version || null, facts, facts_at: facts && now, seen_at: now, recording_at: null, sync: mine?.synced_at ? { ...mine, at: mine.synced_at } : null };
}

const ERRORS: Readonly<Record<string, string>> = {
  no_answer: "The app did not answer", not_answered: "Android's question was not answered", permission_denied: "Not allowed in Android", permission_blocked: "Refused in Android for good", activity_required: "JewelOS was not on the screen",
  no_dialer: "No dialler app", command_rejected: "The app refused the request", no_network: "No internet", timeout: "The connection was too slow",
};
export function callErrorText(code: string): string { return ERRORS[code] ?? (code.startsWith("server_") ? "The server refused it" : "Something failed"); }

const HISTORY: Readonly<Record<string, string>> = { ok: "Registered", off: "This person's calls are not logged", no_office_number: "No office number in Users", same_as_personal: "The office number is the personal number", shared: "Shared number, nobody named for it" };
const PERMISSION_TEXT: Readonly<Record<PhonePermission, string>> = { granted: "Allowed", denied: "Refused, can be asked again", blocked: "Refused for good: only Android settings can allow it", not_asked: "Not asked yet", not_needed: "Not needed on this phone" };
const SIM: Readonly<Record<string, string>> = { ready: "Ready", locked: "Locked", none: "No SIM", no_telephony: "This device cannot make calls" };

export type PhoneCheckState = "ok" | "bad" | "warn" | "unknown";
export type PhoneCheck = Readonly<{ key: string; label: string; state: PhoneCheckState; says: string; at?: Moment | undefined; fix?: string | undefined }>;
const check = (key: string, label: string, state: PhoneCheckState, says: string, at?: Moment, fix?: string): PhoneCheck => ({ key, label, state, says, at, fix });
const HOUR = 3_600_000;
const since = (at: string | undefined, now: number): number => at ? now - Date.parse(at) : Infinity;

/** "Samsung SM-A356E". */
export function callPhoneModel(facts: CallPhoneFacts | null): string { return facts?.model ? `${facts.maker ? `${facts.maker.charAt(0).toUpperCase()}${facts.maker.slice(1)} ` : ""}${facts.model}` : ""; }

/** Logging, calling and recording, each by itself. */
export function callPhoneVerdicts(phone: DiagnosedPhone, now = Date.now()): readonly PhoneCheck[] {
  const { facts, sync, history, problem } = phone; const can = facts?.permissions ?? {};
  const mayRead = can.call_log ? can.call_log === "granted" && can.phone_state === "granted" : sync?.call_log;
  const logging = (state: PhoneCheckState, says: string, at?: Moment, fix?: string) => check("logging", "Call logging", state, says, at, fix);
  const calling = (state: PhoneCheckState, says: string, fix?: string) => check("calling", "Calling from JewelOS", state, says, undefined, fix);
  const recording = (state: PhoneCheckState, says: string, at?: Moment, fix?: string) => check("recording", "Recording", state, says, at, fix);
  const seen = facts?.recorder?.found_at ?? phone.recording_at;
  return [
    history && history !== "ok" ? logging(history === "off" ? "unknown" : "bad", HISTORY[history] ?? history)
      : problem ? logging("bad", CALL_PHONE_ISSUES[problem]?.[0] ?? problem, undefined, CALL_PHONE_ISSUES[problem]?.[1])
      : !phone.registered ? logging("bad", "The phone is signed out", undefined, "Sign in on the phone again.")
      : mayRead === false ? logging("bad", "Call history is not allowed", undefined, "Open JewelOS on the phone and press Allow.")
      : since(sync?.at, now) > 2 * HOUR ? logging("bad", sync ? "The phone stopped sending calls" : "Nothing has arrived from this phone yet", sync?.at, "Open JewelOS on the phone and press Retry Connection.")
      : logging("ok", "Calls arrive", sync?.at),
    !phone.can_call ? calling("unknown", "No Make calls permission", "Give Make calls in Permission management, if they should call from JewelOS.")
      : facts?.sim && facts.sim !== "ready" && facts.sim !== "unknown" ? calling("bad", SIM[facts.sim] ?? "No SIM")
      : can.call && can.call !== "granted" ? calling("warn", "Opens the dial pad, the person presses Call", "Allow Phone in Android settings to call with one press.")
      : calling(facts ? "ok" : "unknown", facts ? "Calls start from JewelOS" : "Allowed in JewelOS"),
    facts?.dialer === "google" ? recording("unknown", "Not available: Google's Phone app keeps its recordings")
      : can.recordings && can.recordings !== "granted" ? recording("warn", "JewelOS may not read audio files", undefined, "Allow Music and audio in Android settings.")
      : facts?.recorder?.state === "missing" ? recording("warn", "The last calls have no recording", seen, "Switch Auto record calls on in the Phone app's settings. Not every phone offers it.")
      : seen ? recording("ok", "Recordings found", seen) : recording("unknown", "No recording seen yet"),
  ];
}

/** Everything about one phone, in the order to look at it. */
export function callPhoneChecks(phone: DiagnosedPhone, now = Date.now()): readonly PhoneCheck[] {
  const { facts, sync, history, app_version: version } = phone;
  const old = (version ?? 0) < DIAGNOSTICS_APP_VERSION, unsaid = old ? "This app is too old to say" : "Not reported yet";
  const yes = (key: string, label: string, value: boolean | undefined, ok: string, bad: string, state: PhoneCheckState = "warn", fix?: string) =>
    value === undefined ? check(key, label, "unknown", unsaid) : value ? check(key, label, "ok", ok) : check(key, label, state, bad, undefined, fix);
  const { unrestricted = sync?.battery, restricted, bucket } = facts?.background ?? {};
  // "rare" and "restricted" are what Samsung calls sleeping: no time in the background. An app free of battery limits is not affected.
  const asleep = restricted || (!unrestricted && (bucket === "rare" || bucket === "restricted"));
  const wake = `Android settings > Apps > JewelOS > Battery > Unrestricted.${facts?.maker?.toLowerCase() === "samsung" ? " Then Settings > Battery > Background usage limits: take JewelOS out of the sleeping apps." : ""}`;
  const failure = facts?.error ?? (facts?.sync?.error ? { code: facts.sync.error, at: facts.sync.error_at } : null);
  const fresh = since(sync?.at, now) < HOUR;
  return [
    check("phone", "Phone", facts?.model ? "ok" : "unknown", facts?.model ? `${callPhoneModel(facts)}, Android ${facts.android ?? "?"}` : unsaid),
    check("app", "App version", version === null ? "unknown" : old ? "warn" : "ok", version === null ? "Not known" : facts?.app ? `${facts.app} (calling part ${version})` : `Calling part ${version}`, undefined, "Install the newest JewelOS app."),
    check("bridge", "App connection", facts ? "ok" : "unknown", facts ? `Answered in ${facts.answered_ms ?? "?"} ms` : unsaid, facts && phone.facts_at),
    phone.registered ? yes("service", "Calling service", facts?.service?.running, "Running in the background", "Not running", fresh ? "warn" : "bad") : check("service", "Calling service", "bad", "The phone is signed out"),
    check("office", "Office phone", history === "ok" ? "ok" : history === "off" || !history ? "unknown" : "bad", HISTORY[history ?? ""] ?? "Not known"),
    check("access", "Allowed in JewelOS", phone.can_open && phone.can_call ? "ok" : "warn", phone.can_open ? phone.can_call ? "Calls, Make calls" : "Calls. Not Make calls" : "Cannot open Calls"),
    check("sim", "SIM", facts?.sim === "ready" ? "ok" : SIM[facts?.sim ?? ""] ? "bad" : "unknown", facts?.sim === "ready" && (facts.sims ?? 0) > 1 ? `${facts.sims} SIMs ready` : SIM[facts?.sim ?? ""] ?? unsaid),
    ...(Object.keys(PERMISSIONS) as PermissionKey[]).map((key) => {
      const value = facts?.permissions?.[key];
      return check(`may_${key}`, `Android: ${PERMISSIONS[key]}`, !value ? "unknown" : value === "granted" || value === "not_needed" ? "ok" : key === "phone_state" || key === "call_log" ? "bad" : "warn", value ? PERMISSION_TEXT[value] ?? value : unsaid);
    }),
    yes("whatsapp", "WhatsApp calls", facts?.access?.notifications, "Allowed", "Notification access is off"),
    yes("overlay", "Form over any screen", facts?.access?.overlay, "Allowed", "Not allowed"),
    asleep ? check("battery", "Battery", "bad", "The phone puts JewelOS to sleep", undefined, wake) : yes("battery", "Battery", unrestricted, "Unrestricted", "Limited, so calls can come late", "warn", wake),
    check("sync", "Call log sync", !sync ? "bad" : fresh && !sync.refused && !sync.missing ? "ok" : "warn",
      !sync ? "Nothing has arrived" : (["waiting", "missing", "refused"] as const).flatMap((key) => sync[key] ? [`${sync[key]} ${key}`] : []).join(", ") || "Up to date", sync?.at),
    check("error", "Last error", failure ? "warn" : facts ? "ok" : "unknown", failure ? `${failure.code}: ${callErrorText(failure.code)}` : facts ? "None" : unsaid, failure?.at),
  ];
}
