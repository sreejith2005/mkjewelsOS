import { useRef, useState } from "react";
import { ChevronLeft, ChevronRight, FilePenLine } from "@/components/icons";
import { ATTENDANCE_PLACE, ATTENDANCE_STATUS, formatWorked, monthRange, MY_DAY_GROUPS, shiftDays, shiftMonths, type AttendanceDay, type MyDayGroup } from "@jewelos/core/attendance";
import { loadAttendanceDays, loadAttendancePunches, saveAttendanceRequest } from "@jewelos/data/attendance/api";
import { toast } from "sonner";
import { Button, Modal, Notice } from "@/components/ui";
import { SectionCard } from "@/components/ds";
import { ErrorPanel, SkeletonRows } from "@/features/customers/crmUi";
import { errorMessage } from "@/lib/format";
import { TONE, type Tone } from "@/components/kit";
import { cn } from "@/lib/utils";
import { dayTone } from "./day";
import { PunchPlace } from "./PunchPlace";
import { WorkedSoFar } from "./WorkedSoFar";
import { clock, dayLabel, indiaToday, monthLabel, StatusPill, useAttendanceLoad } from "./parts";

const LEGEND: readonly Readonly<[MyDayGroup, Tone]>[] = [["present", "green"], ["late", "amber"], ["half", "amber"], ["leave", "rose"], ["absent", "rose"], ["off", "slate"]];
/** "show" in the address: the figure pressed on Overview. */
export function myDayGroup(search: string): MyDayGroup | null {
  const show = new URLSearchParams(search).get("show");
  return show && Object.hasOwn(MY_DAY_GROUPS, show) ? show as MyDayGroup : null;
}
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** A person's month as a calendar (own days, or a team member's when opened from Team). */
export function MyDays({ userId, title, onRequested, startDay, startShow = null }: Readonly<{
  userId: string | null; title?: string; onRequested?: () => void; /** Opens on this day and its month. */ startDay?: string; /** Lists only these days at first. */ startShow?: MyDayGroup | null;
}>) {
  const today = indiaToday();
  const [month, setMonth] = useState((startDay ?? today).slice(0, 8) + "01");
  const [picked, setPicked] = useState<string | null>(startDay ?? null);
  const [show, setShow] = useState<MyDayGroup | null>(startShow);
  const list = useRef<HTMLDivElement>(null);
  const [asking, setAsking] = useState<string | null>(null);
  const range = monthRange(month);
  const state = useAttendanceLoad(() => loadAttendanceDays(userId, range.from, range.to), `${userId}:${month}`);
  const days = state.data?.days ?? [];
  const listed = [...days].reverse().filter((day) => show ? MY_DAY_GROUPS[show].has(day) : day.status !== "upcoming" && day.status !== "not_joined" && day.status !== "before_start");
  const blanks = (new Date(`${range.from}T00:00:00Z`).getUTCDay() + 6) % 7;
  const mine = userId === null;
  const chosen = days.find((day) => day.day === picked) ?? days.find((day) => day.day === today) ?? null;

  return (
    <SectionCard
      action={
        <div className="flex items-center gap-1">
          <Button aria-label="Previous month" className="min-h-9 px-2" onClick={() => setMonth(shiftMonths(month, -1))} variant="ghost"><ChevronLeft className="size-4" /></Button>
          <span className="min-w-32 text-center text-sm font-semibold text-task-text">{monthLabel(month)}</span>
          <Button aria-label="Next month" className="min-h-9 px-2" disabled={month >= today.slice(0, 8) + "01"} onClick={() => setMonth(shiftMonths(month, 1))} variant="ghost"><ChevronRight className="size-4" /></Button>
        </div>
      }
      title={title ?? "My days"}
    >
      {state.error ? <ErrorPanel message={state.error} onRetry={() => void state.reload()} /> : !state.data ? <SkeletonRows rows={5} /> : (
        <div className="space-y-5"><WorkedSoFar month={month} userId={userId} />
        <div className="grid gap-5 lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]">
          <div>
            <div className="grid grid-cols-7 pb-1.5 text-center text-xs font-semibold text-task-text-muted">{WEEKDAYS.map((day) => <span key={day}>{day}</span>)}</div>
            <div className="grid grid-cols-7 gap-1">
              {Array.from({ length: blanks }, (_, index) => <span key={`blank-${index}`} />)}
              {days.map((day) => { const tone = dayTone(day); return (
                <button
                  aria-label={`${dayLabel(day.day)}: ${ATTENDANCE_STATUS[day.status].label || "to come"}${day.late ? ", late" : ""}`}
                  aria-pressed={day.day === chosen?.day}
                  className={cn("mx-auto grid aspect-square w-full max-w-12 place-items-center rounded-[0.875rem] text-[15px] tabular-nums", tone ? cn(TONE[tone], "font-bold") : "text-task-text-muted", day.day === chosen?.day && "ring-2 ring-inset ring-task-text")}
                  disabled={day.day > today || day.status === "upcoming"}
                  key={day.day} onClick={() => setPicked(day.day)} title={day.in ? `${clock(day.in)} – ${clock(day.out) || "…"}` : undefined} type="button"
                >{Number(day.day.slice(8))}</button>
              ); })}
            </div>
            <div aria-label="Show days" className="mt-3 flex flex-wrap gap-x-1 gap-y-0.5" role="group">{LEGEND.map(([id, tone]) => <button aria-pressed={show === id} className={cn("inline-flex min-h-11 items-center gap-1.5 rounded-full px-2.5 text-[13px] text-task-text-muted hover:bg-task-muted md:min-h-9", show === id && "bg-task-muted ring-1 ring-inset ring-task-text")} key={id} onClick={() => { setShow(show === id ? null : id); if (show !== id) list.current?.scrollIntoView?.({ behavior: "smooth", block: "nearest" }); }} type="button"><span aria-hidden className={cn("size-3 rounded", TONE[tone], "bg-current")} /><b className="tabular-nums text-task-text">{days.filter(MY_DAY_GROUPS[id].has).length}</b>{MY_DAY_GROUPS[id].label}</button>)}</div>
            {chosen ? <ChosenDay day={chosen} onAsk={mine && chosen.day >= shiftDays(today, -31) && chosen.status !== "week_off" && chosen.status !== "holiday" ? () => setAsking(chosen.day) : undefined} /> : null}
            {chosen?.in && state.data ? <DayPlaces day={chosen.day} key={chosen.day} user={state.data.user.id} /> : null}
          </div>
          <div className="min-w-0 scroll-mt-20 divide-y divide-task-border/70" ref={list}>
            {show ? <div className="flex min-h-11 items-center justify-between gap-2 pb-1"><h3 className="text-[15px] font-bold text-task-text">{MY_DAY_GROUPS[show].label}: {listed.length} {listed.length === 1 ? "day" : "days"}</h3><Button className="min-h-9 px-3" onClick={() => setShow(null)} variant="ghost">All days</Button></div> : null}
            {listed.map((day) => <DayRow day={day} key={day.day} onAsk={mine && day.day >= shiftDays(today, -31) ? () => setAsking(day.day) : undefined} />)}
          </div>
        </div></div>
      )}
      {asking ? <CorrectionDialog day={asking} existing={days.find((day) => day.day === asking) ?? null} onClose={() => setAsking(null)} onSaved={() => { setAsking(null); void state.reload(); onRequested?.(); }} /> : null}
    </SectionCard>
  );
}

