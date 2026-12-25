import { useMemo, useState } from "react";
import { PersonAvatar } from "@/features/profile/PersonAvatar";
import { ArrowDown, ArrowUp, Search } from "@/components/icons";
import {
  DEFAULT_TASK_PENALTY_SETTINGS,
  formatTaskPerformanceScore,
  hasDelayedWork,
  performanceAttentionOrder,
  performanceScores,
  TASK_DELAYED_SCORE_LABEL,
  TASK_PENDING_SCORE_LABEL,
  taskPenaltyPoints,
  type PerformanceEmployee,
  type PerformanceRecordSelector,
  type TaskPenaltySettings,
} from "@jewelos/core";

type SortKey = "attention" | "employee_name" | "designation_name" | "branch_name" | "department_name" | "walkins" | "assigned" | "completed" | "inProgress" | "pending" | "overdue" | "remaining" | "pendingScore" | "onTime" | "late" | "delayedScore" | "penalty";

type Column = { key: SortKey; label: string; selector?: PerformanceRecordSelector; numeric?: boolean; tone?: "bad" | "good" | "warn" };

const COLUMNS: Column[] = [
  { key: "employee_name", label: "Employee" },
  { key: "designation_name", label: "Designation" },
  { key: "branch_name", label: "Branch" },
  { key: "department_name", label: "Department" },
  { key: "assigned", label: "Total task", selector: "assigned", numeric: true },
  { key: "completed", label: "Done", selector: "completed", numeric: true, tone: "good" },
  { key: "inProgress", label: "In progress", selector: "in_progress", numeric: true },
  { key: "pending", label: "Pending", selector: "pending", numeric: true },
  { key: "overdue", label: "Overdue", selector: "overdue", numeric: true, tone: "bad" },
  { key: "remaining", label: "Not done", selector: "remaining", numeric: true },
  { key: "pendingScore", label: TASK_PENDING_SCORE_LABEL, numeric: true },
  { key: "onTime", label: "On time", selector: "on_time", numeric: true, tone: "good" },
  { key: "late", label: "Delayed", selector: "late", numeric: true, tone: "warn" },
  { key: "delayedScore", label: TASK_DELAYED_SCORE_LABEL, numeric: true },
  { key: "penalty", label: "Penalty pts", numeric: true },
];

/** Walk-ins handled, when the CRM's counts have loaded (0607). */
const WALKINS: Column = { key: "walkins", label: "Walk-ins", numeric: true };

const PREVIEW = 10;

