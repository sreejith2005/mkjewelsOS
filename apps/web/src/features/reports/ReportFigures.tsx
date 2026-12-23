import { useState, type ReactNode } from "react";
import { CheckCircle2, ClockUser, PhoneCall, RefreshCw, ShoppingBag, TrendingUp, TrendDown, ChevronRight, type IconType } from "@/components/icons";
import { percentOf, performanceScores, talkTimeLabel, type CallHome, type CrmStore, type PerformanceEmployee, type PerformanceFilter, type PerformancePayload } from "@jewelos/core";
import type { AttendanceRegister } from "@jewelos/core/attendance";
import { fetchTaskPerformance } from "@jewelos/data/analytics/index";
import { loadAttendanceRegister } from "@jewelos/data/attendance/api";
import { loadCallHome, loadCallTeam } from "@jewelos/data/customers/calling";
import { loadCrmAnalytics } from "@jewelos/data/customers/crmAnalytics";
import { loadCrmDashboard } from "@jewelos/data/customers/crmWorkspace";
import { AreaChart, Avatar, BarChart, Card, Chip, Gauge, HBars, Legend, LinkButton, SegBar, Segmented, StatCard, type Tone } from "@/components/kit";
import { Button } from "@/components/ui";
import { cn } from "@/lib/utils";
import { indiaDaysAgo, indiaToday, useServerRead } from "@/features/crm/CrmShared";
import type { ReportSources, ReportTab } from "./reportTabs";

type Days = "7" | "14" | "30";
const PERIODS = [{ id: "7", label: "7 days" }, { id: "14", label: "14 days" }, { id: "30", label: "30 days" }] as const;
const dayName = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString("en-IN", { timeZone: "UTC", day: "numeric", month: "short" });
const dayNumber = (day: string) => String(Number(day.slice(8, 10)));

/** On time out of completed: the same two counts as "Not done on time" (docs/REPORTS.md); null with nothing completed. */
export function onTimeShare(row: Readonly<{ on_time: number; late: number; completed_untimed: number }>): number | null {
  const done = row.on_time + row.late + row.completed_untimed;
  return done ? Math.round((row.on_time / done) * 1000) / 10 : null;
}

const NOT_EXPECTED = new Set(["week_off", "holiday", "not_joined", "before_start", "no_record", "upcoming"]);
/** People who checked in out of the people expected, for each day of a register. */
export function checkedInByDay(register: AttendanceRegister, until: string) {
  const days = new Map<string, { came: number; expected: number }>();
  for (const person of register.people) for (const day of person.days) {
    if (day.day > until) continue;
    const sum = days.get(day.day) ?? { came: 0, expected: 0 };
    if (day.in) sum.came += 1;
    if (day.in || !NOT_EXPECTED.has(day.status)) sum.expected += 1;
    days.set(day.day, sum);
  }
  return [...days].sort(([a], [b]) => a.localeCompare(b)).map(([day, sum]) => ({ day, ...sum }));
}

/** "9 points up", from two shares the server's counts give; nothing without both. */
function change(now: number | null, before: number | null): Readonly<{ text: string; up: boolean }> | null {
  if (now === null || before === null) return null;
  const points = Math.round(now) - Math.round(before);
  return points === 0 ? { text: "Same as before", up: true } : { text: `${Math.abs(points)} ${Math.abs(points) === 1 ? "point" : "points"} ${points > 0 ? "up" : "down"}`, up: points > 0 };
}

type Read<T> = Readonly<{ data: T | null; error: string | null; loading: boolean; reload: () => void }>;
const none = async () => null;

