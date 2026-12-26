import { useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "@jewelos/api-client";
import { prepareTaskBulkDelete, executeTaskBulkDelete, readTaskDeleteTargets, readTaskDeleteSchedules, selectTaskBulkDeleteTargets, type TaskDeleteTarget, type TaskBulkDeleteResult } from "@jewelos/data/taskControl/bulkDelete";
import { deleteFmsRuntimeWork, FMS_DELETION_BLOCK_TEXT, previewFmsDeletions, type FmsDeletionImpact, type FmsDeletionScope } from "@jewelos/data/taskControl/fmsRuntimeDeletion";
import { cancelFmsStartForm } from "@jewelos/data/taskControl/fmsWork";
import { Button, Field, Modal, Notice } from "@/components/ui";
import { fetchTaskEvidenceWorkspace } from "@/features/taskEvidence/api";
import { adminDeleteTask } from "@/features/tasks/api";
import { deleteTaskTemplate } from "@/features/taskTemplates/api";

export type BulkDeleteRequest = Readonly<{ filter: Record<string, string | number>; selected: readonly string[] | null; scopeLabel?: string }>;
const plural = (count: number, one: string) => `${count.toLocaleString("en-IN")} ${one}${count === 1 ? "" : "s"}`;

/**
 * Deletes a selection after showing what it holds. Chosen FMS steps ask one more question, never
 * answered for the person: only those stages, or their entire runs. The server previews every one of
 * them, on every page, and anything it will not delete safely is named and left alone.
 */
export function BulkDeleteDialog({ request, onClose, onFinished, onOpenCompanyReset }: Readonly<{
  request: BulkDeleteRequest;
  onClose: () => void;
  onFinished: (result: TaskBulkDeleteResult) => Promise<void>;
  onOpenCompanyReset?: (() => void) | undefined;
}>) {
  const [targets, setTargets] = useState<TaskDeleteTarget[] | null>(null);
  const unfinishedOnly = request.filter.view === "remaining";
  const [series, setSeries] = useState(request.selected === null && !unfinishedOnly);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<TaskBulkDeleteResult | null>(null);
  const [fmsScope, setFmsScope] = useState<FmsDeletionScope | null>(null);
  const [impacts, setImpacts] = useState<{ scope: FmsDeletionScope; rows: readonly FmsDeletionImpact[] } | null>(null);
  const [typed, setTyped] = useState("");
  const inFlight = useRef(false);
  useEffect(() => {
    let cancelled = false;
    void prepareTaskBulkDelete(request.filter, request.selected, fetchTaskEvidenceWorkspace, (ids) => readTaskDeleteTargets(supabase, ids), unfinishedOnly ? undefined : (filter) => readTaskDeleteSchedules(supabase, filter))
      .then((rows) => { if (!cancelled) setTargets(rows); })
      .catch((caught: unknown) => { if (!cancelled) setError(caught instanceof Error ? caught.message : "Could not prepare deletion."); });
    return () => { cancelled = true; };
  }, [request, unfinishedOnly]);
  const steps = useMemo(() => targets?.filter((row) => row.kind === "fms_step") ?? [], [targets]);
  useEffect(() => {
    if (!fmsScope || !steps.length) return;
    let cancelled = false;
    setImpacts(null); setTyped("");
    previewFmsDeletions(fmsScope, steps.map((row) => row.id))
      .then((rows) => { if (!cancelled) { setImpacts({ scope: fmsScope, rows }); setError(null); } })
      .catch((caught: unknown) => { if (!cancelled) setError(caught instanceof Error ? caught.message : "Could not check the FMS work."); });
    return () => { cancelled = true; };
  }, [fmsScope, steps]);
  const looked = impacts && impacts.scope === fmsScope ? impacts.rows : null;
  const refused = looked?.filter((row) => row.blocked) ?? [];
  const allowed = new Map(looked?.filter((row) => !row.blocked).map((row) => [row.target_id, row]) ?? []);
  const impactOf = (row: TaskDeleteTarget) => allowed.get(fmsScope === "run" ? row.fms_instance_id ?? "" : row.id);
  const all = targets ? selectTaskBulkDeleteTargets(targets, series) : null;
  // FMS steps the server will not delete safely are left out of the deletion, and named below.
  const chosen = all?.filter((row) => row.kind !== "fms_step" || !looked || impactOf(row)) ?? null;
  const schedules = chosen?.filter((row) => row.kind === "template").length ?? 0;
  const fmsRuns = new Set(chosen?.flatMap((row) => row.kind === "fms_step" && row.fms_instance_id ? [row.fms_instance_id] : []) ?? []).size;
  const startForms = chosen?.filter((row) => row.kind === "fms_start").length ?? 0;
  const tasks = (chosen?.length ?? 0) - schedules - (chosen?.filter((row) => row.kind === "fms_step").length ?? 0) - startForms;
  const needsReason = steps.length + startForms > 0;
  const total = (read: (row: FmsDeletionImpact) => number) => [...allowed.values()].reduce((sum, row) => sum + read(row), 0);
  const needsTyping = [...allowed.values()].some((row) => row.typed_confirmation);
  const ready = Boolean(chosen?.length) && !error && (!steps.length || Boolean(looked)) && (!needsReason || Boolean(reason.trim())) && (!needsTyping || typed === "DELETE");
  const remove = async () => {
    if (!chosen?.length || !ready || result || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    try {
      const next = await executeTaskBulkDelete(chosen, series, reason, adminDeleteTask, setProgress, deleteTaskTemplate,
        async (target, why) => {
          if (target.kind !== "fms_step") return cancelFmsStartForm(target.id, why);
          const impact = impactOf(target);
          if (!impact) throw new Error("This FMS work was not checked. Refresh and try again.");
          await deleteFmsRuntimeWork(impact, why, typed);
        }, fmsScope ?? "stage");
      setResult(next);
      await onFinished(next);
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Could not refresh tasks."); }
    finally { inFlight.current = false; setBusy(false); }
  };
  return <Modal title={request.selected === null ? "Delete all matching tasks" : "Delete selected tasks"} onClose={() => { if (!busy) onClose(); }}>
    <div className="space-y-4">
      {request.scopeLabel ? <p className="font-semibold">{request.scopeLabel}</p> : null}
      <p className="text-sm">{request.filter.range === "all_time" ? "All time" : request.filter.range === "today" ? "Today" : `${request.filter.from} to ${request.filter.to}`}. {request.selected === null ? "All tasks matching the employee, scope, search and view filters, across every page." : "Only your selected tasks."}</p>
      {error ? <Notice tone="danger">{error}</Notice> : null}
      {result ? <Notice tone={result.failed.length ? "danger" : "task"}>
        {result.succeeded.length} of {chosen?.length ?? 0} work selections processed.
        {result.failed.length ? ` ${result.failed.length} remain for retry. ${result.failed[0]?.message ?? ""}` : ""}
        {result.failed.length && !onOpenCompanyReset && !unfinishedOnly && request.filter.kind !== "fms" ? " Tasks remain selected. Use Delete all matching to include remaining schedules." : ""}
        {series && chosen?.some((row) => row.task_template_id) ? " Completed history and evidence were preserved." : ""}
      </Notice> : targets ? <>
        <p className="font-semibold">{[tasks ? `${tasks} task(s)` : "", schedules ? `${schedules} schedule(s)` : "", steps.length ? fmsScope === "run" ? `${fmsRuns} FMS run(s)` : `${looked ? allowed.size : steps.length} FMS stage(s)` : "", startForms ? `${startForms} FMS start form(s)` : ""].filter(Boolean).join(", ") || "Nothing"} selected for deletion.</p>
        {steps.length ? <fieldset className="grid gap-2"><legend className="mb-1.5 text-sm font-semibold">For the FMS work, delete</legend>
          {([["stage", `Only the ${plural(steps.length, "chosen stage")}`], ["run", `The entire ${new Set(steps.map((row) => row.fms_instance_id)).size === 1 ? "run" : "runs"} they belong to`]] as const).map(([id, label]) => <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border border-task-border px-3 text-sm font-medium hover:bg-task-muted" key={id}><input checked={fmsScope === id} className="size-5 accent-gold" disabled={busy} name="bulk-fms-scope" onChange={() => { setFmsScope(id); setError(null); }} type="radio" value={id} />{label}</label>)}
          {fmsScope && !looked && !error ? <p className="text-sm text-task-text-muted" role="status">Checking the FMS work…</p> : null}
          {looked ? <div className="space-y-1.5 text-sm" data-fms-impact="">
            <p>{plural(allowed.size, fmsScope === "run" ? "run" : "stage")} deleted: {plural(total((row) => row.counts.stages), "stage")}, {total((row) => row.counts.completed)} finished, {plural(total((row) => row.counts.assignments), "assignment")}.{total((row) => row.counts.forms_kept + row.counts.files_kept) ? " Submitted forms and files stay." : ""}</p>
            {total((row) => Number(row.holds_run)) ? <p>{plural(new Set([...allowed.values()].filter((row) => row.holds_run).map((row) => row.instance_id)).size, "run")} will wait on hold.</p> : null}
            {total((row) => row.linked_runs.length) ? <p>{plural(total((row) => row.linked_runs.length), "linked run")} not deleted.</p> : null}
            {refused.length ? <div className="text-task-overdue"><p className="font-semibold">{plural(refused.length, fmsScope === "run" ? "run" : "stage")} will not be deleted:</p><ul className="mt-1 list-disc space-y-1 pl-5">{refused.slice(0, 5).map((row) => <li key={row.target_id}>{row.reference_number}{row.stage_name ? ` · ${row.stage_name}` : ""}: {row.blocked ? FMS_DELETION_BLOCK_TEXT[row.blocked] ?? "It cannot be deleted safely." : null}</li>)}</ul>{refused.length > 5 ? <p className="mt-1">and {refused.length - 5} more.</p> : null}</div> : null}
          </div> : null}
        </fieldset> : null}
        {needsTyping ? <Field label="Type DELETE to confirm"><input autoCapitalize="characters" autoComplete="off" className="task-field" disabled={busy} onChange={(event) => setTyped(event.target.value)} spellCheck={false} value={typed} /></Field> : null}
        {!unfinishedOnly && targets.some((row) => row.task_template_id) ? <label className="flex min-h-11 items-center gap-2"><input type="checkbox" disabled={busy} checked={series} onChange={(event) => setSeries(event.target.checked)} />Delete entire recurring series</label> : null}
        {tasks + schedules > 0 ? <Notice>{series ? "For recurring tasks, this also removes unfinished occurrences outside the date/status view and stops future generation. Delete all includes matching inactive and not-yet-generated schedules; schedule scope follows employee, branch, department, search and work type. Completed history and evidence are preserved." : "Regular tasks are deleted as selected occurrences. Recurring schedules continue creating future tasks."}</Notice> : null}
        <Field label={needsReason ? "Reason (required)" : "Reason (optional)"}><textarea disabled={busy} maxLength={1000} className="task-field" value={reason} onChange={(event) => setReason(event.target.value)} /></Field>
      </> : !error ? <p role="status">Preparing all matching tasks…</p> : null}
      {busy ? <p role="status">Processing {progress} of {chosen?.length ?? 0} selections…</p> : null}
      <div className="flex flex-wrap gap-2">
        <Button disabled={busy} variant="secondary" onClick={onClose}>{result ? "Close" : "Cancel"}</Button>
        {!result ? <Button disabled={busy || !ready} variant="danger" onClick={() => void remove()}>Confirm deletion</Button> : null}
        {onOpenCompanyReset && !unfinishedOnly && (!result || result.failed.length > 0) ? (
          <Button disabled={busy} variant="secondary" onClick={onOpenCompanyReset}>Preview company-wide deletion</Button>
        ) : null}
      </div>
    </div>
  </Modal>;
}
