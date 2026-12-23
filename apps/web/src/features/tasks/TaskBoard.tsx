import { useEffect, useRef, useState, type ReactNode } from "react";
import { calculateTaskChecklistProgress, describeDue, isTaskFeedItemOverdue, type TaskDateScope, type TaskFeedStatusFilter, type TaskWorkspaceView } from "@jewelos/core";
import { Clock3, FileText, ListChecks, Paperclip } from "@/components/icons";
import { Avatar, Chip, Dot, Legend, Progress, SegBar, type Tone } from "@/components/kit";
import { Button, Modal, Notice } from "@/components/ui";
import { cn } from "@/lib/utils";
import { loadTaskPage, type TaskBundle } from "./api";

type Columns = Readonly<Record<TaskFeedStatusFilter, Awaited<ReturnType<typeof loadTaskPage>>>>;
type ColumnId = "overdue" | "todo" | "started" | "done";
const COLUMNS: readonly Readonly<{ id: ColumnId; title: string; dot: string; status: TaskFeedStatusFilter }>[] = [
  { id: "overdue", title: "Overdue", dot: "bg-task-overdue", status: "overdue" }, { id: "todo", title: "To do", dot: "bg-task-text-muted/50", status: "pending" },
  { id: "started", title: "Started", dot: "bg-gold", status: "pending" }, { id: "done", title: "Done", dot: "bg-success", status: "completed" },
];
const SHOWN = 8;

/**
 * The list as a board, on a computer. The columns are the statuses tasks already have, read with the same page query as
 * the list; a card opens the task itself, where every action keeps its own checks. Nothing is moved by dragging.
 */
export function TaskBoard({ actorId, categoryName, onStatus, refreshKey, renderTask, scope, tenantId, view }: Readonly<{
  actorId: string; categoryName: (id: string) => string | undefined; onStatus: (status: TaskFeedStatusFilter) => void; refreshKey: number;
  renderTask: (task: TaskBundle) => ReactNode; scope: TaskDateScope; tenantId: string; view: TaskWorkspaceView;
}>) {
  const identity = `${actorId}|${view}|${scope}`;
  const [state, setState] = useState<{ identity: string; columns: Columns } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const [openId, setOpenId] = useState<string | null>(null);
  const generation = useRef(0);
  useEffect(() => {
    const request = ++generation.current;
    const read = (status: TaskFeedStatusFilter) => loadTaskPage(actorId, tenantId, view, status, 0, scope);
    Promise.all([read("overdue"), read("pending"), read("completed")]).then(([overdue, pending, completed]) => {
      if (request !== generation.current) return;
      setState({ identity, columns: { overdue, pending, completed } }); setFailed(null);
    }).catch((caught) => { if (request === generation.current) setFailed(caught instanceof Error ? caught.message : "The board could not load."); });
    return () => { generation.current += 1; };
  }, [actorId, tenantId, view, scope, identity, refreshKey, retry]);

  const columns = state?.identity === identity ? state.columns : null;
  if (!columns) return failed
    ? <div className="space-y-3"><Notice tone="danger">{failed}</Notice><Button onClick={() => setRetry((value) => value + 1)} variant="secondary">Retry</Button></div>
    : <div aria-label="Loading the board" className="grid grid-cols-4 gap-4" role="status">{COLUMNS.map((column) => <div className="skeleton h-[28rem] rounded-[1.375rem]" key={column.id} />)}</div>;
  const started = columns.pending.tasks.filter((task) => task.status === "in_progress");
  const pendingLeft = columns.pending.total - columns.pending.tasks.length;
  const rows: Readonly<Record<ColumnId, readonly TaskBundle[]>> = { overdue: columns.overdue.tasks, todo: columns.pending.tasks.filter((task) => task.status !== "in_progress"), started, done: columns.completed.tasks };
  const total: Readonly<Record<ColumnId, number>> = { overdue: columns.overdue.total, todo: rows.todo.length + pendingLeft, started: started.length, done: columns.completed.total };
  const all = columns.overdue.total + columns.pending.total + columns.completed.total;
  const open = openId ? [...columns.overdue.tasks, ...columns.pending.tasks, ...columns.completed.tasks].find((task) => task.id === openId) : undefined;
  return <>
    {failed ? <div className="mb-3"><Notice tone="danger">The board could not refresh. It shows the last loaded tasks.</Notice></div> : null}
    <div className="mb-3 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-task-text-muted">
      <span><b className="tabular-nums text-task-text">{all.toLocaleString("en-IN")}</b> tasks</span>
      <Legend items={[{ label: `${columns.completed.total} done`, className: "bg-gold" }, { label: `${columns.overdue.total} overdue`, className: "bg-task-overdue" }, { label: `${columns.pending.total} open`, className: "bg-task-text-muted/40" }]} />
      <span className="w-44"><SegBar height={10} parts={[{ value: columns.completed.total, className: "bg-gold" }, { value: columns.overdue.total, className: "bg-task-overdue" }, { value: columns.pending.total, className: "bg-tint-slate" }]} /></span>
    </div>
    <div className="grid grid-cols-4 items-start gap-4">{COLUMNS.map((column) => {
      const more = total[column.id] - Math.min(rows[column.id].length, SHOWN);
      return <section aria-label={`${column.title}, ${total[column.id]}`} className="min-w-0 space-y-3 rounded-[1.375rem] bg-tint-slate/70 px-3 py-3.5" key={column.id}>
        <h2 className="flex items-center gap-2 px-1.5 text-[15px] font-extrabold text-task-text"><Dot className={cn("size-2.5", column.dot)} /><span className="flex-1">{column.title}</span><span className="text-sm font-bold tabular-nums text-task-text-muted">{total[column.id].toLocaleString("en-IN")}</span></h2>
        {rows[column.id].slice(0, SHOWN).map((task) => <BoardCard category={task.category_id ? categoryName(task.category_id) : undefined} key={task.id} onOpen={() => setOpenId(task.id ?? null)} task={task} />)}
        {rows[column.id].length ? null : <p className="px-2 py-6 text-center text-sm text-task-text-muted">{column.id === "overdue" ? "Nothing is late." : "No tasks here."}</p>}
        {more > 0 ? <button className="min-h-9 w-full rounded-xl text-sm font-semibold text-task-text-muted hover:bg-task-bg/60 hover:text-task-text" onClick={() => onStatus(column.status)} type="button">{more.toLocaleString("en-IN")} more</button> : null}
      </section>;
    })}</div>
    {open ? <Modal onClose={() => setOpenId(null)} title={open.title ?? "Task"} tone="light" wide>{renderTask(open)}</Modal> : null}
  </>;
}

