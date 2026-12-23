import { useEffect, useState } from "react";
import { ArrowRight, CheckCircle2, ChevronRight, Send, ShieldCheck } from "@/components/icons";
import type { DelegatedWork, DelegatedWorkRow } from "@jewelos/core";
import { taskListPath } from "@jewelos/core";
import { defaultSupervisedWorkFilter, supervisedWorkPath, type SupervisedWorkPage, type SupervisedWorkRow } from "@jewelos/core/processCoordinators";
import { loadMyDelegatedWork } from "@jewelos/data/tasks/delegation";
import { fetchSupervisedWork } from "@jewelos/data/tasks/supervisedWork";
import { cn } from "@/lib/utils";
import { useBackTab } from "@/lib/backStack";

const SUPERVISING_PATH = "/tasks?view=supervising";
// Work you gave someone opens in Tasks › Delegated.
const taskPath = (id: string) => taskListPath({ taskId: id, view: "delegated" });

function when(value: string | null, timezone: string) {
  if (!value) return "No due date";
  return new Date(value).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: timezone });
}

/**
 * "Delegated by you" (get_my_delegated_work, migration 0517). Loaded beside the
 * Home summary; a failure only hides the section and the card. `refreshSignal`
 * follows Home's realtime refresh, so a completion shows up without a reload.
 */
export function useDelegatedWork(profileId: string | undefined, refreshSignal: number): DelegatedWork | null {
  const [state, setState] = useState<{ actor: string; work: DelegatedWork } | null>(null);
  useEffect(() => {
    if (!profileId) return;
    const controller = new AbortController();
    loadMyDelegatedWork(7, controller.signal)
      .then((work) => { if (!controller.signal.aborted) setState({ actor: profileId, work }); })
      .catch(() => { if (!controller.signal.aborted) setState(null); });
    return () => controller.abort();
  }, [profileId, refreshSignal]);
  return state && state.actor === profileId ? state.work : null;
}

/** What you gave other people: open work first (overdue in red), then what they finished this week. */
export function HomeDelegatedSection({ inTabs = false, onNavigate, timezone, work }: Readonly<{ inTabs?: boolean; onNavigate: (path: string) => void; timezone: string; work: DelegatedWork }>) {
  if (!work.rows.length) return null;
  const open = work.rows.filter((row) => !row.completed_at);
  const done = work.rows.filter((row) => row.completed_at);
  return (
    <section aria-labelledby="home-delegated-heading" className={inTabs ? "" : "ds-card p-4 shadow-card sm:p-5"}>
      <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className={inTabs ? "sr-only" : "flex items-center gap-2 text-lg font-semibold"} id="home-delegated-heading"><Send aria-hidden className="size-4 text-gold-secondary" />Delegated by you</h2>
          <p className="mt-0.5 text-sm text-task-text-muted">
            {work.open} open{work.overdue ? <> · <span className="font-semibold text-task-overdue">{work.overdue} overdue</span></> : null}{work.review_pending ? <> · <span className="font-semibold text-gold-secondary">{work.review_pending} waiting for your review</span></> : null} · {work.completed_recent} done in the last {work.completed_days} days{work.completed_late ? ` (${work.completed_late} late)` : ""}
          </p>
        </div>
        <button className="group inline-flex min-h-9 shrink-0 items-center gap-1 rounded-full px-3 text-sm font-semibold text-gold-secondary transition-colors hover:bg-gold/10" onClick={() => onNavigate("/tasks")} type="button">
          Open tasks<ArrowRight aria-hidden className="size-4 transition-transform group-hover:translate-x-0.5" />
        </button>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <DelegatedList empty="Everything you delegated is done." label="Still open" onNavigate={onNavigate} rows={open.slice(0, 6)} timezone={timezone} />
        <DelegatedList empty={`Nothing you delegated was finished in the last ${work.completed_days} days.`} label="Completed" onNavigate={onNavigate} rows={done.slice(0, 6)} timezone={timezone} />
      </div>
    </section>
  );
}

