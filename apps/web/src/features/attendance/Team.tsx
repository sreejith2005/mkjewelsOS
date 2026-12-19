import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Search } from "lucide-react";
import { ATTENDANCE_PLACE, ATTENDANCE_STATUS, formatWorked, monthRange, shiftDays, shiftMonths, weekRange, type AttendanceRegister } from "@jewelos/core/attendance";
import { loadAttendanceRegister } from "@jewelos/data/attendance/api";
import { Button } from "@/components/ui";
import { SectionCard } from "@/components/ds";
import { Drawer, EmptyState, ErrorPanel, SkeletonRows } from "@/features/customers/crmUi";
import { cn } from "@/lib/utils";
import { MyDays } from "./MyDays";
import { clock, dayLabel, indiaToday, monthLabel, Segmented, Stat, StatusPill, statusTone, useAttendanceLoad } from "./parts";

type Span = "day" | "week" | "month";
type Person = AttendanceRegister["people"][number];

/** Team attendance: one day (who is in, when, where), a week, or the month register. */
export function Team() {
  const today = indiaToday();
  const [span, setSpan] = useState<Span>("day");
  const [anchor, setAnchor] = useState(today);
  const [store, setStore] = useState("");
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<Person | null>(null);
  const range = span === "day" ? { from: anchor, to: anchor } : span === "week" ? weekRange(anchor) : monthRange(anchor);
  const state = useAttendanceLoad(() => loadAttendanceRegister(range.from, range.to, null), `${range.from}:${range.to}`);
  const stores = useMemo(() => [...new Set((state.data?.people ?? []).map((person) => person.branch).filter((name): name is string => Boolean(name)))].sort(), [state.data]);
  const people = (state.data?.people ?? []).filter((person) => (!store || person.branch === store) && (!query.trim() || `${person.name} ${person.code ?? ""}`.toLowerCase().includes(query.trim().toLowerCase())));
  const move = (step: number) => setAnchor(span === "month" ? shiftMonths(anchor, step) : shiftDays(anchor, span === "week" ? step * 7 : step));
  const label = span === "day" ? dayLabel(anchor, "long") : span === "week" ? `${dayLabel(range.from)} – ${dayLabel(range.to)}` : monthLabel(anchor);
  const sum = (key: keyof Person["totals"]) => people.reduce((total, person) => total + person.totals[key], 0);

  return (
    <SectionCard title="Team attendance">
      <div className="mb-3 flex flex-col gap-2 lg:flex-row lg:items-center">
        <Segmented label="Period" onChange={(next) => { setSpan(next); }} options={[{ id: "day", label: "Day" }, { id: "week", label: "Week" }, { id: "month", label: "Month" }]} value={span} />
        <div className="flex items-center gap-1">
          <Button aria-label="Earlier" className="min-h-9 px-2" onClick={() => move(-1)} variant="ghost"><ChevronLeft className="size-4" /></Button>
          <span className="min-w-44 text-center text-sm font-semibold text-task-text">{label}</span>
          <Button aria-label="Later" className="min-h-9 px-2" disabled={range.to >= today} onClick={() => move(1)} variant="ghost"><ChevronRight className="size-4" /></Button>
          {anchor !== today ? <Button className="min-h-9 px-2 text-xs" onClick={() => setAnchor(today)} variant="ghost">Today</Button> : null}
        </div>
        <div className="flex flex-1 flex-wrap gap-2 lg:justify-end">
          <select aria-label="Store" className="field w-auto min-w-36" onChange={(event) => setStore(event.target.value)} value={store}>
            <option value="">All stores</option>{stores.map((name) => <option key={name}>{name}</option>)}
          </select>
          <label className="relative"><Search aria-hidden className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-task-text-muted" /><input aria-label="Find a person" className="field w-48 pl-9" onChange={(event) => setQuery(event.target.value)} placeholder="Find a person" value={query} /></label>
        </div>
      </div>
      {state.error ? <ErrorPanel message={state.error} onRetry={() => void state.reload()} /> : !state.data || state.loading && !people.length ? <SkeletonRows rows={6} /> : !people.length ? <EmptyState title="Nobody to show" /> : (
        <>
          <div className="mb-3 grid grid-cols-3 gap-2 sm:grid-cols-6">
            <Stat label={span === "day" ? "Present" : "Present days"} tone="good" value={sum("present")} />
            <Stat label="Half / short" tone="warn" value={sum("half_day") + sum("short") + sum("missing_out")} />
            <Stat label="Absent" tone="bad" value={sum("absent")} />
            <Stat label="Leave" tone="info" value={sum("leave") + sum("half_leave")} />
            <Stat label="Late" value={sum("late")} />
            <Stat label="Away / visits" value={sum("outside")} />
          </div>
          {span === "day" ? <DayTable onOpen={setOpen} people={people} /> : <RegisterTable onOpen={setOpen} people={people} />}
        </>
      )}
      {open ? <Drawer onClose={() => setOpen(null)} title={open.name} width="lg"><MyDays title={open.branch ?? "Days"} userId={open.id} /></Drawer> : null}
    </SectionCard>
  );
}

