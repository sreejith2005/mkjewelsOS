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

function channel(): { post: (message: string) => void; nonce: string; version: number } | null {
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
  whatsapp?: boolean; popup?: boolean; access?: Readonly<{ notifications: boolean; overlay: boolean }>;
  /** App 3: whether the Phone app saves recordings ("ok", "missing", "unknown"), and whether it is Google's (keeps them). */
  recorder?: "ok" | "missing" | "unknown"; recorder_confirmed?: boolean; google_dialer?: boolean;
}>;

/**
 * What the Android app can do: 0 outside it, 1 calling (0588), 2 WhatsApp calls and the after-call popup (0591),
 * 3 every call from the phone's history (0594), 4 the floating after-call card and phone alerts (0600), 5 whether the
 * position is a fake one (0620), 6 handing calls over by itself while JewelOS is closed (0657), 7 which SIM a call was on (0665).
 */
export function nativeCallsVersion(): number {
  return channel()?.version ?? 0;
}

export type NativeCallsEvent =
  | Readonly<{ kind: "calls.changed" }>
  | Readonly<{ kind: "calls.ringing"; number: string }>
  | Readonly<{ kind: "calls.uploaded"; entryId: string; ok: boolean }>;

export function nativeCallsAvailable(): boolean {
  return nativeCallsVersion() >= 1;
}

const waiting = new Map<string, { resolve: (value: unknown) => void; reject: (error: Error) => void; timer: number }>();
const listeners = new Set<(event: NativeCallsEvent) => void>();
let attached = false;

const ERROR_TEXT: Readonly<Record<string, string>> = {
  permission_denied: "Allow JewelOS to use the phone, the call log and audio files in Android settings, then try again.",
  activity_required: "Open JewelOS on the phone and try again.",
  no_dialer: "This phone has no dialler app.",
  calls_unavailable: "Update the JewelOS app to call from it.",
  unsupported_device: "Calling from JewelOS works on Android phones.",
  no_whatsapp: "WhatsApp is not installed on this phone.",
  no_recording: "This call has no recording on the phone.",
};

function onEvent(event: Event) {
  if (!(event instanceof CustomEvent) || !event.detail || typeof event.detail !== "object") return;
  const value = event.detail as Record<string, unknown>;
  if (value.kind === "calls.reply" && typeof value.requestId === "string") {
    const pending = waiting.get(value.requestId);
    if (!pending) return;
    waiting.delete(value.requestId);
    window.clearTimeout(pending.timer);
    if (value.ok === true) pending.resolve(value.data ?? {});
    else pending.reject(new Error(ERROR_TEXT[String(value.error)] ?? "The phone could not do that. Try again."));
    return;
  }
  let parsed: NativeCallsEvent | null = null;
  if (value.kind === "calls.changed") parsed = { kind: "calls.changed" };
  else if (value.kind === "calls.ringing" && typeof value.number === "string" && /^\+?[0-9 ()-]{6,25}$/.test(value.number)) parsed = { kind: "calls.ringing", number: value.number };
  else if (value.kind === "calls.uploaded" && typeof value.entryId === "string" && typeof value.ok === "boolean") parsed = { kind: "calls.uploaded", entryId: value.entryId, ok: value.ok };
  if (parsed) for (const listener of listeners) listener(parsed);
}

function attach() {
  if (attached) return;
  attached = true;
  window.addEventListener("jewelos-calls", onEvent);
}

/** Sends one command and waits for the app's answer (20 seconds; a dial waits for the person in the dialler). */
export type NativeCallsKind = "calls.dial" | "calls.pending" | "calls.status" | "calls.upload" | "calls.ack" | "calls.settings"
  | "calls.sims" | "calls.sims_changed" | "calls.access" | "calls.mark" | "calls.whatsapp" | "alerts.status" | "alerts.register" | "alerts.unregister" | "location.check";

export function sendNativeCalls<T>(kind: NativeCallsKind, body: Readonly<Record<string, unknown>> = {}): Promise<T> {
  const bridge = channel();
  if (!bridge) return Promise.reject(new Error(ERROR_TEXT.calls_unavailable));
  attach();
  const requestId = crypto.randomUUID();
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => { waiting.delete(requestId); reject(new Error("The phone did not answer. Try again.")); }, 20_000);
    waiting.set(requestId, { resolve: resolve as (value: unknown) => void, reject, timer });
    bridge.post(JSON.stringify({ ns: "jewelos-shell/1", bridgeNonce: bridge.nonce, kind, requestId, ...body }));
  });
}

export function onNativeCalls(listener: (event: NativeCallsEvent) => void): () => void {
  attach();
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
