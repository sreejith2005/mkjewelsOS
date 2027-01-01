import { PageTitle } from "@/components/shell/sectionChrome";
import { useEffect, useRef, useState } from "react";
import { CheckCircle2, Loader2, Mic, MicOff, Pause, Play, Square } from "@/components/icons";
import { formatAudioOffset, hasPermission } from "@jewelos/core";
import { fetchToday } from "@jewelos/data";
import { useAuth } from "@/auth/AuthContext";
import { Progress } from "@/components/kit";
import { Button, Notice } from "@/components/ui";
import { recordingStatus, useRunning } from "@/features/recording/status";
import { useRecorder } from "@/features/recording/useRecorder";
import { cn } from "@/lib/utils";
import { siPath } from "./routes";
import { Panel } from "./ui";
import { useLoad, useOnline } from "./useLoad";

/** The browser says that the microphone is blocked; where it cannot say, Start finds out. */
function useMicBlocked(): boolean {
  const [blocked, setBlocked] = useState(false);
  useEffect(() => {
    let status: PermissionStatus | null = null; let active = true;
    const update = () => { if (active && status) setBlocked(status.state === "denied"); };
    // `microphone` is not in every TypeScript PermissionName list; browsers that lack it reject.
    void navigator.permissions?.query({ name: "microphone" as PermissionName }).then((result) => { status = result; update(); result.addEventListener("change", update); }).catch(() => undefined);
    return () => { active = false; status?.removeEventListener("change", update); };
  }, []);
  return blocked;
}

