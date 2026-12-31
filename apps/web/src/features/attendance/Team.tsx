import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Clock3, CloseCircle, Hourglass, MapPin, PlaneTakeoff, Search, type IconType } from "@/components/icons";
import { Card, Chip, Gauge, Progress, StatCard, TONE, type Tone } from "@/components/kit";
import { useIsMobile } from "@/lib/useMediaQuery";
import { ATTENDANCE_PLACE, ATTENDANCE_STATUS, formatWorked, isExpectedToday, isInNow, monthRange, shiftDays, shiftMonths, TEAM_PERIOD_GROUPS, TEAM_TODAY_GROUPS, type AttendanceDay, type AttendanceHome, type AttendanceRegister, type AttendanceRequest } from "@jewelos/core/attendance";
import { loadAttendanceFaceState, loadAttendanceRegister, loadAttendanceRequests } from "@jewelos/data/attendance/api";
import { Button } from "@/components/ui";
import { Drawer, EmptyState, ErrorPanel, SkeletonRows } from "@/features/customers/crmUi";
import { PersonAvatar } from "@/features/profile/PersonAvatar";
import { cn } from "@/lib/utils";
import { DAY_LEGEND, DayMark } from "./day";
import { MyDays } from "./MyDays";
import { FacesToApprove, PersonFace } from "./Faces";
import { DecideDialog } from "./Requests";
import { TeamDetails } from "./TeamDetails";
import { clock, dayLabel, indiaToday, monthLabel, Segmented, Stat, StatusPill, statusTone, useAttendanceLoad } from "./parts";

type Span = "day" | "week" | "month";
type Person = AttendanceRegister["people"][number];

