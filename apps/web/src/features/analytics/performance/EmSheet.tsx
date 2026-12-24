import { useCallback, type ReactNode } from "react";
import { CheckCircle2, ClipboardList, Clock3, Hourglass, TimerOff, UsersThree, AlertTriangle } from "@/components/icons";
import {
  emKindRows,
  formatTaskPerformanceScore,
  performanceScores,
  selectorCount,
  taskPenaltyPoints,
  TASK_DELAYED_SCORE_LABEL,
  TASK_PENDING_SCORE_LABEL,
  type PerformanceCounts,
  type PerformanceFilter,
  type PerformancePayload,
  type PerformanceRecordSelector,
  type PerformanceWalkins,
  type TaskPenaltySettings,
} from "@jewelos/core";
import { followedUpText, type FollowUpCounts } from "@jewelos/core/analytics/followUps";
import { fetchTaskPerformanceRecords } from "@jewelos/data/analytics/index";
import { KpiCard } from "@/components/ds";
import { Panel } from "../components";
import { FollowUpFigures } from "../FollowUps";
import { usePerformanceRequest } from "./usePerformanceRequest";
import { swatchStyle } from "./charts";
import { performanceRecordPath } from "./RecordsDrawer";

export type Open = (selector: PerformanceRecordSelector, title: string, expected?: number, narrow?: Partial<PerformanceFilter>, stageKey?: string) => void;
const number = (value: number) => value.toLocaleString("en-IN");

const COLUMNS: ReadonlyArray<readonly [PerformanceRecordSelector, string, string]> = [
  ["assigned", "Total", ""], ["completed", "Completed", "text-success"], ["on_time", "On time", "text-success"], ["late", "Delayed", "text-warning"],
  ["remaining", "Not done", ""], ["overdue", "Overdue", "font-semibold text-task-overdue"],
];

/**
 * One person's performance for the period: what is read out in the Executive Performance Meeting, and what a person
 * sees of their own on Home (owner 2026-12-23). The counts are the performance report's; the two scores and the
 * penalty points are Task Control's own functions, so every screen shows the same numbers.
 */