export function EmployeeTable({
  employees,
  onOpenEmployee,
  onOpenCell,
  penalty = DEFAULT_TASK_PENALTY_SETTINGS,
  walkins = null,
}: {
  walkins?: ReadonlyMap<string, number> | null | undefined;
  employees: PerformanceEmployee[];
  /** Points per delayed task (Settings › Task penalty points, migration 0517). */
  penalty?: TaskPenaltySettings | undefined;
  onOpenEmployee: (row: PerformanceEmployee) => void;
  onOpenCell: (row: PerformanceEmployee, selector: PerformanceRecordSelector, count: number) => void;
}) {
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: "attention", desc: true });
  const [showAll, setShowAll] = useState(false);
  const [hideIdle, setHideIdle] = useState(false);
  const [onlyDelayed, setOnlyDelayed] = useState(false);

  const columns = walkins ? [...COLUMNS, WALKINS] : COLUMNS;

  const rows = useMemo(() => {
    const term = query.trim().toLowerCase();
    const filtered = employees.filter((row) =>
      (!hideIdle || row.assigned > 0) &&
      (!onlyDelayed || hasDelayedWork(row)) &&
      (!term || `${row.employee_name} ${row.designation_name ?? ""} ${row.branch_name ?? ""} ${row.department_name ?? ""}`.toLowerCase().includes(term)));
    const derive = (row: PerformanceEmployee) => ({ ...performanceScores(row), penalty: taskPenaltyPoints(row, penalty), walkins: walkins?.get(row.user_profile_id) ?? 0 });
    if (sort.key === "attention") return performanceAttentionOrder(filtered).map((row) => ({ row, derived: derive(row) }));
    const withScores = filtered.map((row) => ({ row, derived: derive(row) }));
    const value = (item: (typeof withScores)[number]): string | number | null => {
      const key = sort.key;
      if (key === "employee_name" || key === "designation_name" || key === "branch_name" || key === "department_name") return item.row[key] ?? "";
      if (key === "attention") return null;
      return item.derived[key];
    };
    return withScores.sort((left, right) => {
      const a = value(left);
      const b = value(right);
      // "No data" scores always sink to the bottom whatever the direction.
      if (a === null || b === null) return a === null && b === null ? 0 : a === null ? 1 : -1;
      const order = typeof a === "number" && typeof b === "number" ? a - b : String(a).localeCompare(String(b));
      return (sort.desc ? -order : order) || left.row.employee_name.localeCompare(right.row.employee_name);
    });
  }, [employees, query, sort, hideIdle, onlyDelayed, penalty, walkins]);

  const visible = showAll ? rows : rows.slice(0, PREVIEW);
  const toggle = (key: SortKey) =>
    setSort((old) => (old.key === key ? { key, desc: !old.desc } : { key, desc: !["employee_name", "designation_name", "branch_name", "department_name", "pendingScore", "delayedScore"].includes(key) }));

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <label className="relative min-w-0 flex-1 sm:max-w-xs">
          <span className="sr-only">Search employees</span>
          <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-task-text-muted" />
          <input className="task-field min-h-10 w-full pl-9" onChange={(e) => setQuery(e.target.value)} placeholder="Search employee, branch, department" type="search" value={query} />
        </label>
        <label className="flex min-h-10 items-center gap-2 text-xs text-task-text-muted">
          <input checked={hideIdle} onChange={(e) => setHideIdle(e.target.checked)} type="checkbox" />
          Hide people with no work due
        </label>
        <label className="flex min-h-10 items-center gap-2 text-xs text-task-text-muted">
          <input checked={onlyDelayed} onChange={(e) => setOnlyDelayed(e.target.checked)} type="checkbox" />
          Only people with delays
        </label>
        {sort.key !== "attention" ? (
          <button className="min-h-10 rounded-lg px-2 text-xs font-medium text-task-accent" onClick={() => setSort({ key: "attention", desc: true })} type="button">Sort by attention</button>
        ) : null}
      </div>
      <div className="overflow-x-auto rounded-xl border border-task-border">
        <table className="w-full min-w-[64rem] text-left text-xs">
          <thead className="bg-task-muted text-[0.6875rem]r text-task-text-muted">
            <tr>
              {columns.map((column) => (
                <th aria-sort={sort.key === column.key ? (sort.desc ? "descending" : "ascending") : "none"} className={`whitespace-nowrap px-2.5 py-2 font-semibold ${column.numeric ? "text-right" : ""} ${column.key === "employee_name" ? "sticky left-0 z-10 bg-task-muted" : ""}`} key={column.key} scope="col">
                  <button className={`inline-flex items-center gap-1 ${column.numeric ? "flex-row-reverse" : ""}`} onClick={() => toggle(column.key)} type="button">
                    {column.label}
                    {sort.key === column.key ? (sort.desc ? <ArrowDown className="size-3" /> : <ArrowUp className="size-3" />) : null}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visible.map(({ row, derived }) => {
              const delayed = hasDelayedWork(row);
              return (
              <tr className={`border-t border-task-border ${delayed ? "bg-task-overdue/5 hover:bg-task-overdue/10" : "hover:bg-task-muted/60"}`} data-delayed={delayed || undefined} key={row.user_profile_id}>
                <th className={`sticky left-0 z-10 max-w-[13rem] bg-task-bg px-2.5 py-2 text-left font-medium ${delayed ? "border-l-[3px] border-l-task-overdue shadow-[inset_0_0_0_100rem_rgb(var(--color-task-overdue)/0.05)]" : ""}`} scope="row">
                  <button className={`flex max-w-full items-center gap-2 text-left hover:text-task-accent hover:underline ${delayed ? "font-semibold text-task-overdue" : ""}`} onClick={() => onOpenEmployee(row)} title={`Open ${row.employee_name}'s performance${delayed ? " (has delayed work)" : ""}`} type="button">
                    <PersonAvatar id={row.user_profile_id} name={row.employee_name} size={26} /><span className="truncate">{row.employee_name}</span>
                  </button>
                  {delayed ? <span className="sr-only"> (has delayed work)</span> : null}
                  {!row.active ? <span className="text-[0.625rem] font-normal text-task-text-muted">No longer active</span> : null}
                </th>
                <td className="whitespace-nowrap px-2.5 py-2 text-task-text-muted">{row.designation_name ?? "—"}</td>
                <td className="whitespace-nowrap px-2.5 py-2 text-task-text-muted">{row.branch_name ?? "—"}</td>
                <td className="whitespace-nowrap px-2.5 py-2 text-task-text-muted">{row.department_name ?? "—"}</td>
                {columns.slice(4).map((column) => {
                  if (column.key === "pendingScore" || column.key === "delayedScore") {
                    const score = derived[column.key];
                    return <td className={`whitespace-nowrap px-2.5 py-2 text-right tabular-nums ${score === null ? "text-task-text-muted" : "font-semibold text-task-overdue"}`} key={column.key}>{formatTaskPerformanceScore(score)}</td>;
                  }
                  if (column.key === "penalty") {
                    return <td className={`whitespace-nowrap px-2.5 py-2 text-right tabular-nums ${derived.penalty ? "font-semibold text-task-overdue" : "text-task-text-muted"}`} key={column.key} title={`${row.late} delayed × ${penalty.pointsPerLateTask} + ${row.overdue} overdue × ${penalty.pointsPerOverdueTask}`}>{derived.penalty}</td>;
                  }
                  const count = derived[column.key as "assigned"];
                  const tone = count > 0 && column.tone === "bad" ? "font-semibold text-task-overdue" : count > 0 && column.tone === "warn" ? "text-warning" : count > 0 && column.tone === "good" ? "text-success" : count === 0 ? "text-task-text-muted" : "";
                  return (
                    <td className="px-1 py-1 text-right" key={column.key}>
                      {count > 0 && column.selector ? (
                        <button className={`min-h-8 min-w-8 rounded-md px-1.5 tabular-nums hover:bg-tint-gold hover:underline ${tone}`} onClick={() => onOpenCell(row, column.selector!, count)} title={`Open ${row.employee_name}: ${column.label}`} type="button">
                          {count.toLocaleString("en-IN")}
                        </button>
                      ) : <span className={`px-1.5 tabular-nums ${tone}`}>{count}</span>}
                    </td>
                  );
                })}
              </tr>
              );
            })}
            {!visible.length ? <tr><td className="px-3 py-8 text-center text-sm text-task-text-muted" colSpan={columns.length}>No employees match.</td></tr> : null}
          </tbody>
        </table>
      </div>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-task-text-muted">
        <span>{rows.length} employee{rows.length === 1 ? "" : "s"} · one row is one person; a task shared by two people counts for both. Done includes any completion without a recorded time, so On time + Delayed can be less than Done. Rows in red have delayed or overdue work; penalty points = delayed × {penalty.pointsPerLateTask} + overdue × {penalty.pointsPerOverdueTask}.</span>
        {rows.length > PREVIEW ? (
          <button className="min-h-10 rounded-lg border border-task-border px-3 font-medium text-task-text" onClick={() => setShowAll(!showAll)} type="button">
            {showAll ? "Show first 10" : `View all ${rows.length}`}
          </button>
        ) : null}
      </div>
    </div>
  );
}
