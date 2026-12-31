/**
 * One person's calls in this page (JewelOS Calling, migration 0588): placing a call, the after-call sheet that opens
 * when it ends, the auto-dial countdown of a calling list, caller ID while the phone rings, and handing the phone's
 * ended calls (and their recordings) to the server.
 *
 * Nothing here is a store of calls: the phone keeps what it has not handed over (CallStore.kt) and the server keeps
 * the calls. This only remembers what is on screen.
 */
import { useSyncExternalStore } from "react";
import { allOfficeSims, crmStoreOfClient, officeSimOf, whatsAppLink, type OfficeSims, type CallerId, type CallListItem, type CallRecord, type CallReportEntry, type CallReportResult, type CrmStore } from "@jewelos/core";
import {
  callRecordingUploadUrl, finishCallRecording, loadCallLog, logWhatsAppMessage, lookUpCaller, reportCalls, reportWhatsAppCalls, startCall, whatsAppNumber,
} from "@jewelos/data/customers/calling";
import { nativeCallsAvailable, nativeCallsVersion, onNativeCalls, sendNativeCalls, type NativeCallEntry } from "./nativeCalls";
import { warmCallForm } from "./callFormData";

export type CallSheetTarget = Readonly<{ callId: string; store: CrmStore; clientCode: string; clientName: string | null; fromQueue: boolean;
  /** The call, when the server already answered with it (0633): the form shows without asking again. */
  record?: CallRecord }>;
export type CallCountdown = Readonly<{ item: CallListItem; listId: string | null; endsAt: number }>;
export type CallRinging = Readonly<{ number: string; caller: CallerId | null; store: CrmStore | null }>;
/**
 * WhatsApp was opened on a client (migration 0592): what happened there is asked when the person comes back, since
 * JewelOS cannot see whether they called or only wrote. Not asked when the Android app follows WhatsApp's calls itself.
 */
export type WhatsAppCheck = Readonly<{ clientCode: string; clientName: string | null; listItemId: string | null; fromQueue: boolean }>;
export type CallSessionState = Readonly<{
  sheet: CallSheetTarget | null;
  whatsapp: WhatsAppCheck | null;
  dialing: CallSheetTarget | null;
  countdown: CallCountdown | null;
  ringing: CallRinging | null;
  syncError: string | null;
  /** Bumped when calls were handed to the server, so open lists read again. */
  round: number;
  /** The page shows the after-call sheet itself (To call on a wide screen), so no panel opens over it. */
  inline: boolean;
  /** A call just ended and the phone is still writing it down, so there may be a form to come. */
  finishing: boolean;
}>;

let state: CallSessionState = { sheet: null, whatsapp: null, dialing: null, countdown: null, ringing: null, syncError: null, round: 0, inline: false, finishing: false };
const listeners = new Set<() => void>();
function set(change: Partial<CallSessionState>) { state = { ...state, ...change }; listeners.forEach((listener) => listener()); }
function subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; }
export function useCallSession(): CallSessionState { return useSyncExternalStore(subscribe, () => state); }
export function callSessionState(): CallSessionState { return state; }

export function openCallSheet(target: CallSheetTarget) { set({ sheet: target, countdown: null }); }
export function closeCallSheet() { set({ sheet: null }); }
export function showSheetInline(inline: boolean) { set({ inline }); }
export function cancelCountdown() { set({ countdown: null }); }
export function startCountdown(item: CallListItem, listId: string | null, seconds: number) { set({ countdown: { item, listId, endsAt: Date.now() + seconds * 1000 } }); }
export function dismissRinging() { set({ ringing: null }); }

export type PlaceCallResult = "dialled" | "dial_pad" | "logged" | "whatsapp";

/** Opens a link outside JewelOS: WhatsApp, or the phone's dialler (the Android app hands these to the phone). */
export function openOutside(url: string) {
  if (typeof window === "undefined") return;
  if (nativeCallsAvailable() || window.matchMedia?.("(pointer: coarse)").matches) window.location.href = url;
  else window.open(url, "_blank", "noopener,noreferrer");
}

/**
 * Starts a call: in the app the phone dials it over its own SIM and the sheet opens when it ends. Elsewhere (an
 * iPhone, another phone's browser, a computer) the phone's own dialler opens with the number and the sheet is open
 * when the person comes back. JewelOS has no dial pad of its own (owner 2026-12-21).
 * "whatsapp" opens WhatsApp without logging a call: see openWhatsAppCall.
 */
