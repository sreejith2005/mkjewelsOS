import { useEffect, useRef, useState } from "react";
import { deleteFmsRuntimeWork, FMS_DELETION_BLOCK_TEXT, FmsDeletionStaleError, previewFmsDeletion, type FmsDeletionImpact, type FmsDeletionScope } from "@jewelos/data/taskControl/fmsRuntimeDeletion";
import { toast } from "sonner";
import { Button, Field, Modal, Notice } from "@/components/ui";
import type { TaskRow } from "@/features/taskEvidence/types";
import { titleCase } from "@/lib/format";
import { cn } from "@/lib/utils";
import { FmsWorkCancelDialog } from "./FmsWorkCancelDialog";

const plural = (count: number, one: string, many = `${one}s`) => `${count.toLocaleString("en-IN")} ${count === 1 ? one : many}`;
const when = (value: string | null) => value ? new Date(value).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" }) : null;

/** What a deletion removes and what it leaves, in the same words for one step, one run or a selection. */
export function FmsDeletionFacts({ impact }: Readonly<{ impact: FmsDeletionImpact }>) {
  const { counts } = impact;
  const kept = [counts.forms_kept ? plural(counts.forms_kept, "submitted form") : null, counts.files_kept ? plural(counts.files_kept, "uploaded file") : null, counts.customer_history_kept ? plural(counts.customer_history_kept, "customer history entry", "customer history entries") : null].filter(Boolean);
  return <dl className="mt-2 space-y-1.5 text-sm">
    <div><dt className="font-semibold">Deleted</dt><dd>{impact.scope === "stage" ? `${impact.stage_name}${impact.visit_number && impact.visit_number > 1 ? ` (visit ${impact.visit_number})` : ""}` : `${plural(counts.stages, "stage")}: ${counts.open} open, ${counts.completed} finished`} · {plural(counts.assignments, "assignment")}</dd></div>
    <div><dt className="font-semibold">Stays</dt><dd>{impact.scope === "stage" ? "Every other stage of this run, and the workflow" : "Other runs, and the workflow"}{kept.length ? ` · ${kept.join(", ")}` : ""}</dd></div>
    {impact.holds_run ? <div><dt className="font-semibold">Then</dt><dd>The run waits on hold. Resume or cancel it from the run.</dd></div> : null}
    {impact.linked_runs.length ? <div><dt className="font-semibold">Linked runs, not deleted</dt><dd>{impact.linked_runs.map((run) => `${run.flow_name} ${run.reference_number} (${titleCase(run.status)})`).join(", ")}</dd></div> : null}
  </dl>;
}

/**
 * Deletes FMS work for good: this stage only, or the entire run. Neither is chosen until the person
 * chooses. The numbers come from the server, and the server refuses if the work moved on after them.
 * Cancelling a run, which keeps its history and its figures, stays a separate action.
 */
