import { useEffect, useState, type ReactNode } from "react";
import { taskAdminInitialEdit, type TaskAdminEdit } from "@jewelos/core";
import { Button, Field, Modal, Notice } from "@/components/ui";
import { adminDeleteTask, adminEditTask, loadTaskAdminEditData, type TaskAdminEditData } from "./api";
import { TaskAdminEditFields } from "./TaskAdminEditFields";

type ManagedTask = Parameters<typeof taskAdminInitialEdit>[0] & Readonly<{ id: string | null; task_template_id: string | null }>;

function InlineDialog({ title, children }: Readonly<{ title: string; children: ReactNode; onClose: () => void }>) {
  return <section className="mt-4"><h2 className="mb-3 font-extrabold tracking-[-0.02em]">{title}</h2>{children}</section>;
}

/** canDelete: the viewer holds tasks.delete (Super Admin by default, migration 0397). The server re-checks. */
export function TaskAdminControls({ task, onChanged, embedded = false, initialMode = null, canDelete = false }: Readonly<{ task: ManagedTask; onChanged: () => Promise<void>; embedded?: boolean; initialMode?: "delete" | null; canDelete?: boolean }>) {
  const Dialog = embedded ? InlineDialog : Modal;
  const [mode, setMode] = useState<"edit" | "delete" | null>(canDelete ? initialMode : null);
  const [edit, setEdit] = useState<TaskAdminEdit>(() => taskAdminInitialEdit(task));
  const [series, setSeries] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reference, setReference] = useState<TaskAdminEditData["reference"] | null>(null);
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    if (mode !== "edit" || !task.id) return;
    let cancelled = false;
    setLoading(true);
    void loadTaskAdminEditData(task.id).then(data => {
      if (!cancelled) { setEdit(data.edit); setReference(data.reference); }
    }).catch((caught: unknown) => {
      if (!cancelled) setError(caught instanceof Error ? caught.message : "Could not load task.");
    }).finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [mode, task.id]);
  const open = (next: "edit" | "delete") => { setEdit(taskAdminInitialEdit(task)); setReference(null); setSeries(false); setReason(""); setError(null); setMode(next); };
  const save = async () => {
    if (!task.id || busy || (mode === "edit" && (loading || !reference))) return;
    setBusy(true); setError(null);
    try {
      if (mode === "edit") await adminEditTask(task.id, edit);
      else await adminDeleteTask(task.id, series, reason);
      setMode(null); await onChanged();
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Task change failed"); }
    finally { setBusy(false); }
  };
  return <>
    <div className="flex flex-wrap gap-2">
      <Button variant="secondary" onClick={() => open("edit")}>Edit task</Button>
      {canDelete ? <Button variant="danger" onClick={() => open("delete")}>Delete task</Button> : null}
    </div>
    {mode ? <Dialog title={mode === "edit" ? "Edit task" : "Delete task"} onClose={() => { if (!busy) setMode(null); }}>
      <form className="grid gap-3" onSubmit={(event) => { event.preventDefault(); void save(); }}>
        {error ? <Notice tone="danger">{error}</Notice> : null}
        {mode === "edit" ? <>
          {loading ? <p role="status">Loading task settings...</p> : null}
          {reference ? <fieldset disabled={busy} className="grid min-w-0 gap-3">
          <Field label="Title"><input required maxLength={300} className="task-field" value={edit.title} onChange={(event) => setEdit({ ...edit, title: event.target.value })} /></Field>
          <Field label="Description"><textarea maxLength={10000} className="task-field" value={edit.description} onChange={(event) => setEdit({ ...edit, description: event.target.value })} /></Field>
          <Field label="Priority"><select className="task-field" value={edit.priority} onChange={(event) => { const priority = event.target.value; if (priority === "low" || priority === "medium" || priority === "high") setEdit({ ...edit, priority }); }}><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option></select></Field>
          <Field label="Start (India time)"><input required type="datetime-local" className="task-field" value={edit.planned} onChange={(event) => setEdit({ ...edit, planned: event.target.value })} /></Field>
          <Field label="Due (India time)"><input required type="datetime-local" className="task-field" value={edit.due} onChange={(event) => setEdit({ ...edit, due: event.target.value })} /></Field>
          <TaskAdminEditFields edit={edit} onChange={setEdit} reference={reference} />
          </fieldset> : null}
          {task.task_template_id ? <div className="rounded-xl border border-task-border bg-task-muted p-3 text-sm text-task-text">
            <p className="font-semibold">This is one day of a repeating task.</p>
            <p className="mt-1 text-task-text-muted">Changes here apply to this day only. To change how often it repeats, the time, the person or the checklist for every future day, edit the repeating task itself.</p>
            {/* Opens the series in Task Control > Templates, straight in its editor; the server still checks tasks.manage_templates. */}
            <a className="mt-2 inline-flex min-h-11 items-center font-semibold text-task-text underline underline-offset-2" href={`/task-templates?tab=templates&edit=${encodeURIComponent(task.task_template_id)}`}>Change how often it repeats</a>
          </div> : null}
        </> : <>
          <p>Delete “{task.title}” from active work?</p>
          {task.task_template_id ? <label className="flex min-h-11 items-center gap-2"><input type="checkbox" checked={series} onChange={(event) => setSeries(event.target.checked)} />Delete entire recurring series</label> : null}
          <Notice>{series ? "Stops future generation and removes all unfinished occurrences. Completed history and evidence are preserved." : "Removes this occurrence. A recurring schedule will continue generating its future tasks."}</Notice>
          <Field label="Reason (optional)"><textarea maxLength={1000} className="task-field" value={reason} onChange={(event) => setReason(event.target.value)} /></Field>
        </>}
        <div className="flex gap-2"><Button type="button" variant="secondary" disabled={busy} onClick={() => setMode(null)}>Cancel</Button><Button type="submit" variant={mode === "delete" ? "danger" : "primary"} disabled={busy || (mode === "edit" && (loading || !reference))}>{mode === "edit" ? "Save changes" : "Confirm deletion"}</Button></div>
      </form>
    </Dialog> : null}
  </>;
}
