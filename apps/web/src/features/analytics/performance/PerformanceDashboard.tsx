import { PageTitle } from "@/components/shell/sectionChrome";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowLeft, ChevronDown, RefreshCw } from "@/components/icons";
import {
  DEFAULT_TASK_PENALTY_SETTINGS,
  PERFORMANCE_PERIOD_LABELS,
  decodePerformanceSearch,
  encodePerformanceSearch,
  previousPerformanceFilter,
  selectorCount,
  type PerformanceCounts,
  type PerformanceEmployee,
  type PerformanceFilter,
  type PerformancePayload,
  type PerformanceRecordSelector,
  type PerformanceTrendPoint,
} from "@jewelos/core";
import { loadTaskPenaltySettings } from "@jewelos/data/tasks/delegation";
import { fetchPerformanceFollowUps, fetchPerformanceWalkins, fetchTaskPerformance, fetchTaskPerformanceOptions } from "@jewelos/data/analytics/index";
import { useAuth } from "@/auth/AuthContext";
import { useTenantRealtimeRefresh } from "@/features/realtime/useTenantRealtimeRefresh";
import { Panel } from "../components";
import { FollowUpTable } from "../FollowUps";
import { usePerformanceRequest } from "./usePerformanceRequest";
import { PerformanceFilters } from "./PerformanceFilters";
import { Legend, StackedBars, TrendColumns, type StackedRow } from "./charts";
import { EmployeeTable } from "./EmployeeTable";
import { FmsPerformance } from "./FmsPerformance";
import { RecordsDrawer, type RecordsSelection } from "./RecordsDrawer";
import { PerformanceOverview } from "./PerformanceOverview";
import { TeamDelaySummary } from "./TeamDelaySummary";
import { EmSheet, type Open } from "./EmSheet";
import { CollapsibleFilters } from "@/components/CollapsibleFilters";
import { pushPage } from "@/lib/backStack";

const REALTIME_TOPICS = ["tasks", "fms"] as const;
const time = (date: Date) => date.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });

/** `me`: the person's own performance (Home). `em`: everyone, for the Executive Performance Meeting (Reports). */
export type PerformanceMode = "me" | "em";