export function EmSheet({ before, data, filter, followUps, onOpen, penalty, walkins }: Readonly<{
  /** The period before, when it has loaded. */
  before: PerformancePayload | null; data: PerformancePayload; filter: PerformanceFilter; onOpen: Open; penalty: TaskPenaltySettings;
  /** Follow-ups on these tasks (0613), when they have loaded. */
  followUps: FollowUpCounts | null; walkins: PerformanceWalkins | null;
}>) {
  const d = performanceScores(data.summary);
  const was = before && before.summary.assigned > 0 ? before.summary : null;
  const wasScores = was ? performanceScores(was) : null;
  const points = taskPenaltyPoints(data.summary, penalty);
  const kinds = emKindRows(data.kinds);
  const card = (icon: typeof ClipboardList, label: string, selector: PerformanceRecordSelector, sub: ReactNode, featured = false) =>
    <KpiCard featured={featured} icon={icon} label={label} onClick={() => onOpen(selector, label, selectorCount(data.summary, selector))} sub={sub} value={selectorCount(data.summary, selector) ?? 0} />;
  const earlier = (value: string | number | null | undefined) => was && value !== null && value !== undefined ? `Before: ${typeof value === "number" ? number(value) : value}` : null;
  const share = (part: number, whole: number) => whole ? `${Math.round((part / whole) * 100)}% of ${number(whole)}` : null;
  return (
    <div className="min-w-0 space-y-4">
      <section aria-label="Performance figures" className="grid grid-cols-2 gap-3 md:grid-cols-3 2xl:grid-cols-6">
        {card(ClipboardList, "Total tasks", "assigned", earlier(was?.assigned) ?? `${data.from} to ${data.to}`, true)}
        {card(CheckCircle2, "Completed", "completed", share(d.completed, d.assigned) ?? "Nothing due")}
        {card(Clock3, "Completed on time", "on_time", share(d.onTime, d.completed) ?? "Nothing completed")}
        {card(TimerOff, "Completed late", "late", share(d.late, d.completed) ?? "Nothing completed")}
        {card(Hourglass, "Not done", "remaining", share(d.remaining, d.assigned) ?? "Nothing due")}
        {card(AlertTriangle, "Overdue", "overdue", "Past the deadline, still open")}
      </section>

      <section aria-label="Scores" className="ds-card grid gap-4 p-4 sm:grid-cols-3 sm:p-5">
        <Score formula="Completed ÷ total × 100 − 100" label={TASK_PENDING_SCORE_LABEL} was={earlier(wasScores ? formatTaskPerformanceScore(wasScores.pendingScore) : null)} value={formatTaskPerformanceScore(d.pendingScore)} bad={(d.pendingScore ?? 0) < 0} />
        <Score formula="On time ÷ completed × 100 − 100" label={TASK_DELAYED_SCORE_LABEL} was={earlier(wasScores ? formatTaskPerformanceScore(wasScores.delayedScore) : null)} value={formatTaskPerformanceScore(d.delayedScore)} bad={(d.delayedScore ?? 0) < 0} />
        <Score formula={`Completed late × ${penalty.pointsPerLateTask} + overdue × ${penalty.pointsPerOverdueTask}`} label="Penalty points" was={earlier(was ? taskPenaltyPoints(was, penalty) : null)} value={number(points)} bad={points > 0} />
      </section>

      {kinds.length || walkins?.total ? (
        <Panel title="By type of work">
          {kinds.length ? (
            <div className="overflow-x-auto">
              <table aria-label="By type of work" className="w-full min-w-[38rem] text-sm tabular-nums">
                <thead className="text-xs text-task-text-muted"><tr><th className="py-2 pr-2 text-left font-semibold" scope="col">Type</th>{COLUMNS.map(([key, label]) => <th className="px-2 py-2 text-right font-semibold" key={key} scope="col">{label}</th>)}<th className="px-2 py-2 text-right font-semibold" scope="col">{TASK_PENDING_SCORE_LABEL}</th><th className="py-2 pl-2 text-right font-semibold" scope="col">{TASK_DELAYED_SCORE_LABEL}</th></tr></thead>
                <tbody>
                  {kinds.map((row) => <KindRow counts={row.counts} key={row.label} label={row.label} onOpen={(selector, title) => onOpen(selector, `${row.label}: ${title}`, selectorCount(row.counts, selector), { kind: row.filter })} />)}
                  {kinds.length > 1 ? <KindRow counts={data.summary} label="Total" onOpen={(selector, title) => onOpen(selector, title, selectorCount(data.summary, selector))} total /> : null}
                </tbody>
              </table>
            </div>
          ) : null}
          {walkins?.total ? (
            <dl aria-label="Walk-ins" className="mt-3 flex flex-wrap items-center gap-x-6 gap-y-2 rounded-2xl bg-task-muted px-4 py-3 text-sm">
              <div className="flex items-center gap-2"><UsersThree aria-hidden className="size-5 text-gold-secondary" /><dt className="font-semibold">Walk-ins</dt><dd className="text-lg font-extrabold tabular-nums">{number(walkins.total)}</dd></div>
              <div className="flex items-baseline gap-1.5"><dt className="text-task-text-muted">Bought</dt><dd className="font-semibold tabular-nums text-success">{number(walkins.bought)}</dd></div>
              <div className="flex items-baseline gap-1.5"><dt className="text-task-text-muted">Not bought</dt><dd className="font-semibold tabular-nums">{number(walkins.not_bought)}</dd></div>
            </dl>
          ) : null}
        </Panel>
      ) : null}

      {followUps?.total ? <FollowUpFigures counts={followUps} onOpen={(selector, title, count) => onOpen(selector, title, count)} /> : null}

      <div className="grid gap-4 lg:grid-cols-2">
        <RecordPreview empty="Nothing left to do in this period." filter={filter} onOpen={onOpen} selector="remaining" title="Not done yet" />
        <RecordPreview empty="Nothing completed in this period yet." filter={filter} onOpen={onOpen} selector="completed" title="Completed" />
      </div>
    </div>
  );
}

