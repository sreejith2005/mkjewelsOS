import { useEffect, useRef, useState } from "react";

type Capture = Readonly<{ state: string; elapsedMs: number; queuedBytes: number; network: string }>;
/** What everyone who records must know at any moment: is the microphone on, and how much is safe. The bar on top of every page and the recorder say the same. */
export function recordingStatus({ state, elapsedMs, queuedBytes, network }: Capture, online = navigator.onLine): Readonly<{ title: string; text: string; savedMs: number }> {
  // 16 kHz, 16 bit, one channel: 32 bytes are one millisecond.
  const savedMs = Math.max(0, elapsedMs - queuedBytes / 32);
  // Phones with an app before 1.0.31 say "offline" until the first answer, and a few seconds always wait: while recording that is no news.
  const waits = !online || (["offline", "retrying", "ticket_required"].includes(network) && (state !== "recording" || queuedBytes > 250_000));
  if (state === "recording") return { title: "Recording", savedMs, text: waits ? "The microphone is on. There is no connection: carry on, the recording is kept on this device and sent later." : "The microphone is on." };
  const rest = !queuedBytes ? "" : waits ? " The rest is kept on this device and sent as soon as there is internet." : " The rest is being sent.";
  return { title: state === "saving" ? "Saving" : state === "paused" ? "Paused" : elapsedMs ? "Recording stopped" : "Recording did not start", savedMs, text: `The microphone is off.${rest}` };
}

/** The app reports the time every two seconds; between two reports the clock goes on by itself, so a running recording is seen to run. */
export function useRunning(ms: number, running: boolean): number {
  const since = useRef({ ms, at: 0 }); const [, tick] = useState(0);
  if (since.current.ms !== ms || !since.current.at) since.current = { ms, at: Date.now() };
  useEffect(() => { if (!running) return; since.current.at = Date.now(); const timer = setInterval(() => tick((n) => n + 1), 500); return () => clearInterval(timer); }, [running]);
  return running ? ms + Math.min(2500, Date.now() - since.current.at) : ms;
}