export function FmsWorkDeleteDialog({ row, onClose, onDone }: Readonly<{ row: TaskRow; onClose: () => void; onDone: () => Promise<void> }>) {
  const [preview, setPreview] = useState<Readonly<Record<FmsDeletionScope, FmsDeletionImpact>> | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [scope, setScope] = useState<FmsDeletionScope | null>(null);
  const [reason, setReason] = useState("");
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const inFlight = useRef(false);
  useEffect(() => {
    let current = true;
    setPreview(null);
    previewFmsDeletion(row.task_id).then((value) => { if (current) { setPreview(value); setError(null); } })
      .catch((caught: unknown) => { if (current) setError(caught instanceof Error ? caught.message : "The deletion preview could not load."); });
    return () => { current = false; };
  }, [row.task_id, attempt]);
  if (cancelling) return <FmsWorkCancelDialog kind="fms_step" onClose={onClose} onDone={onDone} row={row} />;

  const impact = preview && scope ? preview[scope] : null;
  const ready = Boolean(impact && !impact.blocked && reason.trim() && (!impact.typed_confirmation || typed === "DELETE"));
  const look = () => { setStale(false); setError(null); setTyped(""); setAttempt((value) => value + 1); };
  const submit = async () => {
    if (!impact || !ready || inFlight.current) return;
    inFlight.current = true;
    setBusy(true); setError(null);
    try {
      const result = await deleteFmsRuntimeWork(impact, reason, typed);
      toast.success(result.outcome === "already_deleted" ? "It was already deleted." : impact.scope === "run" ? `Run ${result.reference_number} deleted` : `Stage deleted from ${result.reference_number}${result.run_on_hold ? ". The run is on hold" : ""}`);
      await onDone();
    } catch (caught) {
      setStale(caught instanceof FmsDeletionStaleError);
      setError(caught instanceof Error ? caught.message : "Could not delete this FMS work.");
    } finally { inFlight.current = false; setBusy(false); }
  };
  const visit = preview?.stage.visits[0];
  const facts = [visit ? titleCase(visit.status) : titleCase(row.task_status), visit?.assignees.join(", ") || row.assignee_names, when(visit?.due ?? row.planned_datetime) ? `Due ${when(visit?.due ?? row.planned_datetime)}` : null, visit?.done_at ? `Done ${when(visit.done_at)}` : null].filter(Boolean).join(" · ");
  const option = (id: FmsDeletionScope, title: string) => {
    const value = preview?.[id];
    const chosen = scope === id;
    return <label className={cn("block cursor-pointer rounded-xl border p-3.5", chosen ? "border-task-overdue bg-task-bg" : "border-task-border hover:bg-task-muted", value?.blocked && "cursor-default opacity-80")}>
      <span className="flex min-h-7 items-center gap-3"><input checked={chosen} className="size-5 shrink-0 accent-gold" disabled={busy || !value || Boolean(value.blocked)} name="fms-deletion-scope" onChange={() => { setScope(id); setTyped(""); setError(null); }} type="radio" value={id} /><span className="font-semibold">{title}</span></span>
      {value ? <span className="block pl-8">{value.blocked ? <span className="block text-sm text-task-text-muted">{FMS_DELETION_BLOCK_TEXT[value.blocked] ?? "This cannot be deleted safely."}</span> : <FmsDeletionFacts impact={value} />}</span> : null}
    </label>;
  };
  return <Modal onClose={() => { if (!busy) onClose(); }} title="Delete FMS task">
    <form className="grid gap-4" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
      <div className="text-sm">
        <p className="font-semibold">{preview ? `${preview.stage.flow_name} · ${preview.stage.reference_number}` : row.work_context}</p>
        <p className="mt-0.5">{row.task_title}</p>
        <p className="mt-0.5 text-xs text-task-text-muted">{facts}</p>
      </div>
      {error ? <Notice tone="danger">{error}{stale || !preview ? <button className="ml-2 min-h-9 font-semibold underline" onClick={look} type="button">{stale ? "Check again" : "Try again"}</button> : null}</Notice> : null}
      {!preview && !error ? <p role="status" className="text-sm text-task-text-muted">Checking what this would delete…</p> : null}
      {preview ? <>
        <fieldset className="grid gap-2"><legend className="mb-2 text-sm font-semibold">What should be deleted?</legend>
          {option("stage", "Only this stage")}
          {option("run", `The entire run ${preview.run.reference_number}`)}
        </fieldset>
        {impact ? <>
          <Notice tone="danger">This cannot be undone here. Deleted work leaves every list and report, All time included. The audit log keeps who deleted it, why and what it was.</Notice>
          <Field label="Reason (required)"><textarea className="task-field" disabled={busy} maxLength={1000} onChange={(event) => setReason(event.target.value)} required value={reason} /></Field>
          {impact.typed_confirmation ? <Field label="Type DELETE to confirm"><input autoCapitalize="characters" autoComplete="off" className="task-field" disabled={busy} onChange={(event) => setTyped(event.target.value)} spellCheck={false} value={typed} /></Field> : null}
        </> : null}
      </> : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button disabled={busy} onClick={onClose} type="button" variant="secondary">Keep it</Button>
        <Button disabled={busy || !ready || stale} type="submit" variant="danger">{busy ? "Deleting…" : scope === "run" ? "Delete the entire run" : scope === "stage" ? "Delete this stage" : "Delete"}</Button>
        {preview && ["active", "overdue", "on_hold"].includes(preview.run.run_status) ? <button className="ml-auto min-h-11 text-sm font-semibold text-gold-secondary hover:underline" disabled={busy} onClick={() => setCancelling(true)} type="button">Cancel the run instead</button> : null}
      </div>
    </form>
  </Modal>;
}