export function RecordFlow({ navigate }: { navigate: (path: string) => void }) {
  const { profile, access } = useAuth();
  const rec = useRecorder(profile?.id);
  const online = useOnline();
  const micBlocked = useMicBlocked();
  const today = useLoad(fetchToday, []);
  const [consent, setConsent] = useState(false);
  const elapsed = useRunning(rec.elapsedMs, rec.state === "recording");
  const [closed, setClosed] = useState<string | null>(null);

  const open = ["recording", "paused", "saving", "needs_attention"].includes(rec.state) && rec.activeId;
  // "Saved" belongs to the recording that was seen here. The phone remembers its last one for ever; a new one must be able to start.
  const seen = useRef<string | null>(null);
  if (open) seen.current = rec.activeId;
  const saved = rec.state === "processing" || rec.state === "ready" ? rec.activeId : null;
  const done = seen.current === saved && closed !== saved ? saved : null;

  const wrong = rec.error ?? rec.captureError;
  const problem = wrong ? <Notice tone="danger">{wrong}</Notice> : null;

  const canRecord = today.data?.can_record ?? hasPermission(access, "recording.capture");
  const reason = today.data && !today.data.can_record
    ? !today.data.has_capture_permission ? "Recording needs permission from your administrator." : !today.data.pilot_enabled ? "Recording is switched off for the business right now." : "Your account or branch is not on the recording list yet. Ask your administrator."
    : null;

  // ----- Finished: only after the server confirmed the last piece.
  if (done) return <div className="mx-auto max-w-lg space-y-4">
    <Panel>
      <div aria-live="polite" className="flex flex-col items-center gap-3 py-6 text-center" role="status">
        <CheckCircle2 aria-hidden className="size-12 text-success" />
        <PageTitle>Saved</PageTitle>
        <p className="font-mono text-lg tabular-nums text-task-text">{formatAudioOffset(rec.elapsedMs)}</p>
        <p className="max-w-sm text-sm text-task-text-muted">The microphone is off and the whole recording is in JewelOS. {rec.unreadable ? "No text could be made of it yet: open the chat to see why." : rec.state === "ready" ? "The chat is ready to read." : "The text and the review follow in a few minutes. You can close JewelOS."}</p>
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        <Button className="min-h-12 text-base" onClick={() => navigate(siPath.conversation(done))} type="button">Open this chat</Button>
        <Button className="min-h-12 text-base" onClick={() => { setClosed(done); setConsent(false); }} type="button" variant="secondary">Record another chat</Button>
      </div>
    </Panel>
  </div>;

  // ----- Start was pressed: nothing is called recording before the microphone is on.
  if (rec.starting && rec.state !== "recording") return <div className="mx-auto max-w-lg"><Panel>
    <div aria-live="polite" className="flex flex-col items-center gap-3 py-10 text-center" role="status">
      <Loader2 aria-hidden className="size-10 animate-spin text-gold motion-reduce:animate-none" />
      <h1 className="text-lg font-semibold text-task-text">Switching the microphone on…</h1>
      <p className="text-sm text-task-text-muted">Nothing is recorded yet. If this device asks, press Allow.</p>
    </div>
  </Panel></div>;

  // ----- Recording (or paused, saving, stopped).
  if (open) {
    const on = rec.state === "recording"; const saving = rec.state === "saving"; const now = recordingStatus(rec, online);
    return <div className="mx-auto max-w-lg space-y-4">
      {problem}
      <Panel className={on ? "border-2 border-danger" : ""}>
        <div className="flex flex-col items-center gap-4 py-4 text-center">
          <h1 aria-live="polite" className={cn("flex items-center gap-2 text-xl font-bold", on ? "text-danger" : "text-task-text")}>
            {on ? <Mic aria-hidden className="size-6 animate-pulse motion-reduce:animate-none" /> : <MicOff aria-hidden className="size-6" />}{now.title}
          </h1>
          <output aria-label="Recording time" className="font-mono text-5xl font-semibold tabular-nums tracking-tight text-task-text">{formatAudioOffset(elapsed)}</output>
          {on ? <label className="flex w-full max-w-xs items-center gap-3 text-xs text-task-text-muted">Sound<meter aria-label="Microphone level" className="h-3 w-full" max={1} min={0} value={rec.level} /></label> : null}
          <p className="max-w-sm text-sm text-task-text">{now.text}</p>
          <div className="w-full max-w-xs space-y-1.5"><Progress done={now.savedMs} tone="bg-success" total={elapsed || 1} />
            <p className="text-sm tabular-nums text-task-text-muted">{now.savedMs >= elapsed && !on ? "All of it is saved" : `${formatAudioOffset(now.savedMs)} of ${formatAudioOffset(elapsed)} saved`}</p></div>
        </div>
        <div className="grid grid-cols-[2fr_3fr] gap-2">
          {on ? <Button className="min-h-14 text-base" disabled={rec.busy || !rec.canControl} onClick={() => void rec.control("pause")} type="button" variant="secondary"><Pause aria-hidden />Pause</Button> : null}
          {!on && !saving ? <Button className="min-h-14 text-base" disabled={rec.busy || !rec.canControl} onClick={() => void rec.control("resume")} type="button" variant="secondary"><Play aria-hidden />Continue</Button> : null}
          {!saving ? <Button className="min-h-14 text-base" disabled={rec.busy || !rec.canControl} onClick={() => void rec.control("stop")} type="button" variant="danger"><Square aria-hidden />Finish and save</Button> : null}
          {saving || (!on && rec.queuedBytes > 0) ? <Button className="col-span-2 min-h-12" disabled={rec.busy || !rec.canControl} onClick={() => void rec.retry()} type="button" variant="ghost">Try sending again</Button> : null}
        </div>
        <p className="mt-4 text-center text-xs text-task-text-muted">{!rec.canControl ? "This recording belongs to another sign-in on this device, so it cannot be controlled here."
          : rec.isNative ? on ? "You can lock the phone or use other apps. Press Finish and save when the customer leaves." : saving ? "You can use other apps. It goes on by itself." : "Continue adds to the same chat. Finish and save ends it."
            : saving || on ? "Keep this page open until it says Saved." : "Continue adds to the same chat. Finish and save ends it."}</p>
      </Panel>
    </div>;
  }

  // ----- Ready to start.
  const blocked = !rec.supported || !canRecord || !online || micBlocked;
  return <div className="mx-auto max-w-lg space-y-4">
    <div><PageTitle>New conversation</PageTitle></div>
    {problem}
    {saved ? <Notice tone="success">Your last recording ({formatAudioOffset(rec.elapsedMs)}) is saved. <button className="font-semibold underline" onClick={() => navigate(siPath.conversation(saved))} type="button">Open it</button></Notice> : null}
    {!rec.supported ? <Notice tone="neutral">This browser cannot record. Use the JewelOS Android app, or Chrome on a computer.</Notice> : null}
    {!online ? <Notice tone="neutral">You are offline. Connect to the internet to start a conversation.</Notice> : null}
    {micBlocked ? <Notice tone="danger">Microphone access is blocked for JewelOS. Allow the microphone in your browser or phone settings, then come back here.</Notice> : null}
    {reason ? <Notice tone="task">{reason}</Notice> : null}
    <Panel>
      <ol className="space-y-5">
        <li>
          <p className="text-xs font-semibold text-task-text-muted">Salesperson</p>
          <p className="mt-1 text-base font-semibold text-task-text">{profile?.employee_name ?? "You"}</p>
        </li>
        <li>
          <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-task-border p-3 has-[:checked]:border-gold/60 has-[:checked]:bg-gold/5">
            <input checked={consent} className="mt-0.5 size-6 shrink-0 accent-gold" onChange={(event) => setConsent(event.target.checked)} type="checkbox" />
            <span className="text-sm text-task-text">I told the customer this conversation is being recorded, and they agreed. <span className="text-task-text-muted">(Business recording policy, version {today.data?.consent_version ?? "pilot-v1"}.)</span></span>
          </label>
        </li>
      </ol>
      <Button className="mt-5 min-h-16 w-full text-lg" disabled={blocked || !consent || rec.busy} onClick={() => void rec.start()} type="button">
        <Mic aria-hidden className="size-6" />Start recording
      </Button>
      {!consent && !blocked ? <p className="mt-2 text-center text-xs text-task-text-muted">Tick the consent box to start.</p> : null}
      <p className="mt-4 text-xs text-task-text-muted">{rec.isNative ? "The phone keeps recording with the screen off." : "Keep this page open while recording. A browser does not continue after closing this tab."} Audio is kept for {today.data?.retention_days ?? 7} days.</p>
    </Panel>
  </div>;
}
