import type { AttendanceShift, ShiftKind } from "@jewelos/core/attendance";

/** Length of a shift in minutes from two "HH:MM" clock times; a shift that ends after midnight is counted through it. */
export function shiftMinutes(start: string | null | undefined, end: string | null | undefined): number {
  const read = (value: string | null | undefined) => { const match = /^(\d{1,2}):(\d{2})/.exec(value ?? ""); return match ? Number(match[1]) * 60 + Number(match[2]) : null; };
  const [from, to] = [read(start), read(end)];
  if (from === null || to === null) return 0;
  return to > from ? to - from : to + 1440 - from;
}

/** "14:00" as "2:00 pm". */
export function clockTime(value: string | null | undefined): string {
  const match = /^(\d{1,2}):(\d{2})/.exec(value ?? "");
  if (!match) return value ?? "";
  const hour = Number(match[1]);
  return `${((hour + 11) % 12) + 1}:${match[2]} ${hour < 12 ? "am" : "pm"}`;
}
export const hoursText = (minutes: number): string => `${Math.round((minutes / 60) * 100) / 100} ${minutes === 60 ? "hour" : "hours"}`;
export const SHIFT_KIND: Readonly<Record<ShiftKind, string>> = { fixed: "Fixed times", days: "By day", hours: "By hours" };
export const shiftText = (shift: AttendanceShift): string => shift.kind === "fixed" ? `${clockTime(shift.shift_start)} to ${clockTime(shift.shift_end)}` : `${SHIFT_KIND[shift.kind]}, ${hoursText(shift.full_day_minutes)} a day`;
