import type { IconType } from "@/components/icons/createIcon";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronDown, CircleDot, Contact, FileText, Image as ImageIcon, Paperclip, Repeat, Video, Workflow } from "@/components/icons";
import { Button } from "@/components/ui";
import { EmptyMessage, Panel, StatusDot } from "@/features/analytics/components";
import { signedTaskEvidenceUrl } from "@/features/taskEvidence/api";
import type { EvidenceMembership, EvidenceWorkspace, NotCountedReason, TaskAttachmentSummary, TaskRow, TaskView } from "@/features/taskEvidence/types";
import {
  canDeleteTaskControlRow, evidenceFileSize, isFmsWorkKind, taskRowTone, taskWorkKind,
  TASK_VIEW_LABELS as CORE_TASK_VIEW_LABELS, TASK_WORK_KIND_FILTERS, TASK_WORK_KIND_LABELS,
  type TaskWorkKind, type TaskWorkKindFilter,
} from "@jewelos/core";
import { titleCase } from "@/lib/format";
import { cn } from "@/lib/utils";

const dateTime = (value: string | null) =>
  value ? new Date(value).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : "—";

export const fileSize = evidenceFileSize;

export const TASK_VIEW_LABELS = CORE_TASK_VIEW_LABELS as ReadonlyArray<readonly [TaskView, string]>;

const statusTone = taskRowTone;
type TaskSelection = Readonly<{ ids: readonly string[]; onChange: (ids: string[]) => void }>;

/**
 * Each kind of work has its own icon, label and tone, so a row reads as
 * one-time, recurring, FMS or CRM at a glance -- the label carries the meaning,
 * the colour only speeds up scanning.
 */
const KIND_STYLE: Readonly<Record<TaskWorkKind, { Icon: IconType; badge: string; edge: string }>> = {
  one_time: { Icon: CircleDot, badge: "border border-task-border bg-task-muted text-task-text", edge: "border-l-task-text-muted/50" },
  recurring: { Icon: Repeat, badge: "bg-tint-gold text-tint-gold-ink", edge: "border-l-gold" },
  fms_step: { Icon: Workflow, badge: "bg-tint-gold text-task-text", edge: "border-l-task-accent" },
  fms_start: { Icon: Workflow, badge: "bg-tint-gold text-task-text", edge: "border-l-task-accent" },
  crm: { Icon: Contact, badge: "bg-champagne/40 text-task-text", edge: "border-l-champagne" },
};

function KindBadge({ kind }: { kind: TaskWorkKind }) {
  const { Icon, badge } = KIND_STYLE[kind];
  return (
    <span className={cn("inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold", badge)} data-testid="work-kind">
      <Icon className="size-3.5 shrink-0" />
      {TASK_WORK_KIND_LABELS[kind]}
    </span>
  );
}

function WorkTypeChip({ row }: { row: TaskRow }) {
  return (
    <span
      className={`inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semiboldr ${
        row.is_upload_work ? "bg-task-border/60 text-task-text-muted" : "bg-tint-gold text-tint-gold-ink"
      }`}
    >
      {row.is_upload_work ? "Upload" : "Checkbox"}
    </span>
  );
}

/**
 * Evidence opens through a short-lived signed URL requested at click time, so no
 * durable object link is ever rendered into the page.
 */
function AttachmentChip({ file, onOpen }: { file: TaskAttachmentSummary; onOpen: () => void }) {
  const Icon = file.mime_type?.startsWith("image/") ? ImageIcon : file.mime_type?.startsWith("video/") ? Video : FileText;
  return (
    <button
      className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-task-border px-2.5 py-1 text-xs text-task-text hover:bg-gold/10"
      onClick={onOpen}
      title={`${file.original_filename ?? "Unnamed file"} · ${fileSize(file.size_bytes)} · uploaded by ${file.uploaded_by_name ?? "Unknown"} on ${dateTime(file.uploaded_at)}`}
      type="button"
    >
      <Icon className="size-3.5 shrink-0 text-task-text-muted" />
      <span className="truncate">{file.original_filename ?? "Unnamed file"}</span>
      <span className="shrink-0 text-task-text-muted">{fileSize(file.size_bytes)}</span>
    </button>
  );
}

