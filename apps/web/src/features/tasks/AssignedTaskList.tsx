import { useEffect, useState } from "react";
import { assignedTaskWhen, offTaskWhen, type AssignedTask, type OffTask, type PersonTaskList } from "@jewelos/core/taskAssignments";
import { ASSIGNED_KINDS, ASSIGNED_KIND_LABELS, type AssignedKind } from "@jewelos/core/taskType";
import { fetchPersonTaskList } from "@jewelos/data/tasks/assignments";
import { Plus } from "@/components/icons";
import { Chip } from "@/components/kit";
import { Button, Notice } from "@/components/ui";
import { errorMessage } from "@/lib/format";

const SHOWN = 8;
const EMPTY: Readonly<Record<AssignedKind, string>> = { recurring: "No recurring tasks", one_time: "No open one-time tasks", as_needed: "No as-needed tasks" };

/**
 * Everything given to one person, in the three kinds the owner uses. Task Control > Assigned opens it under a person, "My task list"
 * in Tasks shows a person their own, and a Process Coordinator opens it for someone they follow up.
 */
export function AssignedTaskList({ actionFor, onAdd, onMore, reloadKey = 0, userId }: Readonly<{
  /** What a row's button does; none without it. */
  actionFor?: ((task: AssignedTask) => Readonly<{ label: string; run: () => void }> | null) | undefined;
  onAdd?: ((kind: AssignedKind) => void) | undefined;
  /** Start date, switching on or off, deleting: for repeating tasks and duties, and for the ones that are switched off. */
  onMore?: ((task: AssignedTask | OffTask) => void) | undefined;
  reloadKey?: number;
  /** Null: the signed-in person's own list. */
  userId: string | null;
}>) {
  const [list, setList] = useState<PersonTaskList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const [open, setOpen] = useState<ReadonlySet<AssignedKind>>(new Set());
  useEffect(() => {
    const controller = new AbortController();
    fetchPersonTaskList(userId, controller.signal).then((next) => { if (!controller.signal.aborted) { setList(next); setError(null); } })
      .catch((caught: unknown) => { if (!controller.signal.aborted) setError(errorMessage(caught)); });
    return () => controller.abort();
  }, [userId, reloadKey, retry]);

  if (!list) return error
    ? <div className="space-y-2"><Notice tone="danger">{error}</Notice><Button onClick={() => { setError(null); setRetry((value) => value + 1); }} variant="secondary">Retry</Button></div>
    : <div aria-label="Loading tasks" className="grid gap-4 md:grid-cols-3" role="status">{ASSIGNED_KINDS.map((kind) => <div className="skeleton h-24 rounded-xl" key={kind} />)}</div>;
  return <div className="grid items-start gap-4 md:grid-cols-3">{ASSIGNED_KINDS.map((kind) => {
    const tasks = list.tasks.filter((task) => task.kind === kind);
    const rows = open.has(kind) ? tasks : tasks.slice(0, SHOWN);
    const label = ASSIGNED_KIND_LABELS[kind];
    return <section aria-label={`${label}: ${tasks.length}`} className="min-w-0" key={kind}>
      <h3 className="flex min-h-9 items-center gap-2 text-sm font-bold text-task-text">{label}<span className="tabular-nums text-task-text-muted">{tasks.length}</span>
        {onAdd ? <button aria-label={`Add a task: ${label}`} className="ml-auto inline-flex min-h-11 items-center gap-1 rounded-lg px-2 text-[13px] font-semibold text-gold-secondary hover:bg-gold/10 md:min-h-8" onClick={() => onAdd(kind)} type="button"><Plus size={15} />Add</button> : null}</h3>
      {rows.length ? <ul className="mt-1 divide-y divide-task-border rounded-xl border border-task-border bg-task-bg">{rows.map((task) => {
        const action = actionFor?.(task) ?? null;
        const needs = [task.requires_upload ? "Needs a file" : null, task.requires_form ? "Needs a form" : null].filter(Boolean).join(" · ");
        return <li className="flex items-start gap-2 px-3 py-2.5" key={task.item_id}>
          <div className="min-w-0 flex-1"><p className="break-words text-sm font-semibold leading-5 text-task-text">{task.title}</p>
            <p className="mt-0.5 break-words text-[13px] leading-[1.125rem] text-task-text-muted">{[assignedTaskWhen(task), needs].filter(Boolean).join(" · ")}</p>
            {task.shown ? null : <Chip className="mt-1.5" tone="amber">Not on their Tasks page: other store or department</Chip>}</div>
          {action ? <button aria-label={`${action.label}: ${task.title}`} className="min-h-11 shrink-0 rounded-lg px-2 text-[13px] font-semibold text-gold-secondary hover:bg-gold/10 md:min-h-8" onClick={action.run} type="button">{action.label}</button> : null}
          {onMore && !task.task_id ? <MoreButton onClick={() => onMore(task)} title={task.title} /> : null}
        </li>;
      })}</ul> : <p className="mt-1 rounded-xl border border-dashed border-task-border px-3 py-2.5 text-sm text-task-text-muted">{EMPTY[kind]}</p>}
      {tasks.length > SHOWN ? <button className="mt-1 min-h-11 rounded-lg px-2 text-[13px] font-semibold text-gold-secondary hover:underline md:min-h-8" onClick={() => setOpen((current) => { const next = new Set(current); if (!next.delete(kind)) next.add(kind); return next; })} type="button">{open.has(kind) ? "Show fewer" : `Show all ${tasks.length}`}</button> : null}
    </section>;
  })}{onMore && list.off?.length ? <section aria-label={`Switched off: ${list.off.length}`} className="min-w-0 md:col-span-3">
    <h3 className="flex min-h-9 items-center gap-2 text-sm font-bold text-task-text">Switched off<span className="tabular-nums text-task-text-muted">{list.off.length}</span></h3>
    <ul className="mt-1 divide-y divide-task-border rounded-xl border border-task-border bg-task-bg">{list.off.map((task) => <li className="flex items-start gap-2 px-3 py-2.5" key={task.item_id}>
      <div className="min-w-0 flex-1"><p className="break-words text-sm font-semibold leading-5 text-task-text-muted">{task.title}</p><p className="mt-0.5 break-words text-[13px] leading-[1.125rem] text-task-text-muted">{offTaskWhen(task)}</p></div>
      <MoreButton onClick={() => onMore(task)} title={task.title} /></li>)}</ul>
  </section> : null}{error ? <div className="md:col-span-3"><Notice tone="danger">{`The list could not refresh. ${error}`}</Notice></div> : null}</div>;
}

function MoreButton({ onClick, title }: Readonly<{ onClick: () => void; title: string }>) {
  return <button aria-label={`More: ${title}`} className="min-h-11 shrink-0 rounded-lg px-2 text-[13px] font-semibold text-task-text-muted hover:bg-task-muted hover:text-task-text md:min-h-8" onClick={onClick} type="button">More</button>;
}