/** Team attendance: one day (who is in, when, where), a week, or the month register, with what waits for a decision. */
export function Team({ home, onChanged }: Readonly<{ home: AttendanceHome; onChanged: () => void }>) {
  const today = indiaToday();
  const phone = useIsMobile();
  const [chosenSpan, setSpan] = useState<Span | null>(null);
  const coordinator = home.can.coordinates === true;
  const span = chosenSpan ?? (phone || coordinator ? "day" : "week");
  const [onlyMine, setOnlyMine] = useState(true);
  const [anchor, setAnchor] = useState(today);
  const [store, setStore] = useState("");
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<Readonly<{ person: Person; day: string }> | null>(null);
  // The figure that was pressed: its people, for today or for the period shown.
  const [details, setDetails] = useState<Readonly<{ of: "today"; group: keyof typeof TEAM_TODAY_GROUPS } | { of: "period"; group: keyof typeof TEAM_PERIOD_GROUPS }> | null>(null);
  const range = span === "day" ? { from: anchor, to: anchor } : span === "week" ? { from: shiftDays(anchor, -6), to: anchor } : monthRange(anchor);
  const state = useAttendanceLoad(() => loadAttendanceRegister(range.from, range.to, null), `${range.from}:${range.to}`);
  // A Process Coordinator starts with the departments they have, and can look at everyone (0664).
  const canChoose = coordinator && (state.data?.people ?? []).some((person) => person.mine);
  const team = useMemo(() => (state.data?.people ?? []).filter((person) => !canChoose || !onlyMine || person.mine), [state.data, canChoose, onlyMine]);
  const stores = useMemo(() => [...new Set(team.map((person) => person.branch).filter((name): name is string => Boolean(name)))].sort(), [team]);
  const inStore = team.filter((person) => !store || person.branch === store);
  const people = inStore.filter((person) => !query.trim() || `${person.name} ${person.code ?? ""}`.toLowerCase().includes(query.trim().toLowerCase()));
  const face = useAttendanceLoad(() => loadAttendanceFaceState(), "face");
  const faces = Boolean(face.data?.reviewer && face.data.mode !== "off");
  const move = (step: number) => setAnchor(span === "month" ? shiftMonths(anchor, step) : shiftDays(anchor, span === "week" ? step * 7 : step));
  const label = span === "day" ? dayLabel(anchor, "long") : span === "week" ? `${dayLabel(range.from)} – ${dayLabel(range.to)}` : monthLabel(anchor);
  const sum = (key: keyof Person["totals"]) => people.reduce((total, person) => total + person.totals[key], 0);
  // The figures for today, when today is in the period shown.
  const live = range.from <= today && today <= range.to;
  const now = live ? inStore.map((person) => person.days.find((day) => day.day === today)).filter((day): day is AttendanceDay => Boolean(day)) : [];
  const expected = now.filter(isExpectedToday).length;
  const stillToCome = now.filter(TEAM_TODAY_GROUPS.not_in.has).length;
  const card = (icon: IconType, tone: Tone, group: keyof typeof TEAM_TODAY_GROUPS, sub: string, stroke: string) => {
    const value = now.filter(TEAM_TODAY_GROUPS[group].has).length;
    return <StatCard aside={<Gauge className={stroke} value={expected ? value / expected : 0} width={84} />} icon={icon} label={<span className="inline-flex items-center gap-1">{TEAM_TODAY_GROUPS[group].label}<ChevronRight aria-hidden size={14} /></span>} onClick={() => setDetails({ of: "today", group })} sub={sub} tone={tone} value={value} />;
  };
  // A person opens on the day being looked at, never on one to come.
  const openPerson = (person: Person, day?: string) => setOpen({ person, day: day ?? (range.to > today ? today : range.to) });
  const stat = (group: keyof typeof TEAM_PERIOD_GROUPS, value: number, tone?: "good" | "warn" | "bad" | "info") => <Stat label={group === "present" && span !== "day" ? "Present days" : TEAM_PERIOD_GROUPS[group].label} onClick={() => setDetails({ of: "period", group })} {...(tone ? { tone } : {})} value={value} />;

  return (
    <div className="space-y-4">
      {canChoose ? <Segmented label="Whose attendance" onChange={(next) => { setOnlyMine(next === "mine"); setStore(""); }} options={[{ id: "mine", label: "My departments" }, { id: "all", label: "Everyone" }]} value={onlyMine ? "mine" : "all"} /> : null}
      {live && state.data ? <div className="grid grid-cols-2 gap-3 max-sm:[&_svg[width='84']]:hidden xl:grid-cols-4 xl:gap-4">
        {card(MapPin, "green", "in_now", `of ${expected} expected`, "stroke-hero-green")}
        {card(Clock3, "amber", "late", "after the grace time", "stroke-task-warning")}
        {card(PlaneTakeoff, "gold", "leave", "today", "stroke-gold")}
        {/* From "Mark absent after" (Setup > Rules) whoever has not checked in is absent; a later shift can still be to come. */}
        {now.some(TEAM_TODAY_GROUPS.absent.has) ? card(CloseCircle, "rose", "absent", stillToCome ? `${stillToCome} more not in yet` : "no check-in today", "stroke-task-overdue") : card(Hourglass, "slate", "not_in", "no check-in today", "stroke-task-text-muted")}
      </div> : null}
      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_21rem]">
        <Card>
          <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2">
            <Segmented label="Period" onChange={setSpan} options={[{ id: "day", label: "Day" }, { id: "week", label: "Week" }, { id: "month", label: "Month" }]} value={span} />
            <div className="flex items-center">
              <Button aria-label="Earlier" className="px-2.5" onClick={() => move(-1)} variant="ghost"><ChevronLeft size={18} /></Button>
              <span className="min-w-36 text-center text-sm font-bold text-task-text">{label}</span>
              <Button aria-label="Later" className="px-2.5" disabled={range.to >= today} onClick={() => move(1)} variant="ghost"><ChevronRight size={18} /></Button>
              {anchor !== today ? <Button className="px-3" onClick={() => setAnchor(today)} variant="ghost">Today</Button> : null}
            </div>
            <div className="flex w-full flex-wrap gap-2 sm:ml-auto sm:w-auto">
              <select aria-label="Store" className="field w-auto min-w-32 flex-1" onChange={(event) => setStore(event.target.value)} value={store}>
                <option value="">All stores</option>{stores.map((name) => <option key={name}>{name}</option>)}
              </select>
              <label className="relative flex-1"><Search aria-hidden className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-task-text-muted" /><input aria-label="Find a person" className="field w-full min-w-36 pl-9 sm:w-44" onChange={(event) => setQuery(event.target.value)} placeholder="Find a person" value={query} /></label>
            </div>
          </div>
          {state.error ? <ErrorPanel message={state.error} onRetry={() => void state.reload()} /> : !state.data || (state.loading && !people.length) ? <SkeletonRows rows={6} /> : !people.length ? <EmptyState title="Nobody to show" /> : (
            <>
              {live && span === "day" ? null : <div className="mb-4 grid grid-cols-3 gap-2 sm:grid-cols-6">
                {stat("present", sum("present"), "good")}
                {stat("half", sum("half_day") + sum("short") + sum("missing_out"), "warn")}
                {stat("absent", sum("absent"), "bad")}
                {stat("leave", sum("leave") + sum("half_leave"), "info")}
                {stat("late", sum("late"))}
                {stat("away", sum("outside"))}
              </div>}
              {span === "day" ? <DayList onOpen={openPerson} people={people} /> : span === "week" ? <WeekTable onOpen={openPerson} people={people} today={today} /> : <RegisterTable onOpen={openPerson} people={people} />}
            </>
          )}
        </Card>
        <aside className="grid gap-4 md:grid-cols-2 xl:grid-cols-1">
          {home.can.review ? <ToApprove onChanged={() => { onChanged(); void state.reload(); }} pending={home.pending_review} /> : null}
          {faces && face.data?.to_review ? <FacesToApprove onChanged={() => void face.reload()} /> : null}
          {live && !store && stores.length > 1 ? <Card title="Stores now"><ul className="space-y-3">{stores.map((name) => {
            const days = team.filter((person) => person.branch === name).map((person) => person.days.find((day) => day.day === today)).filter((day): day is AttendanceDay => Boolean(day));
            const count = days.filter(isInNow).length;
            const due = days.filter(isExpectedToday).length;
            return <li key={name}><button className="w-full rounded-lg text-left" onClick={() => setStore(name)} type="button"><span className="flex justify-between gap-2 text-sm text-task-text"><span className="min-w-0 break-words font-semibold">{name}</span><b className="shrink-0 tabular-nums">{count} of {due}</b></span><Progress className="mt-1.5" done={count} height={9} tone="bg-hero-green" total={due} /></button></li>;
          })}</ul></Card> : null}
        </aside>
      </div>
      {details && state.data ? details.of === "today"
        ? <TeamDetails groups={Object.values(TEAM_TODAY_GROUPS)} onClose={() => setDetails(null)} onOpen={openPerson} people={inStore.map((person) => ({ ...person, days: person.days.filter((day) => day.day === today) }))} period={[dayLabel(today, "long"), store].filter(Boolean).join(" · ")} single start={details.group} />
        : <TeamDetails groups={Object.values(TEAM_PERIOD_GROUPS)} onClose={() => setDetails(null)} onOpen={openPerson} people={people} period={[label, store].filter(Boolean).join(" · ")} single={span === "day"} start={details.group} />
      : null}
      {open ? <Drawer onClose={() => setOpen(null)} title={open.person.name} width="lg"><MyDays startDay={open.day} title={open.person.branch ?? "Days"} userId={open.person.id} />{faces && open.person.id !== home.me.id ? <PersonFace name={open.person.name} userId={open.person.id} /> : null}</Drawer> : null}
    </div>
  );
}