/** What came back against this task, or why nothing did. */
function EvidenceCell({ row, onOpen }: { row: TaskRow; onOpen: (file: TaskAttachmentSummary) => void }) {
  if (row.attachments.length > 0) {
    return (
      <div className="flex flex-wrap items-center gap-1.5">
        {row.attachments.map((file) => <AttachmentChip file={file} key={file.attachment_id} onOpen={() => onOpen(file)} />)}
      </div>
    );
  }
  if (row.requires_upload) {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-warning">
        <Paperclip className="size-3.5" />
        Required, no file yet
      </span>
    );
  }
  return <span className="text-xs text-task-text-muted">No file required</span>;
}

/** Why a listed row is in no figure (0618). */
const NOT_COUNTED_LABELS: Readonly<Record<NotCountedReason, string>> = {
  start_form: "Not counted: start form",
  outside_period: "Not counted: due outside this period",
  rejected: "Not counted: rejected",
  no_active_doer: "Not counted: nobody active is doing it",
  coverage_required: "Coverage required",
};

function membershipText({ assignments, no_active_doer, outside_period, rejected, start_forms, unique_tasks }: EvidenceMembership): string {
  const count = (value: number, one: string, many = `${one}s`) => `${value.toLocaleString("en-IN")} ${value === 1 ? one : many}`;
  const rest = [start_forms ? count(start_forms, "start form") : null, outside_period ? `${outside_period.toLocaleString("en-IN")} due outside this period` : null, rejected ? `${rejected.toLocaleString("en-IN")} rejected` : null, no_active_doer ? `${no_active_doer.toLocaleString("en-IN")} with nobody active` : null].filter(Boolean);
  return `${count(unique_tasks, "task")} counted, ${count(assignments, "assignment")}${rest.length ? ` · not counted: ${rest.join(", ")}` : ""}`;
}

