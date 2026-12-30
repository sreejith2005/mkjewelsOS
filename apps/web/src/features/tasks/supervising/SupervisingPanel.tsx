import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, ArrowRight, ChevronDown, ListChecks, Search } from "@/components/icons";
import {
  defaultSupervisedWorkFilter,
  SUPERVISED_FOLLOW_LABELS,
  SUPERVISED_VIEW_LABELS,
  supervisedWorkPath,
  type PcOption,
  type SupervisedFollowFilter,
  type SupervisedWorkFilter,
  type SupervisedWorkPage,
  type SupervisedWorkRow,
  type SupervisedWorkView,
} from "@jewelos/core/processCoordinators";
import { taskTypeLabel } from "@jewelos/core/taskType";
import { SUPERVISION_ACTION_LABELS } from "@jewelos/core/analytics/supervision";
import { completeSupervisedTask, fetchSupervisedWork } from "@jewelos/data/tasks/supervisedWork";
import { fetchSupervisionOptions } from "@jewelos/data/analytics/supervisionApi";
import { Button, Modal, Notice } from "@/components/ui";
import { PersonAvatar } from "@/features/profile/PersonAvatar";
import { AssignedTaskList } from "@/features/tasks/AssignedTaskList";
import { cn } from "@/lib/utils";

const PAGE = 25;
const VIEWS: readonly SupervisedWorkView[] = ["open", "overdue", "today", "upcoming", "no_date", "completed"];
const FOLLOWS: readonly SupervisedFollowFilter[] = ["all", "needs", "followed", "escalated"];
const when = (value: string | null) =>
  value ? new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" }).format(new Date(value)) : "No due date";
const BUCKET_TONE: Readonly<Record<SupervisedWorkRow["bucket"], string>> = {
  overdue: "bg-tint-rose text-tint-rose-ink",
  today: "bg-tint-amber text-tint-amber-ink",
  upcoming: "bg-task-muted text-task-text-muted",
  no_date: "bg-task-muted text-task-text-muted",
  completed: "bg-tint-green text-tint-green-ink",
};
const BUCKET_LABEL: Readonly<Record<SupervisedWorkRow["bucket"], string>> = {
  overdue: "Overdue", today: "Due today", upcoming: "Upcoming", no_date: "No due date", completed: "Completed",
};
const PRIORITY_LABEL: Readonly<Record<string, string>> = {
  high: "High priority", medium: "Medium priority", low: "Low priority",
};
const ACTIVE_STATUS_LABEL: Readonly<Record<string, string>> = {
  in_progress: "In progress", in_review: "In review", blocked: "Blocked",
};

/**
 * Tasks › Supervising: work done by others that this Process Coordinator supervises. Kept apart
 * from My Tasks. Follow-ups happen on the work item itself.
 */
