/**
 * One person's calls in this page (JewelOS Calling, migration 0588): placing a call, the after-call sheet that opens
 * when it ends, the auto-dial countdown of a calling list, caller ID while the phone rings, and handing the phone's
 * ended calls (and their recordings) to the server.
 *
 * Nothing here is a store of calls: the phone keeps what it has not handed over (CallStore.kt) and the server keeps
 * the calls. This only remembers what is on screen.
 */
import { useSyncExternalStore } from "react";
import { crmStoreOfClient, whatsAppLink, type CallerId, type CallListItem, type CallReportEntry, type CallReportResult, type CrmStore } from "@jewelos/core";
import {
  callRecordingUploadUrl, dialNumber, finishCallRecording, lookUpCaller, reportCalls, reportWhatsAppCalls, startCall,
} from "@jewelos/data/customers/calling";
import { nativeCallsAvailable, nativeCallsVersion, onNativeCalls, sendNativeCalls, type NativeCallEntry } from "./nativeCalls";

export type CallSheetTarget = Readonly<{ callId: string; store: CrmStore; clientCode: string; clientName: string | null; fromQueue: boolean }>;
export type CallCountdown = Readonly<{ item: CallListItem; listId: string | null; endsAt: number }>;
export type CallRinging = Readonly<{ number: string; caller: CallerId | null; store: CrmStore | null }>;
export type CallSessionState = Readonly<{
  sheet: CallSheetTarget | null;
  dialing: CallSheetTarget | null;
  countdown: CallCountdown | null;
  ringing: CallRinging | null;
  syncError: string | null;
  /** Bumped when calls were handed to the server, so open lists read again. */
  round: number;
}>;

let state: CallSessionState = { sheet: null, dialing: null, countdown: null, ringing: null, syncError: null, round: 0 };
const listeners = new Set<() => void>();
function set(change: Partial<CallSessionState>) { state = { ...state, ...change }; listeners.forEach((listener) => listener()); }
function subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; }
export function useCallSession(): CallSessionState { return useSyncExternalStore(subscribe, () => state); }
export function callSessionState(): CallSessionState { return state; }

export function openCallSheet(target: CallSheetTarget) { set({ sheet: target, countdown: null }); }
export function closeCallSheet() { set({ sheet: null }); }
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
 * Starts a call: in the app the phone dials it over its own SIM and the sheet opens when it ends. Elsewhere the call
 * is logged by hand: the sheet opens at once (and a phone browser opens its dialler too).
 */
export async function placeCall(request: Readonly<{ clientCode: string; clientName: string | null; listItemId?: string | null; fromQueue?: boolean; channel?: "phone" | "whatsapp" }>): Promise<PlaceCallResult> {
  const channel = request.channel ?? "phone";
  const started = await startCall(request.clientCode, { listItemId: request.listItemId ?? null, channel });
  const target: CallSheetTarget = { callId: started.call.id, store: crmStoreOfClient(started.call.client.code), clientCode: started.call.client.code,
    clientName: started.call.client.name ?? request.clientName, fromQueue: !!request.fromQueue };
  set({ countdown: null });
  // A WhatsApp call: WhatsApp opens on the client's number and the sheet is waiting when the person comes back.
  if (channel === "whatsapp") {
    await openWhatsApp(target, started.dial);
    return "whatsapp";
  }
  if (nativeCallsAvailable()) {
    const reply = await sendNativeCalls<{ placed?: string }>("calls.dial", { callId: target.callId, number: started.dial, store: target.store });
    set({ dialing: target });
    return reply.placed === "dial_pad" ? "dial_pad" : "dialled";
  }
  // An iPhone, another phone's browser or a computer (Phone Link, FaceTime, a softphone) dials through its own app; the
  // sheet is open when the person comes back (migration 0591: calling works on every device, not only the Android app).
  if (typeof window !== "undefined") window.location.href = `tel:${started.dial}`;
  set({ sheet: target });
  return "logged";
}

