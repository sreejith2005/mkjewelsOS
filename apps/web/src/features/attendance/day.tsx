import { ATTENDANCE_STATUS, type AttendanceDay, type AttendanceStatus } from "@jewelos/core/attendance";
import { Check, CircleHalf, Clock3, CloseCircle, MapPin, Minus, PlaneTakeoff, Question, SignOut, BriefcaseBusiness, X, type IconType } from "@/components/icons";
import { TONE, type Tone } from "@/components/kit";
import { cn } from "@/lib/utils";
import { clock, dayLabel } from "./parts";

const MARK: Partial<Record<AttendanceStatus, Readonly<{ Icon: IconType; tone: Tone }>>> = {
  present: { Icon: Check, tone: "green" }, on_duty: { Icon: BriefcaseBusiness, tone: "green" }, working: { Icon: MapPin, tone: "green" }, half_day: { Icon: CircleHalf, tone: "amber" }, short: { Icon: CircleHalf, tone: "amber" },
  missing_out: { Icon: SignOut, tone: "amber" }, absent: { Icon: X, tone: "rose" }, leave: { Icon: PlaneTakeoff, tone: "rose" }, half_leave: { Icon: PlaneTakeoff, tone: "rose" }, not_yet: { Icon: Question, tone: "slate" }, no_record: { Icon: CloseCircle, tone: "slate" },
  week_off: { Icon: Minus, tone: "slate" }, holiday: { Icon: Minus, tone: "slate" },
};
export function dayTone(day: Pick<AttendanceDay, "status" | "late">): Tone | null {
  const mark = MARK[day.status];
  return mark ? (day.late && mark.tone === "green" ? "amber" : mark.tone) : null;
}

/** One day of one person, as a coloured mark; its words are in the label. */
export function DayMark({ day }: Readonly<{ day: AttendanceDay }>) {
  const mark = MARK[day.status];
  const tone = dayTone(day);
  const words = `${dayLabel(day.day)}: ${ATTENDANCE_STATUS[day.status].label || "to come"}${day.late ? ", late" : ""}${day.in ? `, ${clock(day.in)} to ${clock(day.out) || "now"}` : ""}`;
  if (!mark || !tone) return <span aria-label={words} className="block h-[2.125rem]" role="img" />;
  const Icon = day.late && mark.tone === "green" ? Clock3 : mark.Icon;
  const quiet = mark.tone === "slate";
  return <span aria-label={words} className={cn("grid h-[2.125rem] place-items-center rounded-[0.625rem]", quiet ? "bg-task-muted text-tint-slate-ink ring-1 ring-inset ring-task-border" : TONE[tone])} role="img" title={words}><Icon size={16} /></span>;
}
export const DAY_LEGEND: readonly Readonly<{ Icon: IconType; label: string; tone: Tone }>[] = [
  { Icon: Check, label: "Present", tone: "green" }, { Icon: MapPin, label: "In now", tone: "green" }, { Icon: Clock3, label: "Late", tone: "amber" }, { Icon: CircleHalf, label: "Half or short day", tone: "amber" }, { Icon: SignOut, label: "No check-out", tone: "amber" },
  { Icon: PlaneTakeoff, label: "Leave", tone: "rose" }, { Icon: X, label: "Absent", tone: "rose" }, { Icon: Minus, label: "Off", tone: "slate" }, { Icon: Question, label: "Not in yet", tone: "slate" },
];
