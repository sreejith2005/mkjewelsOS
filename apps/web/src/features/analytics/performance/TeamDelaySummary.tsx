import type { ReactNode } from "react";
import { AlertTriangle, CheckCircle2, Clock3, Gavel } from "lucide-react";
import { hasDelayedWork, taskPenaltyPoints, teamDelaySummary, type PerformanceEmployee, type TaskPenaltySettings } from "@jewelos/core";

/**
 * The director's one-glance answer for the chosen period: how many people are
 * on track, how many have delays (in red, by name), and the penalty points those
 * delays add up to. Counts are the same performance buckets as the table below.
 */
export function TeamDelaySummary({ employees, onOpenEmployee, penalty }: Readonly<{
  employees: readonly PerformanceEmployee[];
  onOpenEmployee: (row: PerformanceEmployee) => void;
  penalty: TaskPenaltySettings;
}>) {
  const summary = teamDelaySummary(employees, penalty);
  const delayed = employees
    .filter((row) => hasDelayedWork(row))
    .map((row) => ({ row, points: taskPenaltyPoints(row, penalty) }))
    .sort((a, b) => b.points - a.points || b.row.overdue - a.row.overdue || a.row.employee_name.localeCompare(b.row.employee_name));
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
      {delayed.length ? (
        <div className="mt-4">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-task-overdue">People with delays</h3>
          <ul aria-label="People with delays" className="mt-2 flex flex-wrap gap-2">
            {delayed.map(({ row, points }) => (
              <li key={row.user_profile_id}>
                <button className="inline-flex min-h-10 items-center gap-2 rounded-full border border-task-overdue/40 bg-task-overdue/10 px-3 text-sm font-semibold text-task-overdue transition-colors hover:bg-task-overdue/15" onClick={() => onOpenEmployee(row)} title={`Open ${row.employee_name}'s report`} type="button">
                  {row.employee_name}
                  <span className="text-xs font-medium">{[row.overdue ? `${row.overdue} overdue` : "", row.late ? `${row.late} delayed` : ""].filter(Boolean).join(" · ")} · {points} pts</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : summary.withWork ? <p className="mt-4 rounded-xl border border-success/30 bg-success/10 px-3 py-2 text-sm font-medium text-success">Everyone with work in this period is on time.</p> : null}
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