function DelegatedList({ empty, label, onNavigate, rows, timezone }: Readonly<{ empty: string; label: string; onNavigate: (path: string) => void; rows: readonly DelegatedWorkRow[]; timezone: string }>) {
  return (
    <div className="min-w-0">
      <h3 className="text-xs font-semibold text-task-text-muted">{label}</h3>
      {rows.length ? (
        <ul aria-label={label} className="mt-1.5 divide-y divide-task-border">
          {rows.map((row) => (
            <li key={row.task_id}>
              <a className="group flex min-h-12 items-center gap-3 py-2" href={taskPath(row.task_id)} onClick={(event) => { event.preventDefault(); onNavigate(taskPath(row.task_id)); }}>
                {row.completed_at
                  ? <CheckCircle2 aria-hidden className={cn("size-4 shrink-0", row.late ? "text-task-warning" : "text-success")} />
                  : <span aria-hidden className={cn("size-2 shrink-0 rounded-full", row.overdue ? "bg-task-overdue" : "bg-gold")} />}
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold">{row.title}</span>
                  <span className="block truncate text-xs text-task-text-muted">
                    {row.assignees ?? "Unassigned"} · {row.completed_at ? `Done ${when(row.completed_at, timezone)}${row.late ? " · late" : ""}` : `Due ${when(row.due, timezone)}`}
                  </span>
                </span>
                {row.review_pending ? <span className="shrink-0 rounded-full bg-gold/15 px-2 py-0.5 text-xs font-semibold text-gold-secondary">Review</span> : null}
                {row.overdue ? <span className="shrink-0 rounded-full bg-task-overdue/10 px-2 py-0.5 text-xs font-semibold text-task-overdue">Overdue</span> : null}
                <ChevronRight aria-hidden className="size-4 shrink-0 text-task-text-muted group-hover:text-gold-secondary" />
              </a>
            </li>
          ))}
        </ul>
      ) : <p className="mt-1.5 rounded-xl border border-dashed border-task-border px-3 py-3 text-sm text-task-text-muted">{empty}</p>}
    </div>
  );
}

/**
 * Process Coordinators' follow-ups (get_supervised_work_v1, migration 0500): the
 * supervised work that is overdue, due today or coming up. The server decides
 * who is a coordinator; everyone else gets an empty page and sees nothing.
 * Loaded a moment after Home so it never delays the personal queue.
 */
export function useSupervisedFollowUps(profileId: string | undefined, refreshSignal: number): SupervisedWorkPage | null {
  const [state, setState] = useState<{ actor: string; page: SupervisedWorkPage } | null>(null);
  useEffect(() => {
    if (!profileId) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      fetchSupervisedWork(defaultSupervisedWorkFilter(), { offset: 0, limit: 6 }, controller.signal)
        .then((page) => { if (!controller.signal.aborted) setState({ actor: profileId, page }); })
        .catch(() => { if (!controller.signal.aborted) setState(null); });
    }, 600);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [profileId, refreshSignal]);
  return state && state.actor === profileId ? state.page : null;
}

export function HomeFollowUpsSection({ inTabs = false, onNavigate, page, timezone }: Readonly<{ inTabs?: boolean; onNavigate: (path: string) => void; page: SupervisedWorkPage; timezone: string }>) {
  if (!page.isCoordinator || page.counts.open === 0) return null;
  const tiles: Array<{ label: string; value: number; danger?: boolean }> = [
    { label: "Overdue", value: page.counts.overdue, danger: page.counts.overdue > 0 },
    { label: "Due today", value: page.counts.today },
    { label: "Upcoming", value: page.counts.upcoming },
    { label: "Not followed up", value: page.counts.needs_follow_up },
  ];
  return (
    <section aria-labelledby="home-follow-ups-heading" className={inTabs ? "" : "ds-card p-4 shadow-card sm:p-5"}>
      <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className={inTabs ? "sr-only" : "flex items-center gap-2 text-lg font-semibold"} id="home-follow-ups-heading"><ShieldCheck aria-hidden className="size-4 text-gold-secondary" />Follow-ups for you</h2>
          <p className="mt-0.5 text-sm text-task-text-muted">Work you supervise as Process Coordinator: {page.counts.open} open.</p>
        </div>
        <button className="group inline-flex min-h-9 shrink-0 items-center gap-1 rounded-full px-3 text-sm font-semibold text-gold-secondary transition-colors hover:bg-gold/10" onClick={() => onNavigate(SUPERVISING_PATH)} type="button">
          Supervising<ArrowRight aria-hidden className="size-4 transition-transform group-hover:translate-x-0.5" />
        </button>
      </div>
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {tiles.map((tile) => (
          <div className="flex flex-col-reverse rounded-xl border border-task-border px-3 py-2" key={tile.label}>
            <dt className="text-xs font-medium text-task-text-muted">{tile.label}</dt>
            <dd className={cn("text-xl font-semibold tabular-nums", tile.danger && "text-task-overdue")}>{tile.value}</dd>
          </div>
        ))}
      </dl>
      {page.rows.length ? (
        <ul aria-label="Supervised work to follow up" className="mt-3 divide-y divide-task-border">
          {page.rows.map((row) => <FollowUpRow key={row.work_id} onNavigate={onNavigate} row={row} timezone={timezone} />)}
        </ul>
      ) : null}
    </section>
  );
}