export async function placeCall(request: Readonly<{ clientCode: string; clientName: string | null; listItemId?: string | null; fromQueue?: boolean; channel?: "phone" | "whatsapp" }>): Promise<PlaceCallResult> {
  if (request.channel === "whatsapp") return openWhatsAppCall(request);
  const started = await startCall(request.clientCode, { listItemId: request.listItemId ?? null, channel: "phone" });
  const code = started.call.client?.code ?? request.clientCode;
  const target: CallSheetTarget = { callId: started.call.id, store: crmStoreOfClient(code), clientCode: code,
    clientName: started.call.client?.name ?? request.clientName, fromQueue: !!request.fromQueue };
  set({ countdown: null });
  warmCallForm();
  if (nativeCallsAvailable()) {
    const reply = await sendNativeCalls<{ placed?: string }>("calls.dial", { callId: target.callId, number: started.dial, store: target.store });
    // The sheet waits behind the dialler, so it is there the moment the call ends (owner 2026-12-22); it fills in the
    // talk time when the phone hands the call over.
    set({ dialing: target, sheet: target });
    return reply.placed === "dial_pad" ? "dial_pad" : "dialled";
  }
  // An iPhone, another phone's browser or a computer (Phone Link, FaceTime, a softphone) dials through its own app; the
  // sheet is open when the person comes back (migration 0591: calling works on every device, not only the Android app).
  if (typeof window !== "undefined") window.location.href = `tel:${started.dial}`;
  set({ sheet: target });
  return "logged";
}

/**
 * WhatsApp on a client's number (migration 0592). Nothing is logged yet: a chat opened only to write a message
 * showed as "Called on WhatsApp". The Android app 2 with "Log WhatsApp calls" on logs a WhatsApp call by itself;
 * otherwise CallingHost asks what happened when the person comes back.
 */
export async function openWhatsAppCall(request: Readonly<{ clientCode: string; clientName: string | null; listItemId?: string | null; fromQueue?: boolean }>): Promise<"whatsapp"> {
  const { dial } = await whatsAppNumber(request.clientCode);
  let opened = false;
  let tracked = false;
  if (nativeCallsVersion() >= 2) {
    try {
      const reply = await sendNativeCalls<{ tracking?: boolean }>("calls.whatsapp", { callId: crypto.randomUUID(), number: dial, store: crmStoreOfClient(request.clientCode) });
      opened = true;
      tracked = reply.tracking === true;
    } catch { /* WhatsApp missing or an older app: open the link instead */ }
  }
  if (!opened) openOutside(whatsAppLink(dial));
  set({ countdown: null, whatsapp: tracked ? null : { clientCode: request.clientCode, clientName: request.clientName, listItemId: request.listItemId ?? null, fromQueue: !!request.fromQueue } });
  return "whatsapp";
}

export type WhatsAppAnswer = "called" | "messaged" | "neither";

/** What the person did in WhatsApp: a call opens its sheet, a message goes on the Timeline, neither is forgotten. */
export async function answerWhatsAppCheck(answer: WhatsAppAnswer): Promise<void> {
  const check = state.whatsapp;
  if (!check) return;
  if (answer === "messaged") await logWhatsAppMessage(check.clientCode, "Messaged on WhatsApp", null);
  if (answer !== "called") { set({ whatsapp: null }); return; }
  const started = await startCall(check.clientCode, { listItemId: check.listItemId, channel: "whatsapp" });
  set({ whatsapp: null, sheet: { callId: started.call.id, store: crmStoreOfClient(check.clientCode), clientCode: check.clientCode,
    clientName: started.call.client?.name ?? check.clientName, fromQueue: check.fromQueue } });
}

// ---------------------------------------------------------------------------------------------------------------------
// Handing the phone's ended calls to the server.
// ---------------------------------------------------------------------------------------------------------------------
type Upload = Readonly<{ callId: string; store: CrmStore }>;
const uploads = new Map<string, Upload>();
const uploadFailures = new Map<string, number>();
let running: Promise<void> | null = null;
let again = false;
let timer: number | null = null;
let canV2 = false;
/** Until when a call that just ended is looked for twice a second; over as soon as one was handed over. */
let quickUntil = 0;
/**
 * Whether this person's phone history is taken (calls.phone_history, migration 0615: the CRM and Sales departments by
 * default). Without it only calls placed from JewelOS go up; what the phone found by itself is dropped on the phone.
 */
let phoneHistory = false;
/**
 * Calls by official number (migration 0665): whose number each SIM of this phone has; null when the company goes by
 * designation. A call on another SIM never leaves the phone, and one whose SIM is not known yet waits there.
 */
