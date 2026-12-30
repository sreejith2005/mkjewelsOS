import { useMemo, useState, type ReactNode } from "react";
import { ATTENDANCE_STATUS, salaryDayGroups, shiftMonths, type SalaryDay, type SalarySlip } from "@jewelos/core/attendance";
import { loadSalary, loadSalaryDays } from "@jewelos/data/attendance/salary";
import { ChevronRight } from "@/components/icons";
import { SectionCard } from "@/components/ds";
import { Modal, Notice } from "@/components/ui";
import { EmptyState, ErrorPanel, SkeletonRows } from "@/features/customers/crmUi";
import { PersonAvatar } from "@/features/profile/PersonAvatar";
import { cn } from "@/lib/utils";
import { clock, dayLabel, indiaToday, monthLabel, rupees, useAttendanceLoad } from "./parts";
import { MonthNotice, MonthSwitch, salaryMissing } from "./salaryMonth";

const number = (value: number) => String(Math.round(value * 100) / 100);
const units = (slip: SalarySlip, value: number) => `${number(value)} ${slip.unit === "hours" ? (value === 1 ? "hour" : "hours") : value === 1 ? "day" : "days"}`;
const worked = (minutes: number | null) => minutes === null ? "" : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;

/** How each salary of a month was worked out, person by person (0675). Only for people who see that salary; the database checks. */
export function SalaryCalculation() {
  const [month, setMonth] = useState(shiftMonths(indiaToday(), -1));
  const [store, setStore] = useState("");
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const state = useAttendanceLoad(() => loadSalary(month), month);
  const stores = useMemo(() => [...new Set((state.data ?? []).map((slip) => slip.branch).filter((name): name is string => Boolean(name)))].sort(), [state.data]);
  // The list of another month is never shown under this one.
  const slips = (state.data ?? []).filter((slip) => slip.month === month && (!store || slip.branch === store) && slip.name.toLowerCase().includes(query.trim().toLowerCase()));
  const shown = slips.find((slip) => slip.user_id === open);
  return <SectionCard title="How each salary was worked out">
    <div className="mb-3 flex flex-wrap items-center gap-2">
      <MonthSwitch month={month} onChange={(next) => { setMonth(next); setOpen(null); }} />
      <select aria-label="Store" className="field w-auto min-w-36" onChange={(event) => setStore(event.target.value)} value={store}><option value="">All stores</option>{stores.map((name) => <option key={name}>{name}</option>)}</select>
      <input aria-label="Find a person" className="field w-48" onChange={(event) => setQuery(event.target.value)} placeholder="Find a person" type="search" value={query} />
    </div>
    <MonthNotice month={month} />
    {state.error ? <ErrorPanel message={state.error} onRetry={() => void state.reload()} /> : !state.data || state.loading ? <SkeletonRows rows={5} /> : !slips.length ? <EmptyState title="Nobody here" /> : (
      <ul className="divide-y divide-task-border rounded-xl border border-task-border">{slips.map((slip) => <li key={slip.user_id}>
        <button className="flex min-h-14 w-full items-center gap-3 px-3 py-2 text-left hover:bg-gold/5" onClick={() => setOpen(slip.user_id)} type="button">
          <PersonAvatar id={slip.user_id} name={slip.name} size={34} />
          <span className="min-w-0 flex-1"><span className="block break-words font-medium text-task-text">{slip.name}</span>
            <span className={cn("block text-xs", slip.ready ? "text-task-text-muted" : "text-task-overdue")}>{salaryMissing(slip) ?? `Came on ${units({ ...slip, unit: "days" }, slip.counts.attended ?? 0)}, paid for ${number(slip.units.effective)} of ${units(slip, slip.units.total)}`}</span></span>
          {slip.ready ? <span className="shrink-0 font-semibold tabular-nums text-task-text">{rupees(slip.net)}</span> : null}
          <ChevronRight aria-hidden className="size-4 shrink-0 text-task-text-muted" />
        </button></li>)}</ul>
    )}
    {shown ? <Calculation key={`${shown.user_id}:${month}`} onClose={() => setOpen(null)} slip={shown} /> : null}
  </SectionCard>;
}

type Row = Readonly<{ label: string; how?: string; value: string }>;
function Steps({ title, rows, total }: Readonly<{ title: string; rows: readonly (Row | null)[]; total: Row }>) {
  const line = (row: Row, strong = false): ReactNode => <div className={cn("flex items-baseline gap-3 px-3 py-2 text-sm", strong && "bg-task-muted font-semibold")} key={row.label}>
    <dt className="min-w-0 flex-1 text-task-text">{row.label}{row.how ? <span className="block text-xs font-normal text-task-text-muted">{row.how}</span> : null}</dt><dd className="shrink-0 tabular-nums text-task-text">{row.value}</dd></div>;
  return <section aria-label={title}><h3 className="mb-1.5 text-sm font-semibold text-task-text">{title}</h3>
    <dl className="divide-y divide-task-border overflow-hidden rounded-xl border border-task-border">{rows.map((row) => row ? line(row) : null)}{line(total, true)}</dl></section>;
}
const amount = (label: string, value: number, how?: string): Row | null => value ? { label, value: `${value < 0 ? "−" : ""}${rupees(Math.abs(value))}`, ...(how ? { how } : {}) } : null;

