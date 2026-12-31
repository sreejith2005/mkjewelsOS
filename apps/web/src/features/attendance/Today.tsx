import type { IconType } from "@/components/icons/createIcon";
import { Suspense, useEffect, useState } from "react";
import {
  BriefcaseBusiness, CalendarDays, CalendarHeart, CalendarRange, CheckCircle2, ChevronRight, Clock3, FilePenLine, Fingerprint, History, Inbox, LocateFixed, ReceiptIndianRupee, SignIn, SignOut, Umbrella,
} from "@/components/icons";
import { Card, IconTile, LinkButton, Ring, TimelineRow, TONE, type Tone } from "@/components/kit";
import { ATTENDANCE_PLACE, formatWorked, needsSelfie, nearestLocation, shiftDays, type AttendanceDay, type AttendanceHome } from "@jewelos/core/attendance";
import { ATTENDANCE_PUNCHED, attendancePunch, loadAttendanceDays, loadAttendanceFaceState, registerAttendanceFace, type Selfie } from "@jewelos/data/attendance/api";
import { toast } from "sonner";
import { Button, Modal, Notice } from "@/components/ui";
import { errorMessage } from "@/lib/format";
import { lazyPage } from "@/lib/lazyPage";
import { cn } from "@/lib/utils";
import { CorrectionDialog } from "./MyDays";
import { OnDutyDialog } from "./OnDuty";
import { clock, dayLabel, indiaToday, monthLabel, StatusPill, useAttendanceLoad } from "./parts";
import { StreetMap } from "./StreetMap";
import { clockTime as time, hoursText, shiftMinutes, shiftText } from "./shift";
import { phoneFacts } from "./phoneFacts";
import { WorkedThisMonth } from "./WorkedSoFar";
import type { AttendanceTab } from "./AttendancePage";

// The check-in screen loads when it is needed, or as soon as the person reaches for the button.
const PunchSheet = lazyPage("attendance-punch", () => import("./PunchSheet").then((module) => ({ default: module.PunchSheet })));

type Fix = Readonly<{ latitude: number; longitude: number; accuracy: number; at: number }>;
/** How old a location may be when it is saved with a check-in. */
const FRESH_MS = 2 * 60 * 1000;
type Locating = "idle" | "finding" | "denied" | "unavailable";

/** The browser's location, asked for when the person opens Home and again before each check-in. */
function locate(): Promise<Fix> {
  return new Promise((resolve, reject) => {
    if (!("geolocation" in navigator)) { reject(new Error("unavailable")); return; }
    navigator.geolocation.getCurrentPosition(
      (position) => resolve({ latitude: position.coords.latitude, longitude: position.coords.longitude, accuracy: Math.round(position.coords.accuracy), at: Date.now() }),
      (failure) => reject(new Error(failure.code === failure.PERMISSION_DENIED ? "denied" : "unavailable")),
      { enableHighAccuracy: true, timeout: 20000, maximumAge: 15000 },
    );
  });
}


type Dialog = "correction" | "on_duty" | "holidays" | null;