function BoardCard({ category, onOpen, task }: Readonly<{ category: string | undefined; onOpen: () => void; task: TaskBundle }>) {
  const overdue = isTaskFeedItemOverdue(task);
  const completed = task.status === "completed";
  const dueAt = task.planned_datetime ? task.revised_datetime ?? task.planned_datetime : null;
  const due = describeDue(dueAt, undefined, { completed });
  const progress = task.task_type !== "fms" && task.checklists.length > 1 ? calculateTaskChecklistProgress(task.checklists) : null;
  const tag: Readonly<{ label: string; tone: Tone }> = category ? { label: category, tone: "slate" } : task.task_type === "fms" ? { label: "FMS", tone: "gold" } : task.priority === "high" ? { label: "High", tone: "rose" } : { label: task.task_type === "checklist" ? "Checklist" : "Task", tone: "slate" };
  const person = task.assigneeName ?? task.assignees[0]?.name ?? null;
  return <button className="block w-full rounded-2xl bg-task-bg p-3.5 text-left shadow-card transition-shadow hover:shadow-lift dark:ring-1 dark:ring-inset dark:ring-task-border" onClick={onOpen} type="button">
    <span className="flex items-center justify-between gap-2"><Chip className="max-w-[75%] truncate" tone={tag.tone}>{tag.label}</Chip><span className="flex gap-1.5 text-task-text-muted">{task.requires_form ? <FileText aria-label="Needs a form" size={16} /> : null}{task.requires_upload ? <Paperclip aria-label="Needs a file" size={16} /> : null}{progress ? <ListChecks size={16} /> : null}</span></span>
    <span className={cn("mt-2 line-clamp-3 break-words text-[15px] font-bold leading-[1.3125rem] text-task-text", completed && "text-task-text-muted")}>{task.title}</span>
    {progress ? <span className="mt-2.5 flex items-center gap-2"><Progress className="flex-1" done={progress.completedItems} height={7} total={progress.totalItems} /><span className="text-xs font-semibold tabular-nums text-task-text">{progress.completedItems} of {progress.totalItems}</span></span> : null}
    <span className="mt-2.5 flex items-center justify-between gap-2"><span className={cn("flex min-w-0 items-center gap-1 text-[13px]", overdue ? "font-semibold text-tint-rose-ink" : "text-task-text-muted")}><Clock3 className="shrink-0" size={15} weight={overdue ? "fill" : "regular"} /><span className="truncate">{due.label}</span></span>{person ? <span title={person}><Avatar name={person} size={28} /><span className="sr-only">{person}</span></span> : null}</span>
  </button>;
}