/** The newest requests waiting for this person, with the same decision dialog as Requests. */
function ToApprove({ onChanged, pending }: Readonly<{ onChanged: () => void; pending: number }>) {
  const [deciding, setDeciding] = useState<Readonly<{ request: AttendanceRequest; approve: boolean }> | null>(null);
  const state = useAttendanceLoad(() => loadAttendanceRequests("review", "pending"), `review:${pending}`);
  const waiting = state.data ?? [];
  return <Card action={waiting.length ? <Chip tone="amber">{waiting.length} waiting</Chip> : null} title="To approve">
    {state.error ? <ErrorPanel message={state.error} onRetry={() => void state.reload()} /> : !state.data ? <SkeletonRows rows={2} /> : !waiting.length ? <p className="text-sm text-task-text-muted">Nothing is waiting for you.</p> : <ul className="divide-y divide-task-border/70">{waiting.slice(0, 4).map((request) => <li className="py-3 first:pt-0 last:pb-0" key={request.id}>
      <div className="flex items-center gap-3"><PersonAvatar id={request.user_id} name={request.name} size={38} viewable /><div className="min-w-0"><p className="break-words text-[15px] font-bold text-task-text">{request.name}</p><p className="break-words text-[13px] text-task-text-muted">{request.kind === "on_duty" ? "Tour / on duty" : request.reason}, {dayLabel(request.day)}</p></div></div>
      <div className="mt-2.5 flex gap-2"><Button aria-label={`Approve ${request.name}`} className="flex-1 rounded-xl" onClick={() => setDeciding({ request, approve: true })}>Approve</Button><Button aria-label={`Reject ${request.name}`} className="flex-1 rounded-xl border-transparent bg-tint-slate" onClick={() => setDeciding({ request, approve: false })} variant="secondary">Reject</Button></div>
    </li>)}</ul>}
    {waiting.length > 4 ? <p className="mt-2 text-[13px] text-task-text-muted">{waiting.length - 4} more in Requests</p> : null}
    {deciding ? <DecideDialog approve={deciding.approve} onClose={() => setDeciding(null)} onDone={() => { setDeciding(null); void state.reload(); onChanged(); }} request={deciding.request} /> : null}
  </Card>;
}

