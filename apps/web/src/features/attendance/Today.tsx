import { useEffect, useState, type ComponentType } from "react";
import {
  BriefcaseBusiness, CalendarDays, CalendarHeart, CalendarRange, Clock3, FilePenLine, Inbox, LocateFixed, LogIn, LogOut, MapPin, ReceiptIndianRupee, Umbrella,
} from "lucide-react";
import { ATTENDANCE_PLACE, formatWorked, nearestLocation, type AttendanceHome } from "@jewelos/core/attendance";
import { attendancePunch } from "@jewelos/data/attendance/api";
import { toast } from "sonner";
import { Button, Modal, Notice } from "@/components/ui";
import { errorMessage } from "@/lib/format";
import { cn } from "@/lib/utils";
import { CorrectionDialog } from "./MyDays";
import { OnDutyDialog } from "./OnDuty";
import { clock, dayLabel, indiaToday, StatusPill } from "./parts";
import type { AttendanceTab } from "./AttendancePage";

type Fix = Readonly<{ latitude: number; longitude: number; accuracy: number }>;
type Locating = "idle" | "finding" | "denied" | "unavailable";

/** The browser's location, asked for when the person opens Home and again before each check-in. */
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

function greeting(now: Date): string {
  const hour = Number(new Intl.DateTimeFormat("en-GB", { hour: "numeric", hour12: false, timeZone: "Asia/Kolkata" }).format(now));
  return hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
}
const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase()).join("");

type Dialog = "correction" | "on_duty" | "holidays" | null;

