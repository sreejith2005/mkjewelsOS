import type { ReactNode } from "react";
import { AlertTriangle, CheckCircle2, Gavel } from "@/components/icons";
import { teamDelaySummary, type PerformanceEmployee, type TaskPenaltySettings } from "@jewelos/core";

/**
 * The director's one-glance answer for the chosen period: how many people are
 * on track, how many have delays and the penalty points, above the one people
 * table (EmployeeTable, passed as children: delayed people first, in red; a
 * name opens that person's full report). Task totals are in the period cards,
 * so they are not repeated here (owner, 2026-12-09: no duplicate reports).
 */
export function TeamDelaySummary({ children, employees, penalty }: Readonly<{
  children?: ReactNode;
  employees: readonly PerformanceEmployee[];
  penalty: TaskPenaltySettings;
}>) {
  const summary = teamDelaySummary(employees, penalty);
  return (
    <section aria-labelledby="team-delay-heading" className="ds-card p-4 shadow-card sm:p-5">
      <div className="min-w-0">
        <h2 className="text-lg font-extrabold tracking-[-0.02em]" id="team-delay-heading">Who is on time, who is delayed</h2>
        <p className="mt-0.5 text-sm text-task-text-muted">
          {summary.withWork ? `${summary.withWork} ${summary.withWork === 1 ? "person had" : "people had"} work due in this period.` : "Nobody had work due in this period."}
          {" "}Penalty points: {penalty.pointsPerLateTask} per delayed task, {penalty.pointsPerOverdueTask} per overdue task. Click a name for their full report, or any number for the matching tasks.
        </p>
      </div>
      <dl className="mt-3 grid grid-cols-3 gap-2">
        <Figure icon={<CheckCircle2 aria-hidden className="size-4 text-success" />} label="People on track" value={summary.onTrack} />
        <Figure danger={summary.withDelays > 0} icon={<AlertTriangle aria-hidden className="size-4 text-task-overdue" />} label="People with delays" sub={`${summary.late} delayed · ${summary.overdue} overdue tasks`} value={summary.withDelays} />
        <Figure danger={summary.penaltyPoints > 0} icon={<Gavel aria-hidden className="size-4 text-task-overdue" />} label="Penalty points" value={summary.penaltyPoints} />
      </dl>
      {children ? <div className="mt-4">{children}</div> : null}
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
