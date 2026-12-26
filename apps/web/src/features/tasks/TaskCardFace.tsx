import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { presentFmsWorkContext, singleChecklistItem, type SingleItemCompletion, type TaskCompletionGate, type TaskMutationCapability } from "@jewelos/core";
import { Check, Loader2 } from "@/components/icons";
import { cn } from "@/lib/utils";
import type { TaskBundle } from "./api";

/**
 * What every task card shows without being opened: the task's own words, and a checkbox when the
 * checklist is one item long. The list card, the phone card and the board card all draw these, so
 * no surface can offer something the others do not. Nothing here opens the task, and nothing here
 * may sit inside a button.
 */

/** The words a card shows under its title: the task's description, or the FMS step's own instructions. */
export function taskCardText(task: TaskBundle): string | null {
  if (task.task_type !== "fms") return task.description?.trim() || null;
  const work = task.fmsWorkContext ? presentFmsWorkContext(task.fmsWorkContext) : null;
  return (work?.shortDescription || work?.instructions || "").trim() || null;
}

/** Long enough that three lines on a phone will not hold it; used until the browser has measured it. */
const looksLong = (text: string) => text.length > 160 || text.split("\n").length > 3;

export function TaskDescription({ className, muted = false, text, title }: Readonly<{ className?: string; muted?: boolean; text: string; title: string }>) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [clipped, setClipped] = useState(() => looksLong(text));
  const ref = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element || open) return;
    const measure = () => { if (element.clientHeight > 0) setClipped(element.scrollHeight > element.clientHeight + 1); };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [open, text]);
  return <div className={className}>
    <p className={cn("whitespace-pre-line break-words text-sm leading-relaxed", muted ? "text-task-text-muted" : "text-task-text", !open && "line-clamp-3")} data-task-description="" id={id} ref={ref}>{text}</p>
    {clipped ? <button aria-controls={id} aria-expanded={open} aria-label={`${open ? "Show less" : "Show more"}: ${title}`} className="-ml-2 inline-flex min-h-11 items-center rounded-lg px-2 text-sm font-semibold text-gold-secondary hover:underline sm:min-h-8" onClick={() => setOpen((value) => !value)} type="button">{open ? "Show less" : "Show more"}</button> : null}
  </div>;
}

const GATE_TEXT: Readonly<Record<TaskCompletionGate, string>> = { upload: "Upload the file to finish", form: "Fill the form to finish" };
export const gateText = (gates: readonly TaskCompletionGate[]): string | null =>
  gates.length === 2 ? "Upload the file and fill the form to finish" : gates[0] ? GATE_TEXT[gates[0]] : null;

export type SingleItemState = Readonly<{
  item: TaskBundle["checklists"][number];
  tappable: boolean;
  ticked: boolean;
  saving: boolean;
  error: string | null;
  /** Said once the server has answered, for screen readers. */
  announcement: string;
  tick: () => void;
}>;

/**
 * The single checklist item and its one-tap completion. The tick shows at once with "Saving…" (owner 2026-12-26) and goes
 * back if the server refuses; the task itself is never called done before its answer. A second tap while saving does nothing.
 */
export function useSingleItem({ capability, onComplete, onUntick, task, viewerId }: Readonly<{
  capability: TaskMutationCapability;
  onComplete: (checklistId: string) => Promise<SingleItemCompletion | void>;
  onUntick: (checklistId: string) => Promise<unknown>;
  task: TaskBundle;
  viewerId: string | undefined;
}>): SingleItemState | null {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");
  // The server's answer stands until the reloaded task says the same.
  const [confirmed, setConfirmed] = useState<boolean | null>(null);
  const inFlight = useRef(false);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const single = singleChecklistItem({ task, checklists: task.checklists, assigneeIds: task.assignees.map((assignee) => assignee.id), capability, viewerId });
  const serverTicked = Boolean(single?.item.is_completed);
  useEffect(() => { setConfirmed(null); }, [serverTicked, single?.item.id]);
  if (!single) return null;
  const ticked = confirmed ?? serverTicked;
  const tick = () => {
    if (inFlight.current || !single.tappable) return;
    inFlight.current = true;
    setSaving(true);
    setError(null);
    setAnnouncement("");
    const work: Promise<SingleItemCompletion | void> = ticked ? onUntick(single.item.id).then(() => undefined) : onComplete(single.item.id);
    void work.then((answer) => {
      if (!mounted.current) return;
      setConfirmed(!ticked);
      setAnnouncement(ticked ? "Not done" : answer?.outcome === "checked" ? `Ticked. ${gateText(answer.gates) ?? ""}` : answer?.review ? "Done. Sent for review." : "Task completed");
    }).catch((caught: unknown) => {
      if (mounted.current) setError(caught instanceof Error && caught.message ? caught.message : "That was not saved. Try again.");
    }).finally(() => {
      inFlight.current = false;
      if (mounted.current) setSaving(false);
    });
  };
  return { item: single.item, tappable: single.tappable, ticked: saving ? !ticked : ticked, saving, error, announcement, tick };
}

/** The item as a checkbox on the card. Ticking it finishes the task when nothing else is owed. */
export function SingleChecklistItem({ className, gates, state, title }: Readonly<{ className?: string; gates: readonly TaskCompletionGate[]; state: SingleItemState; title: string }>) {
  const { announcement, error, item, saving, tappable, ticked } = state;
  const owed = gateText(gates);
  const hint = saving ? "Saving…" : !tappable ? null : owed ?? (ticked ? null : "Tick to complete");
  const box = <span aria-hidden className={cn("mt-px flex size-6 shrink-0 items-center justify-center rounded-md border-2", ticked ? "border-task-accent bg-gold text-on-gold" : "border-task-text-muted bg-task-bg text-task-text-muted")}>
    {ticked ? <Check className="size-4" strokeWidth={3} /> : saving ? <Loader2 className="size-4 animate-spin" /> : null}
  </span>;
  const words = <span className="min-w-0 flex-1"><span className={cn("block break-words text-sm font-medium leading-snug text-task-text", ticked && "text-task-text-muted")}>{item.item_text}</span>{hint ? <span className="mt-0.5 block text-xs text-task-text-muted">{hint}</span> : null}</span>;
  return <div className={className} data-single-item="">
    {tappable
      ? <button aria-busy={saving} aria-checked={ticked} aria-label={`${item.item_text}. ${ticked ? "Ticked" : owed ? `Tick this step. ${owed}` : `Tick to complete ${title}`}`} className="flex min-h-11 w-full items-start gap-3 rounded-xl border border-task-border bg-task-bg px-3 py-2.5 text-left hover:border-task-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-task-accent" onClick={state.tick} role="checkbox" type="button">{box}{words}</button>
      : <div className="flex min-h-11 items-start gap-3 rounded-xl border border-task-border bg-task-muted px-3 py-2.5">{box}{words}<span className="sr-only">{ticked ? "Done" : "Not done"}</span></div>}
    {error ? <p className="mt-1.5 text-sm text-task-overdue" role="alert">{error}</p> : null}
    <span aria-live="polite" className="sr-only" role="status">{announcement}</span>
  </div>;
}
