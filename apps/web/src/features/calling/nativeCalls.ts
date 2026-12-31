/**
 * The page side of JewelOS Calling's bridge to the Android app (apps/mobile webShellBridge.ts, migration 0588). The
 * app injects a per-shell nonce; every command carries it and waits for the app's reply with the same request id.
 * Outside the app (a browser, a computer, an older app) nothing here is available and the screens fall back to the
 * phone's dialler or to logging a call by hand.
 */
import { isJewelOSWebShell } from "@/features/recording/nativeCapture";

type ShellWindow = Window & { ReactNativeWebView?: { postMessage: (message: string) => void }; __jewelosCallsBridgeNonce?: unknown; __jewelosCallsVersion?: unknown };
/** The after-call card floating over other apps (app 4): the phone's own window with its own nonce. */
type OverlayBridge = { postMessage: (message: string) => void; nonce: () => string; version: () => number; close: () => void };

/** The floating after-call card's bridge, when this page runs inside it (app 4, migration 0600). */
export function overlayBridge(): OverlayBridge | null {
  const candidate: unknown = (window as unknown as { JewelOSOverlay?: unknown }).JewelOSOverlay;
  if (!isJewelOSWebShell() || !candidate || typeof candidate !== "object") return null;
  const bridge = candidate as Record<string, unknown>;
  // Checked method by method: the object is the phone's JavascriptInterface.
  return typeof bridge.postMessage === "function" && typeof bridge.nonce === "function" && typeof bridge.version === "function" && typeof bridge.close === "function"
    ? candidate as OverlayBridge : null;
}

/** Closes the floating after-call card (nothing outside it). */
export function closeOverlay(): void {
  try { overlayBridge()?.close(); } catch { /* the card is already gone */ }
}

type Bridge = { post: (message: string) => void; nonce: string; version: number };
function channel(): Bridge | null {
  const overlay = overlayBridge();
  if (overlay) {
    try {
      const nonce = overlay.nonce(); const version = overlay.version();
      return typeof nonce === "string" && /^[0-9a-f]{64}$/.test(nonce) && Number.isInteger(version) && version >= 1 ? { post: (m) => overlay.postMessage(m), nonce, version } : null;
    } catch { return null; }
  }
  const shell = window as ShellWindow;
  const version = shell.__jewelosCallsVersion;
  if (!isJewelOSWebShell() || typeof version !== "number" || !Number.isInteger(version) || version < 1 || typeof shell.__jewelosCallsBridgeNonce !== "string"
      || !/^[0-9a-f]{64}$/.test(shell.__jewelosCallsBridgeNonce) || typeof shell.ReactNativeWebView?.postMessage !== "function") return null;
  const view = shell.ReactNativeWebView;
  return { post: (m) => view.postMessage(m), nonce: shell.__jewelosCallsBridgeNonce, version };
}

/** One ended call as the phone hands it over. `channel` is whatsapp for a call seen in WhatsApp's notifications (app 2). */
export type NativeCallEntry = Readonly<{
  entry_id: string; call_id: string | null; store: "v1" | "v2" | null; direction: "outbound" | "inbound"; phone: string;
  started_ms: number; ended_ms: number; duration_seconds: number; answered: boolean | null; uploaded: boolean;
  recording?: Readonly<{ mime: string; bytes: number }>; channel?: "phone" | "whatsapp";
  /** The person rejected the incoming call (migration 0592). */
  rejected?: boolean;
  /** The phone still looks for the recording (app 3, migration 0595). */
  recording_wait?: boolean;
  /** The row of the phone's history that is this call (app 6, migration 0657). */
  log_id?: string;
  /** The SIM of the call under the phone's own key (app 7, migration 0665); "none" when it was no official one. */
  sim?: string;
}>;

export type NativeCallsStatus = Readonly<{
  incoming: boolean; pending: number;
  permissions: Readonly<{ call: boolean; phone_state: boolean; call_log: boolean; recordings: boolean; contacts?: boolean }>;
  /** App 2 (migration 0591): WhatsApp calls, and JewelOS opening over the dialler when a call ends. */
  whatsapp?: boolean; popup?: boolean; access?: Readonly<{ notifications: boolean; overlay: boolean;
    /** App 9: Xiaomi's and Vivo's own pop-up permission; "opened" where the phone does not tell. */ popup_background?: "not_needed" | "allowed" | "opened" | "ask" }>;
  /** App 3: whether the Phone app saves recordings ("ok", "missing", "unknown"), and whether it is Google's (keeps them). */
  recorder?: "ok" | "missing" | "unknown"; recorder_confirmed?: boolean; google_dialer?: boolean;
}>;