function TaskCard({ row, onOpen, onManage, onDelete, selection }: { row: TaskRow; onOpen: (file: TaskAttachmentSummary) => void; onManage?: ((id: string) => void) | undefined; onDelete?: ((row: TaskRow) => void) | undefined; selection?: TaskSelection | undefined }) {
  const kind = taskWorkKind(row);
  const fms = isFmsWorkKind(kind);
  const late = row.overdue && row.task_status !== "completed";
  return (
    <article className={cn("rounded-xl border border-l-4 border-task-border bg-task-bg p-3.5", KIND_STYLE[kind].edge)}>
      <div className="flex flex-wrap items-center gap-2">
        {selection && canDeleteTaskControlRow(row) ? <label className="-my-2 -ml-2 inline-grid size-11 shrink-0 cursor-pointer place-items-center"><input className="size-5 accent-gold" type="checkbox" checked={selection.ids.includes(row.task_id)} onChange={(event) => selection.onChange(event.target.checked ? [...selection.ids, row.task_id] : selection.ids.filter((id) => id !== row.task_id))} /><span className="sr-only">Select {row.task_title}</span></label> : null}
        <KindBadge kind={kind} />
        {fms ? null : <WorkTypeChip row={row} />}
        {row.not_counted_reason ? <span className="inline-flex whitespace-nowrap rounded-full border border-task-border px-2 py-0.5 text-xs text-task-text-muted">{NOT_COUNTED_LABELS[row.not_counted_reason]}</span> : null}
        <span className={cn("ml-auto inline-flex items-center gap-1.5 text-xs", late ? "font-semibold text-task-overdue" : "text-task-text-muted")}>
          <StatusDot tone={statusTone(row)} />
          {late ? "Overdue" : titleCase(row.task_status)}
        </span>
      </div>
      <p className="mt-2 line-clamp-2 break-words text-sm font-medium">{row.task_title}</p>
      {row.work_context ? <p className="mt-0.5 break-words text-xs font-medium text-task-text">{row.work_context}</p> : null}
      <p className="mt-0.5 break-words text-xs text-task-text-muted">
        {row.assignee_names ?? "Unassigned"} · {row.branch_name ?? "No branch"}
        {row.department_name ? ` · ${row.department_name}` : ""}
      </p>
      <p className="mt-0.5 text-xs text-task-text-muted">
        {kind === "fms_start" ? `Assigned ${dateTime(row.planned_datetime)} · not started yet` : `Due ${dateTime(row.due_datetime ?? row.planned_datetime)}`}
        {row.actual_datetime ? ` · Completed ${dateTime(row.actual_datetime)}` : ""}
      </p>
      <div className="mt-2 border-t border-task-border pt-2">
        {fms
          ? <span className="block text-xs text-task-text-muted">Forms and files for FMS work stay on the FMS step.</span>
          : <EvidenceCell onOpen={onOpen} row={row} />}
        {!fms && (onManage || onDelete) ? (
          <div className="mt-2 flex flex-wrap gap-2">
            {onManage ? <Button variant="secondary" onClick={() => onManage(row.task_id)}>Edit task</Button> : null}
            {onDelete && canDeleteTaskControlRow(row) ? <Button variant="danger" onClick={() => onDelete(row)}>Delete</Button> : null}
          </div>
        ) : null}
        {fms && onDelete && canDeleteTaskControlRow(row) ? (
          <Button className="mt-2" variant="danger" onClick={() => onDelete(row)}>{kind === "fms_start" ? "Delete start form" : "Delete FMS task"}</Button>
        ) : null}
      </div>
    </article>
  );
}

export type AnytimeDutiesView = Readonly<{
  selected: boolean;
  /** Duties in the current filters, or null before they load. */
  count: number | null;
  onSelect: () => void;
  content: ReactNode;
}>;

/**
 * Every piece of work assigned in the current scope -- one-time, recurring, FMS
 * and CRM together. The view and type chips narrow the same server-paginated
 * list, so the counts on screen and the rows on screen describe the same set.
 */
