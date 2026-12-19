import { useEffect, useState } from "react";
import { Clock3, LocateFixed, LogIn, LogOut, MapPin } from "lucide-react";
import { ATTENDANCE_PLACE, formatWorked, nearestLocation, type AttendanceHome } from "@jewelos/core/attendance";
import { attendancePunch } from "@jewelos/data/attendance/api";
import { toast } from "sonner";
import { Button, Notice } from "@/components/ui";
import { SectionCard } from "@/components/ds";
import { errorMessage } from "@/lib/format";
import { cn } from "@/lib/utils";
import { clock, dayLabel, indiaToday, StatusPill } from "./parts";

type Fix = Readonly<{ latitude: number; longitude: number; accuracy: number }>;
type Locating = "idle" | "finding" | "denied" | "unavailable";

/** The browser's location, asked for when the person opens Today and again before each check-in. */
function locate(): Promise<Fix> {
  return new Promise((resolve, reject) => {
    if (!("geolocation" in navigator)) { reject(new Error("unavailable")); return; }
    navigator.geolocation.getCurrentPosition(
      (position) => resolve({ latitude: position.coords.latitude, longitude: position.coords.longitude, accuracy: Math.round(position.coords.accuracy) }),
      (failure) => reject(new Error(failure.code === failure.PERMISSION_DENIED ? "denied" : "unavailable")),
      { enableHighAccuracy: true, timeout: 20000, maximumAge: 15000 },
    );
  });
}

