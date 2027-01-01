import { useSyncExternalStore } from "react";
import { parseRecordingOwner, type RecordingOwner, type RecordingTicket } from "@jewelos/core";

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
};
const ATTENTION = "That did not work. Check the internet and the microphone permission, then try again.";
let refusal: string | null = null;
const listeners = new Set<() => void>();
type ShellWindow = Window & { ReactNativeWebView?: { postMessage: (message: string) => void }; __jewelosRecorderBridgeNonce?: unknown; __jewelosRecorderVersion?: unknown };
export function isJewelOSWebShell(): boolean { return /JewelOSApp\/1/.test(navigator.userAgent); }
export function nativeRecorderAvailable(): boolean {
  const shell = window as ShellWindow;
  return isJewelOSWebShell() && shell.__jewelosRecorderVersion === 1 && typeof shell.__jewelosRecorderBridgeNonce === "string"
    && /^[0-9a-f]{64}$/.test(shell.__jewelosRecorderBridgeNonce) && typeof shell.ReactNativeWebView?.postMessage === "function";
}
export function sendNativeRecorder(kind: "recorder.start" | "recorder.pause" | "recorder.resume" | "recorder.stop" | "recorder.status", sessionId?: string, ticket?: RecordingTicket): void {
  const shell = (window as ShellWindow).ReactNativeWebView;
  if (!shell || !nativeRecorderAvailable()) throw new Error("native_recorder_unavailable");
  if (kind === "recorder.start" || kind === "recorder.resume") { refusal = null; if (view.error) show({ ...view, error: null }); }
  shell.postMessage(JSON.stringify({ ns: "jewelos-shell/1", bridgeNonce: (window as ShellWindow).__jewelosRecorderBridgeNonce, kind, requestId: crypto.randomUUID(),
    ...(sessionId ? { sessionId } : {}), ...(ticket ? { session: ticket.session, ticket: ticket.ticket, expires_at: ticket.expires_at, upload_url: ticket.upload_url, stream_url: ticket.stream_url } : {}) }));
}
function show(next: NativeCaptureView) { view = next; listeners.forEach((listener) => listener()); }
function event(event: Event) {
  if (!(event instanceof CustomEvent) || !event.detail || typeof event.detail !== "object") return;
  const value = event.detail as Record<string, unknown>;
  if (value.kind !== "recorder.status" && value.kind !== "recorder.error") return;
  if (typeof value.state !== "string" || !["idle", "recording", "paused", "saving", "processing", "needs_attention"].includes(value.state)) return;
  const metric = (raw: unknown, maximum: number) => typeof raw === "number" && Number.isFinite(raw) && raw >= 0 && raw <= maximum ? raw : 0;
  let session = value.sessionId === null ? null : view.session;
  // The app sends the session's ids only, never its status or dates (webShellBridge.ts). What the microphone is doing is
  // shown even when they cannot be read: a phone must never record while the page says it does not.
  if (value.session) { try { const owner = parseRecordingOwner(value.session); if (owner.id !== session?.id) session = owner; } catch { session = null; } }
  if (["recording", "saving", "processing"].includes(value.state)) refusal = null;
  else if (value.kind === "recorder.error") refusal = value.error === "permission_denied" ? NOT_ALLOWED : ATTENTION;
  show({ sessionId: typeof value.sessionId === "string" ? value.sessionId : value.sessionId === null ? null : view.sessionId, session, state: value.state,
    network: typeof value.network === "string" && ["connected", "uploading", "offline", "ticket_required"].includes(value.network) ? value.network : "connected",
    queuedBytes: metric(value.queuedBytes, 70 * 1024 * 1024), elapsedMs: metric(value.elapsedMs, 4 * 60 * 60 * 1000 + 10_000), level: metric(value.level, 1),
    // An earlier interruption stays noted on the phone; it is told only while the recording is stopped by it.
    error: refusal ?? (value.state === "needs_attention" && typeof value.error === "string" && value.error ? REASON[value.error] ?? ATTENTION : null) });
}
function subscribe(listener: () => void) {
  if (!listeners.size) window.addEventListener("jewelos-recorder", event);
  listeners.add(listener);
  return () => { listeners.delete(listener); if (!listeners.size) window.removeEventListener("jewelos-recorder", event); };
}
export function useNativeCapture(): NativeCaptureView { return useSyncExternalStore(subscribe, () => view); }