let officeSims: OfficeSims | null = null;
/** Whether the person may call from JewelOS (crm.make_calls). Without it their phone's calls are saved, but nothing asks them to fill in a call. */
let canCall = true;
/** App 9 opens the form over any screen after every call on the office SIM: JewelOS behind it does not open a second one. */
let cardOpensForms = false;
export function leaveFormsToCard(on: boolean): void { cardOpensForms = on; }
/** Calls already reported while the phone still looks for their recording (migration 0595): not sent again until it ends. */
const reportedWaiting = new Set<string>();
/** Clients' numbers the phone was told about, so JewelOS opens when a call with them ends. */
const marked = new Set<string>();

/** The phone's entry as the server takes it. */
export function reportEntryOf(entry: NativeCallEntry): CallReportEntry {
  return {
    entry_id: entry.entry_id, call_id: entry.call_id, direction: entry.direction, phone: entry.phone,
    started_at: new Date(entry.started_ms).toISOString(), ended_at: new Date(entry.ended_ms).toISOString(),
    duration_seconds: entry.duration_seconds, ...(entry.answered === null ? {} : { answered: entry.answered }),
    ...(entry.rejected ? { rejected: true } : {}), ...(entry.recording_wait ? { recording_wait: true } : {}), ...(entry.log_id ? { log_id: entry.log_id } : {}), ...(entry.sim ? { sim: entry.sim } : {}), recording: entry.recording ?? null,
  };
}

function later(ms: number) {
  if (timer !== null) window.clearTimeout(timer);
  timer = window.setTimeout(() => { timer = null; void syncCalls(); }, ms);
}

/** Reports one CRM's entries. A CRM the person cannot open answers nothing, so its calls wait for someone who can. */
async function report(entries: readonly NativeCallEntry[], store: CrmStore, saved: (part: readonly NativeCallEntry[], results: readonly CallReportResult[], store: CrmStore) => void): Promise<void> {
  // The call that just ended goes up by itself, so its form does not wait for a backlog (owner 2026-12-26).
  const alone = entries.length > 5 && entries[0] && Date.now() - entries[0].ended_ms < 2 * 60_000 ? 1 : 0;
  for (let index = 0, size = alone || 50; index < entries.length; index += size, size = 50) {
    const part = entries.slice(index, index + size);
    saved(part, await reportCalls(part.map(reportEntryOf), store), store);
  }
}

async function upload(entry: NativeCallEntry, result: CallReportResult, store: CrmStore): Promise<boolean> {
  if (!result.call_id) return true;
  if (entry.uploaded) { await finishCallRecording(result.call_id, true, store); return true; }
  if (!result.upload_path || !result.mime || uploads.has(entry.entry_id)) return false;
  if ((uploadFailures.get(entry.entry_id) ?? 0) >= 3) { await finishCallRecording(result.call_id, false, store); return true; }
  const url = await callRecordingUploadUrl(result.upload_path);
  uploads.set(entry.entry_id, { callId: result.call_id, store });
  await sendNativeCalls("calls.upload", { entryId: entry.entry_id, url, mime: result.mime });
  return false;
}

