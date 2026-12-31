import { useEffect, useRef, useState } from "react";
import { ATTENDANCE_PLACE, ATTENDANCE_STATUS, formatWorked, isInNow, type AttendanceDay, type AttendanceRegister, type TeamDayGroup } from "@jewelos/core/attendance";
import { Search } from "@/components/icons";
import { Pills, TONE } from "@/components/kit";
import { Drawer, EmptyState } from "@/features/customers/crmUi";
import { PersonAvatar } from "@/features/profile/PersonAvatar";
import { cn } from "@/lib/utils";
import { dayTone } from "./day";
import { clock, dayLabel, StatusPill } from "./parts";

type Person = AttendanceRegister["people"][number];
type Row = Readonly<{ person: Person; days: readonly AttendanceDay[] }>;
const times = (day: AttendanceDay) => day.in ? `${clock(day.in)} – ${isInNow(day) ? "now" : clock(day.out) || "no check-out"}` : "";

/** The people behind a figure of Team > Register, store by store; the other figures are one press away. */
export function TeamDetails({ groups, start, people, period, single, onOpen, onClose }: Readonly<{
  groups: readonly TeamDayGroup[]; start: string; people: readonly Person[]; period: string;
  /** One day: its times and status. Otherwise every day of the period that counts. */ single: boolean;
  onOpen: (person: Person, day?: string) => void; onClose: () => void;
}>) {
  const [chosen, setChosen] = useState(start);
  const [query, setQuery] = useState("");
  // On a phone the choices are wider than the screen: the pressed one is brought into sight.
  const choices = useRef<HTMLDivElement>(null);
  useEffect(() => { choices.current?.querySelector('[aria-pressed="true"]')?.scrollIntoView?.({ block: "nearest", inline: "center" }); }, [chosen]);
  const group = groups.find((item) => item.id === chosen) ?? groups[0];
  if (!group) return null;
  const count = (item: TeamDayGroup) => people.reduce((total, person) => total + person.days.filter(item.has).length, 0);
  const options = groups.map((item) => ({ value: item.id, label: item.label, count: count(item) })).filter((item) => item.count || item.value === group.id || item.value === start);
  const words = query.trim().toLowerCase();
  const rows: readonly Row[] = people
    .filter((person) => !words || [person.name, person.code, person.department, person.branch].some((text) => text?.toLowerCase().includes(words)))
    .map((person) => ({ person, days: person.days.filter(group.has) })).filter((row) => row.days.length)
    // Most days first; on one day the latest first under Late, otherwise by check-in time, then by name as they came.
    .sort((left, right) => right.days.length - left.days.length || (single ? (left.days[0]?.in ?? "").localeCompare(right.days[0]?.in ?? "") * (group.id === "late" ? -1 : 1) : 0));
  const stores = [...new Set(rows.map((row) => row.person.branch ?? "No store"))].sort();

  return <Drawer description={period} onClose={onClose} title={group.label} width="lg">
    <div ref={choices}><Pills label="Show" onChange={setChosen} options={options} value={group.id} /></div>
    <label className="relative mt-3 block"><Search aria-hidden className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-task-text-muted" /><input aria-label="Find in this list" className="field w-full pl-9" onChange={(event) => setQuery(event.target.value)} placeholder="Name, department or store" type="search" value={query} /></label>
    {!rows.length ? <EmptyState title={words ? "Nobody matches" : "Nobody here"} /> : stores.map((store) => {
      const inStore = rows.filter((row) => (row.person.branch ?? "No store") === store);
      return <section aria-label={store} className="mt-4" key={store}>
        <h3 className="flex justify-between gap-2 border-b border-task-border pb-1.5 text-[13px] font-bold text-task-text-muted"><span className="min-w-0 break-words">{store}</span><span className="shrink-0 tabular-nums">{inStore.length} {inStore.length === 1 ? "person" : "people"}</span></h3>
        <ul className="divide-y divide-task-border/70">{inStore.map((row) => <li key={row.person.id}>{single ? <OneDay onOpen={onOpen} row={row} /> : <ManyDays onOpen={onOpen} row={row} />}</li>)}</ul>
      </section>;
    })}
  </Drawer>;
}

type RowProps = Readonly<{ row: Row; onOpen: (person: Person, day?: string) => void }>;
const ROW = "-mx-2 flex min-h-[3.75rem] w-[calc(100%+1rem)] items-center gap-3 rounded-xl px-2 py-2 text-left hover:bg-task-muted";

function OneDay({ row: { person, days }, onOpen }: RowProps) {
  const day = days[0];
  if (!day) return null;
  const about = [person.department, day.place && day.place !== "office" ? ATTENDANCE_PLACE[day.place] : null].filter(Boolean).join(" · ");
  return <button className={ROW} onClick={() => onOpen(person, day.day)} type="button">
    <PersonAvatar id={person.id} name={person.name} size={40} />
    <span className="min-w-0 flex-1"><span className="block break-words text-[15px] font-bold text-task-text">{person.name}</span>{about ? <span className="block break-words text-[13px] text-task-text-muted">{about}</span> : null}</span>
    <span className="flex shrink-0 flex-col items-end gap-0.5"><StatusPill late={day.late} status={day.status} />{day.in ? <span className="text-[13px] tabular-nums text-task-text-muted">{times(day)}{day.minutes && !isInNow(day) ? ` · ${formatWorked(day.minutes)}` : ""}</span> : null}</span>
  </button>;
}

function ManyDays({ row: { person, days }, onOpen }: RowProps) {
  return <div className="py-1.5">
    <button className={ROW} onClick={() => onOpen(person)} type="button">
      <PersonAvatar id={person.id} name={person.name} size={40} />
      <span className="min-w-0 flex-1"><span className="block break-words text-[15px] font-bold text-task-text">{person.name}</span>{person.department ? <span className="block break-words text-[13px] text-task-text-muted">{person.department}</span> : null}</span>
      <b className="shrink-0 text-sm tabular-nums text-task-text">{days.length} {days.length === 1 ? "day" : "days"}</b>
    </button>
    <ul className="flex flex-wrap gap-1.5 pb-1.5">{days.map((day) => { const tone = dayTone(day); return <li key={day.day}><button aria-label={`${person.name}, ${dayLabel(day.day)}: ${ATTENDANCE_STATUS[day.status].label}${day.in ? `, ${times(day)}` : ""}`} className={cn("min-h-11 rounded-xl px-2.5 py-1 text-left text-[13px] leading-[1.125rem] hover:brightness-95 md:min-h-9", tone ? TONE[tone] : "bg-task-muted text-task-text")} onClick={() => onOpen(person, day.day)} type="button"><b className="block font-semibold">{dayLabel(day.day)}</b>{day.in ? <span className="block text-xs tabular-nums">{times(day)}</span> : null}</button></li>; })}</ul>
  </div>;
}