export function TasksTab({
  evidence,
  view,
  kind = "all",
  page,
  pageSize,
  onView,
  onKind,
  onPage,
  onPageSize,
  onManage,
  onDelete,
  selection,
  onBulkDelete,
  onReassign,
  anytime,
}: {
  evidence: EvidenceWorkspace;
  view: TaskView;
  kind?: TaskWorkKindFilter;
  page: number;
  pageSize: number;
  onView: (view: TaskView) => void;
  onKind?: ((kind: TaskWorkKindFilter) => void) | undefined;
  onPage: (page: number) => void;
  onPageSize: (size: number) => void;
  onManage?: ((id: string) => void) | undefined;
  onDelete?: ((row: TaskRow) => void) | undefined;
  selection?: TaskSelection | undefined;
  onBulkDelete?: ((ids: readonly string[] | null) => void) | undefined;
  onReassign?: ((ids: readonly string[] | null) => void) | undefined;
  /** The "Anytime duties" chip: standing as-needed duties have no dated task until started, so they are listed here from their templates. */
  anytime?: AnytimeDutiesView | undefined;
}) {
  const dutiesShown = anytime?.selected === true;
  const [openError, setOpenError] = useState<string | null>(null);
  const totalPages = Math.max(1, Math.ceil(evidence.tasks_total / pageSize));

  const openFile = async (file: TaskAttachmentSummary) => {
    setOpenError(null);
    try { window.open(await signedTaskEvidenceUrl(file.attachment_id), "_blank", "noopener,noreferrer"); }
    catch (failure) { setOpenError(failure instanceof Error ? failure.message : "The file could not be opened."); }
  };

  return (
    <div className="space-y-4">
      {selection && onBulkDelete && !dutiesShown ? <div aria-label="Bulk actions" className="flex flex-wrap items-center gap-2" role="group">
        <span className="mr-1 text-sm font-semibold tabular-nums">{selection.ids.length} selected</span>
        <Button variant="secondary" onClick={() => selection.onChange([...new Set([...selection.ids, ...evidence.tasks.filter(canDeleteTaskControlRow).map((row) => row.task_id)])])}>Select this page</Button>
        {selection.ids.length ? <Button variant="ghost" onClick={() => selection.onChange([])}>Clear selection</Button> : null}
        {onReassign ? <Button className={selection.ids.length ? "" : "hidden sm:inline-flex"} variant="secondary" disabled={!selection.ids.length} onClick={() => onReassign(selection.ids)}>Reassign selected</Button> : null}
        <Button className={selection.ids.length ? "" : "hidden sm:inline-flex"} variant="danger" disabled={!selection.ids.length} onClick={() => onBulkDelete(selection.ids)}>Delete selected</Button>
        <MatchingActionsMenu onDeleteAll={() => onBulkDelete(null)} onReassignAll={onReassign ? () => onReassign(null) : undefined} />
      </div> : null}
      <div className="scroll-x no-scrollbar flex gap-2 pb-1" role="group" aria-label="Task view">
        {TASK_VIEW_LABELS.map(([value, label]) => (
          <button
            aria-pressed={!dutiesShown && view === value}
            className={
              !dutiesShown && view === value
                ? "min-h-9 shrink-0 rounded-full bg-hero px-4 text-xs font-semibold text-hero-text dark:bg-gold dark:text-on-gold"
                : "min-h-9 shrink-0 rounded-full bg-task-muted px-4 text-xs font-medium text-task-text hover:bg-gold/10"
            }
            key={value}
            onClick={() => onView(value)}
            type="button"
          >
            {label}
          </button>
        ))}
        {anytime ? (
          <button
            aria-pressed={dutiesShown}
            className={
              dutiesShown
                ? "min-h-9 shrink-0 rounded-full bg-hero px-4 text-xs font-semibold text-hero-text dark:bg-gold dark:text-on-gold"
                : "min-h-9 shrink-0 rounded-full bg-task-muted px-4 text-xs font-medium text-task-text hover:bg-gold/10"
            }
            onClick={anytime.onSelect}
            type="button"
          >
            Anytime duties{anytime.count === null ? "" : ` · ${anytime.count.toLocaleString("en-IN")}`}
          </button>
        ) : null}
      </div>

      {dutiesShown ? anytime?.content : null}

      {onKind && !dutiesShown ? (
        <div className="scroll-x no-scrollbar flex items-center gap-2 pb-1" role="group" aria-label="Work type">
          <span className="shrink-0 text-xs font-semibold text-task-text-muted">Type</span>
          {TASK_WORK_KIND_FILTERS.map(([value, label]) => {
            const count = evidence.kind_counts?.[value];
            return (
              <button
                aria-pressed={kind === value}
                className={
                  kind === value
                    ? "min-h-9 shrink-0 rounded-full border border-task-accent bg-tint-gold px-3 text-xs font-semibold text-task-text"
                    : "min-h-9 shrink-0 rounded-full border border-task-border px-3 text-xs font-medium text-task-text hover:bg-task-muted"
                }
                key={value}
                onClick={() => onKind(value)}
                type="button"
              >
                {label}{count === undefined ? "" : ` · ${count.toLocaleString("en-IN")}`}
              </button>
            );
          })}
        </div>
      ) : null}

      {dutiesShown ? null : <>
      {openError ? (
        <p aria-live="polite" className="rounded-lg border border-task-overdue/40 bg-task-bg p-3 text-sm text-task-overdue" role="alert">{openError}</p>
      ) : null}

      <Panel
        description={`${evidence.membership ? membershipText(evidence.membership) : `${evidence.tasks_total.toLocaleString("en-IN")} task${evidence.tasks_total === 1 ? "" : "s"} in this view, of ${(evidence.kind_counts?.all ?? evidence.stats.tasks_total).toLocaleString("en-IN")} in scope`}. ${evidence.stats.evidence_files.toLocaleString("en-IN")} file${evidence.stats.evidence_files === 1 ? "" : "s"} uploaded, ${fileSize(evidence.stats.evidence_bytes)} total.`}
        title="Assigned tasks"
      >
        {evidence.tasks.length === 0 ? (
          <EmptyMessage>No tasks match these filters.</EmptyMessage>
        ) : (
          <>
            <div className="flex flex-col gap-2">
              {evidence.tasks.map((row) => <TaskCard key={row.task_id} onOpen={(file) => void openFile(file)} onManage={onManage} onDelete={onDelete} selection={selection} row={row} />)}
            </div>
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
              <Button className="border-task-border bg-task-bg text-task-text hover:bg-task-muted" disabled={page <= 1} onClick={() => onPage(page - 1)} variant="secondary">Previous</Button>
              <span className="text-xs text-task-text-muted">Page {page} of {totalPages}</span>
              <label className="flex items-center gap-2 text-xs text-task-text-muted">
                Per page
                <select className="task-field w-20 py-1" onChange={(event) => onPageSize(Number(event.target.value))} value={pageSize}>
                  {[10, 25, 50, 100].map((size) => <option key={size}>{size}</option>)}
                </select>
              </label>
              <Button className="border-task-border bg-task-bg text-task-text hover:bg-task-muted" disabled={page >= totalPages} onClick={() => onPage(page + 1)} variant="secondary">Next</Button>
            </div>
          </>
        )}
      </Panel>
      </>}
    </div>
  );
}