function useFigures(sources: ReportSources, days: Days, store: CrmStore | null, want: (part: ReportTab) => boolean) {
  const count = Number(days);
  const today = indiaToday();
  const from = indiaDaysAgo(count - 1);
  const filter = (start: string, end: string): PerformanceFilter => ({ scope: sources.tasks ?? "me", period: "custom", from: start, to: end, kind: "all", granularity: "day" });
  const tasks = useServerRead<PerformancePayload | null>(() => sources.tasks && want("tasks") ? fetchTaskPerformance(filter(from, today)) : none(), [days, sources.tasks]);
  const before = useServerRead<PerformancePayload | null>(() => sources.tasks && want("tasks") ? fetchTaskPerformance(filter(indiaDaysAgo(count * 2 - 1), indiaDaysAgo(count))) : none(), [days, sources.tasks]);
  const attendance = useServerRead<AttendanceRegister | null>(() => sources.attendance && want("attendance") ? loadAttendanceRegister(from, today, null) : none(), [days, sources.attendance]);
  const calls = useServerRead<CallHome | null>(() => sources.calls && want("calls") ? loadCallHome({ period: days === "30" ? "30d" : "7d", team: sources.calls === "team" }) : none(), [days === "30", sources.calls]);
  const crmFilter = { period: "custom", from, to: today } as const;
  const crm = useServerRead(() => store && want("crm") ? loadCrmDashboard(crmFilter, store) : none(), [days, store]);
  const reasons = useServerRead(async () => store && want("crm") ? (await loadCrmAnalytics(crmFilter, store)).reasons : null, [days, store]);
  return { from, today, tasks, before, attendance, calls, crm, reasons };
}
type Figures = ReturnType<typeof useFigures>;

/**
 * The figures of Reports. Every number comes from the read its own section uses: Employee Task Performance, the
 * attendance register, Calls and the CRM dashboard, for what the person may see there. A block that may not be read is
 * not shown.
 */
export function ReportFigures({ tab, sources, onTab }: Readonly<{ tab: ReportTab; sources: ReportSources; onTab: (tab: ReportTab) => void }>) {
  const [days, setDays] = useState<Days>("14");
  const [store, setStore] = useState<CrmStore | null>(sources.crmV2 ? "v2" : sources.crmV1 ? "v1" : null);
  const overview = tab === "overview";
  const data = useFigures(sources, days, store, (part) => overview || part === tab);
  if (tab === "fms" || tab === "forms") return null;
  const any = overview || (tab === "tasks" ? sources.tasks : tab === "attendance" ? sources.attendance : tab === "calls" ? sources.calls : store);
  if (!any) return null;
  const reads: readonly Read<unknown>[] = [data.tasks, data.attendance, data.calls, data.crm];
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Segmented label="Period" onChange={setDays} options={tab === "calls" ? PERIODS.filter((item) => item.id !== "14") : PERIODS} value={tab === "calls" && days === "14" ? "7" : days} />
        <span className="text-sm text-task-text-muted">{dayName(tab === "calls" && days !== "30" ? indiaDaysAgo(6) : data.from)} to {dayName(data.today)}</span>
        {(overview || tab === "crm") && sources.crmV1 && sources.crmV2 && store ? <span className="sm:ml-auto"><Segmented label="CRM shown" onChange={setStore} options={[{ id: "v1", label: "CRM V1" }, { id: "v2", label: "CRM V2" }]} value={store} /></span> : null}
        <Button aria-label="Refresh" className={cn("min-h-11 rounded-full px-3 md:min-h-10", !(sources.crmV1 && sources.crmV2) && "sm:ml-auto")} onClick={() => { for (const read of [...reads, data.before, data.reasons]) read.reload(); }} variant="secondary"><RefreshCw aria-hidden className={cn(reads.some((read) => read.loading) && "animate-spin motion-reduce:animate-none")} size={18} /></Button>
      </div>
      {overview ? <Overview data={data} days={days} onTab={onTab} sources={sources} />
        : tab === "tasks" ? <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1.75fr)_minmax(0,1fr)]"><TrendBlock data={data} /><PeopleBlock data={data} /></div>
        : tab === "attendance" ? <AttendanceBlock data={data} />
        : tab === "calls" ? <CallsBlock data={data} team={sources.calls === "team"} />
        : <CrmBlock data={data} />}
    </div>
  );
}

/** A card for one read: its figures, a grey bar while it loads, or what went wrong with a way to try again. */
function Block<T>({ read, title, action, children, className }: Readonly<{ read: Read<T | null>; title: string; action?: ReactNode; children: (value: T) => ReactNode; className?: string }>) {
  return <Card action={read.data ? action : undefined} className={className} title={title}>
    {read.data ? children(read.data) : read.error ? <div className="flex flex-wrap items-center gap-3 text-sm text-task-text-muted" role="alert"><span className="min-w-0 flex-1">{read.error}</span><Button className="rounded-full" onClick={read.reload} variant="secondary">Retry</Button></div>
      : <div aria-label={`Loading ${title}`} className="skeleton h-36 rounded-2xl" role="status" />}
  </Card>;
}
const Nothing = ({ children }: Readonly<{ children: ReactNode }>) => <p className="py-6 text-center text-sm text-task-text-muted">{children}</p>;