export function Today({ home, onChanged, onGo }: Readonly<{ home: AttendanceHome; onChanged: () => void; onGo: (tab: AttendanceTab) => void }>) {
  const [fix, setFix] = useState<Fix | null>(null);
  const [locating, setLocating] = useState<Locating>("idle");
  const [busy, setBusy] = useState(false);
  const [sheet, setSheet] = useState<Readonly<{ selfie: boolean; register: boolean }> | null>(null);
  const [registered, setRegistered] = useState(false);
  const face = useAttendanceLoad(() => loadAttendanceFaceState(), "face");
  // The face check gets ready while the person looks at the page, not when they stand in front of the camera.
  const selfies = Boolean(home.can.check_in && face.data && needsSelfie(face.data));
  useEffect(() => { if (selfies) void import("./faceEngine").then((module) => module.loadFaceEngine()).catch(() => undefined); }, [selfies]);
  const [failure, setFailure] = useState<string | null>(null);
  const [fixing, setFixing] = useState<AttendanceDay | null>(null);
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

  const save = async (note: string, shots: readonly Selfie[]) => {
    // Asked for again when the screen opened; waiting for GPS a second time here can take 20 seconds.
    const position = fix && Date.now() - fix.at < FRESH_MS ? fix : await refresh();
    if (!position) throw new Error("Allow location for JewelOS (in the phone's settings if you said no before), then try again.");
    if (sheet?.register && !registered) { await registerAttendanceFace(shots); setRegistered(true); toast.success("Your face is saved. Every selfie is compared with it."); }
    const result = await attendancePunch(checkedIn ? "out" : "in", position.latitude, position.longitude, position.accuracy, note || undefined, shots[0], await phoneFacts());
    toast.success(`${result.kind === "in" ? "Checked in" : "Checked out"} at ${clock(result.at)}${result.location ? ` · ${result.location}` : ""}${result.late ? " · late" : ""}`);
    if (result.face === "not_matched") toast.warning("Your selfie did not match your registered face. It is kept for checking.");
    setSheet(null);
    window.dispatchEvent(new Event(ATTENDANCE_PUNCHED));
    void face.reload();
    onChanged();
  };
  const openSheet = async () => {
    setBusy(true); setFailure(null);
    try {
      if (fix) void refresh(); else if (!await refresh()) throw new Error("Allow location for JewelOS (in the phone's settings if you said no before), then try again.");
      const state = face.data ?? await loadAttendanceFaceState();
      setSheet({ selfie: needsSelfie(state), register: needsSelfie(state) && state.mine === "none" && !registered });
    } catch (cause) { setFailure(errorMessage(cause)); } finally { setBusy(false); }
  };

  const today = home.today;
  // First check-in to last check-out (0589); while checked in again after a check-out, it runs to now.
  const minutes = today?.in ? Math.max(0, Math.round(((today.out && !checkedIn ? new Date(today.out) : now).getTime() - new Date(today.in).getTime()) / 60000)) : 0;
  const pending = home.pending_mine + (home.can.review ? home.pending_review : 0);
  // Left out of check-in (Setup > Rules): only what is not about checking in.
  const skipped = Boolean(home.rule.skipped && !home.can.check_in && !home.punches.length);
  const links: readonly Readonly<{ label: string; Icon: IconType; onClick: () => void; badge?: number }>[] = [
    ...(skipped ? [] : [
      { label: "Regularize", Icon: FilePenLine, onClick: () => setDialog("correction") },
      { label: "Tour / On duty", Icon: BriefcaseBusiness, onClick: () => setDialog("on_duty") },
    ]),
    { label: "Apply leave", Icon: Umbrella, onClick: () => onGo("leave") },
    { label: "My days", Icon: CalendarDays, onClick: () => onGo("days") },
    { label: "Requests", Icon: Inbox, onClick: () => onGo("requests"), badge: pending },
    { label: "Holidays", Icon: CalendarHeart, onClick: () => setDialog("holidays") },
    { label: "Salary slip", Icon: ReceiptIndianRupee, onClick: () => onGo("salary") },
    ...(home.can.view_team ? [{ label: "Team", Icon: CalendarRange, onClick: () => onGo("team") }] : []),
  ];

  const month = useAttendanceLoad(() => loadAttendanceDays(null, `${indiaToday().slice(0, 8)}01`, indiaToday()), `${indiaToday()}:${home.punches.length}:${home.pending_mine}`);
  const days = month.data?.days ?? [];
  const count = (statuses: readonly string[]) => days.filter((day) => statuses.includes(day.status)).length;
  const tiles: readonly Readonly<{ label: string; value: number; tone: Tone }>[] = [
    { label: "Present", value: count(["present", "on_duty"]), tone: "green" }, { label: "Late", value: days.filter((day) => day.late).length, tone: "amber" },
    { label: "To fix", value: count(["missing_out", "short"]), tone: "slate" }, { label: "Leave", value: count(["leave", "half_leave"]), tone: "rose" }];
  const toFix = [...days].reverse().find((day) => day.status === "missing_out" && day.day >= shiftDays(indiaToday(), -31));
  const own = home.settings.shift ?? null;
  const flexible = own !== null && own.kind !== "fixed";
  const shift = flexible ? own.full_day_minutes : shiftMinutes(home.settings.shift_start, home.settings.shift_end);
  const inside = Boolean(anywhere || near?.inside);
  const spot = near?.location ?? home.locations[0] ?? null;
  const status = locating === "finding" ? "Finding your location…"
    : locating === "denied" ? "Location is blocked. Allow location for JewelOS in the browser or phone settings."
    : locating === "unavailable" ? "Could not find your location. Turn on GPS and try again."
    : !fix ? "Location is needed to check in."
    : near?.inside ? `You are at ${near.location.name}`
    : anywhere ? `${near ? `${near.distance.toLocaleString("en-IN")} m from ${near.location.name}. ` : ""}You can check ${checkedIn ? "out" : "in"} from anywhere.`
    : !near ? (home.rule.allow_outside ? "No check-in location is set for you; you can check in as a visit." : "No check-in location is set for you yet. Ask HR.")
    : `${near.distance.toLocaleString("en-IN")} m from ${near.location.name}. ${home.rule.allow_outside ? "This will be a visit." : "Move closer to check in."}`;
  const trouble = locating === "denied" || locating === "unavailable" || (Boolean(fix) && blocked);

  return (
    <div className={cn("grid items-start gap-4", !skipped && "lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]")}>
      <h1 className="sr-only">Attendance today</h1>
      {skipped ? null : <section aria-label="Check in and out" className="-mx-4 overflow-hidden bg-task-bg md:mx-0 md:rounded-[1.375rem] md:shadow-card dark:md:ring-1 dark:md:ring-inset dark:md:ring-task-border">
        {home.can.check_in ? <div className="relative">
          <StreetMap accuracy={fix?.accuracy} className="h-64 md:h-[24rem]" credit="bottom-9" inside={inside} person={fix} place={spot} />
          <div className="absolute inset-x-3 top-3 flex items-start justify-center gap-2">
            <p className={cn("flex min-h-11 min-w-0 items-center gap-2 rounded-[1.375rem] bg-task-bg px-4 py-2 text-sm font-semibold shadow-card", trouble ? "text-tint-rose-ink" : "text-task-text")} role="status">{inside && !trouble && locating === "idle" ? <CheckCircle2 className="shrink-0 text-tint-green-ink" size={18} weight="fill" /> : null}<span className="min-w-0 break-words">{status}</span></p>
            <button aria-label="Find my location again" className="grid size-11 shrink-0 place-items-center rounded-full bg-task-bg text-task-text shadow-card" onClick={() => void refresh()} type="button"><LocateFixed size={20} /></button>
          </div>
        </div> : null}
        <div className={cn("relative bg-task-bg px-4 pb-5 pt-6 md:px-6", home.can.check_in && "-mt-9 rounded-t-[1.75rem]")}>
          <div className="flex items-center gap-4 min-[360px]:gap-5">
            <Ring className="stroke-hero-green" label={`${formatWorked(minutes) || "0m"} worked today`} size={118} stroke={13} track="stroke-tint-green" value={shift ? minutes / shift : 0}><span className="block text-[1.5rem] font-extrabold leading-8 tabular-nums tracking-[-0.02em] text-task-text">{Math.floor(minutes / 60)}:{String(minutes % 60).padStart(2, "0")}</span>{shift ? <span className="block text-xs text-task-text-muted">of {Math.round((shift / 60) * 10) / 10} hours</span> : null}</Ring>
            <dl className="min-w-0 flex-1 space-y-3">
              <div className="flex items-center gap-3"><IconTile icon={SignIn} size={40} tone="green" /><div className="min-w-0"><dt className="text-[13px] text-task-text-muted">Checked in</dt><dd className="text-lg font-extrabold leading-6 tabular-nums text-task-text">{clock(today?.in) || "Not yet"}</dd></div></div>
              <div className="flex items-center gap-3"><IconTile icon={SignOut} size={40} tone="slate" /><div className="min-w-0"><dt className="text-[13px] text-task-text-muted">{today?.out && !checkedIn ? "Checked out" : flexible ? "Full day" : "Shift ends"}</dt><dd className="text-lg font-extrabold leading-6 tabular-nums text-task-text">{today?.out && !checkedIn ? clock(today.out) : flexible ? hoursText(shift) : time(home.settings.shift_end)}</dd></div></div>
            </dl>
          </div>
          {own ? <p className="mt-3 break-words text-[13px] text-task-text-muted"><b className="font-semibold text-task-text">{own.name}</b>: {shiftText(own)}</p> : null}
          {today && (today.late || today.status !== "working") ? <div className="mt-3"><StatusPill late={today.late} status={today.status} /></div> : null}
          {home.can.check_in ? <div className="mt-4 space-y-3">
            <Button className="h-[3.625rem] w-full rounded-[1.25rem] text-lg font-extrabold shadow-gold" disabled={busy || locating === "finding" || blocked} onClick={() => void openSheet()} onPointerEnter={PunchSheet.preload}><Fingerprint size={26} />{checkedIn ? "Check out" : "Check in"}</Button>
            {failure ? <Notice tone="danger">{failure}</Notice> : null}
            <p className="text-center text-[13px] text-task-text-muted">{fix ? `${near ? `${near.distance.toLocaleString("en-IN")} m from the pin, ` : ""}accurate to about ${fix.accuracy} m` : null}{fix && home.rule.must_check_in && home.settings.auto_absent && !today?.in ? ". " : ""}{home.rule.must_check_in && home.settings.auto_absent && !today?.in ? `Not in by ${time(home.settings.absent_after)}: marked absent and your tasks go to your buddy.` : ""}</p>
          </div> : <div className="mt-4"><Notice>Checking in is not turned on for your account.</Notice></div>}
        </div>
      </section>}

      <div className="min-w-0 space-y-4">
        {skipped ? null : <section>
          <div className="flex items-center justify-between gap-2 px-0.5"><h2 className="text-lg font-extrabold tracking-[-0.02em] text-task-text">{monthLabel(indiaToday()).split(" ")[0]}</h2><LinkButton onClick={() => onGo("days")}>My days<ChevronRight size={14} /></LinkButton></div>
          {month.data ? <div className="mt-1 grid grid-cols-4 gap-2">{tiles.map((tile) => <button className={cn("rounded-2xl px-3 py-2.5 text-left hover:brightness-95", TONE[tile.tone])} key={tile.label} onClick={() => onGo("days")} type="button"><span className="block text-2xl font-extrabold leading-8 tabular-nums">{tile.value}</span><span className="block text-[13px]">{tile.label}</span></button>)}</div> : month.error ? null : <div aria-hidden className="skeleton mt-1 h-[4.5rem] rounded-2xl" />}
          <div className="mt-3 empty:hidden"><WorkedThisMonth /></div>
          {toFix ? <button className="ds-card mt-3 flex w-full items-center gap-3 p-3 text-left" onClick={() => setFixing(toFix)} type="button"><IconTile icon={History} size={40} tone="amber" /><span className="min-w-0 flex-1"><span className="block text-[15px] font-semibold text-task-text">Fix {dayLabel(toFix.day)}</span><span className="block text-[13px] text-task-text-muted">No check-out that day</span></span><ChevronRight className="text-task-text-muted" size={18} /></button> : null}
        </section>}

        <Card title="Quick links">
          <ul className="grid grid-cols-4 gap-x-1 gap-y-3">{links.map((link) => <li key={link.label}><button className="flex w-full flex-col items-center gap-1.5 rounded-2xl px-0.5 py-1 text-center text-[13px] font-semibold leading-4 text-task-text hover:bg-task-muted" onClick={link.onClick} type="button"><span className="relative"><IconTile icon={link.Icon} size={48} tone="gold" />{link.badge ? <span className="absolute -right-1.5 -top-1.5 min-w-5 rounded-full bg-hero px-1.5 text-xs font-bold leading-5 text-hero-text dark:bg-gold dark:text-on-gold">{link.badge}</span> : null}</span><span className="max-w-full break-words">{link.label}</span></button></li>)}</ul>
        </Card>

        {skipped ? null : <Card title="Today's punches">
          {home.punches.length ? <ol>{home.punches.map((item, index) => <li key={`${item.kind}-${item.at}`}><TimelineRow icon={item.kind === "in" ? SignIn : SignOut} last={index === home.punches.length - 1} meta={clock(item.at)} title={item.kind === "in" ? "Checked in" : "Checked out"} tone={item.kind === "in" ? "green" : "slate"}>{item.location ?? ATTENDANCE_PLACE[item.place]}{item.location && item.place !== "office" ? `, ${ATTENDANCE_PLACE[item.place]}` : ""}{item.note ? `: ${item.note}` : ""}</TimelineRow></li>)}</ol> : <p className="flex items-center gap-2 text-sm text-task-text-muted"><Clock3 size={18} />No punch yet today.</p>}
        </Card>}
        {home.holidays.length || (home.locations.length && !skipped) ? <Card title="Upcoming holidays">
          {home.holidays.length ? <ul className="space-y-1.5 text-sm">{home.holidays.slice(0, 4).map((holiday) => <li className="flex justify-between gap-2" key={holiday.day}><span className="font-semibold text-task-text">{holiday.name}</span><span className="text-task-text-muted">{dayLabel(holiday.day)}</span></li>)}</ul> : <p className="text-sm text-task-text-muted">None in the next months.</p>}
          {home.locations.length && !skipped ? <p className="mt-3 text-[13px] text-task-text-muted">Your locations: {home.locations.map((location) => location.name).join(", ")}</p> : null}
        </Card> : null}
      </div>

      {sheet ? <Suspense fallback={null}><PunchSheet accuracy={fix?.accuracy} inside={inside} kind={checkedIn ? "out" : "in"} me={home.me} noteNeeded={needsNote} onClose={() => setSheet(null)} onLocate={() => void refresh()} onSave={save} person={fix} place={spot} register={sheet.register} selfie={sheet.selfie} status={status} /></Suspense> : null}
      {fixing ? <CorrectionDialog day={fixing.day} existing={fixing} onClose={() => setFixing(null)} onSaved={() => { setFixing(null); onChanged(); }} /> : null}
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
