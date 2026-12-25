import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ChevronRight, Loader2 } from "@/components/icons";
import {
  PERSON_REPORT_RANGES,
  formatTaskPerformanceScore,
  performanceScores,
  personReportFilter,
  taskListPath,
  type PerformanceRecord,
  type PerformanceRecordSelector,
  performancePeriodText,
  type PerformanceSummary,
  type PersonReportCohort,
  type PersonReportRange,
} from "@jewelos/core";
import { fetchTaskPerformance, fetchTaskPerformanceRecords } from "@jewelos/data/analytics/index";
import { Sheet } from "@/components/Sheet";
import { performanceRecordPath } from "@/features/analytics/performance/RecordsDrawer";
import { cn } from "@/lib/utils";
import { useBackTab } from "@/lib/backStack";

export type PersonReportSubject = Readonly<{ id: string; name: string; subtitle?: string | null | undefined }>;

type ReportList = Extract<PerformanceRecordSelector, "assigned" | "remaining" | "overdue" | "late" | "completed">;
const LISTS: ReadonlyArray<readonly [ReportList, string, string]> = [
  ["assigned", "All", "No work in this period."],
  ["remaining", "Not done", "Nothing left to do in this period."],
  ["overdue", "Overdue", "Nothing is overdue."],
  ["late", "Delayed", "Nothing was completed late."],
  ["completed", "Completed", "Nothing completed in this period yet."],
];

const PAGE = 50;

const when = (value: string | null) => value
  ? new Date(value).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" })
  : "No date";
const minutes = (value: number | null) => {
  if (!value || value <= 0) return null;
  const days = Math.floor(value / 1440);
  const hours = Math.floor((value % 1440) / 60);
  return days ? `${days}d ${hours}h` : `${hours || 1}h`;
};

/**
 * One person's full task report in a side sheet (owner, 2026-12-09): totals,
 * on-time and delayed, the two Task Control scores, and the tasks behind each
 * number. Everything comes from the Employee performance RPCs called as the
 * signed-in person, so it shows only what they may already see; without team
 * performance access the sheet says so instead of showing zeros.
 *
 * `cohort` is the filter of the screen that opened it (Task Control): the report
 * starts on exactly that work, named in the period row, and the person can move to
 * another period from there. Every figure opens its own list, page by page.
 */