async function syncOnce(): Promise<void> {
  const pending = await sendNativeCalls<{ entries: NativeCallEntry[]; waiting: number; soon?: boolean }>("calls.pending");
  if (state.finishing !== !!pending.soon) set({ finishing: !!pending.soon });
  const all = (pending.entries ?? []).filter((entry) => !(entry.recording_wait && reportedWaiting.has(entry.entry_id)));
  const done: string[] = [];
  // Not chosen for it (0615): calls the phone found by itself never leave the phone; only calls placed from JewelOS go up.
  const entries: NativeCallEntry[] = [];
  for (const entry of all) {
    if (placedFromJewelOS(entry) || (phoneHistory && !officeSims)) { entries.push(entry); continue; }
    const found = phoneHistory && officeSims ? officeSimOf(entry, officeSims) : { act: "drop" as const };
    if (found.act === "take") entries.push({ ...entry, sim: found.sim });
    else if (found.act === "drop") done.push(entry.entry_id);
  }
  // Newest first: with a long backlog, the call that just ended is not the last to be saved.
  entries.sort((a, b) => b.ended_ms - a.ended_ms);
  const outcomes: Array<{ entry: NativeCallEntry; result: CallReportResult; store: CrmStore }> = [];
  // The form opens the moment its call is saved; recordings and housekeeping come after it (owner 2026-12-26).
  const saved = (part: readonly NativeCallEntry[], results: readonly CallReportResult[], store: CrmStore) => {
    for (const result of results) {
      const entry = part.find((item) => item.entry_id === result.entry_id);
      if (!entry) continue;
      outcomes.push({ entry, result, store });
      maybeOpenSheet(entry, result, store);
    }
  };
  // WhatsApp calls the app saw (app 2) belong to the Calls section, on CRM V1 (migration 0591).
  const whatsapp = entries.filter((entry) => entry.channel === "whatsapp");
  for (let index = 0; index < whatsapp.length; index += 50) {
    const part = whatsapp.slice(index, index + 50);
    const results = await reportWhatsAppCalls(part.map((entry) => ({
      entry_id: entry.entry_id, direction: entry.direction, phone: entry.phone || null, started_at: new Date(entry.started_ms).toISOString(),
      ended_at: new Date(entry.ended_ms).toISOString(), duration_seconds: entry.duration_seconds, answered: entry.answered === true, ...(entry.sim ? { sim: entry.sim } : {}),
    })));
    saved(part, results, "v1");
  }
  const sim = entries.filter((entry) => entry.channel !== "whatsapp");
  for (const store of ["v1", "v2"] as const) {
    const mine = sim.filter((entry) => entry.direction === "outbound" && entry.call_id && entry.store === store);
    if (!mine.length || (store === "v2" && !canV2)) continue;
    await report(mine, store, saved);
  }
  // Every other call on the phone (migration 0592): incoming, missed, rejected, and calls dialled from the phone's own
  // dialler. They belong to the Calls section, on CRM V1: a client's call goes on their Timeline, any other number is
  // kept in the person's own Call log only.
  const others = sim.filter((entry) => entry.direction === "inbound" || !entry.call_id);
  if (others.length) {
    await report(others, "v1", saved);
  }

  for (const { entry, result, store } of outcomes) {
    if (result.action === "dropped") { done.push(entry.entry_id); continue; }
    if (canCall && result.client_code && entry.phone && !marked.has(entry.phone)) {
      marked.add(entry.phone);
      void sendNativeCalls("calls.mark", { number: entry.phone }).catch(() => undefined);
    }
    // Logged now, so the sheet opens at once; kept on the phone until its recording is found or given up.
    if (entry.recording_wait && result.action === "done") { reportedWaiting.add(entry.entry_id); continue; }
    reportedWaiting.delete(entry.entry_id);
    if (result.action === "upload" && !(await upload(entry, result, store))) continue;
    done.push(entry.entry_id);
  }
  if (done.length) await sendNativeCalls("calls.ack", { entryIds: done });
  if (outcomes.length) quickUntil = 0;
  if (outcomes.length) set({ round: state.round + 1 });
  if (pending.waiting > 0 || uploads.size > 0) later(!pending.soon ? 15_000 : Date.now() < quickUntil ? 500 : 1_500);
}

/** A call the person placed with JewelOS's own Call button (not one the phone's history or WhatsApp showed). */
function placedFromJewelOS(entry: NativeCallEntry): boolean {
  return entry.channel !== "whatsapp" && entry.direction === "outbound" && !!entry.call_id;
}

/** The call the person just made opens its sheet when the phone hands it over (also after the page was reloaded). */
function maybeOpenSheet(entry: NativeCallEntry, result: CallReportResult, store: CrmStore) {
  // The call placed from the app has ended and been handed over: its sheet (already open behind the dialler) stays.
  if (state.dialing && state.dialing.callId === result.call_id) { set({ sheet: state.sheet ?? state.dialing, dialing: null }); return; }
  if (!canCall || result.action === "dropped" || !result.needs_outcome || !result.call_id || state.sheet) return;
  // Every call with a client asks for its sheet as soon as it ends (migration 0591): calls made, answered calls from
  // clients and WhatsApp calls. A missed call waits under To fill in.
  if (entry.direction === "inbound" && entry.answered !== true) return;
  if (cardOpensForms && entry.channel !== "whatsapp" && !placedFromJewelOS(entry)) return;
  const recent = Date.now() - entry.ended_ms < 15 * 60_000;
  if (recent && result.client_code) set({ sheet: { callId: result.call_id, store, clientCode: result.client_code, clientName: result.call?.client?.name ?? null, fromQueue: false,
    ...(result.call ? { record: result.call } : {}) } });
}

/** Hands over what the phone has. One run at a time; a request during a run runs once more after it. */
export function syncCalls(): Promise<void> {
  if (!nativeCallsAvailable()) return Promise.resolve();
  if (running) { again = true; return running; }
  running = (async () => {
    try {
      do { again = false; await syncOnce(); } while (again);
      set({ syncError: null });
    } catch (caught) {
      set({ syncError: caught instanceof Error ? caught.message : "Calls could not be saved. They wait on the phone." });
      later(30_000);
    } finally {
      running = null;
    }
  })();
  return running;
}