function DayList({ people, onOpen }: Readonly<{ people: readonly Person[]; onOpen: (person: Person) => void }>) {
  return <ul className="divide-y divide-task-border/70">{people.map((person) => {
    const day = person.days[0];
    const where = [person.branch, day?.place && day.place !== "office" ? ATTENDANCE_PLACE[day.place] : null].filter(Boolean).join(", ");
    return <li key={person.id}><button className="-mx-2 flex min-h-[3.75rem] w-[calc(100%+1rem)] items-center gap-3 rounded-xl px-2 py-2 text-left hover:bg-task-muted" onClick={() => onOpen(person)} type="button">
      <PersonAvatar id={person.id} name={person.name} size={40} />
      <span className="min-w-0 flex-1"><span className="block break-words text-[15px] font-bold text-task-text">{person.name}</span><span className="block truncate text-[13px] text-task-text-muted">{where}</span></span>
      <span className="hidden w-44 shrink-0 text-sm tabular-nums text-task-text sm:block">{day?.in ? `${clock(day.in)} – ${day.open || !day.out ? "now" : clock(day.out)}` : ""}</span>
      <span className="hidden w-16 shrink-0 text-right text-sm tabular-nums text-task-text-muted sm:block">{formatWorked(day?.minutes)}</span>
      <span className="flex shrink-0 flex-col items-end gap-0.5">{day ? <StatusPill late={day.late} status={day.status} /> : null}{day?.in ? <span className="text-xs tabular-nums text-task-text-muted sm:hidden">{clock(day.in)}{day.out ? ` – ${clock(day.out)}` : ""}</span> : null}</span>
    </button></li>;
  })}</ul>;
}

function WeekTable({ people, onOpen, today }: Readonly<{ people: readonly Person[]; onOpen: (person: Person) => void; today: string }>) {
  const days = people[0]?.days ?? [];
  return <div className="-mx-4 overflow-x-auto px-4 sm:-mx-5 sm:px-5">
    <table className="w-full min-w-[40rem] border-separate border-spacing-x-1 border-spacing-y-1.5">
      <thead><tr className="text-xs text-task-text-muted"><th className="sticky left-0 z-10 w-48 bg-task-bg text-left font-semibold" scope="col">Person</th>{days.map((day) => <th className={cn("text-center font-semibold", day.day === today && "text-task-text")} key={day.day} scope="col">{dayLabel(day.day).split(",").join("").split(" ").slice(0, 2).join(" ")}</th>)}<th className="w-20 text-right font-semibold" scope="col">Hours</th></tr></thead>
      <tbody>{people.map((person) => <tr key={person.id}>
        <th className="sticky left-0 z-10 bg-task-bg pr-2 text-left font-normal" scope="row"><button className="flex w-full items-center gap-2.5 rounded-lg text-left" onClick={() => onOpen(person)} type="button"><PersonAvatar id={person.id} name={person.name} size={34} /><span className="min-w-0"><span className="block break-words text-sm font-bold leading-[1.125rem] text-task-text hover:underline">{person.name}</span><span className="block truncate text-xs text-task-text-muted">{person.branch}</span></span></button></th>
        {person.days.map((day) => <td key={day.day}><DayMark day={day} /></td>)}
        <td className="text-right text-sm font-semibold tabular-nums text-task-text">{(person.totals.minutes / 60).toFixed(1)}</td>
      </tr>)}</tbody>
    </table>
    <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-task-text-muted">{DAY_LEGEND.map((item) => <span className="inline-flex items-center gap-1.5" key={item.label}><span className={cn("grid size-5 place-items-center rounded", TONE[item.tone])}><item.Icon size={12} /></span>{item.label}</span>)}</p>
  </div>;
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
            <tr className="cursor-pointer hover:bg-task-muted" key={person.id} onClick={() => onOpen(person)}>
              <td className="sticky left-0 z-10 whitespace-nowrap border-t border-task-border bg-task-bg px-3 py-1.5 text-sm font-medium text-task-text">{person.name}</td>
              {person.days.map((day) => (
                <td className="border-t border-task-border px-0.5 py-1" key={day.day} title={`${dayLabel(day.day)}: ${ATTENDANCE_STATUS[day.status].label}${day.in ? ` ${clock(day.in)} – ${clock(day.out)}` : ""}`}>
                  <span className={cn("mx-auto flex size-6 items-center justify-center rounded-md border text-xs font-bold", day.status === "upcoming" ? "border-transparent" : statusTone(day.status), day.late && "underline")}>{ATTENDANCE_STATUS[day.status].code}</span>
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
