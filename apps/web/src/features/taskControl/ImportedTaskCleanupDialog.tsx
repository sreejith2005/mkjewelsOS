import { useState, type FormEvent } from "react";
import { supabase } from "@jewelos/api-client";
import {
  deleteImportedTasks, findImportedTaskBatches, IMPORTED_TASK_CONFIRMATION, previewImportedTaskCleanup,
  type CleanupPreview, type ImportedTaskBatch, type ImportedTaskCleanupScope,
} from "@jewelos/data/taskControl/importedTaskCleanup";
import { Button, Field, Modal, Notice } from "@/components/ui";
import type { ReportingOptions } from "@/features/analytics/api";
import type { TaskUser } from "@/features/tasks/api";
import { tenantToday } from "./filters";

const importTime = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" });
const batchLabel = (batch: ImportedTaskBatch) =>
  `${batch.file ?? "Task import"} · ${importTime.format(new Date(batch.imported_at))} IST · ${batch.id.slice(0, 8)}`;

type ReviewedSelection = { scope: ImportedTaskCleanupScope; preview: CleanupPreview };

export function ImportedTaskCleanupDialog({ options, users, onClose, onDeleted }: Readonly<{
  options: ReportingOptions;
  users: readonly TaskUser[];
  onClose: () => void;
  onDeleted: () => Promise<void>;
}>) {
  const [action, setAction] = useState<ImportedTaskCleanupScope["action"]>("batch");
  const [dates, setDates] = useState(() => { const today = tenantToday(); return { from: today, to: today }; });
  const [kind, setKind] = useState("all");
  const [status, setStatus] = useState("all");
  const [branch, setBranch] = useState("");
  const [department, setDepartment] = useState("");
  const [user, setUser] = useState("");
  const [batches, setBatches] = useState<ImportedTaskBatch[] | null>(null);
  const [batchId, setBatchId] = useState("");
  const [review, setReview] = useState<ReviewedSelection | null>(null);
  const [reason, setReason] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<Awaited<ReturnType<typeof deleteImportedTasks>> | null>(null);

  const clearReview = () => { setReview(null); setConfirmation(""); setError(""); };
  const changeDates = (next: typeof dates) => {
    clearReview();
    setDates(next);
    setBatches(null);
    setBatchId("");
  };
  const elapsedDays = (Date.parse(dates.to) - Date.parse(dates.from)) / 86_400_000;
  const validDates = elapsedDays >= 0 && elapsedDays <= 365;
  const departments = options.departments.filter((item) => !branch || !item.branch_id || item.branch_id === branch);
  const employees = users.filter((item) => (!branch || item.branch_id === branch) && (!department || item.department_id === department));
  const preview = review?.preview;
  const hasWork = preview && preview.tasks + preview.schedules > 0;

  const findBatches = async () => {
    clearReview();
    setBatchId("");
    setBatches(null);
    setBusy(true);
    try { setBatches(await findImportedTaskBatches(supabase, dates)); }
    catch (caught) { setError(caught instanceof Error ? caught.message : "Could not find task imports."); }
    finally { setBusy(false); }
  };

  const previewDeletion = async () => {
    clearReview();
    setBusy(true);
    const scope: ImportedTaskCleanupScope = action === "batch" ? { action, filter: { batch_id: batchId } } : {
      action,
      filter: { ...dates, kind, status, ...(branch ? { branch_id: branch } : {}),
        ...(department ? { department_id: department } : {}), ...(user ? { user_id: user } : {}) },
    };
    try { setReview({ scope, preview: await previewImportedTaskCleanup(supabase, scope) }); }
    catch (caught) { setError(caught instanceof Error ? caught.message : "Could not preview the deletion."); }
    finally { setBusy(false); }
  };

  const confirmDeletion = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!review || !hasWork || !reason.trim() || confirmation !== IMPORTED_TASK_CONFIRMATION || busy || result) return;
    setBusy(true);
    setError("");
    try {
      setResult(await deleteImportedTasks(supabase, review.scope, review.preview.snapshot, confirmation, reason.trim()));
    } catch (caught) {
      clearReview();
      setError(caught instanceof Error ? caught.message : "Could not confirm the deletion. Preview again to see what remains.");
      return;
    } finally {
      setBusy(false);
    }
    try { await onDeleted(); }
    catch { setError("Deletion succeeded. Refresh Task Control to see the updated counts."); }
  };

  return (
    <Modal title="Delete imported tasks" mobileFullscreen onClose={() => { if (!busy) onClose(); }}>
      <form className="space-y-4" onSubmit={(event) => void confirmDeletion(event)}>
        {result ? (
          <Notice tone="task">Removed {result.tasks.toLocaleString()} tasks, including {result.completed.toLocaleString()} completed tasks, and removed {result.schedules.toLocaleString()} schedules or anytime duties.</Notice>
        ) : <>
          <Notice>Manually created tasks and duties and FMS work are protected.</Notice>
          <Field label="Delete by">
            <select className="task-field" disabled={busy} value={action} onChange={(event) => {
              clearReview();
              setAction(event.target.value === "dates" ? "dates" : "batch");
            }}>
              <option value="batch">Import batch</option>
              <option value="dates">Task due date</option>
            </select>
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={action === "batch" ? "Imported from (IST)" : "Due from (IST)"}>
              <input className="task-field min-w-0" type="date" disabled={busy} value={dates.from}
                onChange={(event) => changeDates({ ...dates, from: event.target.value })} />
            </Field>
            <Field label={action === "batch" ? "Imported through (IST)" : "Due through (IST)"}>
              <input className="task-field min-w-0" type="date" disabled={busy} value={dates.to}
                onChange={(event) => changeDates({ ...dates, to: event.target.value })} />
            </Field>
          </div>
          {!validDates ? <Notice tone="danger">Choose an inclusive date range of up to 366 days.</Notice> : null}
          {action === "batch" ? <>
            <Button type="button" variant="secondary" disabled={busy || !validDates} onClick={() => void findBatches()}>Find imports</Button>
            {batches?.length ? <Field label="Import batch">
              <select className="task-field" disabled={busy} value={batchId} onChange={(event) => { clearReview(); setBatchId(event.target.value); }}>
                <option value="">Choose an import batch</option>
                {batches.map((batch) => <option key={batch.id} value={batch.id}>{batchLabel(batch)}</option>)}
              </select>
            </Field> : batches ? <p role="status">No imports with schedules or anytime duties in these dates.</p> : null}
          </> : <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Work type">
              <select className="task-field" disabled={busy} value={kind} onChange={(event) => { clearReview(); setKind(event.target.value); }}>
                <option value="all">All dated imported tasks</option>
                <option value="one_time">One-time tasks</option>
                <option value="recurring">Recurring occurrences</option>
              </select>
            </Field>
            <Field label="Completion status">
              <select className="task-field" disabled={busy} value={status} onChange={(event) => { clearReview(); setStatus(event.target.value); }}>
                <option value="all">All statuses</option>
                <option value="completed">Completed</option>
                <option value="unfinished">Unfinished</option>
              </select>
            </Field>
            <Field label="Store">
              <select className="task-field" disabled={busy} value={branch} onChange={(event) => {
                clearReview(); setBranch(event.target.value); setDepartment(""); setUser("");
              }}>
                <option value="">All stores</option>
                {options.branches.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select>
            </Field>
            <Field label="Department">
              <select className="task-field" disabled={busy} value={department} onChange={(event) => {
                clearReview(); setDepartment(event.target.value); setUser("");
              }}>
                <option value="">All departments</option>
                {departments.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select>
            </Field>
            <Field label="Assignee">
              <select className="task-field" disabled={busy} value={user} onChange={(event) => { clearReview(); setUser(event.target.value); }}>
                <option value="">All assignees</option>
                {employees.map((item) => <option key={item.id} value={item.id}>{item.employee_name}</option>)}
              </select>
            </Field>
          </div>}
          <Button type="button" variant="secondary" disabled={busy || !validDates || (action === "batch" && !batchId)}
            onClick={() => void previewDeletion()}>Preview deletion</Button>
          {preview ? hasWork ? <>
            <Notice tone="danger">
              {preview.tasks.toLocaleString()} tasks match, including {preview.completed.toLocaleString()} completed.
              {action === "batch" ? ` ${preview.schedules.toLocaleString()} schedules and anytime duties will be removed. This covers all dates for the selected batch.`
                : " The matching occurrences will be removed. Recurring schedules and anytime duties stay available."}
              {" Deleted work is removed from live task performance and penalty calculations."}
            </Notice>
            <Field label="Reason (required)">
              <textarea className="task-field" disabled={busy} maxLength={1000} value={reason} onChange={(event) => setReason(event.target.value)} />
            </Field>
            <Field label={`Type ${IMPORTED_TASK_CONFIRMATION}`}>
              <input className="task-field" autoComplete="off" spellCheck={false} disabled={busy} maxLength={32}
                value={confirmation} onChange={(event) => setConfirmation(event.target.value)} />
            </Field>
          </> : <p role="status">No imported tasks or schedules match these filters.</p> : null}
        </>}
        {error ? <Notice tone="danger">{error}</Notice> : null}
        {busy ? <p role="status">Working…</p> : null}
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="secondary" disabled={busy} onClick={onClose}>{result ? "Close" : "Cancel"}</Button>
          {hasWork && !result ? <Button type="submit" variant="danger"
            disabled={busy || !reason.trim() || confirmation !== IMPORTED_TASK_CONFIRMATION}>Confirm deletion</Button> : null}
        </div>
      </form>
    </Modal>
  );
}
