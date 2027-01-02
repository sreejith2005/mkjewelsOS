import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { controlRecordingSession, listRecordingSessions, RecordingStartError, recordingSnapshot, renewRecordingTicket, reportDeviceBattery, startRecordingSession } from "@jewelos/data";
import type { RecordingTicket } from "@jewelos/core";
import { useBatteryReport } from "./battery";
import { browserRecorder, webCaptureSupported } from "./browserRecorder";
import { continueNativeRecorder, nativeContinueIsOne, nativeRecorderAvailable, sendNativeRecorder, useNativeCapture } from "./nativeCapture";

export type RecorderState = "idle" | "recording" | "paused" | "saving" | "processing" | "ready" | "needs_attention";
export type RecorderControl = Readonly<{
  state: RecorderState; elapsedMs: number; level: number; queuedBytes: number; network: string; captureError: string | null;
  activeId: string | null; isNative: boolean; supported: boolean; canControl: boolean; busy: boolean; error: string | null;
  /** Start was pressed and the microphone is not on yet. */ starting: boolean; /** Everything arrived, but no text could be made of it. */ unreadable: boolean;
  start: () => Promise<string | null>; control: (action: "pause" | "resume" | "stop") => Promise<void>; retry: () => Promise<void>;
}>;

export function deviceId(): string {
  let id = localStorage.getItem("jewelos-recorder-device-v1");
  if (!id) { id = crypto.randomUUID(); localStorage.setItem("jewelos-recorder-device-v1", id); } return id;
}

/**
 * The microphone controls, shared by every screen that records. Identity always
 * comes from the signed-in profile; the server owns session state. "processing"
 * is reached only after the server acknowledges the final upload.
 */
export function useRecorder(profileId: string | undefined): RecorderControl {
  const recorder = browserRecorder(profileId ?? "signed-out");
  const browser = useSyncExternalStore(recorder.subscribe, recorder.snapshot);
  const native = useNativeCapture(); const isNative = nativeRecorderAvailable();
  const [busy, setBusy] = useState(false); const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [completed, setCompleted] = useState<{ id: string; status: string } | null>(null);
  const requestId = useRef<string | null>(null);
  const activeId = (isNative ? native.sessionId : browser.session?.id) ?? null;
  const capture = isNative ? native : browser;

  // After the final upload, follow the server until the conversation is ready.
  useEffect(() => {
    if (!activeId || capture.state !== "processing") return;
    let cancelled = false; let timer: ReturnType<typeof setTimeout>;
    const load = async () => {
      try {
        const next = await recordingSnapshot(activeId);
        if (!cancelled && ["ready", "needs_attention"].includes(next.session.status)) { setCompleted({ id: activeId, status: next.session.status }); return; }
      } catch { /* Keep showing Processing while reconnecting to the server's state. */ }
      if (!cancelled) timer = setTimeout(() => { void load(); }, 3000);
    };
    void load(); return () => { cancelled = true; clearTimeout(timer); };
  }, [activeId, capture.state]);

  const ownNative = native.session?.employee_id === profileId ? native.session : null;
  const finished = capture.state === "processing" && completed?.id === activeId ? completed?.status : null;
  const state = (finished === "ready" ? "ready" : capture.state) as RecorderState;
  // The phone answers Start a moment later. Until the microphone is really on, nobody is told that it records.
  useEffect(() => {
    if (!starting) return;
    if (capture.state === "recording" || capture.error) { setStarting(false); return; }
    const timer = setTimeout(() => { setStarting(false); setError("The microphone did not switch on, so nothing is being recorded. Press Start recording again."); }, 30_000);
    return () => clearTimeout(timer);
  }, [starting, capture.state, capture.error]);
  const canControl = isNative ? Boolean(ownNative) : browser.session?.employee_id === profileId;

  // Device tracking shows the battery of a phone that is recording.
  useBatteryReport(Boolean(activeId) && canControl && (state === "recording" || state === "paused"), (percent, charging) => reportDeviceBattery(deviceId(), percent, charging));

  const run = useCallback(async (action: () => Promise<void>) => {
    if (busy) return; setBusy(true); setError(null);
    try { await action(); }
    catch (reason) { setError(reason instanceof RecordingStartError ? reason.message : navigator.onLine ? "JewelOS did not answer. Try again. What was recorded is kept." : "There is no internet. Connect, then try again. What was recorded is kept."); }
    finally { setBusy(false); }
  }, [busy]);

  const start = async (): Promise<string | null> => {
    let started: string | null = null;
    setStarting(true);
    await run(async () => {
      const device = deviceId();
      const pendingKey = `jewelos-recorder-start:${profileId}:${device}`;
      requestId.current ??= localStorage.getItem(pendingKey) ?? crypto.randomUUID();
      localStorage.setItem(pendingKey, requestId.current);
      const sessions = await listRecordingSessions();
      const existing = sessions.find((item) => item.employee_id === profileId && item.device_id === device && !item.capture_ended_at && ["recording", "paused", "needs_attention"].includes(item.status));
      const ticket = existing ? await renewRecordingTicket(existing) : await startRecordingSession(device, requestId.current);
      // Once identity is known, recovery uses this durable session. An unknown outcome
      // keeps the request id across reload so a retry cannot create a second session.
      localStorage.removeItem(pendingKey); requestId.current = null;
      setCompleted(null);
      if (isNative) sendNativeRecorder("recorder.start", undefined, ticket); else await recorder.start(ticket);
      started = ticket.session.id;
    });
    if (!started) setStarting(false);
    return started;
  };

  const control = (action: "pause" | "resume" | "stop") => run(async () => {
    if (!activeId || !canControl) throw new Error("not_owned");
    if (isNative) {
      if (action === "resume") {
        if (!ownNative) throw new Error("missing_session");
        // Authorize before asking the phone to reopen the microphone. Without internet the newer app records all the same and
        // the server checks the person before it takes any of it.
        let ticket: RecordingTicket | null = null;
        try { await controlRecordingSession(activeId, "resume"); ticket = await renewRecordingTicket(ownNative); }
        catch (reason) {
          const offline = !navigator.onLine || (reason as { offline?: boolean }).offline === true; // Set by controlRecordingSession.
          if (!offline || !nativeContinueIsOne()) throw reason;
          window.addEventListener("online", () => { void controlRecordingSession(activeId, "resume").catch(() => undefined); }, { once: true });
        }
        continueNativeRecorder(activeId, ticket);
        return;
      }
      sendNativeRecorder(`recorder.${action}`, activeId);
      if (action === "pause") await controlRecordingSession(activeId, action);
    } else await recorder[action]();
  });

  const retry = () => run(async () => {
    if (isNative && ownNative) sendNativeRecorder("recorder.start", undefined, await renewRecordingTicket(ownNative)); else await recorder.retry();
  });

  return {
    state, elapsedMs: capture.elapsedMs, level: capture.level, queuedBytes: capture.queuedBytes, network: capture.network, captureError: capture.error,
    activeId, isNative, supported: isNative || webCaptureSupported(), canControl, busy, error, starting, unreadable: finished === "needs_attention",
    start, control, retry,
  };
}
