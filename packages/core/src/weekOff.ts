/**
 * Week off (migration 0674): any number of days. "saturday" is every Saturday, "saturday:1,3" the first and third Saturday of
 * the month. The database decides with week_off_on(); this module mirrors it for previews and puts it into words.
 */
export const WEEK_DAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"] as const;
export type WeekDay = (typeof WEEK_DAYS)[number];
/** Weeks of the month the day is off, 1 to 5; none means every week. */
export type WeekOffDay = Readonly<{ day: WeekDay; weeks: readonly number[] }>;

const ORDINALS = ["", "1st", "2nd", "3rd", "4th", "5th"];
export const weekOrdinal = (week: number): string => ORDINALS[week] ?? String(week);
const dayName = (day: string) => day.charAt(0).toUpperCase() + day.slice(1);

export function parseWeekOff(values: readonly string[]): WeekOffDay[] {
  const found = values.flatMap((value): WeekOffDay[] => {
    const [name = "", weeks = ""] = value.trim().toLowerCase().split(":");
    const day = WEEK_DAYS.find((item) => item === name);
    return day ? [{ day, weeks: [...new Set(weeks.split(",").map(Number).filter((week) => week >= 1 && week <= 5))].sort() }] : [];
  });
  return WEEK_DAYS.flatMap((day) => found.find((item) => item.day === day) ?? []);
}
/** All five weeks ticked is every week. */
export const writeWeekOff = (days: readonly WeekOffDay[]): string[] => days.map(({ day, weeks }) => weeks.length && weeks.length < 5 ? `${day}:${[...weeks].sort().join(",")}` : day);

/** "Sunday, 1st and 3rd Saturday"; empty without a week off. */
export function weekOffText(values: readonly string[]): string {
  return parseWeekOff(values).map(({ day, weeks }) => {
    const names = weeks.map(weekOrdinal);
    return names.length ? `${names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0]} ${dayName(day)}` : dayName(day);
  }).join(", ");
}

/** Is this calendar day (YYYY-MM-DD) one of them? */
export function isWeekOff(values: readonly string[], isoDay: string): boolean {
  const date = new Date(`${isoDay.slice(0, 10)}T12:00:00Z`);
  const name = WEEK_DAYS[(date.getUTCDay() + 6) % 7];
  const week = Math.ceil(date.getUTCDate() / 7);
  return parseWeekOff(values).some((item) => item.day === name && (!item.weeks.length || item.weeks.includes(week)));
}