export function SupervisingPanel({ canAll, onNavigate }: Readonly<{ canAll: boolean; onNavigate: (path: string) => void }>) {
  const [filter, setFilter] = useState<SupervisedWorkFilter>(defaultSupervisedWorkFilter);
  const [search, setSearch] = useState("");
  const [offset, setOffset] = useState(0);
  const [data, setData] = useState<SupervisedWorkPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [reload, setReload] = useState(0);
  const [coordinators, setCoordinators] = useState<PcOption[]>([]);
  const loadedKey = useRef("");
  const [selected, setSelected] = useState<SupervisedWorkRow | null>(null);
  const [completionBusy, setCompletionBusy] = useState(false);
  const [completionError, setCompletionError] = useState<string | null>(null);
  const [completed, setCompleted] = useState(false);
  const [listOf, setListOf] = useState<{ id: string; name: string } | null>(null);

  // Search waits for typing to pause.
  useEffect(() => {
    const timer = window.setTimeout(() => setFilter((f) => (f.query === search ? f : { ...f, query: search })), 300);
    return () => window.clearTimeout(timer);
  }, [search]);
  useEffect(() => setOffset(0), [filter]);

  useEffect(() => {
    const controller = new AbortController();
    const key = JSON.stringify([filter, offset, reload]);
    setLoading(true); setError(null);
    fetchSupervisedWork(filter, { offset, limit: PAGE }, controller.signal)
      .then((page) => { if (!controller.signal.aborted) { loadedKey.current = key; setData(page); } })
      .catch((caught: unknown) => { if (!controller.signal.aborted) setError(caught instanceof Error ? caught.message : "Unable to load supervised work"); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [filter, offset, reload]);

  // Viewers of all supervision may open any coordinator's list; the names load only for them.
  useEffect(() => {
    if (!canAll) return;
    const controller = new AbortController();
    fetchSupervisionOptions(controller.signal).then((o) => setCoordinators(o.coordinators)).catch(() => undefined);
    return () => controller.abort();
  }, [canAll]);

  const set = (patch: Partial<SupervisedWorkFilter>) => setFilter((f) => ({ ...f, ...patch }));
  const rowsAreCurrent = loadedKey.current === JSON.stringify([filter, offset, reload]);
  const counts = data?.counts;
  // Whom to follow up first: most late work, then most due today. An older server sends no figures, and the row stays away.
  const people = useMemo(() => (data?.doers ?? []).filter((doer) => doer.open).sort((a, b) => (b.overdue ?? 0) - (a.overdue ?? 0) || (b.today ?? 0) - (a.today ?? 0) || (b.open ?? 0) - (a.open ?? 0) || a.name.localeCompare(b.name)), [data?.doers]);
  const doer = data?.doers.find((item) => item.id === filter.doerId);
  const notCoordinator = data && !data.isCoordinator && !filter.coordinatorId;

  const confirmCompletion = async () => {
    if (!selected?.task_id || completionBusy) return;
    setCompletionBusy(true);
    setCompletionError(null);
    try {
      await completeSupervisedTask(selected.task_id, selected.doer_ids);
      setSelected(null);
      setCompleted(true);
      setOffset(0);
      setReload((n) => n + 1);
    } catch (caught) {
      setCompletionError(caught instanceof Error ? caught.message : "Unable to mark this task complete.");
    } finally {
      setCompletionBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      {canAll ? <label className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-task-text-muted">Coordinator</span>
        <select aria-label="Coordinator" className="min-h-11 rounded-lg border border-task-border bg-task-bg px-3" onChange={(e) => set({ coordinatorId: e.target.value || null, doerId: null })} value={filter.coordinatorId ?? ""}>
          <option value="">Me</option>
          {coordinators.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </label> : null}

      {people.length > 1 ? <section aria-label="People to follow up">
        <h2 className="mb-1.5 text-sm font-bold text-task-text">Follow up first</h2>
        <ul className="no-scrollbar flex gap-2 overflow-x-auto pb-1">{people.map((person) => {
          const selected = filter.doerId === person.id;
          const said = [person.overdue ? `${person.overdue} late` : null, person.today ? `${person.today} today` : null].filter(Boolean).join(", ") || `${person.open} open`;
          return <li className="shrink-0" key={person.id}><button aria-label={`${person.name}: ${said}`} aria-pressed={selected} className={cn("flex min-h-14 items-center gap-2.5 rounded-2xl border px-3 py-2 text-left", selected ? "border-task-accent bg-tint-gold" : "border-task-border bg-task-bg hover:border-gold/50")} onClick={() => set({ doerId: selected ? null : person.id })} type="button">
            <PersonAvatar id={person.id} name={person.name} size={34} /><span><span className="block whitespace-nowrap text-sm font-semibold text-task-text">{person.name}</span>
              <span className="block text-[13px] text-task-text-muted">{person.overdue ? <b className="font-semibold text-tint-rose-ink">{person.overdue} late</b> : null}{person.overdue && person.today ? " · " : null}{person.today ? `${person.today} today` : null}{person.overdue || person.today ? null : `${person.open} open`}</span></span></button></li>;
        })}</ul>
      </section> : null}
      {doer ? <Button aria-label={`All tasks of ${doer.name}`} onClick={() => setListOf(doer)} variant="secondary"><ListChecks className="size-4" />{`All tasks of ${doer.name}`}</Button> : null}

      <div aria-label="Supervised work" className="no-scrollbar flex gap-2 overflow-x-auto pb-1" role="group">
        {VIEWS.map((view) => <button
          aria-pressed={filter.view === view}
          className={`min-h-11 shrink-0 rounded-full border px-3.5 text-sm font-medium ${filter.view === view ? "border-task-accent bg-tint-gold text-task-text font-semibold" : "border-task-border bg-task-bg text-task-text"} ${view === "overdue" && counts?.overdue ? "font-semibold" : ""}`}
          key={view}
          onClick={() => set({ view })}
          type="button"
        >{SUPERVISED_VIEW_LABELS[view]}{counts ? <span className="ml-1 tabular-nums">({counts[view]})</span> : null}</button>)}
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-[minmax(0,1fr)_auto_auto_auto] [&>*]:min-w-0">
        <label className="relative col-span-2 sm:col-span-1">
          <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-task-text-muted" />
          <input aria-label="Search supervised work" className="min-h-11 w-full rounded-lg border border-task-border bg-task-bg pl-9 pr-3 text-sm" maxLength={200} onChange={(e) => setSearch(e.target.value)} placeholder="Search task, reference or doer" value={search} />
        </label>
        <select aria-label="Follow-up" className="min-h-11 rounded-lg border border-task-border bg-task-bg px-3 text-sm" onChange={(e) => set({ follow: e.target.value as SupervisedFollowFilter })} value={filter.follow}>
          {FOLLOWS.map((f) => <option key={f} value={f}>{SUPERVISED_FOLLOW_LABELS[f]}{counts && f === "needs" ? ` (${counts.needs_follow_up})` : counts && f === "escalated" ? ` (${counts.escalated})` : ""}</option>)}
        </select>
        <select aria-label="Doer" className="min-h-11 rounded-lg border border-task-border bg-task-bg px-3 text-sm" onChange={(e) => set({ doerId: e.target.value || null })} value={filter.doerId ?? ""}>
          <option value="">All doers</option>
          {(data?.doers ?? []).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        </select>
        <select aria-label="Work type" className="min-h-11 rounded-lg border border-task-border bg-task-bg px-3 text-sm" onChange={(e) => set({ kind: e.target.value as SupervisedWorkFilter["kind"] })} value={filter.kind}>
          <option value="all">Tasks and FMS</option>
          <option value="task">Tasks only</option>
          <option value="fms">FMS steps only</option>
        </select>
      </div>

      {error ? <div className="rounded-xl border border-task-overdue/40 p-4" role="alert"><p className="text-sm">{error}</p><button className="mt-2 min-h-11 text-sm font-medium text-task-accent" onClick={() => setReload((n) => n + 1)} type="button">Retry</button></div> : null}
      {loading && !data ? Array.from({ length: 4 }, (_, i) => <div className="skeleton h-24 rounded-xl" key={i} role="status" aria-label="Loading supervised work" />) : null}
      {notCoordinator ? <p className="rounded-xl border border-task-border p-4 text-sm text-task-text-muted">You are not supervising anyone's work. A Super Admin or Admin sets this up in Users › Process Coordinators.</p> : null}
      {data && !notCoordinator && !data.rows.length && !loading ? <p className="py-8 text-center text-sm text-task-text-muted">Nothing here. Try another view or clear the filters.</p> : null}

      {completed ? <p className="text-sm font-medium text-success" role="status">Task marked complete.</p> : null}
      <ul className={`space-y-2 ${loading && data ? "opacity-60" : ""}`}>
        {data?.rows.map((row) => (
          <SupervisedRow key={row.work_id} onOpen={onNavigate} row={row} onComplete={
            rowsAreCurrent && row.kind === "task" && row.task_id && row.canCompleteOnBehalf
              ? () => { setCompleted(false); setCompletionError(null); setSelected(row); }
              : undefined
          } />
        ))}
      </ul>

      {data && data.total > PAGE ? <nav aria-label="Supervised work pages" className="flex items-center justify-center gap-3 pt-2">
        <button className="min-h-11 rounded-lg border border-task-border px-3 text-sm disabled:opacity-40" disabled={loading || offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE))} type="button">Previous</button>
        <span className="text-sm tabular-nums text-task-text-muted">{offset + 1} - {Math.min(offset + PAGE, data.total)} of {data.total}</span>
        <button className="min-h-11 rounded-lg border border-task-border px-3 text-sm disabled:opacity-40" disabled={loading || offset + PAGE >= data.total} onClick={() => setOffset(offset + PAGE)} type="button">Next</button>
      </nav> : null}
      {listOf ? <Modal onClose={() => setListOf(null)} title={`Tasks of ${listOf.name}`} tone="light" wide><AssignedTaskList userId={listOf.id} /></Modal> : null}
      {selected ? (
        <Modal title="Confirm task completion" tone="light" onClose={() => { if (!completionBusy) setSelected(null); }}>
          <div className="space-y-4">
            <div>
              <p className="break-words text-sm font-semibold">{selected.title}</p>
              <p className="break-words text-sm text-task-text-muted">Assigned to <span className="font-medium text-task-text">{selected.doer_names}</span></p>
            </div>
            <p className="text-sm">
              This task is still open in JewelOS. Please confirm with {selected.doer_ids.length === 1 ? "the assignee" : "all assignees"} that the work was completed outside the app before marking it complete on their behalf.
            </p>
            {completionError ? <div role="alert"><Notice tone="danger">{completionError}</Notice></div> : null}
            <div className="flex flex-wrap justify-end gap-2">
              <Button type="button" variant="secondary" disabled={completionBusy} onClick={() => setSelected(null)}>Cancel</Button>
              <Button type="button" disabled={completionBusy} onClick={() => void confirmCompletion()}>{completionBusy ? "Confirming..." : "Confirm completion"}</Button>
            </div>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}

function SupervisedRow({ row, onOpen, onComplete }: Readonly<{
  row: SupervisedWorkRow;
  onOpen: (path: string) => void;
  onComplete: (() => void) | undefined;
}>) {
  const path = supervisedWorkPath(row);
  const details = row.details;
  const description = details?.description?.trim();
  const descriptionPreview = description?.split(/\r?\n/, 1)[0];
  const priority = row.priority ? PRIORITY_LABEL[row.priority] : undefined;
  const status = ACTIVE_STATUS_LABEL[row.status];
  return (
    <li className="rounded-xl border border-task-border bg-task-bg p-3.5">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className={`rounded-full px-2 py-0.5 text-[0.6875rem] font-semibold ${BUCKET_TONE[row.bucket]}`}>{BUCKET_LABEL[row.bucket]}</span>
            <span className="rounded-full bg-task-muted px-2 py-0.5 text-[0.6875rem]">{row.kind === "fms" ? "FMS step" : row.source === undefined ? "Task" : taskTypeLabel(row)}</span>
            {priority ? <span className="rounded-full bg-task-muted px-2 py-0.5 text-[0.6875rem]">{priority}</span> : null}
            {status ? <span className="rounded-full bg-task-muted px-2 py-0.5 text-[0.6875rem]">{status}</span> : null}
            {row.temporary ? <span className="rounded-full bg-task-muted px-2 py-0.5 text-[0.6875rem]">Covering</span> : null}
            {row.escalated ? <span className="inline-flex items-center gap-1 rounded-full bg-task-overdue/10 px-2 py-0.5 text-[0.6875rem] font-semibold text-task-overdue"><AlertTriangle aria-hidden className="size-3" />Escalated</span> : null}
          </div>
          <h3 className="mt-1 break-words text-sm font-semibold">{row.title}{row.reference_number ? <span className="font-normal text-task-text-muted"> · {row.reference_number}</span> : null}</h3>
          <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 break-words text-xs text-task-text-muted">
            <p>Doer <span className="font-medium text-task-text">{row.doer_names ?? "Unassigned"}</span>{row.department_names ? ` (${row.department_names})` : ""}</p>
            {details?.assignedBy ? <p>Assigned by <span className="font-medium text-task-text">{details.assignedBy}</span></p> : null}
          </div>
        </div>
        {path ? <button aria-label={`Open ${row.title}`} className="inline-flex min-h-11 shrink-0 items-center gap-1 rounded-lg px-2.5 text-sm font-medium text-task-accent hover:bg-task-muted" onClick={() => onOpen(path)} type="button">Open<ArrowRight aria-hidden className="size-4" /></button> : null}
      </div>
      {description ? (
        <details className="group mt-2 min-w-0">
          <summary aria-label={`Description for ${row.title}`} className="flex min-h-11 cursor-pointer list-none items-center gap-2 text-sm text-task-text">
            <ChevronDown aria-hidden className="size-4 shrink-0 transition-transform group-open:rotate-180" />
            <span className="min-w-0 truncate group-open:hidden">{descriptionPreview}</span>
            <span className="hidden group-open:inline">Description</span>
          </summary>
          <p className="whitespace-pre-wrap break-words pb-2 text-sm leading-relaxed text-task-text">{description}</p>
        </details>
      ) : null}
      {details && (details.checklistTotal > 0 || details.requiresUpload || details.requiresForm) ? (
        <ul aria-label="Completion requirements" className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-task-text-muted">
          {details.checklistTotal > 0 ? <li>Checklist {details.checklistCompleted}/{details.checklistTotal}</li> : null}
          {details.requiresUpload ? <li>Evidence required</li> : null}
          {details.requiresForm ? <li>Form required</li> : null}
        </ul>
      ) : null}
      <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-xs sm:grid-cols-4">
        <div><dt className="text-task-text-muted">{row.bucket === "completed" ? "Completed" : "Due"}</dt><dd className="tabular-nums">{when(row.bucket === "completed" ? row.done_at : row.due)}</dd></div>
        <div><dt className="text-task-text-muted">Follow-ups</dt><dd className={row.follow_ups || row.bucket === "completed" ? "" : "font-semibold text-warning"}>{row.follow_ups ? row.follow_ups : "None yet"}</dd></div>
        {row.last_action ? <div><dt className="text-task-text-muted">Last follow-up</dt><dd>{SUPERVISION_ACTION_LABELS[row.last_action] ?? row.last_action}{row.last_follow_up_at ? `, ${when(row.last_follow_up_at)}` : ""}</dd></div> : null}
        {row.next_follow_up_at ? <div><dt className="text-task-text-muted">Next follow-up</dt><dd className="tabular-nums">{when(row.next_follow_up_at)}</dd></div> : null}
      </dl>
      {onComplete ? (
        <button aria-label={`Mark complete: ${row.title}`} className="mt-2 min-h-11 rounded-lg border border-task-border px-3 text-sm font-medium text-task-accent hover:bg-task-muted" onClick={onComplete} type="button">
          Mark complete
        </button>
      ) : null}
    </li>
  );
}