function Score({ bad, formula, label, value, was }: Readonly<{ bad: boolean; formula: string; label: string; value: string; was: string | null }>) {
  return (
    <div className="min-w-0">
      <p className="text-sm font-semibold">{label}</p>
      <p className={`mt-1 text-[1.75rem] font-extrabold leading-9 tracking-[-0.02em] tabular-nums ${bad ? "text-task-overdue" : ""}`}>{value}</p>
      <p className="text-xs text-task-text-muted">{[formula, was].filter(Boolean).join(" · ")}</p>
    </div>
  );
}

function KindRow({ counts, label, onOpen, total = false }: Readonly<{ counts: PerformanceCounts; label: string; onOpen: (selector: PerformanceRecordSelector, title: string) => void; total?: boolean }>) {
  const d = performanceScores(counts);
  const score = (value: number | null) => `px-2 py-1 text-right ${value === null || value === 0 ? "text-task-text-muted" : "font-semibold text-task-overdue"}`;
  return (
    <tr className={`border-t border-task-border ${total ? "font-semibold" : ""}`}>
      <th className="py-1 pr-2 text-left font-semibold" scope="row">{label}</th>
      {COLUMNS.map(([key, title, tone]) => {
        const count = selectorCount(counts, key) ?? 0;
        return <td className="px-1 py-1 text-right" key={key}>{count ? <button aria-label={`${label}: ${count} ${title}`} className={`min-h-9 min-w-9 rounded-md px-1.5 hover:bg-tint-gold hover:underline ${tone}`} onClick={() => onOpen(key, title)} type="button">{number(count)}</button> : <span className="px-1.5 text-task-text-muted">0</span>}</td>;
      })}
      <td className={score(d.pendingScore)}>{formatTaskPerformanceScore(d.pendingScore)}</td>
      <td className={score(d.delayedScore)}>{formatTaskPerformanceScore(d.delayedScore)}</td>
    </tr>
  );
}

function RecordPreview({ filter, selector, title, empty, onOpen }: { filter: PerformanceFilter; selector: PerformanceRecordSelector; title: string; empty: string; onOpen: Open }) {
  const key = JSON.stringify([filter, selector]);
  const load = useCallback((signal: AbortSignal) => fetchTaskPerformanceRecords({ filter, selector, limit: 8 }, signal), [filter, selector]);
  const { data, error, loading, refresh } = usePerformanceRequest(key, load);
  const fmt = (value: string | null) => (value ? new Date(value).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" }) : "—");
  return (
    <Panel {...(data ? { description: `${data.total} in this period` } : {})} title={title}>
      {loading && !data ? <div className="skeleton h-40 rounded-xl" /> : null}
      {error ? <p className="text-sm" role="alert">{error} <button className="text-task-accent" onClick={() => void refresh()} type="button">Retry</button></p> : null}
      {data ? (
        data.rows.length ? (
          <ul className="grid gap-1.5">
            {data.rows.map((row) => {
              const path = performanceRecordPath(row);
              const body = (
                <>
                  <span aria-hidden className="size-2.5 shrink-0 rounded-sm" style={swatchStyle(row.bucket)} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm">{row.title}</span>
                    <span className="block text-xs text-task-text-muted">Due {fmt(row.due)}{row.done_at ? ` · done ${fmt(row.done_at)}` : ""}{row.follow_up_log ? ` · ${followedUpText(row.follow_up_log.length)}` : ""}</span>
                  </span>
                  <span className={`shrink-0 text-xs ${row.bucket === "overdue" ? "font-semibold text-task-overdue" : row.bucket === "late" ? "text-warning" : "text-task-text-muted"}`}>{row.bucket.replaceAll("_", " ")}</span>
                </>
              );
              return <li key={`${row.work_id}:${row.person_id}`}>{path ? <a className="flex min-h-11 items-center gap-2 rounded-lg px-2 hover:bg-task-muted" href={path}>{body}</a> : <div className="flex min-h-11 items-center gap-2 px-2">{body}</div>}</li>;
            })}
          </ul>
        ) : <p className="py-6 text-center text-sm text-task-text-muted">{empty}</p>
      ) : null}
      {data && data.total > data.rows.length ? <button className="mt-2 min-h-10 text-sm font-medium text-task-accent" onClick={() => onOpen(selector, title, data.total)} type="button">See all {data.total} &rarr;</button> : null}
    </Panel>
  );
}