function FollowUpRow({ onNavigate, row, timezone }: Readonly<{ onNavigate: (path: string) => void; row: SupervisedWorkRow; timezone: string }>) {
  const path = supervisedWorkPath(row) ?? SUPERVISING_PATH;
  const overdue = row.bucket === "overdue";
  return (
    <li>
      <a className="group flex min-h-12 items-center gap-3 py-2" href={path} onClick={(event) => { event.preventDefault(); onNavigate(path); }}>
        <span aria-hidden className={cn("size-2 shrink-0 rounded-full", overdue ? "bg-task-overdue" : row.bucket === "today" ? "bg-task-warning" : "bg-gold")} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold">{row.title}</span>
          <span className="block truncate text-xs text-task-text-muted">{row.doer_names ?? "Unassigned"} · {row.due ? `Due ${when(row.due, timezone)}` : "No due date"}{row.follow_ups ? ` · followed up ${row.follow_ups}×` : " · not followed up"}</span>
        </span>
        {overdue ? <span className="shrink-0 rounded-full bg-task-overdue/10 px-2 py-0.5 text-xs font-semibold text-task-overdue">Overdue</span> : null}
        <ChevronRight aria-hidden className="size-4 shrink-0 text-task-text-muted group-hover:text-gold-secondary" />
      </a>
    </li>
  );
}

export type HomeFollowTab = "delegated" | "follow_ups";

/**
 * "Delegated by you" and "Follow-ups for you" in one Home card (owner,
 * 2026-12-09: no repeated report boxes). A person with only one of them sees
 * that one as before; with both, two tabs switch between them.
 */
export function HomeFollowCard({ delegated, followUps, onNavigate, onTab, tab, timezone }: Readonly<{
  delegated: DelegatedWork | null;
  followUps: SupervisedWorkPage | null;
  onNavigate: (path: string) => void;
  onTab: (tab: HomeFollowTab) => void;
  tab: HomeFollowTab;
  timezone: string;
}>) {
  const hasDelegated = Boolean(delegated?.rows.length);
  const hasFollowUps = Boolean(followUps?.isCoordinator && followUps.counts.open > 0);
  // Each tab switch is one step: Back shows the previous tab (lib/backStack).
  const select = useBackTab<HomeFollowTab>("home-follow", tab, onTab, ["delegated", "follow_ups"]);
  if (!hasDelegated && !hasFollowUps) return null;
  if (!hasFollowUps && delegated) return <HomeDelegatedSection onNavigate={onNavigate} timezone={timezone} work={delegated} />;
  if (!hasDelegated && followUps) return <HomeFollowUpsSection onNavigate={onNavigate} page={followUps} timezone={timezone} />;
  const tabs: ReadonlyArray<readonly [HomeFollowTab, string, number, boolean]> = [
    ["delegated", "Delegated by you", delegated?.open ?? 0, Boolean(delegated?.overdue)],
    ["follow_ups", "Follow-ups for you", followUps?.counts.open ?? 0, Boolean(followUps?.counts.overdue)],
  ];
  return (
    <section aria-label="Delegated and follow-ups" className="ds-card p-4 shadow-card sm:p-5" id="home-follow-card">
      <div aria-label="Delegated and follow-ups" className="mb-4 flex gap-1 overflow-x-auto rounded-[1.375rem] bg-task-muted p-1 ring-1 ring-inset ring-task-border" role="tablist">
        {tabs.map(([id, label, count, danger]) => (
          <button aria-selected={tab === id} className={cn("inline-flex min-h-11 shrink-0 items-center gap-2 rounded-full px-3 text-base transition-colors", tab === id ? "bg-task-bg font-semibold text-task-text shadow-card" : "text-task-text-muted hover:text-task-text")} key={id} onClick={() => select(id)} role="tab" type="button">
            {id === "delegated" ? <Send aria-hidden className="size-4 text-gold-secondary" /> : <ShieldCheck aria-hidden className="size-4 text-gold-secondary" />}
            {label}
            <span className={cn("rounded-full px-1.5 text-xs tabular-nums", danger ? "bg-tint-rose text-tint-rose-ink" : "bg-task-muted")}>{count}</span>
          </button>
        ))}
      </div>
      <div role="tabpanel">
        {tab === "delegated" && delegated ? <HomeDelegatedSection inTabs onNavigate={onNavigate} timezone={timezone} work={delegated} /> : null}
        {tab === "follow_ups" && followUps ? <HomeFollowUpsSection inTabs onNavigate={onNavigate} page={followUps} timezone={timezone} /> : null}
      </div>
    </section>
  );
}