function Share({ icon, tone, label, value, sub, onClick, read }: Readonly<{ icon: IconType; tone: Tone; label: string; value: number | null; sub: string; onClick: () => void; read: Read<unknown> }>) {
  return <StatCard aside={<span className="max-sm:hidden"><Gauge value={(value ?? 0) / 100} width={96} /></span>} icon={icon} label={label} onClick={onClick} sub={read.error && !read.data ? "Could not be read" : read.data ? sub : "Loading"} tone={tone} value={value === null ? (read.data ? "None" : "…") : `${Math.round(value)}%`} />;
}

function Overview({ data, sources, onTab, days }: Readonly<{ days: Days; data: Figures; sources: ReportSources; onTab: (tab: ReportTab) => void }>) {
  const now = data.tasks.data ? onTimeShare(data.tasks.data.summary) : null;
  const was = data.before.data ? onTimeShare(data.before.data.summary) : null;
  const attendance = data.attendance.data ? checkedInByDay(data.attendance.data, data.today) : [];
  const sum = (key: "came" | "expected") => attendance.reduce((total, day) => total + day[key], 0);
  const calls = data.calls.data;
  const crm = data.crm.data;
  const walkins = crm?.totals.walkins ?? 0;
  const more = (tab: ReportTab) => <LinkButton aria-label={`More about ${tab}`} onClick={() => onTab(tab)}>More<ChevronRight aria-hidden size={16} /></LinkButton>;
  return <>
    <div className="grid grid-cols-2 gap-3 xl:grid-cols-4 xl:gap-4">
      {sources.tasks ? <Share icon={CheckCircle2} label="Tasks on time" onClick={() => onTab("tasks")} read={data.tasks} sub={change(now, was)?.text ?? "of completed work"} tone="gold" value={now} /> : null}
      {sources.attendance ? <Share icon={ClockUser} label="Checked in" onClick={() => onTab("attendance")} read={data.attendance} sub="of people expected" tone="amber" value={percentOf(sum("came"), sum("expected"))} /> : null}
      {sources.calls ? <Share icon={PhoneCall} label="Calls connected" onClick={() => onTab("calls")} read={data.calls} sub={calls ? `${calls.totals.connected.toLocaleString("en-IN")} of ${calls.totals.calls.toLocaleString("en-IN")} calls${days === "14" ? ", last 7 days" : ""}` : ""} tone="green" value={calls ? percentOf(calls.totals.connected, calls.totals.calls) : null} /> : null}
      {sources.crmV1 || sources.crmV2 ? <Share icon={ShoppingBag} label="Walk-ins bought" onClick={() => onTab("crm")} read={data.crm} sub={`${(crm?.totals.bought ?? 0).toLocaleString("en-IN")} of ${walkins.toLocaleString("en-IN")} walk-ins`} tone="rose" value={crm ? percentOf(crm.totals.bought ?? 0, walkins) : null} /> : null}
    </div>
    {sources.tasks ? <div className={cn("grid items-start gap-4", sources.tasks === "team" && "xl:grid-cols-[minmax(0,1.75fr)_minmax(0,1fr)]")}><TrendBlock data={data} />{sources.tasks === "team" ? <PeopleBlock data={data} limit={5} onAll={() => onTab("tasks")} /> : null}</div> : null}
    <div className="grid items-start gap-4 md:grid-cols-2 xl:grid-cols-3">
      {sources.crmV1 || sources.crmV2 ? <><WalkinsByDay action={more("crm")} data={data} /><Reasons data={data} /></> : null}
      {sources.calls ? <CallsByDay action={more("calls")} data={data} /> : null}
      {sources.attendance ? <AttendanceByDay action={more("attendance")} data={data} /> : null}
    </div>
  </>;
}

