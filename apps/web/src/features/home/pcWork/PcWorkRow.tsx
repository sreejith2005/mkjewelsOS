import { Bell, CalendarClock, CheckCircle2 } from "@/components/icons";
import { useState } from "react";
import {
  FOLLOW_UP_QUICK_NOTES,
  FOLLOW_UP_SLOT_LABELS,
  FOLLOW_UP_SLOT_NUMBER,
  FOLLOW_UP_SLOTS,
  followUpSlotStates,
  pcDelayLabel,
  pcHomeRowPath,
  pcTime,
  type FollowUpSlotState,
  type PcHomeRow,
} from "@jewelos/core/pcHome";
import { revisePcTask } from "@jewelos/data/tasks/pcHome";
import { recordSupervisionActivity } from "@jewelos/data/users/processCoordinators";
import { cn } from "@/lib/utils";
import { dueLabel } from "../HomeWorkCards";

const SLOT_STATE_LABEL: Readonly<Record<FollowUpSlotState, string>> = { done: "done", now: "due now", missed: "missed", later: "later today", none: "not needed" };
const SLOT_CLASS: Readonly<Record<FollowUpSlotState, string>> = {
  done: "border-success/40 bg-tint-green text-tint-green-ink",
  now: "border-gold bg-tint-gold text-tint-gold-ink",
  missed: "border-task-overdue/40 bg-tint-rose text-tint-rose-ink",
  later: "border-task-border text-task-text-muted",
  none: "border-dashed border-task-border text-task-text-muted/50",
};
const chip = "rounded-full px-2 py-0.5 text-xs font-semibold";

/** "2026-12-24T15:00" for a datetime-local input, in the company timezone. */
function localInput(date: Date, timezone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "00";
  return `${get("year")}-${get("month")}-${get("day")}T${get("hour")}:${get("minute")}`;
}
/** A datetime-local value read as company time (India: +05:30). */
function fromLocalInput(value: string, timezone: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return null;
  const guess = new Date(`${value}:00Z`);
  const shown = localInput(guess, timezone);
  const drift = new Date(`${shown}:00Z`).getTime() - guess.getTime();
  return new Date(guess.getTime() - drift).toISOString();
}

/**
 * One piece of work for a Process Coordinator (migrations 0598, 0599). Supervised open work shows
 * Follow-up 1, 2 and 3 for today, what was done in each and when, and the actions: "Follow up" (a note
 * is required; the time is when it is saved), the reminder bell and, for delegated tasks, "Revise".
 */