/**
 * What the Android app can do: 0 outside it, 1 calling (0588), 2 WhatsApp calls and the after-call popup (0591),
 * 3 every call from the phone's history (0594), 4 the floating after-call card and phone alerts (0600), 5 whether the
 * position is a fake one (0620), 6 handing calls over by itself while JewelOS is closed (0657), 7 which SIM a call was on (0665),
 * 8 every request answered, and Call Diagnostics (0668), 9 the after-call form over any screen after every call on an official SIM.
 */
export function nativeCallsVersion(): number {
  return channel()?.version ?? 0;
}

export type NativeCallsEvent =
  | Readonly<{ kind: "calls.changed" }>
  /** The person is back in the app (app 8). */
  | Readonly<{ kind: "calls.active" }>
  | Readonly<{ kind: "calls.ringing"; number: string }>
  | Readonly<{ kind: "calls.uploaded"; entryId: string; ok: boolean }>;

export function nativeCallsAvailable(): boolean {
  return nativeCallsVersion() >= 1;
}

type Waiting = { resolve: (value: unknown) => void; reject: (code: string) => void; timer: number };
const waiting = new Map<string, Waiting>();
const listeners = new Set<(event: NativeCallsEvent) => void>();
let attached = false;

const ERROR_TEXT: Readonly<Record<string, string>> = {
  permission_denied: "Android did not allow the phone and the call log. Try again and choose Allow.",
  permission_blocked: "Android no longer asks. Open Android settings, then Permissions, and allow Phone and Call logs.",
  activity_required: "Open JewelOS on the phone and try again.",
  no_dialer: "This phone has no dialler app.",
  calls_unavailable: "Update the JewelOS app to call from it.",
  unsupported_device: "Calling from JewelOS works on Android phones.",
  no_whatsapp: "WhatsApp is not installed on this phone.",
  no_recording: "This call has no recording on the phone.",
  no_answer: "The JewelOS app is not answering. Close it completely and open it again.",
  not_answered: "Android's question was not answered. Try again.",
};

/** A request the app refused or did not answer. `code` is one of the app's own short codes. */
export class NativeCallsError extends Error {
  constructor(readonly code: string) { super(ERROR_TEXT[code] ?? "The phone could not do that. Try again."); this.name = "NativeCallsError"; }
}

function onEvent(event: Event) {
  if (!(event instanceof CustomEvent) || !event.detail || typeof event.detail !== "object") return;
  const value = event.detail as Record<string, unknown>;
  if (value.kind === "calls.reply" && typeof value.requestId === "string") {
    const pending = waiting.get(value.requestId);
    if (!pending) return;
    window.clearTimeout(pending.timer);
    if (value.ok === true) pending.resolve(value.data ?? {});
    else pending.reject(typeof value.error === "string" && /^[a-z_]{1,40}$/.test(value.error) ? value.error : "command_rejected");
    return;
  }
  let parsed: NativeCallsEvent | null = null;
  if (value.kind === "calls.changed" || value.kind === "calls.active") parsed = { kind: value.kind };
  else if (value.kind === "calls.ringing" && typeof value.number === "string" && /^\+?[0-9 ()-]{6,25}$/.test(value.number)) parsed = { kind: "calls.ringing", number: value.number };
  else if (value.kind === "calls.uploaded" && typeof value.entryId === "string" && typeof value.ok === "boolean") parsed = { kind: "calls.uploaded", entryId: value.entryId, ok: value.ok };
  if (parsed) for (const listener of listeners) listener(parsed);
}

function attach() {
  if (attached) return;
  attached = true;
  window.addEventListener("jewelos-calls", onEvent);
}

export type NativeCallsKind = "calls.dial" | "calls.pending" | "calls.status" | "calls.upload" | "calls.ack" | "calls.settings" | "calls.diagnostics" | "calls.restart"
  | "calls.sims" | "calls.sims_changed" | "calls.form" | "calls.access" | "calls.mark" | "calls.whatsapp" | "alerts.status" | "alerts.register" | "alerts.unregister" | "location.check";