function TrendBlock({ data }: Readonly<{ data: Figures }>) {
  const before = data.before.data;
  return <Block read={data.tasks} title="Tasks done on time, each day" action={before ? <Legend items={[{ label: "This period", className: "bg-gold" }, { label: "Period before", className: "bg-task-text-muted" }]} /> : undefined}>{(payload) => {
    // Days on which nothing was completed have no share, so they are left out of the line.
    const points = payload.trend.flatMap((point, index) => {
      const value = onTimeShare(point);
      const old = before?.trend[index];
      return value === null ? [] : [{ label: dayName(point.bucket_start), value, before: old ? onTimeShare(old) : null }];
    });
    const now = onTimeShare(payload.summary);
    const moved = change(now, before ? onTimeShare(before.summary) : null);
    return <>
      <p className="-mt-1 mb-2 flex flex-wrap items-center gap-x-3 gap-y-1"><span className="text-[2.25rem] font-extrabold leading-[2.75rem] tracking-[-0.03em] tabular-nums">{now === null ? "None" : `${Math.round(now)}%`}</span>{moved ? <Chip icon={moved.up ? TrendingUp : TrendDown} tone={moved.up ? "green" : "rose"}>{moved.text}</Chip> : null}<span className="text-sm text-task-text-muted">{payload.summary.on_time.toLocaleString("en-IN")} on time, {payload.summary.late.toLocaleString("en-IN")} late, {payload.summary.overdue.toLocaleString("en-IN")} overdue</span></p>
      {points.length > 1 ? <AreaChart domain={[0, 100]} label="Tasks done on time" points={points} /> : <Nothing>Not enough completed work to draw a line.</Nothing>}
    </>;
  }}</Block>;
}

function PeopleBlock({ data, limit, onAll }: Readonly<{ data: Figures; limit?: number; onAll?: () => void }>) {
  return <Block read={data.tasks} title="People" action={onAll ? <LinkButton onClick={onAll}>All<ChevronRight aria-hidden size={16} /></LinkButton> : <Legend items={[{ label: "Done", className: "bg-gold" }, { label: "Overdue", className: "bg-task-overdue" }]} />}>{(payload) => {
    const rows = payload.employees.filter((row) => row.assigned > 0).map((row) => ({ row, done: performanceScores(row).completed })).sort((a, b) => b.done / b.row.assigned - a.done / a.row.assigned || a.row.employee_name.localeCompare(b.row.employee_name));
    if (!rows.length) return <Nothing>No work was due in this period.</Nothing>;
    return <ul className={cn("space-y-3.5", !limit && "max-h-[30rem] overflow-y-auto overscroll-contain pr-1")}>{rows.slice(0, limit ?? rows.length).map(({ row, done }) => <PersonBar done={done} key={row.user_profile_id} row={row} />)}</ul>;
  }}</Block>;
}

function PersonBar({ row, done }: Readonly<{ row: PerformanceEmployee; done: number }>) {
  const share = percentOf(done, row.assigned) ?? 0;
  return <li className="flex items-center gap-3"><Avatar name={row.employee_name} size={38} /><span className="min-w-0 flex-1">
    <span className="flex items-baseline justify-between gap-2"><span className="min-w-0 break-words text-[15px] font-bold leading-5">{row.employee_name} <span className="text-[13px] font-normal text-task-text-muted">{row.department_name}</span></span><b className="shrink-0 text-[15px] tabular-nums">{share}%</b></span>
    <SegBar className="mt-1.5" height={8} parts={[{ value: done, className: "bg-gold" }, { value: row.overdue, className: "bg-task-overdue" }, { value: Math.max(0, row.assigned - done - row.overdue), className: "bg-tint-slate" }]} />
    <span className="sr-only">{done} done, {row.overdue} overdue, of {row.assigned}</span>
  </span></li>;
}

const bars = (rows: readonly Readonly<{ day: string; value: number }>[], size = 7) => rows.slice(-size).map((row) => ({ label: dayNumber(row.day), title: dayName(row.day), value: row.value }));

function AttendanceByDay({ data, action, size }: Readonly<{ data: Figures; action?: ReactNode; size?: number }>) {
  return <Block action={action} read={data.attendance} title="Checked in by day">{(register) => {
    const rows = checkedInByDay(register, data.today).filter((day) => day.expected > 0).map((day) => ({ day: day.day, value: percentOf(day.came, day.expected) ?? 0 }));
    return rows.length ? <BarChart format={(value) => `${value}%`} label="Checked in by day" points={bars(rows, size)} showAll={(size ?? 7) <= 14} /> : <Nothing>No attendance in this period.</Nothing>;
  }}</Block>;
}

