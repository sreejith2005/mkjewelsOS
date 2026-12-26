import { useEffect, useState, type FormEvent } from "react";
import { supabase } from "@jewelos/api-client";
import {
  COMPANY_TASK_RESET_CONFIRMATION, previewCompanyTaskReset, resetCompanyTasks,
  type CompanyTaskResetCounts, type CompanyTaskResetPreview,
} from "@jewelos/data/taskControl/companyTaskReset";
import { Button, Field, Modal, Notice } from "@/components/ui";

const formatCounts = ({ tasks, schedules }: CompanyTaskResetCounts) =>
  `${tasks.toLocaleString()} ${tasks === 1 ? "task" : "tasks"} and ${schedules.toLocaleString()} recurring ${schedules === 1 ? "schedule" : "schedules"}`;

export function CompanyTaskResetDialog({ onClose, onDeleted }: Readonly<{
  onClose: () => void;
  onDeleted: () => Promise<void>;
}>) {
  const [preview, setPreview] = useState<CompanyTaskResetPreview | null>(null);
  const [result, setResult] = useState<CompanyTaskResetCounts | null>(null);
  const [reason, setReason] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void previewCompanyTaskReset(supabase)
      .then((value) => { if (!cancelled) setPreview(value); })
      .catch((caught: unknown) => {
        if (!cancelled) setError(caught instanceof Error ? caught.message : "Could not preview company tasks.");
      });
    return () => { cancelled = true; };
  }, []);

  const hasWork = preview !== null && preview.tasks + preview.schedules + preview.imports > 0;
  const canDelete = hasWork && !busy && !result && !error && reason.trim().length > 0
    && confirmation === COMPANY_TASK_RESET_CONFIRMATION;
  const remove = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canDelete || !preview) return;
    setBusy(true);
    try {
      setResult(await resetCompanyTasks(supabase, preview.snapshot, confirmation, reason.trim()));
      await onDeleted();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not complete the task reset. Reopen the dialog to check what remains.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title="Delete all tasks" mobileFullscreen onClose={() => { if (!busy) onClose(); }}>
      <form className="space-y-4" onSubmit={(event) => void remove(event)}>
        {error ? <Notice tone="danger">{error}</Notice> : null}
        {result ? (
          <Notice tone="task">
            Deleted {formatCounts(result)}.
            {result.imports > 0 ? ` Cancelled ${result.imports.toLocaleString()} unfinished task imports.` : ""}
          </Notice>
        ) : preview ? (
          hasWork ? <>
            <p className="font-semibold">{formatCounts(preview)} across all stores and franchises in your company.</p>
            <Notice tone="danger">
              This removes created and imported tasks and checklists, including completed work, and stops recurring schedules.
              {preview.imports > 0 ? ` It cancels ${preview.imports.toLocaleString()} unfinished task imports.` : ""}
              {" Task Control filters do not apply. For unfinished work only, use Not completed and Delete all matching. FMS work and form submissions are kept. This action cannot be undone in the app."}
            </Notice>
            <Field label="Reason (required)">
              <textarea className="task-field" disabled={busy} maxLength={1000} value={reason} onChange={(event) => setReason(event.target.value)} />
            </Field>
            <Field label="Type DELETE ALL TASKS">
              <input className="task-field" autoComplete="off" spellCheck={false} disabled={busy} maxLength={32}
                value={confirmation} onChange={(event) => setConfirmation(event.target.value)} />
            </Field>
          </> : <p>There are no tasks, schedules or unfinished imports to delete.</p>
        ) : !error ? <p role="status">Checking company tasks…</p> : null}
        {busy ? <p role="status">{result ? "Refreshing Task Control…" : "Deleting company tasks…"}</p> : null}
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="secondary" disabled={busy} onClick={onClose}>{result || !hasWork ? "Close" : "Cancel"}</Button>
          {hasWork && !result ? <Button type="submit" variant="danger" disabled={!canDelete}>Confirm deletion</Button> : null}
        </div>
      </form>
    </Modal>
  );
}
