import { useMemo, useState } from "react";
import { taskListPath } from "@jewelos/core";
import { ChevronLeft, ChevronRight } from "@/components/icons";
import { Chip, Pills } from "@/components/kit";
import { useAuth } from "@/auth/AuthContext";
import { useGoogleCalendarWeek } from "@/features/home/useGoogleCalendarWeek";
import { useHomeCalendar } from "@/features/home/useHomeCalendar";
import { useTenantRealtimeRefresh } from "@/features/realtime/useTenantRealtimeRefresh";
import { cn } from "@/lib/utils";

const ZONE = "Asia/Kolkata";
export const dayKey = (value: string | Date) => new Intl.DateTimeFormat("en-CA", { timeZone: ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(value));
export const shiftDay = (key: string, days: number) => { const date = new Date(`${key}T00:00:00Z`); date.setUTCDate(date.getUTCDate() + days); return date.toISOString().slice(0, 10); };
const mondayOf = (key: string) => shiftDay(key, -((new Date(`${key}T00:00:00Z`).getUTCDay() + 6) % 7));
const long = (key: string, options: Intl.DateTimeFormatOptions) => new Date(`${key}T00:00:00Z`).toLocaleDateString("en-IN", { ...options, timeZone: "UTC" });
export const isDay = (value: string | null): value is string => Boolean(value && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)));

/** Seven days with a dot under each day that has work. */
export function WeekStrip({ marked, monday, onDay, selected, today }: Readonly<{ marked: ReadonlySet<string>; monday: string; onDay: (day: string) => void; selected: string; today: string }>) {
  return <div aria-label="Choose a day" className="ds-card grid grid-cols-7 gap-0.5 p-1.5" role="group">{Array.from({ length: 7 }, (_, index) => {
    const day = shiftDay(monday, index);
    const chosen = day === selected;
    return <button aria-current={day === today ? "date" : undefined} aria-label={`${long(day, { weekday: "long", day: "numeric", month: "long" })}${marked.has(day) ? ", has work" : ""}`} aria-pressed={chosen} className={cn("flex min-h-[3.75rem] flex-col items-center justify-center rounded-2xl", chosen ? "bg-hero text-hero-text dark:bg-gold dark:text-on-gold" : day === today ? "text-task-text ring-1 ring-inset ring-gold" : "text-task-text hover:bg-task-muted")} key={day} onClick={() => onDay(day)} type="button">
      <span className={cn("text-xs", !chosen && "text-task-text-muted")}>{long(day, { weekday: "narrow" })}</span><span className="text-[17px] font-bold leading-6 tabular-nums">{Number(day.slice(8))}</span><span aria-hidden className={cn("size-[5px] rounded-full", marked.has(day) ? chosen ? "bg-hero-gold dark:bg-on-gold" : "bg-gold" : "bg-transparent")} />
    </button>;
  })}</div>;
}

/** On a phone, above the task list: this week, each day opening the calendar. */
export function TaskWeekStrip({ onNavigate, profileId, refreshKey }: Readonly<{ onNavigate: (path: string) => void; profileId: string; refreshKey: number }>) {
  const today = dayKey(new Date());
  const monday = mondayOf(today);
  const items = useHomeCalendar(profileId, monday, shiftDay(monday, 7), refreshKey);
  const marked = useMemo(() => new Set((items ?? []).map((item) => dayKey(item.due))), [items]);
  return <WeekStrip marked={marked} monday={monday} onDay={(day) => onNavigate(`/tasks?view=calendar&day=${day}`)} selected={today} today={today} />;
}

type Entry = Readonly<{ key: string; title: string; detail: string | null; start: number; allDay: boolean; tone: string; open: () => void; late: boolean }>;
const ROW = 56;

/**
 * The person's open dated work, their own and what they gave others (get_home_calendar), with their Google Calendar
 * events when it is connected. Work without a date stays in the task lists.
 */
