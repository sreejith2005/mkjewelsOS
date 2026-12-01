import { useState, type FormEvent } from "react";
import { supabase } from "@jewelos/api-client";
import { resetTaskStatistics } from "@jewelos/data/taskControl/companyTaskReset";
import { Button, Field, Modal, Notice } from "@/components/ui";

const CONFIRMATION = "RESET TASK STATISTICS";
const cutoffFormat = new Intl.DateTimeFormat("en-IN", {
  dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata",
});

export function TaskStatisticsResetDialog({ onClose, onReset }: Readonly<{
  onClose: () => void;
  onReset: () => Promise<void>;
}>) {
  const [confirmation, setConfirmation] = useState("");
  const [reason, setReason] = useState("");
  const [cutoff, setCutoff] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const canReset = !busy && !cutoff && confirmation === CONFIRMATION && Boolean(reason.trim());

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canReset) return;
    setBusy(true);
    setError(null);
    try {
      setCutoff(await resetTaskStatistics(supabase, confirmation, reason.trim()));
      await onReset();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not refresh task statistics.");
    } finally {
      setBusy(false);
    }
  }

  return <Modal title="Reset task statistics" mobileFullscreen onClose={() => { if (!busy) onClose(); }}>
    <form className="space-y-4" onSubmit={(event) => void submit(event)}>
      {error ? <Notice tone="danger">{error}</Notice> : null}
      {cutoff ? <Notice tone="task">Task statistics reset at {cutoffFormat.format(new Date(cutoff))} IST.</Notice> : <>
        <p className="text-sm">Start counting FMS task completions from now across your company. Older completions are hidden from Tasks, Dashboard and related Reports. Open steps and workflow history stay available.</p>
        <Field label="Reason (required)">
          <textarea className="task-field" maxLength={1000} disabled={busy} value={reason} onChange={(event) => setReason(event.target.value)} />
        </Field>
        <Field label="Type RESET TASK STATISTICS">
          <input className="task-field" autoComplete="off" spellCheck={false} maxLength={32} disabled={busy}
            value={confirmation} onChange={(event) => setConfirmation(event.target.value)} />
        </Field>
      </>}
      {busy ? <p role="status">{cutoff ? "Refreshing Task Control…" : "Resetting task statistics…"}</p> : null}
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="secondary" disabled={busy} onClick={onClose}>{cutoff ? "Close" : "Cancel"}</Button>
        {!cutoff ? <Button type="submit" variant="danger" disabled={!canReset}>Reset statistics</Button> : null}
      </div>
    </form>
  </Modal>;
}
