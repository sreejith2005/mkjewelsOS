import { useSyncExternalStore } from "react";
import { parseRecorderEvents, parseRecordingOwner, type RecorderEvent, type RecordingOwner, type RecordingTicket } from "@jewelos/core";

export type NativeCaptureView = Readonly<{ sessionId: string | null; session: RecordingOwner | null; state: string; network: string; queuedBytes: number; elapsedMs: number; level: number; error: string | null }>;
let view: NativeCaptureView = { sessionId: null, session: null, state: "idle", network: "connected", queuedBytes: 0, elapsedMs: 0, level: 0, error: null };
// Why the app did not open the microphone (WebAppScreen.tsx). The status that follows every second knows nothing of it, so it
// is kept until the next try.
const NOT_ALLOWED = "JewelOS may not use the microphone or show its recording notice. Allow Microphone and Notifications for JewelOS in the phone's settings, then try again.";
// Why the phone switched the microphone off (RecorderService.kt).
const REASON: Readonly<Record<string, string>> = {
  interrupted: "A call or another app took the microphone, or JewelOS was closed.",
  queue_full: "Too much audio is waiting to be sent. Connect to the internet first.",
  session_limit: "Four hours is the longest recording.",
  storage_failed: "This phone has no room left for audio.",
  capture_failed: "The microphone stopped answering. Close other apps that use it.",
  ingestion_rejected: "JewelOS did not accept the rest of the audio. Press Try sending again; if it stays, tell your administrator.",
  audio_busy: "A call or another app is using the sound. End it, then press Continue.",
  microphone_unavailable: "Another app holds the microphone. Close it, then press Continue.",
  capture_stopping: "The microphone was still closing. Press Continue again.",
  command_rejected: "The phone did not take that. Press Continue again.",
  ticket_required: "The phone needs the internet for a moment. Connect, then try again.",
  device_busy: "An earlier recording on this phone is not finished. Finish it first.",
  foreground_timeout: "Android stopped the sending. Keep JewelOS open and press Try sending again.",
  queue_unavailable: "The phone cannot read its stored audio. Restart the phone, then open JewelOS. Do not remove the app.",
  activity_required: "Open JewelOS on the screen, then try again.",
  unsupported_device: "This phone is too old to record. It needs Android 8 or newer.",
  recorder_unavailable: "This JewelOS app cannot record. Update the app.",
};
const ATTENTION = "That did not work. Try again.";
const reason = (code: unknown) => (code === "permission_denied" ? NOT_ALLOWED : typeof code === "string" ? REASON[code] ?? ATTENTION : ATTENTION);
let refusal: string | null = null;
const listeners = new Set<() => void>();
type ShellWindow = Window & { ReactNativeWebView?: { postMessage: (message: string) => void }; __jewelosRecorderBridgeNonce?: unknown; __jewelosRecorderVersion?: unknown; __jewelosRecorderContinue?: unknown };
export function isJewelOSWebShell(): boolean { return /JewelOSApp\/1/.test(navigator.userAgent); }
export function nativeRecorderAvailable(): boolean {
  const shell = window as ShellWindow;
  return isJewelOSWebShell() && shell.__jewelosRecorderVersion === 1 && typeof shell.__jewelosRecorderBridgeNonce === "string"
    && /^[0-9a-f]{64}$/.test(shell.__jewelosRecorderBridgeNonce) && typeof shell.ReactNativeWebView?.postMessage === "function";
}
/** App 1.0.32: Continue and its upload permission are one command, and the phone keeps a log of its recorder. */
export function nativeContinueIsOne(): boolean { return (window as ShellWindow).__jewelosRecorderContinue === 1; }
/** An older app refuses Continue while it is still connecting (1.0.31 and before). Once, it is tried again before anybody is told. */
let again: { until: number; timer: ReturnType<typeof setTimeout> | null } | null = null;
function forget() { if (again?.timer) clearTimeout(again.timer); again = null; }
/** Opens the microphone again. Without a ticket (no internet) the phone records and sends later; only the newer app can. */
export function continueNativeRecorder(sessionId: string, ticket: RecordingTicket | null): void {
  forget();
  if (nativeContinueIsOne()) { sendNativeRecorder("recorder.resume", sessionId, ticket ?? undefined); return; }
  if (ticket) sendNativeRecorder("recorder.start", undefined, ticket);
  sendNativeRecorder("recorder.resume", sessionId);
  again = { until: Date.now() + 5000, timer: null };
}
const logs = new Set<(events: readonly RecorderEvent[]) => void>();
/** Asks the phone what its recorder did last. Older apps do not answer. */
export function askNativeEvents(listener: (events: readonly RecorderEvent[]) => void): () => void {
  logs.add(listener); if (nativeContinueIsOne()) sendNativeRecorder("recorder.events");
  return () => { logs.delete(listener); };
}
export function sendNativeRecorder(kind: "recorder.start" | "recorder.pause" | "recorder.resume" | "recorder.stop" | "recorder.status" | "recorder.events", sessionId?: string, ticket?: RecordingTicket): void {
  const shell = (window as ShellWindow).ReactNativeWebView;
  if (!shell || !nativeRecorderAvailable()) throw new Error("native_recorder_unavailable");
  if (kind === "recorder.start" || kind === "recorder.resume") { refusal = null; if (view.error) show({ ...view, error: null }); }
  if (kind === "recorder.pause" || kind === "recorder.stop") forget();
  shell.postMessage(JSON.stringify({ ns: "jewelos-shell/1", bridgeNonce: (window as ShellWindow).__jewelosRecorderBridgeNonce, kind, requestId: crypto.randomUUID(),
    ...(sessionId ? { sessionId } : {}), ...(ticket ? { session: ticket.session, ticket: ticket.ticket, expires_at: ticket.expires_at, upload_url: ticket.upload_url, stream_url: ticket.stream_url } : {}) }));
}
function show(next: NativeCaptureView) { view = next; listeners.forEach((listener) => listener()); }
function event(event: Event) {
  if (!(event instanceof CustomEvent) || !event.detail || typeof event.detail !== "object") return;
  const value = event.detail as Record<string, unknown>;
  if (value.kind === "recorder.events") { const events = parseRecorderEvents(value.events); logs.forEach((listener) => listener(events)); return; }
  if (value.kind !== "recorder.status" && value.kind !== "recorder.error") return;
  if (typeof value.state !== "string" || !["idle", "recording", "paused", "saving", "processing", "needs_attention"].includes(value.state)) return;
  if (again && value.state === "recording") forget();
  if (again && value.state === "needs_attention" && value.error === "command_rejected") {
    if (again.timer) return; // The second try is on its way.
    if (Date.now() < again.until && view.sessionId) {
      const id = view.sessionId;
      again.timer = setTimeout(() => { again = null; sendNativeRecorder("recorder.resume", id); }, 1500);
      return;
    }
  }
  const metric = (raw: unknown, maximum: number) => typeof raw === "number" && Number.isFinite(raw) && raw >= 0 && raw <= maximum ? raw : 0;
  let session = value.sessionId === null ? null : view.session;
  // The app sends the session's ids only, never its status or dates (webShellBridge.ts). What the microphone is doing is
  // shown even when they cannot be read: a phone must never record while the page says it does not.
  if (value.session) { try { const owner = parseRecordingOwner(value.session); if (owner.id !== session?.id) session = owner; } catch { session = null; } }
  if (["recording", "saving", "processing"].includes(value.state)) refusal = null;
  else if (value.kind === "recorder.error") refusal = reason(value.error);
  show({ sessionId: typeof value.sessionId === "string" ? value.sessionId : value.sessionId === null ? null : view.sessionId, session, state: value.state,
    network: typeof value.network === "string" && ["connected", "uploading", "offline", "ticket_required"].includes(value.network) ? value.network : "connected",
    queuedBytes: metric(value.queuedBytes, 70 * 1024 * 1024), elapsedMs: metric(value.elapsedMs, 4 * 60 * 60 * 1000 + 10_000), level: metric(value.level, 1),
    // An earlier interruption stays noted on the phone; it is told only while the recording is stopped by it.
    error: refusal ?? (value.state === "needs_attention" && typeof value.error === "string" && value.error ? reason(value.error) : null) });
}
function subscribe(listener: () => void) {
  if (!listeners.size) window.addEventListener("jewelos-recorder", event);
  listeners.add(listener);
  return () => { listeners.delete(listener); if (!listeners.size) window.removeEventListener("jewelos-recorder", event); };
}
export function useNativeCapture(): NativeCaptureView { return useSyncExternalStore(subscribe, () => view); }