export function Today({ home, onChanged, onGo }: Readonly<{ home: AttendanceHome; onChanged: () => void; onGo: (tab: AttendanceTab) => void }>) {
  const [fix, setFix] = useState<Fix | null>(null);
  const [locating, setLocating] = useState<Locating>("idle");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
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
  const anywhere = home.rule.check_mode === "anywhere";
  const away = !anywhere && (!near || !near.inside);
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
  const minutes = today?.in ? Math.max(0, Math.round(((today.out ? new Date(today.out) : now).getTime() - new Date(today.in).getTime()) / 60000)) : 0;
  const pending = home.pending_mine + (home.can.review ? home.pending_review : 0);
  const links: readonly Readonly<{ label: string; Icon: ComponentType<{ className?: string }>; onClick: () => void; badge?: number }>[] = [
    { label: "Regularize", Icon: FilePenLine, onClick: () => setDialog("correction") },
    { label: "Tour / On duty", Icon: BriefcaseBusiness, onClick: () => setDialog("on_duty") },
    { label: "Apply leave", Icon: Umbrella, onClick: () => onGo("leave") },
    { label: "My attendance", Icon: CalendarDays, onClick: () => onGo("days") },
    { label: "Requests", Icon: Inbox, onClick: () => onGo("requests"), badge: pending },
    { label: "Holidays", Icon: CalendarHeart, onClick: () => setDialog("holidays") },
    { label: "Salary slip", Icon: ReceiptIndianRupee, onClick: () => onGo("salary") },
    ...(home.can.view_team ? [{ label: "Team", Icon: CalendarRange, onClick: () => onGo("team") }] : []),
  ];

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <div className="min-w-0 space-y-4">
        <section className="relative overflow-hidden rounded-[1.375rem] border border-gold/30 bg-task-bg p-4 shadow-card sm:p-5">
          <span aria-hidden className="absolute inset-y-0 left-0 w-1.5 bg-gold" />
          <div className="flex items-center gap-4">
            <span aria-hidden className="flex size-14 shrink-0 items-center justify-center rounded-full bg-gold/15 text-lg font-semibold text-gold-secondary sm:size-16">{initials(home.me.name)}</span>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-gold-secondary">{greeting(now)}</p>
              <p className="truncate text-lg font-semibold text-task-text sm:text-xl">{home.me.name}</p>
              <p className="truncate text-xs text-task-text-muted">{[home.me.code, home.me.designation, home.me.branch].filter(Boolean).join(" · ")}</p>
            </div>
            <div className="hidden text-right sm:block">
              <p className="font-display text-3xl font-semibold tabular-nums text-task-text">{clock(now.toISOString())}</p>
              <p className="text-xs text-task-text-muted">{dayLabel(indiaToday(), "long")}</p>
            </div>
          </div>
        </section>

        <section className="rounded-[1.375rem] border border-task-border bg-task-bg p-4 shadow-card sm:p-5">
          <div className="mb-4 grid grid-cols-3 gap-2 text-center">
            <div className="rounded-xl bg-task-muted/60 px-2 py-2.5"><p className="text-[11px] font-semibold uppercase tracking-wide text-task-text-muted">In</p><p className="text-base font-semibold tabular-nums text-task-text">{clock(today?.in) || "—"}</p></div>
            <div className="rounded-xl bg-task-muted/60 px-2 py-2.5"><p className="text-[11px] font-semibold uppercase tracking-wide text-task-text-muted">Out</p><p className="text-base font-semibold tabular-nums text-task-text">{clock(today?.out) || "—"}</p></div>
            <div className="rounded-xl bg-gold/10 px-2 py-2.5"><p className="text-[11px] font-semibold uppercase tracking-wide text-gold-secondary">Hours logged</p><p className="text-base font-semibold tabular-nums text-task-text">{formatWorked(minutes) || "0m"}</p></div>
          </div>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-sm">
            <span className="text-task-text-muted">Shift {home.settings.shift_start} – {home.settings.shift_end}</span>
            {today ? <StatusPill late={today.late} status={today.status} /> : null}
          </div>
          {home.can.check_in ? (
            <div className="space-y-3">
              <div className={cn("flex items-start gap-2 rounded-xl border px-3 py-2 text-sm",
                locating === "denied" || blocked ? "border-task-overdue/40 bg-task-overdue/10" : near?.inside || anywhere ? "border-success/40 bg-success/10" : "border-task-border bg-task-muted/50")}>
                <MapPin aria-hidden className="mt-0.5 size-4 shrink-0 text-task-text-muted" />
                <span className="flex-1 text-task-text">
                  {locating === "finding" ? "Finding your location…"
                    : locating === "denied" ? "Location is blocked. Allow location for JewelOS in the browser or phone settings."
                    : locating === "unavailable" ? "Could not find your location. Turn on GPS and try again."
                    : !fix ? "Location is needed to check in."
                    : anywhere ? `You can check in from anywhere${near?.inside ? ` (at ${near.location.name})` : ""}.`
                    : !near ? (home.rule.allow_outside ? "No check-in location is set for you; you can check in as a visit." : "No check-in location is set for you yet. Ask HR.")
                    : near.inside ? `At ${near.location.name} (${near.distance} m)`
                    : `${near.distance.toLocaleString("en-IN")} m from ${near.location.name}${home.rule.allow_outside ? " — this will be a visit." : " — move closer to check in."}`}
                  {fix ? <span className="block text-xs text-task-text-muted">Accuracy about {fix.accuracy} m</span> : null}
                </span>
                <button aria-label="Find my location again" className="rounded-full p-1 text-task-text-muted hover:text-task-text" onClick={() => void refresh()} type="button"><LocateFixed className="size-4" /></button>
              </div>
              {needsNote ? (
                <label className="block"><span className="label">Where are you and why?</span>
                  <input className="field" maxLength={300} onChange={(event) => setNote(event.target.value)} placeholder="e.g. Stock count at Andheri store" value={note} />
                </label>
              ) : null}
              <Button className="h-14 w-full text-base" disabled={busy || locating === "finding" || blocked || (needsNote && note.trim().length < 3)} onClick={() => void punch()}>
                {checkedIn ? <LogOut className="size-5" /> : <LogIn className="size-5" />}
                {busy ? "Saving…" : checkedIn ? "Check out" : "Check in"}
              </Button>
              {failure ? <Notice tone="danger">{failure}</Notice> : null}
            </div>
          ) : <Notice>Checking in is not turned on for your account.</Notice>}
        </section>

        <section aria-label="Quick links" className="rounded-[1.375rem] border border-task-border bg-task-bg p-3 shadow-card sm:p-4">
          <ul className="grid grid-cols-4 gap-1 sm:gap-2">
            {links.map((link) => (
              <li key={link.label}>
                <button className="flex w-full flex-col items-center gap-1.5 rounded-xl px-1 py-3 text-center hover:bg-gold/5" onClick={link.onClick} type="button">
                  <span className="relative flex size-11 items-center justify-center rounded-2xl bg-gold/10 text-gold-secondary">
                    <link.Icon className="size-5" />
                    {link.badge ? <span className="absolute -right-1.5 -top-1.5 min-w-5 rounded-full bg-task-overdue px-1.5 text-[10px] font-bold leading-5 text-task-bg">{link.badge}</span> : null}
                  </span>
                  <span className="text-[11px] font-medium leading-tight text-task-text sm:text-xs">{link.label}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      </div>

      <aside className="space-y-4">
        <section className="rounded-[1.375rem] border border-task-border bg-task-bg p-4 shadow-card">
          <h2 className="mb-3 text-base font-semibold text-task-text">Today's punches</h2>
          {home.punches.length ? (
            <ol className="space-y-2">
              {home.punches.map((item) => (
                <li className="flex items-start gap-3" key={`${item.kind}-${item.at}`}>
                  <span className={cn("mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full", item.kind === "in" ? "bg-success/15 text-success" : "bg-gold/15 text-gold-secondary")}>
                    {item.kind === "in" ? <LogIn className="size-4" /> : <LogOut className="size-4" />}
                  </span>
                  <span className="min-w-0 flex-1 text-sm">
                    <span className="block font-semibold text-task-text">{item.kind === "in" ? "In" : "Out"} · {clock(item.at)}</span>
                    <span className="block truncate text-xs text-task-text-muted">{item.location ?? ATTENDANCE_PLACE[item.place]}{item.location && item.place !== "office" ? ` · ${ATTENDANCE_PLACE[item.place]}` : ""}{item.note ? ` · ${item.note}` : ""}</span>
                  </span>
                </li>
              ))}
            </ol>
          ) : <p className="flex items-center gap-2 text-sm text-task-text-muted"><Clock3 className="size-4" />No punch yet today.</p>}
          {home.rule.must_check_in && home.settings.auto_absent ? (
            <p className="mt-3 border-t border-task-border pt-3 text-xs text-task-text-muted">Not checked in by {home.settings.absent_after}: marked absent and your tasks go to your buddy.</p>
          ) : null}
        </section>
        <section className="rounded-[1.375rem] border border-task-border bg-task-bg p-4 shadow-card">
          <h2 className="mb-2 text-base font-semibold text-task-text">Upcoming holidays</h2>
          {home.holidays.length ? (
            <ul className="space-y-1.5 text-sm">{home.holidays.slice(0, 4).map((holiday) => <li className="flex justify-between gap-2" key={holiday.day}><span className="text-task-text">{holiday.name}</span><span className="text-task-text-muted">{dayLabel(holiday.day)}</span></li>)}</ul>
          ) : <p className="text-sm text-task-text-muted">None in the next months.</p>}
          {home.locations.length ? <p className="mt-3 border-t border-task-border pt-3 text-xs text-task-text-muted">Your locations: {home.locations.map((location) => location.name).join(", ")}</p> : null}
        </section>
      </aside>

      {dialog === "correction" ? <CorrectionDialog day={null} existing={null} onClose={() => setDialog(null)} onSaved={() => { setDialog(null); onChanged(); }} /> : null}
      {dialog === "on_duty" ? <OnDutyDialog onClose={() => setDialog(null)} onSaved={() => { setDialog(null); onChanged(); }} /> : null}
      {dialog === "holidays" ? (
        <Modal onClose={() => setDialog(null)} title="Holidays" tone="light">
          {home.holidays.length ? <ul className="divide-y divide-task-border">{home.holidays.map((holiday) => <li className="flex justify-between gap-3 py-2 text-sm" key={holiday.day}><span className="font-medium text-task-text">{holiday.name}</span><span className="text-task-text-muted">{dayLabel(holiday.day, "long")}</span></li>)}</ul>
            : <p className="text-sm text-task-text-muted">No holidays are set for the coming months.</p>}
        </Modal>
      ) : null}
    </div>
  );
}