function DayTable({ people, onOpen }: Readonly<{ people: readonly Person[]; onOpen: (person: Person) => void }>) {
  return (
    <div className="-mx-4 overflow-x-auto sm:-mx-5">
      <table className="w-full min-w-[40rem] text-sm">
        <thead><tr className="border-b border-task-border text-left text-xs uppercase tracking-wide text-task-text-muted">
          {["Person", "Store", "Status", "In", "Out", "Worked", "Where"].map((head) => <th className="px-4 py-2 font-semibold sm:px-5" key={head} scope="col">{head}</th>)}
        </tr></thead>
        <tbody>
          {people.map((person) => {
            const day = person.days[0];
            return (
              <tr className="cursor-pointer border-b border-task-border/60 hover:bg-gold/5" key={person.id} onClick={() => onOpen(person)}>
                <td className="px-4 py-2 font-medium text-task-text sm:px-5">{person.name}</td>
                <td className="px-4 py-2 text-task-text-muted sm:px-5">{person.branch}</td>
                <td className="px-4 py-2 sm:px-5">{day ? <StatusPill late={day.late} status={day.status} /> : null}</td>
                <td className="px-4 py-2 tabular-nums text-task-text sm:px-5">{clock(day?.in)}</td>
                <td className="px-4 py-2 tabular-nums text-task-text sm:px-5">{clock(day?.out)}</td>
                <td className="px-4 py-2 tabular-nums text-task-text-muted sm:px-5">{formatWorked(day?.minutes)}</td>
                <td className="px-4 py-2 text-task-text-muted sm:px-5">{day?.place ? ATTENDANCE_PLACE[day.place] : ""}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function RegisterTable({ people, onOpen }: Readonly<{ people: readonly Person[]; onOpen: (person: Person) => void }>) {
  const days = people[0]?.days ?? [];
  return (
    <div className="-mx-4 overflow-x-auto sm:-mx-5">
      <table className="w-full border-separate border-spacing-0 text-xs">
        <thead><tr className="text-task-text-muted">
          <th className="sticky left-0 z-10 bg-task-bg px-3 py-2 text-left font-semibold" scope="col">Person</th>
          {days.map((day) => <th className="px-0.5 py-2 text-center font-semibold" key={day.day} scope="col">{Number(day.day.slice(8))}</th>)}
          {["P", "H", "A", "L", "W", "Late", "Hours"].map((head) => <th className="px-2 py-2 text-right font-semibold" key={head} scope="col">{head}</th>)}
        </tr></thead>
        <tbody>
          {people.map((person) => (
            <tr className="cursor-pointer hover:bg-gold/5" key={person.id} onClick={() => onOpen(person)}>
              <td className="sticky left-0 z-10 whitespace-nowrap border-t border-task-border bg-task-bg px-3 py-1.5 text-sm font-medium text-task-text">{person.name}</td>
              {person.days.map((day) => (
                <td className="border-t border-task-border px-0.5 py-1" key={day.day} title={`${dayLabel(day.day)}: ${ATTENDANCE_STATUS[day.status].label}${day.in ? ` ${clock(day.in)} – ${clock(day.out)}` : ""}`}>
                  <span className={cn("mx-auto flex size-6 items-center justify-center rounded border text-[10px] font-bold", day.status === "upcoming" ? "border-transparent" : statusTone(day.status), day.late && "underline")}>{ATTENDANCE_STATUS[day.status].code}</span>
                </td>
              ))}
              {[person.totals.present, person.totals.half_day + person.totals.short + person.totals.missing_out, person.totals.absent, person.totals.leave + person.totals.half_leave, person.totals.week_off + person.totals.holiday, person.totals.late, (person.totals.minutes / 60).toFixed(1)].map((value, index) => (
                <td className="border-t border-task-border px-2 py-1.5 text-right tabular-nums text-task-text" key={index}>{value}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="px-4 pt-2 text-xs text-task-text-muted sm:px-5">P present · H half day · S short · M no check-out · A absent · L leave · HL half-day leave · W week off · HO holiday · underlined: late</p>
    </div>
  );
}