/**
 * Actions on everything matching the filters, not only the ticked rows, kept
 * in one menu so the everyday bar stays short (owner, 2026-12-09). Each still
 * opens its own confirmation dialog.
 */
function MatchingActionsMenu({ onDeleteAll, onReassignAll }: Readonly<{ onDeleteAll: () => void; onReassignAll: (() => void) | undefined }>) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent | KeyboardEvent) => {
      if (event instanceof KeyboardEvent ? event.key === "Escape" : !ref.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => { document.removeEventListener("mousedown", close); document.removeEventListener("keydown", close); };
  }, [open]);
  const choose = (action: () => void) => { setOpen(false); action(); };
  return (
    <div className="relative ml-auto" ref={ref}>
      <button aria-expanded={open} aria-haspopup="menu" className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-task-border bg-task-bg px-3 text-sm font-medium hover:bg-task-muted" onClick={() => setOpen((value) => !value)} type="button">
        All matching<ChevronDown aria-hidden className="size-3.5" />
      </button>
      {open ? (
        <div className="absolute right-0 z-30 mt-1 w-72 rounded-xl border border-task-border bg-task-bg p-1 shadow-lift" role="menu">
          {onReassignAll ? <button className="flex w-full flex-col items-start rounded-lg px-3 py-2 text-left text-sm hover:bg-task-muted" onClick={() => choose(onReassignAll)} role="menuitem" type="button">
            <span className="font-medium">Reassign all open work</span>
            <span className="text-xs text-task-text-muted">Everything open that matches the filters. Asks who gets it.</span>
          </button> : null}
          <button className="flex w-full flex-col items-start rounded-lg px-3 py-2 text-left text-sm text-task-overdue hover:bg-task-overdue/10" onClick={() => choose(onDeleteAll)} role="menuitem" type="button">
            <span className="font-semibold">Delete all matching</span>
            <span className="text-xs text-task-text-muted">Every task that matches the filters. Asks to confirm.</span>
          </button>
        </div>
      ) : null}
    </div>
  );
}
