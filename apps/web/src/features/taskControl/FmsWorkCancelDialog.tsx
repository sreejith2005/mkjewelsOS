import { useState } from "react";
import { cancelTaskControlFmsWork } from "@jewelos/data/taskControl/fmsWork";
import { Button, Field, Modal, Notice } from "@/components/ui";
import type { TaskRow } from "@/features/taskEvidence/types";

/**
 * Two audited contracts that keep history: a step cancels its whole FMS run (completed
 * steps stay, and still count), a start form is taken off that one person's work.
 * Deleting a stage or a run is FmsWorkDeleteDialog.
 */
export function FmsWorkCancelDialog({ row, kind, onClose, onDone }: Readonly<{
  row: TaskRow; kind: "fms_step" | "fms_start"; onClose: () => void; onDone: () => Promise<void>;
}>) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const start = kind === "fms_start";
  const submit = async () => {
    if (busy) return;
    setBusy(true); setError(null);
    try { await cancelTaskControlFmsWork(kind, row.task_id, reason); await onDone(); }
    catch (caught) { setError(caught instanceof Error ? caught.message : "Could not cancel this FMS work."); }
    finally { setBusy(false); }
  };
  return (
    <Modal title={start ? "Delete FMS start form" : "Cancel FMS run"} onClose={() => { if (!busy) onClose(); }}>
      <form className="grid gap-3" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
        {error ? <Notice tone="danger">{error}</Notice> : null}
        <p className="text-sm">
          <span className="font-semibold">{row.task_title}</span>
          {row.work_context ? <span className="block text-xs text-task-text-muted">{row.work_context}</span> : null}
        </p>
        <Notice>
          {start
            ? `Removes this start form from ${row.assignee_names ?? "the assignee"}'s work. Other people's start forms and the workflow itself are not changed.`
            : "Cancels this whole FMS run, so none of its remaining steps stay open for anyone. Completed steps, submitted forms and history are kept."}
        </Notice>
        <Field label="Reason (required)"><textarea required maxLength={1000} className="task-field" value={reason} onChange={(event) => setReason(event.target.value)} /></Field>
        <div className="flex gap-2">
          <Button type="button" variant="secondary" disabled={busy} onClick={onClose}>{start ? "Cancel" : "Go back"}</Button>
          <Button type="submit" variant="danger" disabled={busy || !reason.trim()}>{start ? busy ? "Deleting…" : "Confirm deletion" : busy ? "Cancelling…" : "Cancel the run"}</Button>
        </div>
      </form>
    </Modal>
  );
}