function useFilterState(mode: PerformanceMode) {
  const scope = mode === "em" ? "team" as const : "me" as const;
  const read = useCallback((): PerformanceFilter => {
    const params = new URLSearchParams(window.location.search);
    params.set("scope", scope);
    return decodePerformanceSearch(`?${params}`, scope === "team");
  }, [scope]);
  const [filter, setFilter] = useState(read);
  useEffect(() => {
    const restore = () => setFilter(read());
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, [read]);
  const update = useCallback((next: PerformanceFilter) => {
    pushPage(`${window.location.pathname}?${mode === "em" ? "view=em&" : ""}${encodePerformanceSearch(next)}`);
    setFilter(next);
  }, [mode]);
  return { filter, update };
}

/**
 * Employee performance (0382, 0607). In the meeting a leader picks a department, a designation or one person and a
 * period; one person opens their full report. On Home the same report shows only the person's own work. The server
 * decides who may read whose work on every read.
 */
export function PerformanceDashboard({ mode }: Readonly<{ mode: PerformanceMode }>) {
  const { profile } = useAuth();
  const { filter, update } = useFilterState(mode);
  const [selection, setSelection] = useState<RecordsSelection | null>(null);
  const [more, setMore] = useState(false);

  const key = JSON.stringify(filter);
  const load = useCallback((signal: AbortSignal) => fetchTaskPerformance(filter, signal), [filter]);
  const main = usePerformanceRequest(key, load);
  const includeInactive = filter.include_inactive === true;
  const loadOptions = useCallback((signal: AbortSignal) => fetchTaskPerformanceOptions(signal, includeInactive), [includeInactive]);
  const options = usePerformanceRequest(`options:${includeInactive}`, loadOptions);
  // Points per delayed task; the defaults (1 and 1) stand in if the read fails.
  const penaltyRequest = usePerformanceRequest("penalty", loadTaskPenaltySettings);
  const penalty = penaltyRequest.data ?? DEFAULT_TASK_PENALTY_SETTINGS;
  const team = mode === "em";
  const personal = !team || !!filter.user_profile_id;
  // Beside the report, never in its way: the period before (one person) and walk-ins (all work only).
  const loadBefore = useCallback(async (signal: AbortSignal) => personal ? fetchTaskPerformance(previousPerformanceFilter(filter), signal) : null, [filter, personal]);
  const before = usePerformanceRequest(`before:${key}`, loadBefore);
  const allWork = filter.kind === "all" && !filter.flow_id;
  const loadWalkins = useCallback(async (signal: AbortSignal) => allWork ? fetchPerformanceWalkins(filter, signal) : null, [allWork, filter]);
  const walkins = usePerformanceRequest(`walkins:${key}`, loadWalkins);
  const walkinsByPerson = useMemo(() => walkins.data ? new Map(walkins.data.people.map((row) => [row.user_profile_id, row.total])) : null, [walkins.data]);
  // Follow-ups on each task (0613) load beside the report; a failure only leaves them out.
  const loadFollowUps = useCallback((signal: AbortSignal) => fetchPerformanceFollowUps(filter, signal), [filter]);
  const followUps = usePerformanceRequest(`follow-ups:${key}`, loadFollowUps);
  const refreshAll = useCallback(() => { void followUps.refresh(); return main.refresh(); }, [followUps.refresh, main.refresh]);
  // Realtime only nudges a quiet background refresh, at most every few seconds; the last good
  // numbers stay on screen while it runs.
  useTenantRealtimeRefresh({ tenantId: profile?.tenant_id, topics: REALTIME_TOPICS, refresh: refreshAll, debounceMs: 5000 });

  const open = useCallback<Open>((selector, title, expected, narrow, stageKey) => {
    setSelection({ filter: { ...filter, ...narrow }, selector, title, expected, stageKey });
  }, [filter]);

  const data = main.data;
  const chosen = team && filter.user_profile_id ? data?.employees.find((row) => row.user_profile_id === filter.user_profile_id) : undefined;
  const chosenName = chosen?.employee_name ?? options.data?.employees.find((row) => row.id === filter.user_profile_id)?.name ?? "Selected employee";
  const change = (next: PerformanceFilter) => { setSelection(null); update(next); };
  const openPerson = (row: PerformanceEmployee) => { change({ ...filter, user_profile_id: row.user_profile_id }); window.scrollTo({ top: 0, behavior: "smooth" }); };
  const nameOf = (list: readonly { id: string; name: string }[] | undefined, id: string | undefined, other: string) => id ? list?.find((item) => item.id === id)?.name ?? other : null;

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          {team ? <PageTitle>EM report</PageTitle> : null}
          {team && filter.user_profile_id ? (
            <>
              <button className="inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-gold-secondary" onClick={() => change({ ...filter, user_profile_id: undefined })} type="button"><ArrowLeft aria-hidden className="size-4" />All employees</button>
              <h2 className="break-words text-2xl font-extrabold tracking-[-0.02em]">{chosenName}</h2>
              {chosen ? <p className="text-sm text-task-text-muted">{[chosen.designation_name, chosen.department_name, chosen.branch_name].filter(Boolean).join(" · ")}</p> : null}
            </>
          ) : <h2 className="text-lg font-extrabold tracking-[-0.02em]" id={team ? undefined : "home-reports-heading"}>{team ? "All employees" : "My performance"}</h2>}
          <StatusLine refreshing={main.refreshing} stale={main.stale} updatedAt={main.updatedAt} />
        </div>
        <button className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-task-bg px-4 text-sm font-semibold ring-1 ring-inset ring-task-border disabled:opacity-60 md:min-h-10" disabled={main.loading || main.refreshing} onClick={() => void refreshAll()} type="button">
          <RefreshCw className={`size-4 ${main.refreshing || main.loading ? "animate-spin" : ""}`} /> Refresh
        </button>
      </header>

      <CollapsibleFilters defaultOpen={team && window.innerWidth >= 768} id={team ? "em-report" : "dashboard-performance"} summary={[
        `${PERFORMANCE_PERIOD_LABELS[filter.period]} · ${filter.from} → ${filter.to}`,
        nameOf(options.data?.branches, filter.branch_id, "One branch"),
        nameOf(options.data?.departments, filter.department_id, "One department"),
        nameOf(options.data?.designations, filter.designation_id, "One designation"),
        nameOf(options.data?.employees, filter.user_profile_id, "One person"),
        nameOf(options.data?.flows, filter.flow_id, "One workflow"),
      ].filter(Boolean).join(" · ")}>
        <PerformanceFilters filter={filter} onChange={change} options={options.data} />
      </CollapsibleFilters>
      {options.error ? <p className="text-xs text-task-text-muted">Filter choices could not load; the report still works. <button className="text-task-accent" onClick={() => void options.refresh()} type="button">Retry</button></p> : null}

      {main.error && !data ? (
        <div className="ds-card p-5" role="alert">
          <p className="font-semibold">Performance could not load</p>
          <p className="mt-1 text-sm text-task-text-muted">{main.error}</p>
          <button className="mt-3 inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-task-border px-3 text-sm" onClick={() => void main.refresh()} type="button"><RefreshCw className="size-4" /> Retry</button>
        </div>
      ) : null}
      {main.error && data ? (
        <p className="rounded-2xl bg-tint-amber px-4 py-2.5 text-sm text-tint-amber-ink" role="status">
          {main.error} Showing the numbers from {main.updatedAt ? time(main.updatedAt) : "earlier"}. <button className="font-medium text-task-accent" onClick={() => void main.refresh()} type="button">Retry now</button>
        </p>
      ) : null}

      {main.loading && !data ? <Skeleton /> : null}
      {data ? (
        <div className={`space-y-4 transition-opacity ${main.refreshing ? "opacity-90" : ""}`}>
          {personal ? <EmSheet before={before.data} data={data} filter={filter} followUps={followUps.data?.summary ?? null} onOpen={open} penalty={penalty} walkins={walkins.data} /> : (
            <>
            <TeamDelaySummary employees={data.employees} penalty={penalty}>
              <EmployeeTable
                employees={data.employees}
                onOpenCell={(row, selector, count) => open(selector, row.employee_name, count, { user_profile_id: row.user_profile_id })}
                onOpenEmployee={openPerson}
                penalty={penalty}
                walkins={walkinsByPerson}
              />
            </TeamDelaySummary>
            {followUps.data ? (
              <FollowUpTable
                info="How many times Process Coordinators followed up each task due in this period. Delayed = completed late, or overdue now."
                onOpen={(row, selector, label, count) => open(selector, `${row.name}: ${label}`, count, { user_profile_id: row.id })}
                onPick={(row) => { change({ ...filter, user_profile_id: row.id }); window.scrollTo({ top: 0, behavior: "smooth" }); }}
                rows={followUps.data.employees}
                title="Follow-ups on each employee's tasks"
                who="Employee"
              />
            ) : null}
            </>
          )}
          {personal ? <button aria-expanded={more} className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-task-bg px-4 text-sm font-semibold ring-1 ring-inset ring-task-border" onClick={() => setMore((value) => !value)} type="button">{more ? "Hide details" : "More details"}<ChevronDown aria-hidden className={`size-4 transition-transform ${more ? "rotate-180" : ""}`} /></button> : null}
          {!personal || more ? (
            <>
              <PerformanceOverview data={data} glance={!personal} onOpen={open} />
              <Panel info="Every configured FMS workflow. Click a workflow for stage-wise performance and who is responsible." id="fms-performance" title="FMS performance">
                <FmsPerformance filter={filter} flows={data.flows} onOpen={(selector, title, count, flowId, stageKey) => open(selector, title, count, { flow_id: flowId, kind: "fms" }, stageKey)} />
              </Panel>
              <Comparisons data={data} filter={filter} onOpen={open} onGranularity={(granularity) => update({ ...filter, granularity })} />
            </>
          ) : null}
        </div>
      ) : null}
      {selection ? <RecordsDrawer onClose={() => setSelection(null)} selection={selection} /> : null}
    </div>
  );
}

function StatusLine({ updatedAt, refreshing, stale }: { updatedAt: Date | null; refreshing: boolean; stale: boolean }) {
  return (
    <p aria-live="polite" className="mt-1 flex flex-wrap items-center gap-2 text-xs text-task-text-muted">
      {updatedAt ? <span>Updated {time(updatedAt)} IST</span> : <span>Loading…</span>}
      {refreshing ? <span className="inline-flex items-center gap-1"><RefreshCw className="size-3 animate-spin" /> Refreshing</span> : null}
      {stale ? <span className="rounded-full bg-warning/15 px-2 py-0.5 font-medium text-warning">Not current</span> : null}
      <span>· Updates automatically when work changes</span>
    </p>
  );
}

function Skeleton() {
  return (
    <div aria-label="Loading performance" className="space-y-4" role="status">
      <div className="grid gap-4 lg:grid-cols-2 2xl:grid-cols-[1.6fr_1fr_1fr]">{Array.from({ length: 3 }, (_, i) => <div className={`skeleton h-64 rounded-2xl ${i === 0 ? "lg:col-span-2 2xl:col-span-1" : ""}`} key={i} />)}</div>
      <div className="skeleton h-80 rounded-2xl" />
    </div>
  );
}

// ------------------------------------------------------------------------------------ comparisons

const PERSON_SEGMENTS = [["on_time", "On time"], ["late", "Late"], ["completed_untimed", "No completion time"], ["in_progress", "In progress"], ["pending", "Pending"], ["overdue", "Overdue"]] as const;

function stacked(row: PerformanceCounts) {
  return PERSON_SEGMENTS.map(([key, label]) => ({ key, label, value: row[key] }));
}

function trendLabel(point: PerformanceTrendPoint, granularity: string): string {
  const date = new Date(`${point.bucket_start}T00:00:00+05:30`);
  if (granularity === "month") return date.toLocaleDateString("en-IN", { month: "short", year: "2-digit", timeZone: "Asia/Kolkata" });
  const day = date.toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" });
  return granularity === "week" ? `w/c ${day}` : day;
}

function Comparisons({ data, filter, onOpen, onGranularity }: { data: PerformancePayload; filter: PerformanceFilter; onOpen: Open; onGranularity: (g: "day" | "week" | "month") => void }) {
  const team = filter.scope === "team";
  const rollupRows = (rows: PerformancePayload["branches"], prefix: string): StackedRow[] => rows.map((r) => ({ id: `${prefix}:${r.id ?? "none"}`, label: r.name, segments: stacked(r) }));
  // Branch/department bars narrow the same filter; "No branch/department" rows cannot be
  // expressed as a filter, so their segments open nothing rather than a wrong list.
  const openRollup = (rows: PerformancePayload["branches"], id: string, key: PerformanceRecordSelector, field: "branch_id" | "department_id") => {
    const raw = id.slice(2);
    const row = rows.find((r) => (r.id ?? "none") === raw);
    if (!row || !row.id) return;
    onOpen(key, row.name, selectorCount(row, key), field === "branch_id" ? { branch_id: row.id, department_id: undefined, user_profile_id: undefined } : { department_id: row.id, user_profile_id: undefined });
  };

  return (
    <div className="grid items-start gap-4 xl:grid-cols-2">
      <Panel info={`Assigned work by deadline (${data.granularity}). Cohort measure: each bar is work due in that ${data.granularity}, split by its outcome now.`} title="Task trend">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <Legend items={[["on_time", "On time"], ["late", "Late"], ["completed_untimed", "No completion time"], ["remaining", "Remaining"]]} />
          <div className="flex gap-1 rounded-full bg-tint-slate p-1" role="group" aria-label="Trend interval">
            {(["day", "week", "month"] as const).map((g) => (
              <button aria-pressed={data.granularity === g} className={`min-h-8 rounded-full px-3 text-xs capitalize ${data.granularity === g ? "bg-task-bg font-semibold shadow-card" : "text-task-text-muted"}`} key={g} onClick={() => onGranularity(g)} type="button">{g === "day" ? "Daily" : g === "week" ? "Weekly" : "Monthly"}</button>
            ))}
          </div>
        </div>
        <TrendColumns columns={data.trend.map((p) => ({ label: trendLabel(p, data.granularity), title: trendLabel(p, data.granularity), segments: [{ key: "on_time", label: "On time", value: p.on_time }, { key: "late", label: "Late", value: p.late }, { key: "completed_untimed", label: "No completion time", value: p.completed_untimed }, { key: "remaining", label: "Remaining", value: p.remaining }] }))} />
        <details className="mt-3">
          <summary className="min-h-10 cursor-pointer text-xs text-task-text-muted">Exact values</summary>
          <table className="mt-1 w-full text-xs tabular-nums">
            <thead className="text-task-text-muted"><tr><th className="text-left font-medium">Period</th><th className="text-right font-medium">Due</th><th className="text-right font-medium">On time</th><th className="text-right font-medium">Late</th><th className="text-right font-medium">Remaining</th></tr></thead>
            <tbody>{data.trend.map((p) => <tr className="border-t border-task-border" key={p.bucket_start}><td>{trendLabel(p, data.granularity)}</td><td className="text-right">{p.due}</td><td className="text-right">{p.on_time}</td><td className="text-right">{p.late}</td><td className="text-right">{p.remaining}</td></tr>)}</tbody>
          </table>
        </details>
      </Panel>
      {team ? (
        <>
          {data.branches.length > 1 ? (
            <Panel title="By branch">
              <StackedBars onSelect={(id, key) => openRollup(data.branches, id, key, "branch_id")} rows={rollupRows(data.branches, "b")} />
            </Panel>
          ) : null}
          {data.departments.length > 1 ? (
            <Panel title="By department">
              <StackedBars onSelect={(id, key) => openRollup(data.departments, id, key, "department_id")} rows={rollupRows(data.departments, "d")} />
            </Panel>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