async function finishUpload(entryId: string, ok: boolean) {
  const upload = uploads.get(entryId);
  if (!upload) return;
  uploads.delete(entryId);
  try {
    if (!ok) uploadFailures.set(entryId, (uploadFailures.get(entryId) ?? 0) + 1);
    await finishCallRecording(upload.callId, ok, upload.store);
    if (ok) await sendNativeCalls("calls.ack", { entryIds: [entryId] });
  } catch {
    // The next run asks the server again.
  }
  later(ok ? 2_000 : 15_000);
}

async function identify(number: string) {
  if (!phoneHistory || !canCall) return;
  // Android does not say which SIM rings: on a phone that also has a personal SIM the number is not looked up.
  if (officeSims && !allOfficeSims(officeSims)) return;
  set({ ringing: { number, caller: null, store: null } });
  for (const store of canV2 ? (["v1", "v2"] as const) : (["v1"] as const)) {
    try {
      const caller = await lookUpCaller(number, store);
      if (caller) {
        if (state.ringing?.number === number) set({ ringing: { number, caller, store } });
        // The app opens JewelOS over the dialler when a client's call ends (app 2).
        if (nativeCallsVersion() >= 2) void sendNativeCalls("calls.mark", { number }).catch(() => undefined);
        return;
      }
    } catch { /* caller ID is a convenience; the call is logged either way */ }
  }
}

/** Starts listening to the phone. Returns the stop. */
export function startCallSync(options: Readonly<{ canV2: boolean; phoneHistory: boolean; canCall?: boolean; sims?: OfficeSims }>): () => void {
  canV2 = options.canV2;
  canCall = options.canCall ?? true;
  phoneHistory = options.phoneHistory;
  officeSims = options.sims ?? null;
  quickUntil = Date.now() + 12_000;
  if (!nativeCallsAvailable()) return () => {};
  const stop = onNativeCalls((event) => {
    if (event.kind === "calls.changed") {
      warmCallForm();
      quickUntil = Date.now() + 12_000;
      // The call just placed ended: its sheet opens now, before the phone has written its call log (migration 0591).
      if (state.dialing) set({ ringing: null, sheet: state.sheet ?? state.dialing, dialing: null });
      else set({ ringing: null });
      void syncCalls();
    }
    else if (event.kind === "calls.uploaded") void finishUpload(event.entryId, event.ok);
    else if (event.kind === "calls.ringing") void identify(event.number);
  });
  const onVisible = () => { if (document.visibilityState === "visible") void syncCalls(); };
  document.addEventListener("visibilitychange", onVisible);
  void syncCalls();
  return () => { stop(); document.removeEventListener("visibilitychange", onVisible); if (timer !== null) window.clearTimeout(timer); timer = null; };
}

/**
 * "Refresh" on Calls > Home (owner 2026-12-21): the phone's calls go up now, every list reads again, and the newest
 * call of the last half hour still waiting for its sheet opens it, in the app, a phone browser or a computer.
 */
export async function refreshCalls(me: string): Promise<void> {
  await syncCalls();
  set({ round: state.round + 1 });
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  try {
    const call = (await loadCallLog({ outcome: "unsaved", from: today, to: today, staff: me }, 0, 1)).rows[0];
    if (call?.client && !state.sheet && Date.now() - Date.parse(call.ended_at ?? call.dialed_at) < 30 * 60_000) {
      set({ sheet: { callId: call.id, store: "v1", clientCode: call.client.code, clientName: call.client.name, fromQueue: false } });
    }
  } catch (caught) { set({ syncError: caught instanceof Error ? caught.message : "Calls could not be read. Try again." }); }
}

/** For tests: forget everything this page remembered. `phoneHistory` stands in for startCallSync's. */
export function resetCallSessionForTests(options: Readonly<{ phoneHistory?: boolean }> = {}) {
  phoneHistory = options.phoneHistory ?? false;
  officeSims = null; cardOpensForms = false;
  state = { sheet: null, whatsapp: null, dialing: null, countdown: null, ringing: null, syncError: null, round: 0, inline: false, finishing: false };
  uploads.clear(); uploadFailures.clear(); reportedWaiting.clear(); marked.clear(); running = null; again = false; canV2 = false; canCall = true; quickUntil = 0;
  if (timer !== null) window.clearTimeout(timer);
  timer = null;
}
