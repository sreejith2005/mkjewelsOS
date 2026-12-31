import { useState } from "react";
import { salaryDayGroups, type AttendanceWorked } from "@jewelos/core/attendance";
import { loadAttendanceWorked } from "@jewelos/data/attendance/api";
import { Progress } from "@/components/kit";
import { Button } from "@/components/ui";
import { indiaToday, useAttendanceLoad } from "./parts";
import { monthEnded } from "./salaryMonth";

const number = (value: number) => String(Math.round(value * 100) / 100);

/**
 * How much of the month a person worked, in days or in hours: the same count their salary slip is made from (0676), and
 * never an amount. On Overview and My days, and for a team member opened from Team.
 */
export function WorkedSoFar({ month, userId }: Readonly<{ month: string; userId: string | null }>) {
  const state = useAttendanceLoad(() => loadAttendanceWorked(month, userId), `${userId}:${month}`);
  const [open, setOpen] = useState(false);
  // Before migration 0676 there is nothing to show; the days themselves still are. Another month's figures are never shown.
  if (state.error || !state.data || state.data.month !== month) return null;
  return <Worked data={state.data} mine={userId === null} month={month} onOpen={() => setOpen((value) => !value)} open={open} />;
}

function Worked({ data, mine, month, open, onOpen }: Readonly<{ data: AttendanceWorked; mine: boolean; month: string; open: boolean; onOpen: () => void }>) {
  const hours = data.unit === "hours"; const unit = hours ? "hours" : "days"; const { units, counts } = data;
  const worked = counts.hours ?? 0; const whole = Math.floor(worked); const minutes = Math.round((worked - whole) * 60);
  const tile = (label: string, value: string) => <div className="rounded-xl bg-task-muted p-3"><p className="text-xs text-task-text-muted">{label}</p><p className="text-lg font-bold tabular-nums text-task-text">{value}</p></div>;
  return <section aria-label="Worked this month" className="rounded-2xl border border-gold/40 p-4">
    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1"><h3 className="text-[15px] font-bold text-task-text">{monthEnded(month) ? "Counted for salary" : "Counted for salary so far"}</h3>
      <p className="text-sm text-task-text-muted">{data.shift ? `${data.shift}, paid by ${unit}` : `Paid by ${unit}`}</p></div>
    <p className="mt-1 text-2xl font-extrabold tabular-nums text-task-text">{number(units.effective)} <span className="text-base font-semibold text-task-text-muted">of {number(units.total)} {unit}</span></p>
    <Progress className="mt-2" done={units.effective} total={units.total} />
    <div className="mt-3 grid grid-cols-3 gap-2">{tile("Days came", String(counts.attended ?? 0))}{tile("Hours worked", `${whole} h ${minutes} min`)}{tile("Absent days", String(counts.absent ?? 0))}</div>
    <div className="mt-1 flex flex-wrap items-center justify-between gap-2"><p className="text-xs text-task-text-muted">{hours ? `A week off or holiday counts as ${number(data.full_day_hours)} hours.` : "Week offs and holidays count too."}{mine ? " Something wrong? Ask for a correction." : ""}</p>
      <Button aria-expanded={open} className="min-h-11 px-2 text-sm" onClick={onOpen} variant="ghost">{open ? "Hide" : "How it is counted"}</Button></div>
    {open ? <ul className="divide-y divide-task-border rounded-xl border border-task-border text-sm">{salaryDayGroups(data.days).filter((group) => group.id !== "open").map((group) => <li className="flex items-baseline gap-3 px-3 py-2" key={group.id}><span className="min-w-0 flex-1 text-task-text">{group.label}<span className="block text-xs text-task-text-muted">{group.days} {group.days === 1 ? "day" : "days"}</span></span><b className="shrink-0 tabular-nums text-task-text">{group.paid ? `${number(group.paid)} ${group.paid === 1 ? unit.slice(0, -1) : unit}` : "Not counted"}</b></li>)}
      {units.late ? <li className="flex items-baseline gap-3 px-3 py-2"><span className="flex-1">Cut for coming late</span><b className="tabular-nums">−{number(units.late)} {unit}</b></li> : null}</ul> : null}
  </section>;
}
/** The current month, for Overview. */
export const WorkedThisMonth = () => <WorkedSoFar month={`${indiaToday().slice(0, 8)}01`} userId={null} />;