export function PersonReportSheet({ actions, cohort, initialList = "remaining", initialRange = "overall", onClose, onNavigate, person, selfId }: Readonly<{
  /** Extra buttons, e.g. Task Control's "Show their tasks", told the period on screen. */
  actions?: ((period: PersonReportRange | "cohort") => ReactNode) | undefined;
  cohort?: PersonReportCohort | undefined;
  initialList?: ReportList;
  initialRange?: PersonReportRange;
  onClose: () => void;
  onNavigate: (path: string) => void;
  person: PersonReportSubject;
  selfId: string;
}>) {
  const [range, setRange] = useState<PersonReportRange | "cohort">(cohort ? "cohort" : initialRange);
  // The filter it was opened with stays the one it offers, whatever the page behind it does.
  const opened = useRef(cohort).current;
  const [list, setList] = useState<ReportList>(initialList);
  // Each tab switch is one step: Back shows the previous tab (lib/backStack).
  const selectList = useBackTab("person-report", list, setList, LISTS.map(([id]) => id));
  const filter = useMemo(() => personReportFilter(person.id, person.id === selfId, range === "cohort" ? opened ?? "overall" : range), [opened, person.id, selfId, range]);
  const [summary, setSummary] = useState<{ key: string; value: PerformanceSummary | null; since?: string | null | undefined; error: string | null } | null>(null);
  const [retry, setRetry] = useState(0);
  const [moreState, setMoreState] = useState<"idle" | "loading" | "failed">("idle");
  const [records, setRecords] = useState<{ key: string; rows: PerformanceRecord[]; total: number; error: string | null } | null>(null);
  const summaryKey = `${person.id}|${range}`;
  const recordsKey = `${summaryKey}|${list}`;

  useEffect(() => {
    const controller = new AbortController();
    fetchTaskPerformance(filter, controller.signal)
      .then((payload) => setSummary({ key: summaryKey, value: payload.summary, since: payload.statisticsSince, error: null }))
      .catch((caught: unknown) => {
        if (controller.signal.aborted) return;
        setSummary({ key: summaryKey, value: null, error: caught instanceof Error && /authori|permission|denied/i.test(caught.message) ? "You do not have access to this person's task report." : "The report could not be loaded." });
      });
    return () => controller.abort();
  }, [filter, summaryKey, retry]);

  useEffect(() => {
    const controller = new AbortController();
    fetchTaskPerformanceRecords({ filter, selector: list, limit: PAGE }, controller.signal)
      .then((page) => setRecords({ key: recordsKey, rows: page.rows, total: page.total, error: null }))
      .catch(() => { if (!controller.signal.aborted) setRecords({ key: recordsKey, rows: [], total: 0, error: "These tasks could not be loaded." }); });
    setMoreState("idle");
    return () => controller.abort();
  }, [filter, list, recordsKey, retry]);
  const shownKey = useRef(recordsKey);
  shownKey.current = recordsKey;
  const loadMore = () => {
    const from = records?.key === recordsKey ? records.rows.length : 0;
    if (!from || moreState === "loading") return;
    setMoreState("loading");
    fetchTaskPerformanceRecords({ filter, selector: list, offset: from, limit: PAGE })
      .then((page) => {
        // The period or list changed while this page was on its way: it belongs to nothing on screen.
        if (shownKey.current !== recordsKey) return;
        setRecords((current) => {
          if (current?.key !== recordsKey) return current;
          const seen = new Set(current.rows.map((row) => row.work_id));
          return { ...current, total: page.total, rows: [...current.rows, ...page.rows.filter((row) => !seen.has(row.work_id))] };
        });
        setMoreState("idle");
      })
      .catch(() => { if (shownKey.current === recordsKey) setMoreState("failed"); });
  };

  const current = summary?.key === summaryKey ? summary : null;
  const rows = records?.key === recordsKey ? records : null;
  const s = current?.value ?? null;
  const scores = s ? performanceScores(s) : null;
  const completed = s ? s.on_time + s.late + s.completed_untimed : 0;
  const notDone = s ? s.pending + s.in_progress + s.overdue : 0;
  const countFor = (id: PerformanceRecordSelector) => !s ? 0 : id === "assigned" ? s.assigned : id === "remaining" ? notDone : id === "overdue" ? s.overdue : id === "late" ? s.late : id === "completed" ? completed : 0;

  return (
    <Sheet description={person.subtitle ?? undefined} onClose={onClose} title={person.name}>
      <div className="space-y-4">
        <div aria-label="Period" className="flex flex-wrap gap-1 rounded-full border border-task-border bg-task-muted p-0.5" role="group">
          {[...(opened ? [{ id: "cohort" as const, label: opened.label }] : []), ...PERSON_REPORT_RANGES.filter((option) => !opened || option.label !== opened.label && !(option.id === "overall" && opened.range === "all_time" && !opened.search && !opened.branch_id && !opened.department_id))].map((option) => (
            <button aria-pressed={range === option.id} className={cn("min-h-9 flex-1 rounded-full px-3 text-sm font-semibold transition-colors", range === option.id ? "bg-gold-sheen text-on-gold" : "text-task-text-muted hover:text-task-text")} key={option.id} onClick={() => setRange(option.id)} type="button">{option.label}</button>
          ))}
        </div>

        <p className="text-sm text-task-text-muted" data-report-period="">{[performancePeriodText(filter), filter.range === "all_time" && current?.since ? `since statistics were reset on ${new Date(current.since).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" })}` : null, filter.search ? `“${filter.search}”` : null].filter(Boolean).join(" · ")}</p>

        {current?.error ? <div className="ds-card p-4 text-sm text-task-text-muted" role="alert"><p>{current.error}</p><button className="mt-2 min-h-11 font-semibold text-gold-secondary" onClick={() => setRetry((value) => value + 1)} type="button">Try again</button></div> : !s ? (
          <div aria-label="Loading report" className="grid grid-cols-2 gap-2 sm:grid-cols-4" role="status">{[0, 1, 2, 3, 4, 5, 6, 7].map((item) => <div className="skeleton h-[4.5rem] rounded-2xl" key={item} />)}</div>
        ) : (
          <dl aria-label={`${person.name} report`} className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Figure label="Total tasks" onOpen={() => selectList("assigned")} sub="Tasks and FMS steps" value={String(s.assigned)} />
            <Figure label="Done" onOpen={() => selectList("completed")} sub={s.completed_untimed ? `${s.on_time} on time, ${s.completed_untimed} no time` : `${s.on_time} on time`} tone={completed ? "good" : undefined} value={String(completed)} />
            <Figure label="Not done" onOpen={() => selectList("remaining")} sub={`${s.in_progress} in progress`} value={String(notDone)} />
            <Figure label="Overdue" onOpen={() => selectList("overdue")} tone={s.overdue ? "bad" : undefined} value={String(s.overdue)} />
            <Figure label="Delayed" onOpen={() => selectList("late")} sub="Done after the deadline" tone={s.late ? "warn" : undefined} value={String(s.late)} />
            <Figure label="Done %" value={s.assigned ? `${Math.round((completed / s.assigned) * 100)}%` : "—"} />
            <Figure hint="On time ÷ completed × 100 − 100" label="Delay %" tone={scores?.delayedScore ? "bad" : undefined} value={scores?.delayedScore === null || scores?.delayedScore === undefined ? "—" : formatTaskPerformanceScore(scores.delayedScore)} />
            <Figure hint="Completed ÷ tasks × 100 − 100" label="Not done %" value={scores?.pendingScore === null || scores?.pendingScore === undefined ? "—" : formatTaskPerformanceScore(scores.pendingScore)} />
          </dl>
        )}

        {actions ? <div className="flex flex-wrap gap-2">{actions(range)}</div> : null}

        {current?.error ? null : (
          <section aria-label="Tasks">
            <div aria-label="Which tasks" className="flex gap-1 overflow-x-auto rounded-[1.375rem] bg-task-muted p-1 ring-1 ring-inset ring-task-border" role="tablist">
              {LISTS.map(([id, label]) => (
                <button aria-selected={list === id} className={cn("min-h-11 shrink-0 rounded-full px-3 text-sm transition-colors", list === id ? "bg-task-bg font-semibold text-task-text shadow-card" : "text-task-text-muted hover:text-task-text")} key={id} onClick={() => selectList(id)} role="tab" type="button">
                  {label}{s ? <span className="ml-1.5 rounded-full bg-task-muted px-1.5 text-xs tabular-nums">{countFor(id)}</span> : null}
                </button>
              ))}
            </div>
            {!rows ? (
              <p className="flex items-center gap-2 py-6 text-sm text-task-text-muted" role="status"><Loader2 aria-hidden className="size-4 animate-spin" />Loading tasks…</p>
            ) : rows.error ? <div className="py-6 text-sm text-task-overdue" role="alert"><p>{rows.error}</p><button className="mt-1 min-h-11 font-semibold text-gold-secondary" onClick={() => setRetry((value) => value + 1)} type="button">Try again</button></div> : rows.rows.length === 0 ? (
              <p className="py-6 text-center text-sm text-task-text-muted">{LISTS.find(([id]) => id === list)?.[2]}</p>
            ) : (
              <ul aria-label={`${LISTS.find(([id]) => id === list)?.[1]} tasks`} className="divide-y divide-task-border">
                {rows.rows.map((row) => {
                  // A task opens in Tasks on the right tab: your own under My Tasks, someone else's under Delegated.
                  const path = row.task_id && !row.instance_id ? taskListPath({ taskId: row.task_id, view: person.id === selfId ? "mine" : "delegated" }) : performanceRecordPath(row);
                  const late = minutes(row.overdue_minutes) ? `Overdue by ${minutes(row.overdue_minutes)}` : minutes(row.delay_minutes) ? `Late by ${minutes(row.delay_minutes)}` : null;
                  const body = <>
                    <span aria-hidden className={cn("mt-1.5 size-2 shrink-0 rounded-full", row.bucket === "overdue" ? "bg-task-overdue" : row.bucket === "late" ? "bg-task-warning" : row.bucket === "on_time" || row.bucket === "completed_untimed" ? "bg-success" : "bg-gold")} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold">{row.title}</span>
                      <span className="block truncate text-xs text-task-text-muted">
                        {row.flow_name ? `${row.flow_name} · ` : ""}Due {when(row.due)}{row.done_at ? ` · Done ${when(row.done_at)}` : ""}{late ? ` · ${late}` : ""}
                      </span>
                    </span>
                    {path ? <ChevronRight aria-hidden className="mt-1 size-4 shrink-0 text-task-text-muted" /> : null}
                  </>;
                  return <li key={row.work_id}>{path
                    ? <a className="flex min-h-12 items-start gap-3 py-2.5 hover:bg-task-muted/50" href={path} onClick={(event) => { event.preventDefault(); onClose(); onNavigate(path); }}>{body}</a>
                    : <div className="flex min-h-12 items-start gap-3 py-2.5">{body}</div>}</li>;
                })}
              </ul>
            )}
            {rows && rows.total > rows.rows.length ? <div className="flex flex-wrap items-center gap-3 pt-2"><button className="min-h-11 rounded-full border border-task-border px-4 text-sm font-semibold hover:bg-task-muted disabled:opacity-60" disabled={moreState === "loading"} onClick={loadMore} type="button">{moreState === "loading" ? "Loading…" : "Show more"}</button><p aria-live="polite" className="text-xs text-task-text-muted">{moreState === "failed" ? "The next tasks could not load. Try again." : `${rows.rows.length} of ${rows.total}`}</p></div> : null}
          </section>
        )}
      </div>
    </Sheet>
  );
}

function Figure({ hint, label, onOpen, sub, tone, value }: Readonly<{ hint?: string; label: string; /** Shows the tasks behind the figure in the list below. */ onOpen?: () => void; sub?: string; tone?: "good" | "warn" | "bad" | undefined; value: string }>) {
  return (
    <div className={cn("relative rounded-2xl border border-task-border px-3 py-2.5", onOpen && "focus-within:outline focus-within:outline-2 focus-within:outline-task-accent hover:bg-task-muted/50")} title={hint}>
      <dt className="text-xs font-medium text-task-text-muted">{label}</dt>
      <dd className={cn("text-2xl font-semibold tabular-nums", tone === "good" && "text-success", tone === "warn" && "text-task-warning", tone === "bad" && "text-task-overdue")}>{value}</dd>
      {sub ? <dd className="text-xs text-task-text-muted">{sub}</dd> : null}
      {onOpen ? <dd className="contents"><button aria-label={`Show ${label.toLowerCase()}: ${value}`} className="absolute inset-0 rounded-2xl focus:outline-none" onClick={onOpen} type="button" /></dd> : null}
    </div>
  );
}