export function Today({ home, onChanged }: Readonly<{ home: AttendanceHome; onChanged: () => void }>) {
  const [fix, setFix] = useState<Fix | null>(null);
  const [locating, setLocating] = useState<Locating>("idle");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [now, setNow] = useState(() => new Date());
  useEffect(() => { const timer = window.setInterval(() => setNow(new Date()), 30000); return () => window.clearInterval(timer); }, []);

  const refresh = async (): Promise<Fix | null> => {
    setLocating("finding");
    try { const next = await locate(); setFix(next); setLocating("idle"); return next; }
    catch (cause) { setLocating(cause instanceof Error && cause.message === "denied" ? "denied" : "unavailable"); return null; }
  };
  useEffect(() => { if (home.can.check_in) void refresh(); }, [home.can.check_in]);

  const last = home.punches.at(-1);
  const checkedIn = last?.kind === "in";
  const near = fix ? nearestLocation(home.locations, fix.latitude, fix.longitude) : null;
  const away = home.rule.check_mode !== "anywhere" && (!near || !near.inside);
  const needsNote = away && home.rule.allow_outside;
  const blocked = away && !home.rule.allow_outside;

  const punch = async () => {
    setBusy(true); setFailure(null);
    try {
      const position = await refresh();
      if (!position) throw new Error("Allow location for JewelOS (in the phone's settings if you said no before), then try again.");
      const result = await attendancePunch(checkedIn ? "out" : "in", position.latitude, position.longitude, position.accuracy, needsNote ? note : undefined);
      toast.success(`${result.kind === "in" ? "Checked in" : "Checked out"} at ${clock(result.at)}${result.location ? ` · ${result.location}` : ""}${result.late ? " · late" : ""}`);
      setNote("");
      onChanged();
    } catch (cause) { setFailure(errorMessage(cause)); } finally { setBusy(false); }
  };

  const today = home.today;
  const worked = today?.in ? formatWorked(Math.round(((today.out ? new Date(today.out) : now).getTime() - new Date(today.in).getTime()) / 60000)) : "";

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <SectionCard title={dayLabel(indiaToday(), "long")} action={today ? <StatusPill late={today.late} status={today.status} /> : null}>
        <div className="flex flex-col items-center gap-4 py-2 text-center">
          <p className="font-display text-4xl font-semibold tabular-nums text-task-text sm:text-5xl">{clock(now.toISOString())}</p>
          <p className="text-sm text-task-text-muted">Shift {home.settings.shift_start} – {home.settings.shift_end}{worked ? ` · worked ${worked}` : ""}</p>
          {home.can.check_in ? (
            <>
              <div className={cn("flex w-full max-w-md items-start gap-2 rounded-xl border px-3 py-2 text-left text-sm",
                locating === "denied" || blocked ? "border-task-overdue/40 bg-task-overdue/10 text-task-text" : near?.inside || home.rule.check_mode === "anywhere" ? "border-success/40 bg-success/10 text-task-text" : "border-task-border bg-task-muted/50 text-task-text")}>
                <MapPin aria-hidden className="mt-0.5 size-4 shrink-0" />
                <span className="flex-1">
                  {locating === "finding" ? "Finding your location…"
                    : locating === "denied" ? "Location is blocked. Allow location for JewelOS in the browser or phone settings."
                    : locating === "unavailable" ? "Could not find your location. Turn on GPS and try again."
                    : !fix ? "Location is needed to check in."
                    : home.rule.check_mode === "anywhere" ? `You can check in from anywhere${near?.inside ? ` (at ${near.location.name})` : ""}.`
                    : !near ? (home.rule.allow_outside ? "No check-in location is set for you; you can check in as a visit." : "No check-in location is set for you yet. Ask HR.")
                    : near.inside ? `At ${near.location.name} (${near.distance} m)`
                    : `${near.distance.toLocaleString("en-IN")} m from ${near.location.name}${home.rule.allow_outside ? " — this will be a visit." : " — move closer to check in."}`}
                  {fix ? <span className="block text-xs text-task-text-muted">Accuracy about {fix.accuracy} m</span> : null}
                </span>
                <button aria-label="Find my location again" className="rounded-full p-1 text-task-text-muted hover:text-task-text" onClick={() => void refresh()} type="button"><LocateFixed className="size-4" /></button>
              </div>
              {needsNote ? (
                <label className="w-full max-w-md text-left"><span className="label">Where are you and why?</span>
                  <input className="field" maxLength={300} onChange={(event) => setNote(event.target.value)} placeholder="e.g. Stock count at Andheri store" value={note} />
                </label>
              ) : null}
              <Button className="h-14 w-full max-w-md text-base" disabled={busy || locating === "finding" || blocked || (needsNote && note.trim().length < 3)} onClick={() => void punch()}>
                {checkedIn ? <LogOut className="size-5" /> : <LogIn className="size-5" />}
                {busy ? "Saving…" : checkedIn ? "Check out" : "Check in"}
              </Button>
              {failure ? <div className="w-full max-w-md text-left"><Notice tone="danger">{failure}</Notice></div> : null}
            </>
          ) : <Notice>Checking in is not turned on for your account.</Notice>}
        </div>
      </SectionCard>

      <SectionCard title="Today">
        {home.punches.length ? (
          <ol className="space-y-2">
            {home.punches.map((item) => (
              <li className="flex items-start gap-3 rounded-xl border border-task-border px-3 py-2" key={`${item.kind}-${item.at}`}>
                <span className={cn("mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full", item.kind === "in" ? "bg-success/15 text-success" : "bg-gold/15 text-gold-secondary")}>
                  {item.kind === "in" ? <LogIn className="size-4" /> : <LogOut className="size-4" />}
                </span>
                <span className="min-w-0 flex-1 text-sm">
                  <span className="block font-semibold text-task-text">{item.kind === "in" ? "Checked in" : "Checked out"} · {clock(item.at)}</span>
                  <span className="block truncate text-xs text-task-text-muted">{item.location ?? ATTENDANCE_PLACE[item.place]}{item.location && item.place !== "office" ? ` · ${ATTENDANCE_PLACE[item.place]}` : ""}{item.note ? ` · ${item.note}` : ""}</span>
                </span>
              </li>
            ))}
          </ol>
        ) : <p className="flex items-center gap-2 text-sm text-task-text-muted"><Clock3 className="size-4" />Not checked in today.</p>}
        {home.rule.must_check_in && home.settings.auto_absent ? (
          <p className="mt-3 text-xs text-task-text-muted">If you have not checked in by {home.settings.absent_after}, you are marked absent for the day and your tasks go to your buddy.</p>
        ) : null}
        {home.locations.length ? (
          <div className="mt-4 border-t border-task-border pt-3">
            <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-task-text-muted">Your locations</p>
            <ul className="space-y-0.5 text-sm text-task-text">{home.locations.map((location) => <li key={location.id}>{location.name}</li>)}</ul>
          </div>
        ) : null}
      </SectionCard>
    </div>
  );
}