/** WhatsApp on the client's number: the Android app 2 also follows the call; the sheet waits either way. */
async function openWhatsApp(target: CallSheetTarget, dial: string) {
  if (nativeCallsVersion() >= 2) {
    try { await sendNativeCalls("calls.whatsapp", { callId: target.callId, number: dial, store: target.store }); set({ sheet: target }); return; }
    catch { /* WhatsApp missing or an older app: open the link instead */ }
  }
  openOutside(whatsAppLink(dial));
  set({ sheet: target });
}

/**
 * The dial pad (migration 0591): a number that is a client is called; with a name another number becomes a client
 * first. A call received where JewelOS cannot see calls (an iPhone, a computer) is logged and its sheet opens.
 */
export async function dialFromPad(request: Readonly<{ phone: string; name?: string | null; channel?: "phone" | "whatsapp"; log?: boolean }>): Promise<PlaceCallResult | "not_found"> {
  const channel = request.channel ?? "phone";
  const result = await dialNumber(request.phone, request.log ? "log" : "call", { name: request.name ?? null, channel });
  if (!result.found || !result.call) return "not_found";
  const target: CallSheetTarget = { callId: result.call.id, store: "v1", clientCode: result.call.client.code, clientName: result.call.client.name, fromQueue: false };
  set({ countdown: null });
  if (request.log) { set({ sheet: target }); return "logged"; }
  const dial = result.dial ?? "";
  if (channel === "whatsapp") { await openWhatsApp(target, dial); return "whatsapp"; }
  if (nativeCallsAvailable()) {
    const reply = await sendNativeCalls<{ placed?: string }>("calls.dial", { callId: target.callId, number: dial, store: "v1" });
    set({ dialing: target });
    return reply.placed === "dial_pad" ? "dial_pad" : "dialled";
  }
  window.location.href = `tel:${dial}`;
  set({ sheet: target });
  return "logged";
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

/** The phone's entry as the server takes it. */
export function reportEntryOf(entry: NativeCallEntry): CallReportEntry {
  return {
    entry_id: entry.entry_id, call_id: entry.call_id, direction: entry.direction, phone: entry.phone,
    started_at: new Date(entry.started_ms).toISOString(), ended_at: new Date(entry.ended_ms).toISOString(),
    duration_seconds: entry.duration_seconds, ...(entry.answered === null ? {} : { answered: entry.answered }),
    recording: entry.recording ?? null,
  };
}

function later(ms: number) {
  if (timer !== null) window.clearTimeout(timer);
  timer = window.setTimeout(() => { timer = null; void syncCalls(); }, ms);
}

/** Reports one CRM's entries. A CRM the person cannot open answers nothing, so its calls wait for someone who can. */
async function report(entries: readonly NativeCallEntry[], store: CrmStore): Promise<CallReportResult[]> {
  const results: CallReportResult[] = [];
  for (let index = 0; index < entries.length; index += 50) {
    results.push(...await reportCalls(entries.slice(index, index + 50).map(reportEntryOf), store));
  }
  return results;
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
  const pending = await sendNativeCalls<{ entries: NativeCallEntry[]; waiting: number }>("calls.pending");
  const entries = pending.entries ?? [];
  const done: string[] = [];
  const outcomes: Array<{ entry: NativeCallEntry; result: CallReportResult; store: CrmStore }> = [];
  // WhatsApp calls the app saw (app 2) belong to the Calls section, on CRM V1 (migration 0591).
  const whatsapp = entries.filter((entry) => entry.channel === "whatsapp");
  for (let index = 0; index < whatsapp.length; index += 50) {
    const part = whatsapp.slice(index, index + 50);
    const results = await reportWhatsAppCalls(part.map((entry) => ({
      entry_id: entry.entry_id, direction: entry.direction, phone: entry.phone || null, started_at: new Date(entry.started_ms).toISOString(),
      ended_at: new Date(entry.ended_ms).toISOString(), duration_seconds: entry.duration_seconds, answered: entry.answered === true,
    })));
    for (const result of results) outcomes.push({ entry: part.find((entry) => entry.entry_id === result.entry_id)!, result, store: "v1" });
  }
  const sim = entries.filter((entry) => entry.channel !== "whatsapp");
  for (const store of ["v1", "v2"] as const) {
    const mine = sim.filter((entry) => entry.direction === "outbound" && entry.store === store);
    if (!mine.length || (store === "v2" && !canV2)) continue;
    const results = await report(mine, store);
    for (const result of results) outcomes.push({ entry: mine.find((entry) => entry.entry_id === result.entry_id)!, result, store });
  }
  // An incoming call is a client of CRM V1 or, if not, of CRM V2. A number that is neither is not kept anywhere.
  let incoming = sim.filter((entry) => entry.direction === "inbound");
  for (const store of ["v1", "v2"] as const) {
    if (!incoming.length || (store === "v2" && !canV2)) break;
    const results = await report(incoming, store);
    const dropped = new Set(results.filter((result) => result.action === "dropped").map((result) => result.entry_id));
    for (const result of results) if (result.action !== "dropped") outcomes.push({ entry: incoming.find((entry) => entry.entry_id === result.entry_id)!, result, store });
    incoming = incoming.filter((entry) => dropped.has(entry.entry_id));
  }
  // Still nobody's after both CRMs: forgotten.
  done.push(...incoming.map((entry) => entry.entry_id));

  for (const { entry, result, store } of outcomes) {
    if (!entry) continue;
    if (result.action === "dropped") { done.push(entry.entry_id); continue; }
    if (result.action === "upload" && !(await upload(entry, result, store))) continue;
    done.push(entry.entry_id);
  }
  for (const { entry, result, store } of outcomes) maybeOpenSheet(entry, result, store);
  if (done.length) await sendNativeCalls("calls.ack", { entryIds: done });
  if (outcomes.length) set({ round: state.round + 1 });
  if (pending.waiting > 0 || uploads.size > 0) later(10_000);
}

/** The call the person just made opens its sheet when the phone hands it over (also after the page was reloaded). */
function maybeOpenSheet(entry: NativeCallEntry | undefined, result: CallReportResult, store: CrmStore) {
  if (!entry || result.action === "dropped" || !result.needs_outcome || !result.call_id || state.sheet) return;
  // Every call with a client asks for its sheet as soon as it ends (migration 0591): calls made, answered calls from
  // clients and WhatsApp calls. A missed call waits under To fill in.
  if (entry.direction === "inbound" && entry.answered !== true) return;
  const dialing = state.dialing;
  const recent = Date.now() - entry.ended_ms < 15 * 60_000;
  if (dialing?.callId === result.call_id) set({ sheet: dialing, dialing: null });
  else if (recent && result.client_code) set({ sheet: { callId: result.call_id, store, clientCode: result.client_code, clientName: null, fromQueue: false } });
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
export function startCallSync(options: Readonly<{ canV2: boolean }>): () => void {
  canV2 = options.canV2;
  if (!nativeCallsAvailable()) return () => {};
  const stop = onNativeCalls((event) => {
    if (event.kind === "calls.changed") {
      // The call just placed ended: its sheet opens now, before the phone has written its call log (migration 0591).
      if (state.dialing && !state.sheet) set({ ringing: null, sheet: state.dialing, dialing: null });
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

/** For tests: forget everything this page remembered. */
export function resetCallSessionForTests() {
  state = { sheet: null, dialing: null, countdown: null, ringing: null, syncError: null, round: 0 };
  uploads.clear(); uploadFailures.clear(); running = null; again = false; canV2 = false;
  if (timer !== null) window.clearTimeout(timer);
  timer = null;
}
