import { useCallback, useEffect, useRef, useState } from "react";
import { ATTENDANCE_REASONS, punchNote, type AttendanceHome, type AttendanceLocation } from "@jewelos/core/attendance";
import { Camera, Fingerprint, LocateFixed, MapPin } from "@/components/icons";
import { PersonAvatar } from "@/features/profile/PersonAvatar";
import { Button, Modal, Notice } from "@/components/ui";
import { errorMessage } from "@/lib/format";
import { cn } from "@/lib/utils";
import { faceDistance, loadFaceEngine, readFace, takeFrame, watchFaceDownload, within, type FaceShot } from "./faceEngine";
import { StreetMap } from "./StreetMap";

type CameraState = "off" | "starting" | "ready" | "checking" | "saving";
const SLOW = "This is taking too long. Check the internet and try again.";
const pause = (milliseconds: number) => new Promise((resolve) => window.setTimeout(resolve, milliseconds));
const now = () => new Intl.DateTimeFormat("en-IN", { weekday: "short", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", second: "2-digit", hour12: true, timeZone: "Asia/Kolkata" }).format(new Date());

function Clock() {
  const [text, setText] = useState(now);
  useEffect(() => { const timer = window.setInterval(() => setText(now()), 1000); return () => window.clearInterval(timer); }, []);
  return <p className="pointer-events-none absolute inset-x-0 top-3 text-center"><span className="inline-block rounded-full bg-hero/75 px-4 py-1.5 text-sm font-semibold tabular-nums text-hero-text">{text}</span></p>;
}

/**
 * Checking in or out (owner's layout, 2026-12-23): the time, a street map, who, why, and a selfie when the face check asks
 * for one. The first time, the person agrees and the same picture registers their face. `onSave` records it; when it
 * throws, its message is shown and the person can try again.
 */
export function PunchSheet({ accuracy, inside, kind, me, noteNeeded, onClose, onLocate, onSave, person, place, register: asked, selfie, status }: Readonly<{
  accuracy: number | undefined; inside: boolean; kind: "in" | "out"; me: AttendanceHome["me"]; noteNeeded: boolean; onClose: () => void; onLocate: () => void;
  onSave: (note: string, shots: readonly FaceShot[]) => Promise<void>; person: Readonly<{ latitude: number; longitude: number }> | null; place: AttendanceLocation | null; register: boolean; selfie: boolean; status: string;
}>) {
  // Fixed while this is open: once the face is saved, a retry only takes the selfie.
  const [register] = useState(asked);
  const [reason, setReason] = useState("");
  const [remarks, setRemarks] = useState("");
  const [camera, setCamera] = useState<CameraState>("off");
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const open = useRef(true);
  // The face check's files: "ready", or how much of this device's one download has arrived.
  const [engine, setEngine] = useState<"loading" | "ready">("loading");
  const [part, setPart] = useState(0);
  useEffect(() => {
    if (!selfie) return;
    let active = true;
    void loadFaceEngine().then(() => { if (active) setEngine("ready"); }).catch(() => undefined);
    const stopWatching = watchFaceDownload((next) => { if (active) setPart(next); });
    return () => { active = false; stopWatching(); };
  }, [selfie]);

  const stop = useCallback(() => { stream.current?.getTracks().forEach((track) => track.stop()); stream.current = null; }, []);
  const start = useCallback(async () => {
    setCamera("starting"); setFailure(null);
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error("This phone or browser has no camera JewelOS can use.");
      let media: MediaStream;
      try { media = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 640 } } }); }
      catch (cause) { throw new Error(cause instanceof DOMException && cause.name === "NotFoundError" ? "No camera was found on this device." : "The camera is blocked. Allow the camera for JewelOS in the phone or browser settings, then try again."); }
      if (!open.current) { media.getTracks().forEach((track) => track.stop()); return; }
      stream.current = media;
      if (video.current) { video.current.srcObject = media; await video.current.play().catch(() => undefined); }
      // The person can take the picture as soon as they see themselves; the face check catches up behind it.
      if (open.current) setCamera("ready");
    } catch (cause) { stop(); if (open.current) { setCamera("off"); setFailure(errorMessage(cause)); } }
  }, [stop]);
  useEffect(() => { open.current = true; if (selfie && !register) void start(); return () => { open.current = false; stop(); }; }, [register, selfie, start, stop]);

  const note = punchNote(reason, remarks);
  const save = async () => {
    setSaving(true); setFailure(null);
    try {
      const shots: FaceShot[] = [];
      if (selfie) {
        const element = video.current;
        if (!element?.videoWidth) throw new Error("The camera is not ready yet. Try again.");
        setCamera("checking");
        // Two more pictures at registration make later selfies easier to recognise; one that fails does not matter.
        const frames = [takeFrame(element)];
        for (let extra = 0; register && extra < 2; extra += 1) { await pause(250); frames.push(takeFrame(element)); }
        await within(loadFaceEngine(), 120, SLOW);
        if (open.current) setEngine("ready");
        const first = await within(readFace(frames[0] as HTMLCanvasElement), 25, SLOW);
        shots.push(first);
        for (const frame of frames.slice(1)) {
          const more = await within(readFace(frame), 8, SLOW).catch(() => null);
          if (more && faceDistance(first.descriptor, more.descriptor) < 0.45) shots.push(more);
        }
        if (open.current) setCamera("saving");
      }
      await within(onSave(note, shots), 45, "Saving is taking too long. Check the internet, then look at Today's punches before you try again.");
    } catch (cause) { if (open.current) { setFailure(errorMessage(cause)); if (selfie) setCamera("ready"); } } finally { if (open.current) setSaving(false); }
  };
  const action = kind === "in" ? "Check in" : "Check out";
  const consent = selfie && register && camera === "off" && !failure;

  return <Modal mobileFullscreen onClose={onClose} title={action} tone="light" wide>
    <div className="-mx-5 md:mx-0 md:grid md:grid-cols-2 md:gap-5">
      <div className="relative h-48 md:h-full md:min-h-[26rem] md:overflow-hidden md:rounded-[1.375rem]">
        <StreetMap accuracy={accuracy} className="h-full" controls={false} credit="bottom-[4.5rem]" inside={inside} person={person} place={place} />
        <Clock />
        <div className="absolute inset-x-3 bottom-3 flex items-stretch gap-2">
          <p className="flex min-h-12 min-w-0 flex-1 items-center gap-2.5 rounded-2xl bg-task-bg px-3.5 py-2 text-sm font-semibold text-task-text shadow-card" role="status"><MapPin aria-hidden className={cn("shrink-0", inside ? "text-tint-green-ink" : "text-tint-rose-ink")} size={22} weight="fill" /><span className="min-w-0 break-words">{status}</span></p>
          <button aria-label="Find my location again" className="grid w-12 shrink-0 place-items-center rounded-2xl bg-task-bg text-task-text shadow-card" onClick={onLocate} type="button"><LocateFixed size={20} /></button>
        </div>
      </div>
      <div className="space-y-3 px-5 pt-4 md:px-0 md:pt-0">
        <div className="flex items-center gap-3 rounded-2xl bg-task-muted p-3"><PersonAvatar id={me.id} name={me.name} size={46} tone="gold" /><div className="min-w-0"><p className="break-words text-base font-extrabold leading-5 text-task-text">{me.name}</p><p className="text-[13px] text-task-text-muted">{[me.code, me.designation].filter(Boolean).join(" / ")}</p></div></div>
        <div className="grid grid-cols-2 gap-3"><label className="block min-w-0"><span className="label">{noteNeeded ? "Reason (needed)" : "Reason (optional)"}</span><select className="field" onChange={(event) => setReason(event.target.value)} value={reason}><option value="">Choose</option>{ATTENDANCE_REASONS.map((item) => <option key={item}>{item}</option>)}</select></label>
        <label className="block min-w-0"><span className="label">Remarks</span><input className="field" maxLength={240} onChange={(event) => setRemarks(event.target.value)} value={remarks} /></label></div>
        {consent ? <div className="space-y-2 rounded-2xl bg-tint-gold/50 p-4 text-sm text-task-text">
          <p className="font-bold">First time: register your face</p>
          <p>JewelOS keeps your photo and a number code of your face to check that it is you. The people who review your attendance can see the photos; no other company gets them. Selfies are deleted after 30 days, and your registered photo 30 days after you leave. If you do not want this, tell HR.</p>
        </div> : null}
        {selfie && !consent ? <div className={cn("relative mx-auto aspect-square w-48 overflow-hidden rounded-full bg-hero ring-4 md:w-60", camera === "ready" ? "ring-hero-green" : "ring-task-border")}>
          <video aria-label="Camera" autoPlay className="size-full -scale-x-100 object-cover" muted playsInline ref={video} />
          {camera === "ready" ? null : <p className="absolute inset-0 grid place-items-center bg-hero/50 px-6 text-center text-sm font-semibold text-hero-text" role="status">{camera === "starting" ? "Opening the camera…" : camera === "checking" ? (engine === "ready" ? "Reading your face…" : part > 0 && part < 1 ? `Picture taken. Getting this phone ready, ${Math.round(part * 100)}%` : "Picture taken. Getting this phone ready…") : camera === "saving" ? (register ? "Saving your face…" : "Saving…") : "Camera is off"}</p>}
        </div> : null}
      </div>
    </div>
    <div className="sticky -bottom-5 -mx-5 mt-3 space-y-2 bg-task-bg px-5 pb-3 pt-2">
      {failure ? <Notice tone="danger">{failure}</Notice> : null}
      {selfie && camera === "off" ? <Button className="h-14 w-full rounded-[1.25rem] text-base font-bold" onClick={() => void start()}><Camera size={22} />{consent ? "I agree, open the camera" : "Open the camera"}</Button>
        : <Button className="h-14 w-full rounded-[1.25rem] text-lg font-extrabold" disabled={saving || !person || (selfie && camera !== "ready") || (noteNeeded && note.length < 3)} onClick={() => void save()}>{selfie ? <Camera size={24} /> : <Fingerprint size={24} />}{saving ? camera === "checking" ? "Reading your face…" : "Saving…" : selfie ? `Take selfie and ${action.toLowerCase()}` : action}</Button>}
    </div>
  </Modal>;
}