function AttendanceBlock({ data }: Readonly<{ data: Figures }>) {
  return <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1.75fr)_minmax(0,1fr)]">
    <AttendanceByDay data={data} size={30} />
    <Block read={data.attendance} title="By store">{(register) => {
      const stores = [...new Set(register.people.map((person) => person.branch ?? "No store"))].sort();
      const rows = stores.map((name) => {
        const days = checkedInByDay({ ...register, people: register.people.filter((person) => (person.branch ?? "No store") === name) }, data.today);
        return { key: name, label: name, value: percentOf(days.reduce((sum, day) => sum + day.came, 0), days.reduce((sum, day) => sum + day.expected, 0)) ?? 0 };
      });
      return rows.length ? <HBars rows={rows.map((row) => ({ ...row, shown: `${row.value}%` }))} /> : <Nothing>Nobody to show.</Nothing>;
    }}</Block>
  </div>;
}

function CallsByDay({ data, action, size }: Readonly<{ data: Figures; action?: ReactNode; size?: number }>) {
  return <Block action={action} read={data.calls} title="Calls by day">{(home) => home.days.length ? <BarChart label="Calls by day" points={bars(home.days.map((day) => ({ day: day.day, value: day.calls })), size)} showAll={(size ?? 7) <= 14} tone="green" /> : <Nothing>No calls in this period.</Nothing>}</Block>;
}

function CallsBlock({ data, team }: Readonly<{ data: Figures; team: boolean }>) {
  const period = data.calls.data?.days.length && data.calls.data.days.length > 7 ? "30d" : "7d";
  const people = useServerRead(() => team ? loadCallTeam({ period }) : none(), [team, period]);
  const totals = data.calls.data?.totals;
  return <>
    {totals ? <dl className="ds-card grid grid-cols-2 gap-4 p-4 sm:grid-cols-5 sm:p-5">{([["Calls", totals.calls], ["Connected", totals.connected], ["Not connected", totals.not_connected], ["Missed", totals.missed], ["Talk time", talkTimeLabel(totals.talk_seconds)]] as const).map(([label, value]) => <div className="flex flex-col-reverse justify-end" key={label}><dt className="text-[13px] text-task-text-muted">{label}</dt><dd className="text-2xl font-extrabold tracking-[-0.02em] tabular-nums">{typeof value === "number" ? value.toLocaleString("en-IN") : value}</dd></div>)}</dl> : null}
    <div className={cn("grid items-start gap-4", team && "xl:grid-cols-[minmax(0,1.75fr)_minmax(0,1fr)]")}>
      <CallsByDay data={data} size={30} />
      {team ? <Block read={people} title="Calls by person">{(report) => report.rows.length ? <HBars rows={[...report.rows].sort((a, b) => b.calls - a.calls).slice(0, 12).map((row) => ({ key: row.id, label: row.name, value: row.calls }))} /> : <Nothing>No calls in this period.</Nothing>}</Block> : null}
    </div>
  </>;
}

function WalkinsByDay({ data, action, size }: Readonly<{ data: Figures; action?: ReactNode; size?: number }>) {
  return <Block action={action} read={data.crm} title={data.crm.data?.trend.by === "month" ? "Walk-ins by month" : "Walk-ins by day"}>{(crm) => crm.trend.rows.length ? <BarChart label="Walk-ins" points={bars(crm.trend.rows.map((row) => ({ day: row.day, value: row.walkins })), size)} showAll={(size ?? 7) <= 14} /> : <Nothing>No walk-ins in this period.</Nothing>}</Block>;
}

function Reasons({ data, limit = 5 }: Readonly<{ data: Figures; limit?: number }>) {
  if (data.reasons.error) return null;
  return <Block read={data.reasons} title="Why they did not buy">{(reasons) => reasons.length ? <HBars rows={reasons.slice(0, limit).map((row) => ({ key: row.label, label: row.label, value: row.clients }))} /> : <Nothing>No reasons recorded in this period.</Nothing>}</Block>;
}

function CrmBlock({ data }: Readonly<{ data: Figures }>) {
  return <>
    <div className="grid items-start gap-4 xl:grid-cols-2"><WalkinsByDay data={data} size={30} /><Reasons data={data} limit={10} /></div>
    <div className="grid items-start gap-4 md:grid-cols-3">{(["branches", "crms", "salespeople"] as const).map((kind) => <Block key={kind} read={data.crm} title={kind === "branches" ? "Walk-ins by store" : kind === "crms" ? "Walk-ins by CRM" : "Walk-ins by salesperson"}>{(crm) => crm[kind].length ? <HBars rows={[...crm[kind]].sort((a, b) => b.walkins - a.walkins).slice(0, 8).map((row) => ({ key: row.key, label: row.label, value: row.walkins }))} /> : <Nothing>Nothing to show.</Nothing>}</Block>)}</div>
  </>;
}