/** The day pressed in the calendar: when it began and ended, and how much of 24 hours was worked. */
function ChosenDay({ day, onAsk }: Readonly<{ day: AttendanceDay; onAsk?: (() => void) | undefined }>) {
  const at = (iso: string) => { const [hour, minute] = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Kolkata" }).format(new Date(iso)).split(":"); return (Number(hour) % 24) * 60 + Number(minute); };
  // The bar runs from 8 am to 10 pm, wider when the day did.
  const from = day.in ? at(day.in) : 0;
  const to = day.out ? Math.max(from, at(day.out)) : day.status === "working" ? Math.max(from, at(new Date().toISOString())) : from + (day.minutes ?? 0);
  const [low, high] = [Math.min(480, from), Math.max(1320, to)];
  return <div className="mt-4 rounded-[1.125rem] bg-task-muted p-4">
    <div className="flex items-start justify-between gap-2"><div><p className="text-[15px] font-bold text-task-text">{dayLabel(day.day, "long")}</p>{day.place ? <p className="text-[13px] text-task-text-muted">{ATTENDANCE_PLACE[day.place]}</p> : null}</div><StatusPill late={day.late} status={day.status} /></div>
    {day.in ? <><div aria-hidden className="relative mt-3 h-3 rounded-full bg-tint-slate"><span className="absolute inset-y-0 min-w-3 rounded-full bg-hero-green" style={{ left: `${((from - low) / (high - low)) * 100}%`, right: `${((high - to) / (high - low)) * 100}%` }} /></div><p className="mt-2 flex justify-between gap-2 text-[13px] font-semibold tabular-nums text-task-text"><span>In {clock(day.in)}</span>{day.minutes ? <span className="font-normal text-task-text-muted">{formatWorked(day.minutes)}</span> : null}<span>{day.out ? `Out ${clock(day.out)}` : day.status === "working" ? "In now" : "No check-out"}</span></p></> : null}
    {onAsk ? <Button className="mt-3 w-full" onClick={onAsk} variant="secondary"><FilePenLine size={18} />Ask for correction</Button> : null}
  </div>;
}

/** Where each check-in and check-out of the day was made. */
function DayPlaces({ day, user }: Readonly<{ day: string; user: string }>) {
  const state = useAttendanceLoad(() => loadAttendancePunches(day, day, user), `${user}:${day}`);
  // Before migration 0620 there is nothing to list; the day itself still shows.
  if (state.error || (state.data && !state.data.length)) return null;
  return <div className="mt-4"><h3 className="mb-2 text-[15px] font-bold text-task-text">Check-in places</h3>{state.data ? <ul className="divide-y divide-task-border/70">{[...state.data].reverse().map((punch, index) => <PunchPlace key={punch.id} open={index === 0} punch={punch} />)}</ul> : <SkeletonRows rows={2} />}</div>;
}

function DayRow({ day, onAsk }: Readonly<{ day: AttendanceDay; onAsk?: (() => void) | undefined }>) {
  return (
    <div className="flex min-h-12 flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm">
      <span className="w-28 shrink-0 font-semibold text-task-text">{dayLabel(day.day)}</span>
      <StatusPill late={day.late} status={day.status} />
      <span className="flex-1 text-task-text-muted">
        {day.in ? `${clock(day.in)} – ${clock(day.out) || (day.status === "working" ? "now" : "no check-out")}` : ""}
        {day.minutes ? ` · ${formatWorked(day.minutes)}` : ""}
        {day.place && day.place !== "office" ? ` · ${ATTENDANCE_PLACE[day.place]}` : ""}
        {day.off && day.in ? ` · worked on ${day.off === "holiday" ? "a holiday" : "week off"}` : ""}
      </span>
      {onAsk && day.status !== "week_off" && day.status !== "holiday" ? <Button className="min-h-8 px-2.5 text-xs" onClick={onAsk} variant="ghost"><FilePenLine className="size-3.5" />Ask for correction</Button> : null}
    </div>
  );
}

export function CorrectionDialog({ day, existing, onClose, onSaved }: Readonly<{ day: string | null; existing: AttendanceDay | null; onClose: () => void; onSaved: () => void }>) {
  const time = (iso: string | null | undefined) => iso ? new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Kolkata" }).format(new Date(iso)) : "";
  const [date, setDate] = useState(day ?? indiaToday());
  const [checkIn, setCheckIn] = useState(time(existing?.in));
  const [checkOut, setCheckOut] = useState(time(existing?.out));
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const today = indiaToday();
  return (
    <Modal onClose={onClose} title="Ask for correction" tone="light">
      <form className="space-y-3" onSubmit={(event) => {
        event.preventDefault();
        setBusy(true); setFailure(null);
        saveAttendanceRequest(date, checkIn || null, checkOut || null, reason)
          .then(() => { toast.success("Sent to HR"); onSaved(); })
          .catch((cause: unknown) => setFailure(errorMessage(cause))).finally(() => setBusy(false));
      }}>
        <label className="block"><span className="label">Day</span><input className="field" max={today} min={shiftDays(today, -31)} onChange={(event) => setDate(event.target.value)} required type="date" value={date} /></label>
        <div className="grid grid-cols-2 gap-3">
          <label className="block"><span className="label">Check-in time</span><input className="field" onChange={(event) => setCheckIn(event.target.value)} type="time" value={checkIn} /></label>
          <label className="block"><span className="label">Check-out time</span><input className="field" onChange={(event) => setCheckOut(event.target.value)} type="time" value={checkOut} /></label>
        </div>
        <label className="block"><span className="label">Reason</span><textarea className="field min-h-20" maxLength={500} onChange={(event) => setReason(event.target.value)} placeholder="e.g. Forgot to check out; left at 7 pm" required value={reason} /></label>
        <p className="text-xs text-task-text-muted">Leave a time empty to keep what was recorded. HR approves or rejects it.</p>
        {failure ? <Notice tone="danger">{failure}</Notice> : null}
        <div className="flex justify-end gap-2"><Button onClick={onClose} type="button" variant="ghost">Cancel</Button><Button disabled={busy || (!checkIn && !checkOut) || reason.trim().length < 3} type="submit">{busy ? "Sending…" : "Send"}</Button></div>
      </form>
    </Modal>
  );
}
