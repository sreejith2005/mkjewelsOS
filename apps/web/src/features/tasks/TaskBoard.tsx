import { useEffect, useRef, useState, type ReactNode } from "react";
import { calculateTaskChecklistProgress, deriveTaskCardState, describeDue, isTaskFeedItemOverdue, type SingleItemCompletion, type TaskDateScope, type TaskFeedStatusFilter, type TaskMutationCapability, type TaskPageStatus, type TaskWorkspaceView } from "@jewelos/core";
import { taskTypeLabel } from "@jewelos/core/taskType";
import { PersonAvatar } from "@/features/profile/PersonAvatar";
import { CheckCircle2, Clock3, FileText, ListChecks, Paperclip } from "@/components/icons";
import { Chip, Dot, Legend, Progress, SegBar } from "@/components/kit";
import { Button, Modal, Notice } from "@/components/ui";
import { cn } from "@/lib/utils";
import { loadTaskPage, type TaskBundle, type TaskTypeFilter } from "./api";
import { SingleChecklistItem, TaskDescription, taskCardText, useSingleItem } from "./TaskCardFace";
import type { TaskCardAction } from "./TaskCard";

type ColumnId = "overdue" | "todo" | "started" | "done";
type Columns = Readonly<Record<ColumnId, Awaited<ReturnType<typeof loadTaskPage>>>>;
/** `read` is what the column asks the server for, `status` the list its "more" opens. Every column counts itself. */
const COLUMNS: readonly Readonly<{ id: ColumnId; title: string; dot: string; read: TaskPageStatus; status: TaskFeedStatusFilter }>[] = [
  { id: "overdue", title: "Overdue", dot: "bg-task-overdue", read: "overdue", status: "overdue" }, { id: "todo", title: "To do", dot: "bg-task-text-muted/50", read: "todo", status: "pending" },
  { id: "started", title: "Started", dot: "bg-gold", read: "started", status: "pending" }, { id: "done", title: "Done", dot: "bg-success", read: "completed", status: "completed" },
];
const SHOWN = 8;

/**
 * The list as a board, on a computer. The columns are the statuses tasks already have, read with the same page query as
 * the list; a card opens the task itself, where every action keeps its own checks. Nothing is moved by dragging. Only
 * statuses that hold a task take room (owner 2026-12-30): one or two of them spread their cards over the width.
 */
