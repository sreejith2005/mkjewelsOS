import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, FilePenLine } from "lucide-react";
import { ATTENDANCE_PLACE, ATTENDANCE_STATUS, formatWorked, monthRange, shiftDays, shiftMonths, type AttendanceDay } from "@jewelos/core/attendance";
import { loadAttendanceDays, saveAttendanceRequest } from "@jewelos/data/attendance/api";
import { toast } from "sonner";
import { Button, Modal, Notice } from "@/components/ui";
import { SectionCard } from "@/components/ds";
import { ErrorPanel, SkeletonRows } from "@/features/customers/crmUi";
import { errorMessage } from "@/lib/format";
import { cn } from "@/lib/utils";
import { clock, dayLabel, indiaToday, monthLabel, Stat, StatusPill, statusTone, useAttendanceLoad } from "./parts";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** A person's month as a calendar (own days, or a team member's when opened from Team). */
export function MyDays({ userId, title, onRequested }: Readonly<{ userId: string | null; title?: string; onRequested?: () => void }>) {
  const today = indiaToday();
  const [month, setMonth] = useState(today.slice(0, 8) + "01");
  const [asking, setAsking] = useState<string | null>(null);
  const range = monthRange(month);
  const state = useAttendanceLoad(() => loadAttendanceDays(userId, range.from, range.to), `${userId}:${month}`);
  const days = state.data?.days ?? [];
  const counts = useMemo(() => {
    const count = (statuses: readonly string[]) => days.filter((day) => statuses.includes(day.status)).length;
    return { present: count(["present"]), half: count(["half_day", "missing_out", "short"]), absent: count(["absent"]), leave: count(["leave", "half_leave"]), off: count(["week_off", "holiday"]), late: days.filter((day) => day.late).length };
  }, [days]);
  const blanks = (new Date(`${range.from}T00:00:00Z`).getUTCDay() + 6) % 7;
  const mine = userId === null;

  return (
    <SectionCard
      action={
        <div className="flex items-center gap-1">
          <Button aria-label="Previous month" className="min-h-9 px-2" onClick={() => setMonth(shiftMonths(month, -1))} variant="ghost"><ChevronLeft className="size-4" /></Button>
          <span className="min-w-32 text-center text-sm font-semibold text-task-text">{monthLabel(month)}</span>
          <Button aria-label="Next month" className="min-h-9 px-2" disabled={month >= today.slice(0, 8) + "01"} onClick={() => setMonth(shiftMonths(month, 1))} variant="ghost"><ChevronRight className="size-4" /></Button>
        </div>
      }
      title={title ?? "My attendance"}
    >
      {state.error ? <ErrorPanel message={state.error} onRetry={() => void state.reload()} /> : !state.data ? <SkeletonRows rows={5} /> : (
        <div className="space-y-4">
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
            <Stat label="Present" tone="good" value={counts.present} />
            <Stat label="Half / short" tone="warn" value={counts.half} />
            <Stat label="Absent" tone="bad" value={counts.absent} />
            <Stat label="Leave" tone="info" value={counts.leave} />
            <Stat label="Off" value={counts.off} />
            <Stat label="Late" value={counts.late} />
          </div>
          <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-semibold uppercase text-task-text-muted">{WEEKDAYS.map((day) => <span key={day}>{day}</span>)}</div>
          <div className="grid grid-cols-7 gap-1">
            {Array.from({ length: blanks }, (_, index) => <span key={`blank-${index}`} />)}
            {days.map((day) => (
              <button
                aria-label={`${dayLabel(day.day)}: ${ATTENDANCE_STATUS[day.status].label || "upcoming"}`}
                className={cn("flex min-h-14 flex-col items-center justify-center rounded-lg border px-0.5 text-xs", day.status === "upcoming" ? "border-transparent text-task-text-muted" : statusTone(day.status), day.day === today && "ring-2 ring-gold")}
                disabled={!mine || day.day > today || day.day < shiftDays(today, -31)}
                key={day.day}
                onClick={() => setAsking(day.day)}
                title={day.in ? `${clock(day.in)} – ${clock(day.out) || "…"}` : undefined}
                type="button"
              >
                <span className="font-semibold">{Number(day.day.slice(8))}</span>
                <span className="text-[10px] font-bold">{ATTENDANCE_STATUS[day.status].code}{day.late ? "·L" : ""}</span>
              </button>
            ))}
          </div>
          <div className="space-y-1.5">
            {[...days].reverse().filter((day) => day.status !== "upcoming" && day.status !== "not_joined" && day.status !== "before_start").map((day) => <DayRow day={day} key={day.day} onAsk={mine && day.day >= shiftDays(today, -31) ? () => setAsking(day.day) : undefined} />)}
          </div>
        </div>
      )}
      {asking ? <CorrectionDialog day={asking} existing={days.find((day) => day.day === asking) ?? null} onClose={() => setAsking(null)} onSaved={() => { setAsking(null); void state.reload(); onRequested?.(); }} /> : null}
    </SectionCard>
  );
}

function DayRow({ day, onAsk }: Readonly<{ day: AttendanceDay; onAsk?: (() => void) | undefined }>) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-task-border px-3 py-2 text-sm">
      <span className="w-28 shrink-0 font-medium text-task-text">{dayLabel(day.day)}</span>
      <StatusPill late={day.late} status={day.status} />
      <span className="flex-1 text-task-text-muted">
        {day.in ? `${clock(day.in)} – ${clock(day.out) || "no check-out"}` : ""}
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