function Calculation({ slip, onClose }: Readonly<{ slip: SalarySlip; onClose: () => void }>) {
  const state = useAttendanceLoad(() => loadSalaryDays(slip.user_id, slip.month), `${slip.user_id}:${slip.month}`);
  const missing = salaryMissing(slip); const e = slip.earnings; const d = slip.deductions; const one = slip.unit === "hours" ? "hour" : "day";
  return <Modal onClose={onClose} title={`${slip.name} · ${monthLabel(slip.month)}`} tone="light" wide>
    <div className="space-y-5">
      {missing ? <Notice>{missing}, so there is no salary for this month.</Notice> : null}
      {!missing && slip.published && slip.published.net !== slip.net ? <Notice>The published slip says {rupees(slip.published.net)}. It changes only when it is published again.</Notice> : null}
      {state.error ? <ErrorPanel message={state.error} onRetry={() => void state.reload()} /> : !state.data ? <SkeletonRows rows={4} /> : <>
        <Steps rows={[...salaryDayGroups(state.data).map((group): Row => ({ label: group.label, how: `${group.days} ${group.days === 1 ? "day" : "days"}`, value: group.paid ? `${units(slip, group.paid)} paid` : group.id === "open" ? "" : "Not paid" })),
          slip.units.late ? { label: "Cut for coming late", how: `${slip.counts.late ?? 0} late days`, value: `−${units(slip, slip.units.late)}` } : null]}
        title="1. Attendance" total={{ label: `Paid ${slip.unit}`, how: `Of ${units(slip, slip.units.total)} in the month`, value: units(slip, slip.units.effective) }} />
        {missing ? null : <div className="grid items-start gap-5 lg:grid-cols-2">
          <Steps rows={[{ label: "Monthly salary", value: rupees(slip.gross) }, { label: `Salary for one ${one}`, how: `${rupees(slip.gross)} ÷ ${units(slip, slip.divisor)}`, value: rupees(slip.rate) }]}
            title="2. Salary earned" total={{ label: "Salary earned", how: `${rupees(slip.gross)} ÷ ${number(slip.divisor)} × ${number(slip.units.effective)}, in whole rupees`, value: rupees(slip.earned) }} />
          <Steps rows={[{ label: "Salary earned", how: `Basic ${rupees(e.basic)}, HRA ${rupees(e.hra)}, other ${rupees(e.other)}`, value: rupees(slip.earned) }, amount("Incentive", e.incentive), amount("Overtime and worked days off", e.ot), amount("Paid leave", e.leave), amount("Arrears", e.arrears), amount("Voucher / expense", e.voucher),
            amount("PF", -d.pf, `${number(d.pf_percent)}% of ${rupees(d.pf_base)}`), amount("PT", -d.pt), amount("ESIC", -d.esic, `${number(d.esic_percent)}% of the salary earned`), amount("Other deductions", -d.other), amount("Last month balance", slip.balance)]}
            title="3. Added and cut" total={{ label: "Salary to pay", value: rupees(slip.net) }} />
        </div>}
        <section aria-label="Day by day"><h3 className="mb-1.5 text-sm font-semibold text-task-text">{missing ? "2" : "4"}. Day by day</h3><DayTable days={state.data} slip={slip} /></section>
      </>}
    </div>
  </Modal>;
}

const dayStatus = (day: SalaryDay) => day.status === "no_data" || day.status === "before_start" ? "No record" : day.off && day.in ? `${ATTENDANCE_STATUS[day.off].label}, worked` : ATTENDANCE_STATUS[day.status].label;
function DayTable({ days, slip }: Readonly<{ days: readonly SalaryDay[]; slip: SalarySlip }>) {
  return <div className="overflow-x-auto rounded-xl border border-task-border"><table className="w-full min-w-[34rem] text-sm">
    <thead><tr className="border-b border-task-border text-left text-xs text-task-text-muted">{["Date", "Status", "Paid", "In", "Out", "Worked"].map((label) => <th className="px-3 py-2 font-semibold" key={label} scope="col">{label}</th>)}</tr></thead>
    <tbody className="divide-y divide-task-border/60">{days.filter((day) => day.status !== "upcoming").map((day) => <tr key={day.day}>
      <th className="whitespace-nowrap px-3 py-1.5 text-left font-medium text-task-text" scope="row">{dayLabel(day.day)}</th>
      <td className="px-3 py-1.5">{dayStatus(day)}{day.late ? <span className="text-task-text-muted">, late</span> : null}</td>
      <td className={cn("whitespace-nowrap px-3 py-1.5 font-semibold tabular-nums", day.paid ? "text-task-text" : "text-task-overdue")}>{["working", "not_yet"].includes(day.status) ? "" : day.paid ? units(slip, day.paid) : "Not paid"}{day.extra ? ` + ${number(day.extra)} extra` : ""}</td>
      <td className="whitespace-nowrap px-3 py-1.5 tabular-nums">{clock(day.in)}</td><td className="whitespace-nowrap px-3 py-1.5 tabular-nums">{clock(day.out)}</td><td className="whitespace-nowrap px-3 py-1.5 tabular-nums">{worked(day.minutes)}</td>
    </tr>)}</tbody></table></div>;
}
