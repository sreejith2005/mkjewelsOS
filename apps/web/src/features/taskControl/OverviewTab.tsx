import { AlertTriangle, ArrowRight } from "@/components/icons";
import { Panel } from "@/features/analytics/components";
import type { EmployeeProgress, EmployeeProgressRow } from "@/features/analytics/types";
import type { EvidenceWorkspace } from "@/features/taskEvidence/types";
import { formatTaskPerformanceScore, TASK_DELAYED_SCORE_LABEL, TASK_PENDING_SCORE_LABEL, type PerformanceRecordSelector } from "@jewelos/core";
import { ProgressTable, ScoreText, StatTile } from "./panels";
import { delayedScore, needsAttention, pendingScore, totals, type TaskControlTab } from "./filters";

const ATTENTION_LIMIT = 8;
const EVIDENCE_GAP_LIMIT = 5;

const dateTime = (value: string | null) =>
  value ? new Date(value).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : "—";

/**
 * Every figure here counts assignments: one person on one piece of work, FMS included, from the
 * one answer the People, branch and department tables use (get_employee_task_progress, 0618). A
 * shared task counts for each person doing it; "unique tasks" under the first tile counts it once.
 * Only evidence is counted by task, because a file belongs to the task and not to a person.
 */
export function OverviewTab({
  progress,
  evidence,
  onOpenEvidence,
  onOpenRecords,
  onSelectUser,
  onOpenTab,
}: {
  /** The tasks that still owe a file, in the Tasks tab. */
  onOpenEvidence?: (() => void) | undefined;
  /** The assignments behind a figure; absent for people without team performance access. */
  onOpenRecords?: ((selector: PerformanceRecordSelector, title: string, expected: number) => void) | undefined;
  progress: EmployeeProgress;
  evidence: EvidenceWorkspace;
  onSelectUser: (row: EmployeeProgressRow) => void;
  onOpenTab: (tab: TaskControlTab) => void;
}) {
  const stats = evidence.stats;
  const behind = needsAttention(progress.employees);
  const people = totals(progress.employees);
  const summary = progress.summary;
  const peoplePending = pendingScore(people);
  const number = (value: number) => value.toLocaleString("en-IN");
  const open = (selector: PerformanceRecordSelector, title: string, expected: number) => onOpenRecords ? () => onOpenRecords(selector, title, expected) : undefined;
  const peopleDelayed = delayedScore(people);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-7" data-focus-stats="">
        <StatTile hint={summary ? `${number(summary.unique_tasks)} unique ${summary.unique_tasks === 1 ? "task" : "tasks"}` : "One person on one task"} label="Assigned" onOpen={open("assigned", "Assigned work", people.assigned)} value={number(people.assigned)} />
        <StatTile hint={summary ? [`${number(summary.on_time)} on time`, `${number(summary.late)} late`, summary.completed_untimed ? `${number(summary.completed_untimed)} no time` : null].filter(Boolean).join(" · ") : "Marked complete"} label="Completed" onOpen={open("completed", "Completed work", people.completed)} tone="good" value={number(people.completed)} />
        <StatTile hint={summary ? `${number(summary.pending + summary.in_progress)} not yet due` : "Still open"} label="Remaining" onOpen={open("remaining", "Remaining work", people.remaining)} value={number(people.remaining)} />
        <StatTile hint="Past the deadline, still open" label="Overdue" onOpen={open("overdue", "Overdue work", people.overdue)} tone={people.overdue > 0 ? "bad" : "good"} value={number(people.overdue)} />
        <StatTile hint="Completed ÷ assigned, minus 100" label={TASK_PENDING_SCORE_LABEL} tone={peoplePending === null ? "neutral" : "bad"} value={formatTaskPerformanceScore(peoplePending)} />
        <StatTile hint="On time ÷ completed, minus 100" label={TASK_DELAYED_SCORE_LABEL} onOpen={summary ? open("late", "Completed late", summary.late) : undefined} tone={peopleDelayed === null ? "neutral" : "bad"} value={formatTaskPerformanceScore(peopleDelayed)} />
        <StatTile hint="Tasks with no file yet" label="Awaiting evidence" onOpen={onOpenEvidence} tone={stats.upload_tasks_awaiting_evidence > 0 ? "warn" : "good"} value={stats.upload_tasks_awaiting_evidence.toLocaleString("en-IN")} />
      </div>

      <Panel
        description={`${behind.length} of ${progress.employees.length} people in scope still owe work.`}
        title="Needs attention"
      >
        {behind.length === 0 ? (
          <p className="py-6 text-center text-sm text-success">Everyone in this scope has cleared their assigned work.</p>
        ) : (
          <>
            <ul className="grid gap-2 2xl:grid-cols-2">
              {behind.slice(0, ATTENTION_LIMIT).map((row) => (
                <li key={row.user_profile_id}>
                  <button
                    className="flex w-full items-center gap-3 rounded-lg border border-task-border px-3 py-2 text-left hover:bg-gold/5"
                    onClick={() => onSelectUser(row)}
                    type="button"
                  >
                    {row.overdue > 0 ? <AlertTriangle className="size-4 shrink-0 text-task-overdue" /> : <span className="size-4 shrink-0" />}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">{row.employee_name}</span>
                      <span className="block truncate text-xs text-task-text-muted">
                        {row.branch_name}{row.department_name ? ` · ${row.department_name}` : ""}
                      </span>
                    </span>
                    <span className="shrink-0 text-right text-xs">
                      <span className={row.overdue > 0 ? "font-semibold text-task-overdue" : "text-task-text-muted"}>{row.overdue} overdue</span>
                      <span className="block text-task-text-muted">{row.remaining} of {row.assigned} left</span>
                    </span>
                    <ScoreText className="w-16 shrink-0 text-right text-xs" value={pendingScore(row)} />
                  </button>
                </li>
              ))}
            </ul>
            {behind.length > ATTENTION_LIMIT ? (
              <button className="mt-3 inline-flex items-center gap-1 text-xs font-semibold text-gold-secondary hover:underline" onClick={() => onOpenTab("people")} type="button">
                See all {behind.length} people <ArrowRight className="size-3" />
              </button>
            ) : null}
          </>
        )}
      </Panel>

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="By branch">
          <ProgressTable columns={["Branch"]} empty="No task data in this range." head={(row) => <td className="px-2 py-2 font-medium">{row.branch_name}</td>} rows={progress.branches} />
        </Panel>
        <Panel title="By department">
          <ProgressTable columns={["Department"]} empty="No task data in this range." head={(row) => <td className="px-2 py-2 font-medium">{row.department_name ?? "No department"}</td>} rows={progress.departments} />
        </Panel>
      </div>

      <Panel
        description={`${evidence.missing_total.toLocaleString("en-IN")} upload-required task${evidence.missing_total === 1 ? "" : "s"} still owe a file.`}
        title="Evidence gaps"
      >
        {evidence.missing.length === 0 ? (
          <p className="py-6 text-center text-sm text-success">Every upload-required task in this range has a file.</p>
        ) : (
          <>
            <ul className="flex flex-col gap-2">
              {evidence.missing.slice(0, EVIDENCE_GAP_LIMIT).map((row) => (
                <li className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-task-border px-3 py-2" key={row.task_id}>
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium">{row.task_title}</span>
                    <span className="block truncate text-xs text-task-text-muted">{row.assignee_names ?? "Unassigned"} · due {dateTime(row.due_datetime ?? row.planned_datetime)}</span>
                  </span>
                  <span className={`shrink-0 text-xs ${row.overdue ? "font-semibold text-task-overdue" : "text-warning"}`}>{row.overdue ? "Overdue, no file" : "No file yet"}</span>
                </li>
              ))}
            </ul>
            <button className="mt-3 inline-flex items-center gap-1 text-xs font-semibold text-gold-secondary hover:underline" onClick={() => onOpenTab("tasks")} type="button">
              Open the full task list <ArrowRight className="size-3" />
            </button>
          </>
        )}
      </Panel>
    </div>
  );
}