export function TaskBoard({ actorId, capabilityFor, categoryName, onAction, onStatus, quiet = false, refreshKey, renderTask, scope, tenantId, type = "all", view }: Readonly<{
  actorId: string; capabilityFor: (task: TaskBundle) => TaskMutationCapability; categoryName: (id: string) => string | undefined;
  onAction: (task: TaskBundle, action: TaskCardAction) => Promise<SingleItemCompletion | void>; onStatus: (status: TaskFeedStatusFilter) => void; refreshKey: number;
  renderTask: (task: TaskBundle) => ReactNode; /** Nothing to say when it is empty: what follows the board is the list. */ quiet?: boolean; scope: TaskDateScope; tenantId: string; type?: TaskTypeFilter; view: TaskWorkspaceView;
}>) {
  const identity = `${actorId}|${view}|${scope}|${type}`;
  const [state, setState] = useState<{ identity: string; columns: Columns } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const [openId, setOpenId] = useState<string | null>(null);
  const generation = useRef(0);
  useEffect(() => {
    const request = ++generation.current;
    const read = (status: TaskPageStatus) => loadTaskPage(actorId, tenantId, view, status, 0, scope, type);
    Promise.all([read("overdue"), read("todo"), read("started"), read("completed")]).then(([overdue, todo, started, done]) => {
      if (request !== generation.current) return;
      setState({ identity, columns: { overdue, todo, started, done } }); setFailed(null);
    }).catch((caught) => { if (request === generation.current) setFailed(caught instanceof Error ? caught.message : "The board could not load."); });
    return () => { generation.current += 1; };
  }, [actorId, tenantId, view, scope, type, identity, refreshKey, retry]);

  const columns = state?.identity === identity ? state.columns : null;
  if (!columns) return failed
    ? <div className="space-y-3"><Notice tone="danger">{failed}</Notice><Button onClick={() => setRetry((value) => value + 1)} variant="secondary">Retry</Button></div>
    : <div aria-label="Loading the board" className="grid grid-cols-4 gap-4" role="status">{COLUMNS.map((column) => <div className="skeleton h-[28rem] rounded-[1.375rem]" key={column.id} />)}</div>;
  const openTotal = columns.todo.total + columns.started.total;
  const all = columns.overdue.total + openTotal + columns.done.total;
  const filled = COLUMNS.filter((column) => columns[column.id].total > 0);
  // With one or two statuses the cards sit side by side inside them instead of in one narrow column.
  const inner = filled.length === 1 ? "grid grid-cols-3 gap-3" : filled.length === 2 ? "grid grid-cols-2 gap-3" : "space-y-3";
  const shown = filled.length === 1 ? 12 : SHOWN;
  const allDone = columns.done.total > 0 && columns.overdue.total + openTotal === 0;
  const open = openId ? COLUMNS.flatMap((column) => columns[column.id].tasks).find((task) => task.id === openId) : undefined;
  return <>
    {failed ? <div className="mb-3"><Notice tone="danger">The board could not refresh. It shows the last loaded tasks.</Notice></div> : null}
    {all ? <div className="mb-3 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-task-text-muted">
      <span><b className="tabular-nums text-task-text">{all.toLocaleString("en-IN")}</b> {all === 1 ? "task" : "tasks"}</span>
      <Legend items={[{ label: `${columns.done.total} done`, className: "bg-gold" }, { label: `${columns.overdue.total} overdue`, className: "bg-task-overdue" }, { label: `${openTotal} open`, className: "bg-task-text-muted/40" }]} />
      <span className="w-44"><SegBar height={10} parts={[{ value: columns.done.total, className: "bg-gold" }, { value: columns.overdue.total, className: "bg-task-overdue" }, { value: openTotal, className: "bg-tint-slate" }]} /></span>
      {allDone ? <span className="inline-flex items-center gap-1.5 font-semibold text-success"><CheckCircle2 size={18} />{scope === "today" ? "Everything for today is done" : "Everything here is done"}</span> : null}
    </div> : quiet ? null : <div className="ds-card flex min-h-[18rem] flex-col items-center justify-center gap-1 px-5 text-center"><span className="mb-3 grid size-16 place-items-center rounded-[1.375rem] bg-tint-green text-tint-green-ink"><CheckCircle2 size={34} /></span>
      <p className="text-xl font-extrabold tracking-[-0.02em] text-task-text">{scope === "overdue" ? "Nothing is late" : scope === "today" ? "Nothing for today" : "No tasks here"}</p></div>}
    <div className="grid items-start gap-4" style={{ gridTemplateColumns: `repeat(${Math.max(filled.length, 1)}, minmax(0, 1fr))` }}>{filled.map((column) => {
      const { tasks: rows, total } = columns[column.id];
      const more = total - Math.min(rows.length, shown);
      return <section aria-label={`${column.title}, ${total}`} className="min-w-0 space-y-3 rounded-[1.375rem] bg-tint-slate/70 px-3 py-3.5" key={column.id}>
        <h2 className="flex items-center gap-2 px-1.5 text-[15px] font-extrabold text-task-text"><Dot className={cn("size-2.5", column.dot)} /><span className="flex-1">{column.title}</span><span className="text-sm font-bold tabular-nums text-task-text-muted">{total.toLocaleString("en-IN")}</span></h2>
        <div className={cn("items-start", inner)}>{rows.slice(0, shown).map((task) => <BoardCard capability={capabilityFor(task)} category={task.category_id ? categoryName(task.category_id) : undefined} key={task.id} onAction={(action) => onAction(task, action)} viewerId={actorId} onOpen={() => setOpenId(task.id ?? null)} task={task} />)}</div>
        {more > 0 ? <button className="min-h-9 w-full rounded-xl text-sm font-semibold text-task-text-muted hover:bg-task-bg/60 hover:text-task-text" onClick={() => onStatus(column.status)} type="button">{more.toLocaleString("en-IN")} more</button> : null}
      </section>;
    })}</div>
    {open ? <Modal onClose={() => setOpenId(null)} title={open.title ?? "Task"} tone="light" wide>{renderTask(open)}</Modal> : null}
  </>;
}

