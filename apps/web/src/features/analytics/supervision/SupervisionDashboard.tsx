import { useCallback, useEffect, useState, type ReactNode } from "react";
import { PersonAvatar } from "@/features/profile/PersonAvatar";
import { PhoneOff, RefreshCw } from "@/components/icons";
import {
  performancePeriodRange,
  performanceToday,
  PERFORMANCE_KIND_LABELS,
  PERFORMANCE_KINDS,
  PERFORMANCE_PERIOD_LABELS,
  PERFORMANCE_PERIODS,
  timingSegments,
  type PerformanceCounts,
  type PerformancePeriod,
} from "@jewelos/core";
import {
  decodeSupervisionSearch,
  encodeSupervisionSearch,
  followUpSlotCompliance,
  parseSupervisionFilter,
  SUPERVISION_COVERAGE,
  SUPERVISION_COVERAGE_LABELS,
  SUPERVISION_SELECTOR_LABELS,
  supervisionSelectorCount,
  type FollowUpSlotCounts,
  type FollowUpSlotReport,
  type SupervisionFilter,
  type SupervisionOptions,
  type SupervisionPayload,
  type SupervisionSelector,
} from "@jewelos/core/analytics/supervision";
import { fetchFollowUpSlots, fetchSupervision, fetchSupervisionFollowUps, fetchSupervisionOptions } from "@jewelos/data/analytics/index";
import { useAuth } from "@/auth/AuthContext";
import { useTenantRealtimeRefresh } from "@/features/realtime/useTenantRealtimeRefresh";
import { EmptyMessage, Panel } from "../components";
import { FollowUpTable } from "../FollowUps";
import { Donut } from "../performance/charts";
import { EmRates } from "../performance/EmRates";
import { usePerformanceRequest } from "../performance/usePerformanceRequest";
import { SupervisionRecordsDrawer, type SupervisionSelection } from "./SupervisionRecordsDrawer";
import { pushPage } from "@/lib/backStack";

/**
 * Dashboard › Supervision (migration 0497). A Process Coordinator sees the work they supervise;
 * a viewer with "View all supervision" can pick any coordinator, department or employee.
 * The server forces that scope; nothing here is a security check.
 */

const REALTIME_TOPICS = ["tasks", "fms", "organization"] as const;
const field = "task-field min-h-10 w-full text-sm";
const number = (value: number) => value.toLocaleString("en-IN");
const completed = (r: PerformanceCounts) => r.on_time + r.late + r.completed_untimed;
const remaining = (r: PerformanceCounts) => r.pending + r.in_progress + r.overdue;