/**
 * Android asks the person something before these are answered, so the answer takes as long as the person does. A silent app
 * and a person who is still reading look the same from here: the app is asked for its status to tell them apart. (Until
 * 2026-12-30 every request had 20 seconds, and "The phone did not answer" stood beside "5 of 5 allowed".)
 */
const ASKS: ReadonlySet<NativeCallsKind> = new Set<NativeCallsKind>(["calls.dial", "calls.settings", "calls.sims", "alerts.register"]);
/** Nothing changes when these are asked twice: one silence is asked again, once. */
const READS: ReadonlySet<NativeCallsKind> = new Set<NativeCallsKind>(["calls.status", "calls.pending", "calls.diagnostics", "alerts.status"]);
const ANSWER_MS = 20_000;
const PERSON_MS = 5 * 60_000;

function post<T>(bridge: Bridge, kind: NativeCallsKind, body: Readonly<Record<string, unknown>>): Promise<T> {
  const requestId = crypto.randomUUID();
  const message = JSON.stringify({ ns: "jewelos-shell/1", bridgeNonce: bridge.nonce, kind, requestId, ...body });
  const started = Date.now();
  return new Promise<T>((resolve, reject) => {
    const fail = (code: string) => {
      waiting.delete(requestId);
      problem = { kind, code, at: Date.now() };
      reject(new NativeCallsError(code));
    };
    const entry: Waiting = { resolve: (value) => { waiting.delete(requestId); resolve(value as T); }, reject: fail, timer: 0 };
    let asked = 1;
    const listen = () => { entry.timer = window.setTimeout(silent, READS.has(kind) ? ANSWER_MS / 2 : ANSWER_MS); };
    const silent = () => {
      if (READS.has(kind) && asked === 1) { asked = 2; bridge.post(message); listen(); return; }
      if (!ASKS.has(kind)) { fail("no_answer"); return; }
      if (Date.now() - started > PERSON_MS) { fail("not_answered"); return; }
      sendNativeCalls("calls.status").then(() => { if (waiting.has(requestId)) listen(); }, () => { if (waiting.has(requestId)) fail("no_answer"); });
    };
    waiting.set(requestId, entry);
    listen();
    bridge.post(message);
  });
}

/** Requests under way: the same one asked again gets the same answer. */
const shared = new Map<string, Promise<unknown>>();
/** Android takes one question at a time and cancels a second one, which then looks like a refusal. */
let question: Promise<unknown> | null = null;

/** Sends one command to the app. Always ends: with the app's answer or with a NativeCallsError. */
export function sendNativeCalls<T>(kind: NativeCallsKind, body: Readonly<Record<string, unknown>> = {}): Promise<T> {
  const bridge = channel();
  if (!bridge) return Promise.reject(new NativeCallsError("calls_unavailable"));
  attach();
  if (!ASKS.has(kind) && !READS.has(kind)) return post<T>(bridge, kind, body);
  const key = kind + JSON.stringify(body);
  const under = shared.get(key);
  // The same kind and body, so the same shape of answer.
  if (under) return under as Promise<T>;
  const ask = () => post<T>(bridge, kind, body);
  const queued = ASKS.has(kind) && kind !== "calls.dial";
  const answer = queued && question ? question.then(ask, ask) : ask();
  shared.set(key, answer);
  if (queued) question = answer;
  const done = () => { shared.delete(key); if (question === answer) question = null; };
  answer.then(done, done);
  return answer;
}

let problem: Readonly<{ kind: string; code: string; at: number }> | null = null;
/** For Call Diagnostics: the last request that failed. */
export function nativeCallsHealth(): Readonly<{ problem: typeof problem }> { return { problem }; }

/**
 * Runs `look` when the person may be back from one of Android's questions or settings. A question lies over the app without
 * hiding the page, so "visible again" alone misses it: the window gets the focus back, and app 8 says so itself.
 */
export function onPhoneReturn(look: () => void): () => void {
  let timer = 0;
  const soon = () => { if (document.visibilityState === "visible") { window.clearTimeout(timer); timer = window.setTimeout(look, 0); } };
  document.addEventListener("visibilitychange", soon);
  window.addEventListener("focus", soon);
  const stop = onNativeCalls((event) => { if (event.kind === "calls.active") soon(); });
  return () => { window.clearTimeout(timer); document.removeEventListener("visibilitychange", soon); window.removeEventListener("focus", soon); stop(); };
}

export function onNativeCalls(listener: (event: NativeCallsEvent) => void): () => void {
  attach();
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