export function TasksCalendar({ initialDay, onNavigate }: Readonly<{ initialDay: string | null; onNavigate: (path: string) => void }>) {
  const { profile } = useAuth();
  const today = dayKey(new Date());
  const [day, setDay] = useState(() => (isDay(initialDay) ? initialDay : today));
  const [show, setShow] = useState<"all" | "own" | "given">("all");
  const [refreshKey, setRefreshKey] = useState(0);
  useTenantRealtimeRefresh({ tenantId: profile?.tenant_id, topics: ["tasks"], refresh: () => setRefreshKey((value) => value + 1) });
  const monday = mondayOf(day);
  const items = useHomeCalendar(profile?.id, monday, shiftDay(monday, 7), refreshKey);
  const events = useGoogleCalendarWeek(profile?.id, `${monday}T00:00:00+05:30`, `${shiftDay(monday, 7)}T00:00:00+05:30`);
  const minutes = (value: string) => { const [hour, minute] = new Intl.DateTimeFormat("en-GB", { timeZone: ZONE, hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(value)).split(":"); return (Number(hour) % 24) * 60 + Number(minute); };
  const entries = useMemo(() => {
    const byDay = new Map<string, Entry[]>();
    const add = (key: string, entry: Entry) => byDay.set(key, [...(byDay.get(key) ?? []), entry]);
    for (const task of items ?? []) {
      if ((show === "own" && task.delegated) || (show === "given" && !task.delegated)) continue;
      add(dayKey(task.due), { key: task.id, title: task.title, detail: task.delegated ? `Given to ${task.assignees ?? "someone else"}` : null, start: minutes(task.due), allDay: false, late: task.overdue, tone: task.overdue ? "bg-tint-rose text-tint-rose-ink" : task.delegated ? "bg-tint-slate text-tint-slate-ink" : task.priority === "high" ? "bg-tint-amber text-tint-amber-ink" : "bg-tint-gold text-tint-gold-ink", open: () => onNavigate(taskListPath({ taskId: task.id, view: task.delegated ? "delegated" : "mine" })) });
    }
    if (show !== "given") for (const event of events ?? []) add(event.allDay ? event.start.slice(0, 10) : dayKey(event.start), { key: event.id, title: event.title, detail: "Google Calendar", start: event.allDay ? 0 : minutes(event.start), allDay: event.allDay, late: false, tone: "bg-tint-green text-tint-green-ink", open: () => { if (event.link) window.open(event.link, "_blank", "noopener,noreferrer"); } });
    for (const list of byDay.values()) list.sort((a, b) => a.start - b.start);
    return byDay;
  }, [items, events, show, onNavigate]);
  const week = Array.from({ length: 7 }, (_, index) => shiftDay(monday, index));
  const timed = week.flatMap((key) => (entries.get(key) ?? []).filter((entry) => !entry.allDay));
  const first = Math.max(0, Math.min(9, ...timed.map((entry) => Math.floor(entry.start / 60))));
  const last = Math.min(24, Math.max(20, ...timed.map((entry) => Math.floor(entry.start / 60) + 1)));
  const now = minutes(new Date().toISOString());
  const arrow = "grid size-11 place-items-center rounded-full text-task-text hover:bg-task-text/5 md:size-9";
  return <section className="text-task-text">
    <h1 className="sr-only">Calendar</h1>
    <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2">
      <div className="flex items-center gap-0.5"><button aria-label="Week before" className={arrow} onClick={() => setDay(shiftDay(day, -7))} type="button"><ChevronLeft size={18} /></button><h2 className="min-w-[8.5rem] text-center text-lg font-extrabold tracking-[-0.02em]">{long(day, { month: "long", year: "numeric" })}</h2><button aria-label="Week after" className={arrow} onClick={() => setDay(shiftDay(day, 7))} type="button"><ChevronRight size={18} /></button></div>
      {day === today ? null : <button className="min-h-11 rounded-full px-3 text-sm font-semibold text-tint-gold-ink hover:bg-tint-gold md:min-h-9" onClick={() => setDay(today)} type="button">Go to today</button>}
      <Pills className="md:ml-auto" label="Work shown" onChange={setShow} options={[{ value: "all", label: "All" }, { value: "own", label: "Mine" }, { value: "given", label: "Given by me" }]} value={show} />
    </div>
    <div className="lg:hidden"><WeekStrip marked={new Set(entries.keys())} monday={monday} onDay={setDay} selected={day} today={today} /></div>
    <div className="mt-3 lg:ds-card lg:mt-0 lg:p-4">
      <div className="hidden pl-[3.75rem] lg:grid lg:grid-cols-7">{week.map((key) => <p className="pb-2 text-center" key={key}><span className="block text-xs text-task-text-muted">{long(key, { weekday: "short" })}</span><span className={cn("mx-auto grid size-9 place-items-center rounded-full text-[17px] font-bold tabular-nums", key === today && "bg-hero text-hero-text dark:bg-gold dark:text-on-gold")}>{Number(key.slice(8))}</span></p>)}</div>
      {items === null && !entries.size ? <p className="rounded-2xl bg-task-muted px-4 py-3 text-sm text-task-text-muted" role="status">Work for this week is not available right now.</p> : null}
      <div className="relative" style={{ height: (last - first) * ROW + 12 }}>
        {Array.from({ length: last - first + 1 }, (_, index) => first + index).map((hour) => <div className="absolute inset-x-0 flex items-center gap-2" key={hour} style={{ top: (hour - first) * ROW }}><span className="w-[3.25rem] shrink-0 text-xs tabular-nums text-task-text-muted">{((hour + 11) % 12) + 1} {hour % 24 < 12 ? "am" : "pm"}</span><span className="flex-1 border-t border-task-border/70" /></div>)}
        <div className="absolute bottom-0 left-[3.75rem] right-0 top-2 grid lg:grid-cols-7">{week.map((key) => <DayColumn day={key} entries={entries.get(key) ?? []} first={first} hidden={key !== day} key={key} now={key === today && now >= first * 60 && now <= last * 60 ? now : null} />)}</div>
      </div>
    </div>
  </section>;
}

function DayColumn({ day, entries, first, hidden, now }: Readonly<{ day: string; entries: readonly Entry[]; first: number; hidden: boolean; now: number | null }>) {
  // Work due at about the same time shares the row side by side.
  const slots = new Map<number, Entry[]>();
  for (const entry of entries) { const slot = Math.floor(entry.start / 45); slots.set(slot, [...(slots.get(slot) ?? []), entry]); }
  return <ul aria-label={long(day, { weekday: "long", day: "numeric", month: "long" })} className={cn("relative min-w-0 lg:block lg:border-l lg:border-task-border/60", hidden && "hidden")}>
    {[...slots.values()].flatMap((group) => group.slice(0, 3).map((entry, index) => {
      const width = 100 / Math.min(group.length, 3);
      const extra = index === 2 ? group.length - 3 : 0;
      return <li className="absolute px-0.5" key={entry.key} style={{ top: entry.allDay ? 0 : ((entry.start - first * 60) / 60) * ROW, left: `${index * width}%`, width: `${width}%`, height: 44 }}><button className={cn("flex h-full w-full flex-col justify-center overflow-hidden rounded-xl px-2.5 text-left lg:px-1.5", entry.tone)} onClick={entry.open} title={entry.title} type="button"><span className="block w-full truncate text-sm font-bold leading-[1.125rem] lg:text-xs">{entry.title}</span><span className="block w-full truncate text-xs leading-4">{extra ? `and ${extra} more` : entry.late ? "Overdue" : entry.detail ?? (entry.allDay ? "All day" : new Date(Date.UTC(2000, 0, 1, 0, entry.start)).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "UTC" }))}</span></button></li>;
    }))}
    {entries.length ? null : <li className="px-2 pt-3 text-sm text-task-text-muted lg:sr-only"><Chip>Nothing due</Chip></li>}
    {now === null ? null : <li aria-hidden className="pointer-events-none absolute inset-x-0 flex items-center" style={{ top: ((now - first * 60) / 60) * ROW }}><span className="-ml-1 size-2.5 rounded-full bg-task-overdue" /><span className="h-0.5 flex-1 bg-task-overdue" /></li>}
  </ul>;
}