function useFilter() {
  const [filter, setFilter] = useState<SupervisionFilter>(() => decodeSupervisionSearch(window.location.search));
  useEffect(() => {
    const restore = () => setFilter(decodeSupervisionSearch(window.location.search));
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, []);
  const update = useCallback((next: SupervisionFilter) => {
    pushPage(`${window.location.pathname}?${encodeSupervisionSearch(next)}`);
    setFilter(next);
  }, []);
  return { filter, update };
}

export function SupervisionDashboard() {
  const { profile } = useAuth();
  const { filter, update } = useFilter();
  const [selection, setSelection] = useState<SupervisionSelection | null>(null);
  const key = JSON.stringify(filter);
  const load = useCallback((signal: AbortSignal) => fetchSupervision(filter, signal), [filter]);
  const main = usePerformanceRequest(key, load);
  const loadOptions = useCallback((signal: AbortSignal) => fetchSupervisionOptions(signal), []);
  const options = usePerformanceRequest("supervision-options", loadOptions);
  // Follow-up slots (0598) load beside the figures; a failure only hides that panel.
  const loadSlots = useCallback((signal: AbortSignal) => fetchFollowUpSlots(filter, signal), [filter]);
  const slots = usePerformanceRequest(`${key}:slots`, loadSlots);
  // Follow-ups on each task (0613), the same way.
  const loadFollowUps = useCallback((signal: AbortSignal) => fetchSupervisionFollowUps(filter, signal), [filter]);
  const followUps = usePerformanceRequest(`${key}:follow-ups`, loadFollowUps);
  const refreshAll = useCallback(() => { void slots.refresh(); void followUps.refresh(); return main.refresh(); }, [followUps.refresh, main.refresh, slots.refresh]);
  useTenantRealtimeRefresh({ tenantId: profile?.tenant_id, topics: REALTIME_TOPICS, refresh: refreshAll, debounceMs: 5000 });

  const data = main.data;
  const open = (selector: SupervisionSelector, title: string = SUPERVISION_SELECTOR_LABELS[selector], narrow: Partial<SupervisionFilter> = {}, expected?: number) => {
    setSelection({ filter: { ...filter, ...narrow }, selector, title, expected: expected ?? (Object.keys(narrow).length || !data ? undefined : supervisionSelectorCount(data.summary, selector)) });
  };
  const narrow = (patch: Partial<SupervisionFilter>) => update({ ...filter, ...patch });

  if (options.data && !options.data.canAll && !options.data.isCoordinator) {
    return <Panel title="Supervision"><EmptyMessage>You are not a Process Coordinator, so there is no supervised work to show. An administrator sets coordinators in Users › Process Coordinators.</EmptyMessage></Panel>;
  }

  return (
    <div className="space-y-4">
      <Filters filter={filter} onChange={update} options={options.data} />
      {main.error && !data ? <div className="rounded-2xl border border-task-overdue/40 bg-task-bg p-4" role="alert"><p className="text-sm">{main.error}</p><button className="mt-2 min-h-11 text-sm font-medium text-task-accent" onClick={() => void main.refresh()} type="button">Retry</button></div> : null}
      {!data && !main.error ? <div aria-label="Loading supervision" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" role="status">{Array.from({ length: 8 }, (_, i) => <div className="skeleton h-28 rounded-2xl" key={i} />)}</div> : null}
      {data ? (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-task-text-muted">
            <span>{data.from} to {data.to} · {data.coordinatorId ? `Coordinator: ${options.data?.coordinators.find((c) => c.id === data.coordinatorId)?.name ?? "selected"}` : "All coordinators"} · {SUPERVISION_COVERAGE_LABELS[data.coverage]}</span>
            <button className="inline-flex min-h-10 items-center gap-1.5 font-medium text-task-accent" onClick={() => void refreshAll()} type="button"><RefreshCw className={`size-3.5 ${main.refreshing ? "animate-spin" : ""}`} /> {main.stale ? "Showing last loaded numbers" : "Refresh"}</button>
          </div>
          <Cards data={data} onOpen={open} />
          <Lifecycle data={data} onOpen={open} />
          {slots.data ? <FollowUpSlotsPanel report={slots.data} /> : null}
          {data.callEvidence === "unavailable" ? (
            <div className="flex items-start gap-2 ds-card p-3 text-xs text-task-text-muted">
              <PhoneOff className="mt-0.5 size-4 shrink-0" />
              <p><strong className="text-task-text">Called but stage not completed: Attempt Status Unknown.</strong> No call log is linked to FMS steps yet, so pending work cannot be split into "called, not completed" and "actual pending". All pending work is shown as pending.</p>
            </div>
          ) : null}
          {data.canAll ? <CoordinatorTable data={data} onNarrow={narrow} onOpen={open} slots={slots.data} /> : null}
          {followUps.data ? (
            <FollowUpTable
              info="Each coordinator's own follow-ups on the tasks they supervise. Delayed = completed late, or overdue now. Press a number for the tasks, with the time of every follow-up."
              onOpen={(row, selector, label, count) => open(selector, `${row.name}: ${label}`, { coordinator_id: row.id }, count)}
              onPick={data.canAll ? (row) => narrow({ coordinator_id: row.id }) : undefined}
              rows={followUps.data.coordinators}
              title="Follow-ups taken on each task"
              who="Process Coordinator"
            />
          ) : null}
          <EmployeeTable data={data} onNarrow={narrow} onOpen={open} />
          {followUps.data ? (
            <FollowUpTable
              info="How many times each employee's supervised tasks were followed up. Delayed = completed late, or overdue now."
              onOpen={(row, selector, label, count) => open(selector, `${row.name}: ${label}`, { user_profile_id: row.id }, count)}
              onPick={(row) => narrow({ user_profile_id: row.id })}
              rows={followUps.data.employees}
              title="Follow-ups on each employee's tasks"
              who="Employee"
            />
          ) : null}
          <div className="grid gap-4 xl:grid-cols-2">
            <DepartmentTable data={data} onNarrow={narrow} onOpen={open} />
            <FlowTable data={data} onOpen={open} />
          </div>
        </>
      ) : null}
      {selection ? <SupervisionRecordsDrawer onClose={() => setSelection(null)} selection={selection} /> : null}
    </div>
  );
}

type Open = (selector: SupervisionSelector, title?: string, narrow?: Partial<SupervisionFilter>, expected?: number) => void;

function Filters({ filter, options, onChange }: { filter: SupervisionFilter; options: SupervisionOptions | null; onChange: (next: SupervisionFilter) => void }) {
  const [error, setError] = useState("");
  const apply = (patch: Partial<SupervisionFilter>) => {
    try { onChange(parseSupervisionFilter({ ...filter, ...patch })); setError(""); } catch (caught) { setError(caught instanceof Error ? caught.message : "Invalid filters"); }
  };
  const choosePeriod = (period: PerformancePeriod) => {
    if (period === "custom") return apply({ period });
    apply({ period, ...performancePeriodRange(period, undefined, performanceToday()) });
  };
  const departments = (options?.departments ?? []).filter((d) => !filter.branch_id || !d.branch_id || d.branch_id === filter.branch_id);
  const employees = (options?.employees ?? []).filter((e) => (!filter.branch_id || e.branch_id === filter.branch_id) && (!filter.department_id || e.department_id === filter.department_id));
  const select = (label: string, value: string | undefined, items: ReadonlyArray<{ id: string; name: string }>, onPick: (id: string | undefined) => void, all: string) => (
    <label className="min-w-0"><span className="mb-1 block text-xs text-task-text-muted">{label}</span>
      <select className={field} onChange={(event) => onPick(event.target.value || undefined)} value={value ?? ""}><option value="">{all}</option>{items.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select>
    </label>
  );
  return (
    <section aria-label="Supervision filters" className="ds-card p-3 shadow-card">
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4 2xl:grid-cols-8">
        <label><span className="mb-1 block text-xs text-task-text-muted">Period</span><select className={field} onChange={(event) => choosePeriod(event.target.value as PerformancePeriod)} value={filter.period}>{PERFORMANCE_PERIODS.map((p) => <option key={p} value={p}>{PERFORMANCE_PERIOD_LABELS[p]}</option>)}</select></label>
        {filter.period === "custom" ? (
          <>
            <label><span className="mb-1 block text-xs text-task-text-muted">From</span><input className={field} onChange={(event) => apply({ from: event.target.value })} type="date" value={filter.from} /></label>
            <label><span className="mb-1 block text-xs text-task-text-muted">To</span><input className={field} onChange={(event) => apply({ to: event.target.value })} type="date" value={filter.to} /></label>
          </>
        ) : null}
        {options?.canAll ? select("Process Coordinator", filter.coordinator_id, options.coordinators, (id) => apply({ coordinator_id: id }), "All coordinators") : null}
        {select("Branch", filter.branch_id, options?.branches ?? [], (id) => apply({ branch_id: id, department_id: undefined, user_profile_id: undefined }), "All branches")}
        {select("Department", filter.department_id, departments, (id) => apply({ department_id: id, user_profile_id: undefined }), "All departments")}
        {select("Employee", filter.user_profile_id, employees, (id) => apply({ user_profile_id: id }), "All employees")}
        {select("FMS workflow", filter.flow_id, options?.flows ?? [], (id) => apply({ flow_id: id }), "All workflows")}
        <label><span className="mb-1 block text-xs text-task-text-muted">Work type</span><select className={field} onChange={(event) => apply({ kind: event.target.value as SupervisionFilter["kind"] })} value={filter.kind}>{PERFORMANCE_KINDS.map((k) => <option key={k} value={k}>{PERFORMANCE_KIND_LABELS[k]}</option>)}</select></label>
        <label><span className="mb-1 block text-xs text-task-text-muted">Responsibility</span><select className={field} onChange={(event) => apply({ coverage: event.target.value as SupervisionFilter["coverage"] })} value={filter.coverage}>{SUPERVISION_COVERAGE.map((c) => <option key={c} value={c}>{SUPERVISION_COVERAGE_LABELS[c]}</option>)}</select></label>
      </div>
      {error ? <p className="mt-2 text-xs text-task-overdue" role="alert">{error}</p> : null}
    </section>
  );
}

function Card({ label, value, hint, tone, onClick }: { label: string; value: string; hint: string; tone?: "bad" | "good" | "warn" | undefined; onClick?: (() => void) | undefined }) {
  const color = value === "0" ? "text-task-text-muted" : tone === "bad" ? "text-task-overdue" : tone === "good" ? "text-success" : tone === "warn" ? "text-warning" : "text-task-text";
  const body: ReactNode = <><span className="block text-xs text-task-text-muted">{label}</span><span className={`mt-1.5 block text-2xl font-semibold tabular-nums ${color}`}>{value}</span><span className="mt-1 block text-[0.6875rem] leading-snug text-task-text-muted">{hint}</span></>;
  const className = "flex min-w-0 flex-col ds-card p-3.5 text-left shadow-card";
  return onClick ? <button aria-label={`${value} ${label}`} className={`${className} hover:border-task-accent`} onClick={onClick} type="button">{body}</button> : <div className={className}>{body}</div>;
}

function Cards({ data, onOpen }: { data: SupervisionPayload; onOpen: Open }) {
  const s = data.summary;
  const hours = s.median_hours_to_first_follow_up;
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 2xl:grid-cols-6">
      <Card hint={`${number(s.work_items)} tasks and FMS steps · ${number(s.supervision_links)} coordinator links`} label="Supervised assignments" onClick={() => onOpen("assigned")} value={number(s.assigned)} />
      <Card hint="Finished, on time or late" label="Completed" onClick={() => onOpen("completed")} tone="good" value={number(completed(s))} />
      <Card hint="Pending, in progress or overdue" label="Not done" onClick={() => onOpen("remaining")} tone="warn" value={number(remaining(s))} />
      <Card hint="Open past the deadline" label="Overdue" onClick={() => onOpen("overdue")} tone="bad" value={number(s.overdue)} />
      <Card hint="Overdue and nobody has followed up" label="Overdue, no follow-up" onClick={() => onOpen("overdue_not_followed_up")} tone="bad" value={number(s.overdue_not_followed_up)} />
      <Card hint={hours === null ? "No follow-ups yet" : `Median ${hours < 1 ? `${Math.round(hours * 60)} min` : `${hours.toFixed(1)} h`} to first follow-up`} label="Followed up" onClick={() => onOpen("followed_up")} tone="good" value={number(s.followed_up)} />
      <Card hint="Still open and not followed up" label="Not followed up" onClick={() => onOpen("not_followed_up")} tone="warn" value={number(s.not_followed_up)} />
      <Card hint="Completed after a coordinator followed up" label="Completed after follow-up" onClick={() => onOpen("completed_after_follow_up")} tone="good" value={number(s.completed_after_follow_up)} />
      <Card hint="Escalations not yet resolved" label="Escalated" onClick={() => onOpen("escalated")} tone="bad" value={number(s.escalated)} />
      <Card hint="Supervised while covering or as backup" label="Covering / backup" onClick={() => onOpen("temporary")} value={number(s.temporary)} />
      <Card hint={`Overdue work due before ${data.from}, for ${number(data.backlog.people)} people`} label="Older overdue backlog" value={number(data.backlog.overdue_before_period)} tone="bad" />
      {data.uncovered !== null ? <Card hint="Open work with no available coordinator" label="Coverage required" onClick={() => { window.location.href = "/users?tab=process-coordinators#process-coordinators"; }} tone="bad" value={number(data.uncovered)} /> : null}
    </div>
  );
}

function Lifecycle({ data, onOpen }: { data: SupervisionPayload; onOpen: Open }) {
  const s = data.summary;
  const done = completed(s);
  return (
    <div className="grid min-w-0 gap-4 lg:grid-cols-2 2xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)_minmax(0,1fr)]">
      <Panel className="min-w-0 lg:col-span-2 2xl:col-span-1" info="Rates from the summed supervised assignments in this view." title="Supervised work">
        <EmRates counts={s} onOpen={(selector, title) => onOpen(selector, title)} />
      </Panel>
      <Panel className="min-w-0" title="Completed vs Pending">
        <Donut centerLabel="Total Task" onSelect={(key) => onOpen(key)} segments={[{ key: "completed", label: "Completed", value: done }, { key: "remaining", label: "Pending", value: remaining(s) }]} title="Completed vs Pending" total={s.assigned} variant="ring" />
      </Panel>
      <Panel className="min-w-0" info="Completed work only; no completion time stays separate." title="On-Time vs Delayed">
        <Donut centerLabel="Completed" onSelect={(key) => onOpen(key)} segments={timingSegments(s).map((seg) => ({ ...seg, label: seg.key === "on_time" ? "On Time" : seg.key === "late" ? "Delayed" : seg.label }))} title="On-Time vs Delayed" total={done} variant="ring" />
      </Panel>
    </div>
  );
}

function CountButton({ value, onClick, tone }: { value: number; onClick: () => void; tone?: "bad" | "good" | "warn" }) {
  if (value === 0) return <span className="text-task-text-muted">0</span>;
  const color = tone === "bad" ? "text-task-overdue" : tone === "good" ? "text-success" : tone === "warn" ? "text-warning" : "text-task-text";
  return <button className={`min-h-9 min-w-9 rounded-md px-1.5 font-medium tabular-nums hover:bg-task-muted ${color}`} onClick={onClick} type="button">{number(value)}</button>;
}

const pct = (part: number, whole: number) => (whole > 0 ? `${((part / whole) * 100).toFixed(1)}%` : "No data");

function Table({ title, info, head, children, empty }: { title: string; info?: string | undefined; head: string[]; children: ReactNode; empty: boolean }) {
  return (
    <Panel className="min-w-0" info={info} title={title}>
      {empty ? <EmptyMessage>No supervised work in this view.</EmptyMessage> : (
        <div className="overflow-x-auto rounded-xl border border-task-border" role="region" aria-label={title} tabIndex={0}>
          <table className="w-full min-w-[44rem] text-sm">
            <thead className="bg-tint-gold text-left text-xs font-bold"><tr>{head.map((h, i) => <th className={`px-2 py-2.5 ${i ? "text-right" : ""}`} key={h} scope="col">{h}</th>)}</tr></thead>
            <tbody>{children}</tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}

function CountCells({ row, onOpen }: { row: PerformanceCounts; onOpen: (selector: SupervisionSelector) => void }) {
  const done = completed(row);
  return (
    <>
      <td className="px-2 py-1.5 text-right"><CountButton onClick={() => onOpen("assigned")} value={row.assigned} /></td>
      <td className="px-2 py-1.5 text-right"><CountButton onClick={() => onOpen("completed")} tone="good" value={done} /></td>
      <td className="px-2 py-1.5 text-right"><CountButton onClick={() => onOpen("remaining")} tone="warn" value={remaining(row)} /></td>
      <td className="px-2 py-1.5 text-right"><CountButton onClick={() => onOpen("overdue")} tone="bad" value={row.overdue} /></td>
      <td className="px-2 py-1.5 text-right tabular-nums">{pct(done, row.assigned)}</td>
      <td className="px-2 py-1.5 text-right tabular-nums">{pct(row.on_time, done)}</td>
    </>
  );
}
const COUNT_HEAD = ["Total", "Completed", "Not done", "Overdue", "Completion %", "On Time %"];

function CoordinatorTable({ data, onOpen, onNarrow, slots }: { data: SupervisionPayload; onOpen: Open; onNarrow: (patch: Partial<SupervisionFilter>) => void; slots: FollowUpSlotReport | null }) {
  const slotsBy = new Map((slots?.coordinators ?? []).map((c) => [c.coordinator_id, c]));
  return (
    <Table info="One row per coordinator. A shared assignment counts under every coordinator who supervises it, so rows can add up to more than the total." empty={!data.coordinators.length} head={["Process Coordinator", ...COUNT_HEAD, "On time", "Delayed", "Followed up", "Overdue, no follow-up", "Follow-up slots", "Follow-ups taken", "Revisions", "Escalated", "Covering"]} title="Process Coordinator performance">
      {data.coordinators.map((c) => {
        const scope = { coordinator_id: c.coordinator_id };
        const slot = slotsBy.get(c.coordinator_id);
        return (
          <tr className="border-t border-task-border" key={c.coordinator_id}>
            <th className="px-2 py-1.5 text-left font-medium" scope="row"><button className="min-h-9 text-left hover:underline" onClick={() => onNarrow(scope)} type="button">{c.coordinator_name}</button><span className="block text-[0.6875rem] font-normal text-task-text-muted">{c.employees} employees{c.departments.length ? ` · ${c.departments.slice(0, 3).join(", ")}${c.departments.length > 3 ? "…" : ""}` : ""}</span></th>
            <CountCells onOpen={(sel) => onOpen(sel, `${c.coordinator_name} · ${SUPERVISION_SELECTOR_LABELS[sel]}`, scope)} row={c} />
            <td className="px-2 py-1.5 text-right"><CountButton onClick={() => onOpen("on_time", `${c.coordinator_name} · on time`, scope)} tone="good" value={c.on_time} /></td>
            <td className="px-2 py-1.5 text-right"><CountButton onClick={() => onOpen("late", `${c.coordinator_name} · delayed`, scope)} tone="warn" value={c.late} /></td>
            <td className="px-2 py-1.5 text-right"><CountButton onClick={() => onOpen("followed_up", `${c.coordinator_name} · followed up`, scope)} tone="good" value={c.followed_up} /></td>
            <td className="px-2 py-1.5 text-right"><CountButton onClick={() => onOpen("overdue_not_followed_up", `${c.coordinator_name} · overdue, no follow-up`, scope)} tone="bad" value={c.overdue_not_followed_up} /></td>
            <td className="px-2 py-1.5 text-right tabular-nums">{slot ? <span title={`${slot.done} done, ${slot.missed} missed, ${slot.open} still open`}>{slot.done}/{slot.done + slot.missed}{followUpSlotCompliance(slot) === null ? "" : ` · ${followUpSlotCompliance(slot)}%`}</span> : <span className="text-task-text-muted">0</span>}</td>
            <td className="px-2 py-1.5 text-right tabular-nums">{number(slot?.follow_ups ?? 0)}</td>
            <td className="px-2 py-1.5 text-right tabular-nums">{number(slot?.revisions ?? 0)}</td>
            <td className="px-2 py-1.5 text-right"><CountButton onClick={() => onOpen("escalated", `${c.coordinator_name} · escalated`, scope)} tone="bad" value={c.escalated_open} /></td>
            <td className="px-2 py-1.5 text-right"><CountButton onClick={() => onOpen("temporary", `${c.coordinator_name} · covering`, scope)} value={c.temporary} /></td>
          </tr>
        );
      })}
    </Table>
  );
}

function EmployeeTable({ data, onOpen, onNarrow }: { data: SupervisionPayload; onOpen: Open; onNarrow: (patch: Partial<SupervisionFilter>) => void }) {
  return (
    <Table info="Each Doer's supervised work. Click a name to focus the dashboard on that person." empty={!data.employees.length} head={["Employee", ...COUNT_HEAD, "Followed up"]} title="Employees">
      {data.employees.map((e) => {
        const scope = { user_profile_id: e.user_profile_id };
        return (
          <tr className="border-t border-task-border" key={e.user_profile_id}>
            <th className="px-2 py-1.5 text-left font-medium" scope="row"><button className="flex min-h-9 items-center gap-2 text-left hover:underline" onClick={() => onNarrow(scope)} type="button"><PersonAvatar id={e.user_profile_id} name={e.employee_name} size={26} />{e.employee_name}</button><span className="block text-[0.6875rem] font-normal text-task-text-muted">{e.department_name ?? "No department"}</span></th>
            <CountCells onOpen={(sel) => onOpen(sel, `${e.employee_name} · ${SUPERVISION_SELECTOR_LABELS[sel]}`, scope)} row={e} />
            <td className="px-2 py-1.5 text-right"><CountButton onClick={() => onOpen("followed_up", `${e.employee_name} · followed up`, scope)} tone="good" value={e.followed_up} /></td>
          </tr>
        );
      })}
    </Table>
  );
}

function DepartmentTable({ data, onOpen, onNarrow }: { data: SupervisionPayload; onOpen: Open; onNarrow: (patch: Partial<SupervisionFilter>) => void }) {
  return (
    <Table empty={!data.departments.length} head={["Department", ...COUNT_HEAD]} title="Departments">
      {data.departments.map((d) => {
        const scope = d.id ? { department_id: d.id } : {};
        return (
          <tr className="border-t border-task-border" key={d.id ?? "none"}>
            <th className="px-2 py-1.5 text-left font-medium" scope="row">{d.id ? <button className="min-h-9 text-left hover:underline" onClick={() => onNarrow(scope)} type="button">{d.name}</button> : d.name}<span className="block text-[0.6875rem] font-normal text-task-text-muted">{d.employees} employees</span></th>
            <CountCells onOpen={(sel) => onOpen(sel, `${d.name} · ${SUPERVISION_SELECTOR_LABELS[sel]}`, scope)} row={d} />
          </tr>
        );
      })}
    </Table>
  );
}

function FlowTable({ data, onOpen }: { data: SupervisionPayload; onOpen: Open }) {
  return (
    <Table empty={!data.flows.length} head={["FMS workflow", ...COUNT_HEAD]} title="FMS workflows">
      {data.flows.map((f) => {
        const scope = { flow_id: f.flow_id, kind: "fms" as const };
        return (
          <tr className="border-t border-task-border" key={f.flow_id}>
            <th className="px-2 py-1.5 text-left font-medium" scope="row">{f.flow_name}<span className="block text-[0.6875rem] font-normal text-task-text-muted">{f.visits} step visits</span></th>
            <CountCells onOpen={(sel) => onOpen(sel, `${f.flow_name} · ${SUPERVISION_SELECTOR_LABELS[sel]}`, scope)} row={f} />
          </tr>
        );
      })}
    </Table>
  );
}

/** Follow-up slots (0598): morning, afternoon and evening follow-ups due on supervised work in the period. */
function FollowUpSlotsPanel({ report }: { report: FollowUpSlotReport }) {
  const s: FollowUpSlotCounts = report.summary;
  const rate = followUpSlotCompliance(s);
  return (
    <Panel info="Each supervised task or FMS step needs a morning, afternoon and evening follow-up on every overdue day, and the slots before its due time on the due day. Slots still open are not counted in the rate." title="Follow-up slots">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Card hint="Slots due so far in this period" label="Follow-ups due" value={number(s.due)} />
        <Card hint="Followed up in the slot" label="Done" tone="good" value={number(s.done)} />
        <Card hint="Slot closed with no follow-up" label="Missed" tone={s.missed ? "bad" : undefined} value={number(s.missed)} />
        <Card hint={`${number(s.open)} slots still open`} label="Done %" tone={rate !== null && rate < 100 ? "warn" : "good"} value={rate === null ? "No data" : `${rate}%`} />
        {s.follow_ups !== undefined ? <Card hint="Follow-ups saved in this period, with their time and note" label="Follow-ups taken" value={number(s.follow_ups)} /> : null}
        {s.tasks_followed !== undefined ? <Card hint="Tasks and FMS steps with at least one follow-up" label="Tasks followed up" value={number(s.tasks_followed)} /> : null}
        {s.revisions !== undefined ? <Card hint="Due dates moved at the doer's request" label="Revisions" tone={s.revisions ? "warn" : undefined} value={number(s.revisions)} /> : null}
      </div>
    </Panel>
  );
}