export function PcWorkRow({ onNavigate, onSaved, row, timezone, today }: Readonly<{
  onNavigate: (path: string) => void; onSaved: (message: string) => void; row: PcHomeRow; timezone: string; today: string;
}>) {
  const [open, setOpen] = useState<"follow_up" | "revise" | null>(null);
  const [note, setNote] = useState("");
  const [revisedTo, setRevisedTo] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const path = pcHomeRowPath(row);
  const delay = pcDelayLabel(row);
  const done = row.bucket === "done";
  const followable = row.supervised && !done;
  const states = followable ? followUpSlotStates(row, today, timezone) : null;
  const entries = row.follow_ups_today ?? [];
  const canRevise = followable && row.category === "delegation" && Boolean(row.task_id);
  const tone = done ? (row.result === "late" ? "bg-task-warning" : "bg-success") : row.bucket === "overdue" ? "bg-task-overdue" : row.priority === "high" ? "bg-task-warning" : "bg-gold";
  const work = row.task_id ? { taskId: row.task_id } : row.stage_id ? { stageId: row.stage_id } : null;

  const run = async (action: () => Promise<void>, message: string) => {
    setBusy(true); setError(null);
    try { await action(); setOpen(null); setNote(""); setRevisedTo(""); onSaved(message); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Could not save"); }
    finally { setBusy(false); }
  };
  const saveFollowUp = () => { if (work && note.trim()) void run(() => recordSupervisionActivity(work, { action: "follow_up", remark: note.trim() }).then(() => undefined), `Followed up: ${row.title}`); };
  const remind = () => { if (work) void run(() => recordSupervisionActivity(work, { action: "reminder" }).then(() => undefined), `Reminder sent: ${row.title}`); };
  const saveRevise = () => {
    const at = fromLocalInput(revisedTo, timezone);
    if (!row.task_id) return;
    if (!at) { setError("Choose the new date and time"); return; }
    void run(() => revisePcTask(row.task_id ?? "", at, note.trim()), `Due date revised: ${row.title}`);
  };

  return (
    <li className="px-4 py-3">
      <div className="flex items-start gap-3">
        <span aria-hidden className={cn("mt-1.5 size-2 shrink-0 rounded-full", tone)} />
        <div className="min-w-0 flex-1">
          <a className="block break-words text-[15px] font-semibold leading-snug hover:underline" href={path} onClick={(event) => { event.preventDefault(); onNavigate(path); }}>{row.title}</a>
          <p className="mt-0.5 truncate text-[13px] text-task-text-muted">
            {row.mine ? "You" : row.doer_names ?? "Unassigned"} · {done ? `Done ${dueLabel(row.done_at, timezone)}` : row.due ? `Due ${dueLabel(row.due, timezone)}` : "No due date"}
            {row.assigner_name && row.category === "delegation" && !row.mine ? ` · by ${row.assigner_name}` : ""}
          </p>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            {delay ? <span className={cn(chip, "bg-task-overdue/10 text-task-overdue")}>{delay}</span> : null}
            {done ? <span className={cn(chip, row.result === "late" ? "bg-tint-amber text-tint-amber-ink" : "bg-tint-green text-tint-green-ink")}>{row.result === "late" ? "Delayed" : row.result === "on_time" ? "On time" : "Done"}</span> : null}
            {row.priority === "high" && !done ? <span className={cn(chip, "bg-task-warning/10 text-task-warning")}>High priority</span> : null}
            {row.revisions ? <span className={cn(chip, "bg-tint-gold text-tint-gold-ink")}>Revised {row.revisions}×</span> : null}
          </div>
          {states ? (
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <span aria-label="Follow-ups today" className="inline-flex gap-1" role="group">
                {FOLLOW_UP_SLOTS.map((slot) => {
                  const entry = entries.find((e) => e.slot === slot);
                  const label = `${FOLLOW_UP_SLOT_LABELS[slot]}: ${SLOT_STATE_LABEL[states[slot]]}${entry ? ` at ${pcTime(entry.at, timezone)}` : ""}`;
                  return <span aria-label={label} className={cn("inline-flex size-7 items-center justify-center rounded-full border text-xs font-bold", SLOT_CLASS[states[slot]])} key={slot} role="img" title={label}>{FOLLOW_UP_SLOT_NUMBER[slot]}</span>;
                })}
              </span>
              <button aria-expanded={open === "follow_up"} className="inline-flex min-h-8 items-center gap-1 rounded-full border border-gold/40 px-3 text-xs font-semibold text-gold-secondary transition-colors hover:bg-gold/10 disabled:opacity-50" disabled={busy} onClick={() => { setOpen(open === "follow_up" ? null : "follow_up"); setError(null); }} type="button">
                <CheckCircle2 aria-hidden className="size-3.5" />Follow up
              </button>
              {canRevise ? (
                <button aria-expanded={open === "revise"} className="inline-flex min-h-8 items-center gap-1 rounded-full border border-task-border px-3 text-xs font-semibold text-task-text-muted transition-colors hover:border-gold/40 hover:text-gold-secondary disabled:opacity-50" disabled={busy} onClick={() => { setOpen(open === "revise" ? null : "revise"); setError(null); if (!revisedTo) setRevisedTo(localInput(new Date(Date.now() + 86_400_000), timezone)); }} type="button">
                  <CalendarClock aria-hidden className="size-3.5" />Revise
                </button>
              ) : null}
              <button aria-label={`Send reminder: ${row.title}`} className="inline-flex size-8 items-center justify-center rounded-full border border-task-border text-task-text-muted transition-colors hover:border-gold/40 hover:text-gold-secondary disabled:opacity-50" disabled={busy} onClick={remind} title="Send reminder" type="button">
                <Bell aria-hidden className="size-3.5" />
              </button>
            </div>
          ) : null}
          {entries.length ? (
            <ul aria-label="Today's follow-ups" className="mt-2 space-y-0.5 text-xs text-task-text-muted">
              {entries.map((entry) => (
                <li className="break-words" key={`${entry.at}-${entry.action}`}>
                  <span className="font-semibold text-task-text">{FOLLOW_UP_SLOT_NUMBER[entry.slot]} · {pcTime(entry.at, timezone)}</span>
                  {entry.action === "revise" && entry.revised_to ? ` · Revised to ${dueLabel(entry.revised_to, timezone)}` : entry.action === "reminder" ? " · Reminder sent" : ""}
                  {entry.remark ? ` · ${entry.remark}` : ""}
                </li>
              ))}
            </ul>
          ) : null}
          {open === "follow_up" ? (
            <div className="mt-2 space-y-2 rounded-xl border border-task-border bg-task-muted p-3">
              <div aria-label="Quick note" className="flex flex-wrap gap-1.5" role="group">
                {FOLLOW_UP_QUICK_NOTES.map((quick) => <button className="min-h-8 rounded-full border border-task-border bg-task-bg px-3 text-xs font-medium hover:border-gold/40" key={quick} onClick={() => setNote((value) => value.trim() ? `${value.trim()}; ${quick}` : quick)} type="button">{quick}</button>)}
              </div>
              <label className="block text-xs font-semibold text-task-text-muted">What was done
                <textarea className="task-field mt-1 min-h-16 w-full text-sm" maxLength={1000} onChange={(event) => setNote(event.target.value)} value={note} />
              </label>
              <div className="flex gap-2">
                <button className="min-h-9 rounded-full bg-gold-sheen px-4 text-sm font-semibold text-on-gold disabled:opacity-50" disabled={busy || !note.trim()} onClick={saveFollowUp} type="button">{busy ? "Saving…" : "Save follow-up"}</button>
                <button className="min-h-9 rounded-full px-3 text-sm font-semibold text-task-text-muted" onClick={() => setOpen(null)} type="button">Cancel</button>
              </div>
            </div>
          ) : null}
          {open === "revise" ? (
            <div className="mt-2 space-y-2 rounded-xl border border-task-border bg-task-muted p-3">
              <label className="block text-xs font-semibold text-task-text-muted">New due date
                <input className="task-field mt-1 min-h-10 w-full text-sm" onChange={(event) => setRevisedTo(event.target.value)} type="datetime-local" value={revisedTo} />
              </label>
              <label className="block text-xs font-semibold text-task-text-muted">Reason
                <textarea className="task-field mt-1 min-h-16 w-full text-sm" maxLength={1000} onChange={(event) => setNote(event.target.value)} value={note} />
              </label>
              <div className="flex gap-2">
                <button className="min-h-9 rounded-full bg-gold-sheen px-4 text-sm font-semibold text-on-gold disabled:opacity-50" disabled={busy || !note.trim() || !revisedTo} onClick={saveRevise} type="button">{busy ? "Saving…" : "Save revised date"}</button>
                <button className="min-h-9 rounded-full px-3 text-sm font-semibold text-task-text-muted" onClick={() => setOpen(null)} type="button">Cancel</button>
              </div>
            </div>
          ) : null}
          {error ? <p className="mt-2 text-xs font-semibold text-task-overdue" role="alert">{error}</p> : null}
        </div>
      </div>
    </li>
  );
}