function BoardCard({ capability, category, onAction, onOpen, task, viewerId }: Readonly<{ capability: TaskMutationCapability; category: string | undefined; onAction: (action: TaskCardAction) => Promise<SingleItemCompletion | void>; onOpen: () => void; task: TaskBundle; viewerId: string }>) {
  const single = useSingleItem({
    capability, task, viewerId,
    onComplete: (checklistId) => onAction({ kind: "complete_item", checklistId }),
    onUntick: (checklistId) => onAction({ kind: "checklist", checklistId, completed: false }),
  });
  const card = deriveTaskCardState({ task, hasAttachment: Boolean(task.hasAttachment), hasFormSubmission: Boolean(task.hasFormSubmission), checklists: task.checklists, capability });
  const [completing, setCompleting] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  // A step ticked earlier, with nothing else owed, only needs the task closed.
  const closeOnly = Boolean(single?.tappable && single.ticked && !single.saving && card.canComplete && card.showDirectComplete);
  const complete = () => {
    if (completing) return;
    setCompleting(true); setFailed(null);
    onAction({ kind: "complete" }).catch((caught: unknown) => setFailed(caught instanceof Error ? caught.message : "That was not saved. Try again.")).finally(() => setCompleting(false));
  };
  const text = taskCardText(task);
  const title = task.title ?? "task";
  const status = completed(task) ? "Done" : task.status === "blocked" ? "Coverage required" : isTaskFeedItemOverdue(task) ? "Overdue" : task.status === "in_progress" ? "In progress" : "To do";
  const overdue = isTaskFeedItemOverdue(task);
  const done = completed(task);
  const dueAt = task.planned_datetime ? task.revised_datetime ?? task.planned_datetime : null;
  const due = describeDue(dueAt, undefined, { completed: done, doneAt: task.actual_datetime });
  const progress = task.task_type !== "fms" && task.checklists.length > 1 ? calculateTaskChecklistProgress(task.checklists) : null;
  const person = task.assigneeName ?? task.assignees[0]?.name ?? null;
  return <article className="rounded-2xl bg-task-bg p-3.5 shadow-card transition-shadow hover:shadow-lift dark:ring-1 dark:ring-inset dark:ring-task-border" data-board-card="">
    <button aria-label={`${title}. ${status}. ${due.label}. Open task`} className="block w-full rounded-xl text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-task-accent" onClick={onOpen} type="button">
    <span className="flex items-start justify-between gap-2"><span className="flex min-w-0 flex-wrap gap-1"><Chip tone={task.task_type === "fms" ? "gold" : "slate"}>{taskTypeLabel(task)}</Chip>{task.priority === "high" && !done ? <Chip tone="rose">High</Chip> : null}{category ? <Chip className="max-w-full truncate" tone="slate">{category}</Chip> : null}</span><span className="flex shrink-0 gap-1.5 pt-0.5 text-task-text-muted">{task.requires_form ? <FileText aria-label="Needs a form" size={16} /> : null}{task.requires_upload ? <Paperclip aria-label="Needs a file" size={16} /> : null}{progress ? <ListChecks size={16} /> : null}</span></span>
    <span className={cn("mt-2 line-clamp-3 break-words text-[15px] font-bold leading-[1.3125rem] text-task-text", done && "text-task-text-muted")}>{task.title}</span>
    </button>
    {text ? <TaskDescription className="mt-1" muted text={text} title={title} /> : null}
    {progress ? <button aria-label={`Open checklist: ${title}, ${progress.completedItems} of ${progress.totalItems} done`} className="mt-2 block w-full rounded-lg py-1 text-left" onClick={onOpen} type="button"><span className="flex items-center gap-2"><Progress className="flex-1" done={progress.completedItems} height={7} total={progress.totalItems} /><span className="text-xs font-semibold tabular-nums text-task-text">{progress.completedItems} of {progress.totalItems}</span></span></button> : null}
    <div className="mt-2.5 flex items-center justify-between gap-2"><span className={cn("flex min-w-0 items-center gap-1 text-[13px]", overdue ? "font-semibold text-tint-rose-ink" : "text-task-text-muted")}><Clock3 className="shrink-0" size={15} weight={overdue ? "fill" : "regular"} /><span className="truncate">{due.label}</span></span>{person ? <span title={person}><PersonAvatar id={task.assignees[0]?.id} name={person} size={28} /><span className="sr-only">{person}</span></span> : null}</div>
    {single ? <SingleChecklistItem className="mt-2.5" gates={single.tappable ? card.outstandingGates : []} state={single} title={title} /> : null}
    {closeOnly ? <Button aria-label={`Complete task: ${title}`} className="mt-2 min-h-10 w-full" disabled={completing} onClick={complete} type="button">{completing ? "Saving…" : "Complete"}</Button>
      : single?.tappable && single.ticked && card.outstandingGates.length ? <Button aria-label={`Continue: ${title}`} className="mt-2 min-h-10 w-full" onClick={onOpen} type="button" variant="secondary">Continue</Button> : null}
    {failed ? <p className="mt-1.5 text-sm text-task-overdue" role="alert">{failed}</p> : null}
  </article>;
}

const completed = (task: TaskBundle) => task.status === "completed";
