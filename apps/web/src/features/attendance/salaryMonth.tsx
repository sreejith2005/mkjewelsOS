import { ChevronLeft, ChevronRight } from "@/components/icons";
import { shiftMonths, type SalarySlip } from "@jewelos/core/attendance";
import { Button, Notice } from "@/components/ui";
import { dayLabel, indiaToday, monthLabel } from "./parts";

/** A month's salary is complete from the 1st of the next month. */
export const monthEnded = (month: string) => month < `${indiaToday().slice(0, 8)}01`;
export function MonthSwitch({ month, onChange }: Readonly<{ month: string; onChange: (month: string) => void }>) {
  return <>
    <Button aria-label="Previous month" className="min-h-9 px-2" onClick={() => onChange(shiftMonths(month, -1))} variant="ghost"><ChevronLeft className="size-4" /></Button>
    <span className="min-w-32 text-center text-sm font-semibold text-task-text">{monthLabel(month)}</span>
    <Button aria-label="Next month" className="min-h-9 px-2" disabled={!monthEnded(month)} onClick={() => onChange(shiftMonths(month, 1))} variant="ghost"><ChevronRight className="size-4" /></Button>
  </>;
}
export function MonthNotice({ month }: Readonly<{ month: string }>) {
  return monthEnded(month) ? null : <div className="mb-3"><Notice>{monthLabel(month)} is not over. These are the figures so far; the salary is ready on {dayLabel(shiftMonths(month, 1))}.</Notice></div>;
}
/** Why there is no salary, or null. Answers from before 0675 only say that something is missing. */
export const salaryMissing = (slip: SalarySlip) => slip.ready ? null : slip.has_attendance === false && slip.salary_set ? "No attendance in this month" : "Monthly salary not set";
