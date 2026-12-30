import { parseWeekOff, weekOffText, weekOrdinal, WEEK_DAYS, writeWeekOff, type WeekOffDay } from "@jewelos/core";
import { cn } from "@/lib/utils";

const chip = (on: boolean) => cn("min-h-11 rounded-full border px-3 text-sm font-semibold", on ? "border-gold bg-tint-gold text-tint-gold-ink" : "border-task-border text-task-text-muted hover:text-task-text");

/** The days a person is off: any number of days, each every week or only in chosen weeks of the month (0674). */
export function WeekOffPicker({ value, onChange }: Readonly<{ value: readonly string[]; onChange: (value: string[]) => void }>) {
  const days = parseWeekOff(value);
  const put = (next: readonly WeekOffDay[]) => onChange(writeWeekOff(parseWeekOff(writeWeekOff(next))));
  return <fieldset className="min-w-0 space-y-2 rounded-xl border border-task-border p-3 sm:col-span-2 lg:col-span-3">
    <legend className="label px-1">Week off</legend>
    <div className="flex flex-wrap gap-1.5">{WEEK_DAYS.map((day) => {
      const on = days.some((item) => item.day === day);
      return <button aria-pressed={on} className={cn(chip(on), "capitalize")} key={day} onClick={() => put(on ? days.filter((item) => item.day !== day) : [...days, { day, weeks: [] }])} type="button">{day}</button>;
    })}</div>
    {days.map(({ day, weeks }) => {
      const set = (next: readonly number[]) => put(days.map((item) => item.day === day ? { day, weeks: next } : item));
      return <div aria-label={`Which weeks: ${day}`} className="flex flex-wrap items-center gap-1.5" key={day} role="group">
        <span className="w-24 text-sm font-semibold capitalize text-task-text">{day}</span>
        <button aria-pressed={!weeks.length} className={chip(!weeks.length)} onClick={() => set([])} type="button">Every week</button>
        {[1, 2, 3, 4, 5].map((week) => { const on = weeks.includes(week); return <button aria-label={`${weekOrdinal(week)} ${day}`} aria-pressed={on} className={chip(on)} key={week} onClick={() => set(on ? weeks.filter((item) => item !== week) : [...weeks, week])} type="button">{weekOrdinal(week)}</button>; })}
      </div>;
    })}
    <p className="text-xs text-task-text-muted" role="status">{days.length ? `Off: ${weekOffText(value)}` : "No week off"}</p>
  </fieldset>;
}
