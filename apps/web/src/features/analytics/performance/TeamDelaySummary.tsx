import { useState, type ReactNode } from "react";
import { AlertTriangle, CheckCircle2, Clock3, Gavel } from "lucide-react";
import { hasDelayedWork, taskPenaltyPoints, teamDelaySummary, type PerformanceEmployee, type TaskPenaltySettings } from "@jewelos/core";

const PREVIEW = 12;

/**
 * The director's one-glance answer for the chosen period: how many people are
 * on track, how many have delays, and a table of everyone with work due:
 * delayed people first, in red, then those on time, with penalty points.
 * Counts are the same performance buckets as the employee table below.
 */
export function TeamDelaySummary({ employees, onOpenEmployee, penalty }: Readonly<{
  employees: readonly PerformanceEmployee[];
  onOpenEmployee: (row: PerformanceEmployee) => void;
  penalty: TaskPenaltySettings;
}>) {
  const summary = teamDelaySummary(employees, penalty);
  const rows = employees
    .filter((row) => row.assigned > 0 || row.overdue > 0)
    .map((row) => ({ row, delayed: hasDelayedWork(row), points: taskPenaltyPoints(row, penalty), notDone: row.pending + row.in_progress + row.overdue }))
    .sort((a, b) => Number(b.delayed) - Number(a.delayed) || b.points - a.points || b.row.overdue - a.row.overdue || a.row.employee_name.localeCompare(b.row.employee_name));
  const [showAll, setShowAll] = useState(false);
  const visible = showAll ? rows : rows.slice(0, PREVIEW);
  return (
    <section aria-labelledby="team-delay-heading" className="ds-card p-4 shadow-card sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold" id="team-delay-heading">Who is on time, who is delayed</h2>
          <p className="mt-0.5 text-sm text-task-text-muted">
            {summary.withWork ? `${summary.withWork} ${summary.withWork === 1 ? "person had" : "people had"} work due in this period.` : "Nobody had work due in this period."}
            {" "}Penalty points: {penalty.pointsPerLateTask} per delayed task, {penalty.pointsPerOverdueTask} per overdue task.
          </p>
        </div>
      </div>
      <dl className="mt-3 grid grid-cols-2 gap-2 lg:grid-cols-4">
        <Figure icon={<CheckCircle2 aria-hidden className="size-4 text-success" />} label="People on track" value={summary.onTrack} />
        <Figure danger={summary.withDelays > 0} icon={<AlertTriangle aria-hidden className="size-4 text-task-overdue" />} label="People with delays" value={summary.withDelays} />
        <Figure icon={<Clock3 aria-hidden className="size-4 text-gold-secondary" />} label="Tasks done on time" sub={`${summary.late} delayed · ${summary.overdue} overdue`} value={summary.onTime} />
        <Figure danger={summary.penaltyPoints > 0} icon={<Gavel aria-hidden className="size-4 text-task-overdue" />} label="Penalty points" value={summary.penaltyPoints} />
      </dl>
      {rows.length ? (
        <div className="mt-4">
          <div className="overflow-x-auto rounded-xl border border-task-border">
            <table aria-label="Who is on time and who is delayed" className="w-full min-w-[46rem] text-left text-sm">
              <thead className="bg-task-muted text-[0.6875rem] uppercase tracking-wider text-task-text-muted">
                <tr>
                  <th className="px-3 py-2 font-semibold" scope="col">Person</th>
                  <th className="px-3 py-2 font-semibold" scope="col">Status</th>
                  <th className="px-3 py-2 text-right font-semibold" scope="col">Work due</th>
                  <th className="px-3 py-2 text-right font-semibold" scope="col">Done on time</th>
                  <th className="px-3 py-2 text-right font-semibold" scope="col">Delayed</th>
                  <th className="px-3 py-2 text-right font-semibold" scope="col">Overdue</th>
                  <th className="px-3 py-2 text-right font-semibold" scope="col">Not done</th>
                  <th className="px-3 py-2 text-right font-semibold" scope="col">Penalty pts</th>
                </tr>
              </thead>
              <tbody>
                {visible.map(({ row, delayed, points, notDone }) => (
                  <tr className={`border-t border-task-border ${delayed ? "bg-task-overdue/5" : ""}`} data-delayed={delayed || undefined} key={row.user_profile_id}>
                    <th className={`px-3 py-2 font-medium ${delayed ? "border-l-[3px] border-l-task-overdue" : ""}`} scope="row">
                      <button className={`block text-left hover:underline ${delayed ? "font-semibold text-task-overdue" : ""}`} onClick={() => onOpenEmployee(row)} title={`Open ${row.employee_name}'s report`} type="button">{row.employee_name}</button>
                      <span className="block text-xs font-normal text-task-text-muted">{row.department_name ?? row.branch_name ?? ""}</span>
                    </th>
                    <td className="px-3 py-2">
                      {delayed
                        ? <span className="inline-flex rounded-full bg-task-overdue/10 px-2 py-0.5 text-xs font-semibold text-task-overdue">Delayed</span>
                        : <span className="inline-flex rounded-full bg-success/10 px-2 py-0.5 text-xs font-semibold text-success">On time</span>}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">{row.assigned}</td>
                    <td className={`px-3 py-2 text-right tabular-nums ${row.on_time ? "text-success" : "text-task-text-muted"}`}>{row.on_time}</td>
                    <td className={`px-3 py-2 text-right tabular-nums ${row.late ? "font-semibold text-warning" : "text-task-text-muted"}`}>{row.late}</td>
                    <td className={`px-3 py-2 text-right tabular-nums ${row.overdue ? "font-semibold text-task-overdue" : "text-task-text-muted"}`}>{row.overdue}</td>
                    <td className={`px-3 py-2 text-right tabular-nums ${notDone ? "" : "text-task-text-muted"}`}>{notDone}</td>
                    <td className={`px-3 py-2 text-right tabular-nums ${points ? "font-semibold text-task-overdue" : "text-task-text-muted"}`}>{points}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {rows.length > PREVIEW ? (
            <button className="mt-2 min-h-10 rounded-lg border border-task-border px-3 text-sm font-medium" onClick={() => setShowAll((value) => !value)} type="button">
              {showAll ? `Show first ${PREVIEW}` : `View all ${rows.length}`}
            </button>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

function Figure({ danger = false, icon, label, sub, value }: Readonly<{ danger?: boolean; icon: ReactNode; label: string; sub?: string; value: number }>) {
  return (
    <div className={`flex flex-col rounded-xl border px-3 py-2.5 ${danger ? "border-task-overdue/40 bg-task-overdue/5" : "border-task-border"}`}>
      <dt className="flex items-center gap-1.5 text-xs font-medium text-task-text-muted">{icon}{label}</dt>
      <dd className={`mt-1 text-2xl font-semibold tabular-nums ${danger ? "text-task-overdue" : ""}`}>{value.toLocaleString("en-IN")}</dd>
      {sub ? <dd className="text-[0.6875rem] text-task-text-muted">{sub}</dd> : null}
    </div>
  );
}
