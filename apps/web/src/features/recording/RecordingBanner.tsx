import { useEffect, useRef, useSyncExternalStore } from "react";
import { formatAudioOffset } from "@jewelos/core";
import { renewRecordingTicket } from "@jewelos/data";
import { browserRecorder } from "./browserRecorder";
import { reportRecorderEvents } from "@jewelos/data/recordingLive";
import { askNativeEvents, nativeRecorderAvailable, sendNativeRecorder, useNativeCapture } from "./nativeCapture";
import { deviceId } from "./useRecorder";
import { recordingStatus, useRunning } from "./status";

/** Always visible across routes; capture belongs to the signed-in shell, not a page mount. */
export function RecordingBanner({ employeeId, hidden, onOpen }: { employeeId: string; /** The recorder itself is open and says it all. */ hidden: boolean; onOpen: () => void }) {
  const recorder = browserRecorder(employeeId);
  const browser = useSyncExternalStore(recorder.subscribe, recorder.snapshot);
  const native = useNativeCapture();
  const latestNative = useRef(native); latestNative.current = native;
  const isNative = nativeRecorderAvailable();
  useEffect(() => {
    if (isNative) { sendNativeRecorder("recorder.status"); const timer = setInterval(() => sendNativeRecorder("recorder.status"), 1000); return () => clearInterval(timer); }
    void recorder.initialize();
    const beforeUnload = (event: BeforeUnloadEvent) => { const state = recorder.snapshot().state; if (["recording", "paused", "saving", "needs_attention"].includes(state)) { event.preventDefault(); event.returnValue = ""; } };
    window.addEventListener("beforeunload", beforeUnload);
    return () => { window.removeEventListener("beforeunload", beforeUnload); void recorder.suspend(); };
  }, [isNative, recorder]);
  // Native capture also stops on logout, while its encrypted upload queue remains recoverable.
  useEffect(() => () => { const last = latestNative.current; if (isNative && last.sessionId && last.state === "recording") sendNativeRecorder("recorder.pause", last.sessionId); }, [employeeId, isNative]);
  // The app needs a ticket when it says so, and once when the page finds a recording it did not see start: after the phone
  // closed the app, the waiting audio goes on only when it is woken. A running recording keeps the ticket it began with.
  const session = native.session;
  const unfinished = isNative && session?.employee_id === employeeId && session.id === native.sessionId && !["idle", "processing"].includes(native.state);
  const needsTicket = native.network === "ticket_required";
  const awake = useRef<string | null>(null);
  useEffect(() => {
    if (!unfinished || !session) return;
    if (native.state === "recording") awake.current = session.id;
    if (!needsTicket && awake.current === session.id) return;
    let cancelled = false;
    const renew = async () => {
      try {
        const ticket = await renewRecordingTicket(session);
        if (cancelled) return;
        sendNativeRecorder("recorder.start", undefined, ticket); awake.current = session.id;
        if (!needsTicket) clearInterval(timer);
      } catch { /* Native exposes ticket_required and retains the encrypted queue. */ }
    };
    const timer = setInterval(() => { void renew(); }, 45_000); void renew();
    return () => { cancelled = true; clearInterval(timer); };
  }, [unfinished, needsTicket, native.state, session]);
  // What the recorder did goes to Device tracking a few seconds after every change, so that a failure can be explained later.
  const mine = isNative && session?.employee_id === employeeId;
  useEffect(() => {
    if (!mine) return;
    let stop: (() => void) | undefined;
    const timer = setTimeout(() => { stop = askNativeEvents((events) => { stop?.(); if (events.length) void reportRecorderEvents(deviceId(), events).catch(() => undefined); }); }, 3000);
    return () => { clearTimeout(timer); stop?.(); };
  }, [mine, native.state, native.error]);
  const capture = isNative ? native : browser; const state = capture.state;
  const elapsed = useRunning(capture.elapsedMs, state === "recording");
  if (hidden || !["recording", "paused", "saving", "needs_attention"].includes(state) || (isNative && !native.sessionId)) return null;
  const now = recordingStatus(capture);
  return <button data-recording-active="true" className={`sticky top-0 z-30 flex min-h-11 w-full items-center justify-center gap-2 px-4 py-2 text-sm font-semibold ${state === "recording" ? "bg-danger text-white" : "border-b border-warning bg-task-muted text-task-text"}`} onClick={onOpen} type="button">
    {state === "recording" ? <span aria-hidden className="size-2 animate-pulse rounded-full bg-white" /> : null}
    <span className="tabular-nums">{state === "saving" ? `Microphone off · ${formatAudioOffset(now.savedMs)} of ${formatAudioOffset(elapsed)} saved` : `${now.title} · ${formatAudioOffset(elapsed)}${state === "recording" ? "" : " · mic off"}`}</span><u className="shrink-0">Open</u>
  </button>;
}
