import { useEffect, useRef, useState } from "react";
import { ChevronDown, HelpCircle, MoreHorizontal, X } from "lucide-react";

const GUIDE_KEY = "jewelos.taskControl.guideHidden";

function readHidden(): boolean {
  try { return window.localStorage.getItem(GUIDE_KEY) === "1"; } catch { return false; }
}
function storeHidden(hidden: boolean) {
  try { if (hidden) window.localStorage.setItem(GUIDE_KEY, "1"); else window.localStorage.removeItem(GUIDE_KEY); } catch { /* optional convenience */ }
}

const STEPS: ReadonlyArray<readonly [string, string]> = [
  ["Overview", "Start here: who is behind today and what is overdue."],
  ["People", "One row per person. Tap a name to see all of their work."],
  ["Tasks", "Every task in the dates above. Search, reassign or delete here."],
  ["Review", "Check recurring work and follow up on rejected work."],
  ["Templates", "Rules that create recurring tasks automatically."],
];

/**
 * A plain-language guide to Task Control for people who do not use it daily.
 * Hiding it is remembered on this device only (a convenience, never state).
 */
export function TaskControlGuide() {
  const [hidden, setHidden] = useState(readHidden);
  if (hidden) {
    return (
      <button className="inline-flex min-h-9 items-center gap-1.5 rounded-full px-3 text-xs font-semibold text-gold-secondary hover:bg-gold/10" onClick={() => { storeHidden(false); setHidden(false); }} type="button">
        <HelpCircle aria-hidden className="size-4" />How to use Task Control
      </button>
    );
  }
  return (
    <section aria-labelledby="task-control-guide-heading" className="rounded-2xl border border-gold/25 bg-gold/5 p-3 sm:p-4">
      <div className="flex items-start justify-between gap-3">
        <h2 className="flex items-center gap-2 text-sm font-semibold" id="task-control-guide-heading"><HelpCircle aria-hidden className="size-4 text-gold-secondary" />How to use Task Control</h2>
        <button aria-label="Hide the guide" className="flex size-8 shrink-0 items-center justify-center rounded-full text-task-text-muted hover:bg-task-muted" onClick={() => { storeHidden(true); setHidden(true); }} type="button"><X aria-hidden className="size-4" /></button>
      </div>
      <ol className="mt-2 grid gap-2 sm:grid-cols-2 xl:grid-cols-5">
        {STEPS.map(([label, text], index) => (
          <li className="flex gap-2 rounded-xl bg-task-bg/80 px-3 py-2 text-xs" key={label}>
            <span aria-hidden className="flex size-5 shrink-0 items-center justify-center rounded-full bg-gold-sheen text-[0.6875rem] font-semibold text-on-gold">{index + 1}</span>
            <span><span className="font-semibold text-task-text">{label}: </span><span className="text-task-text-muted">{text}</span></span>
          </li>
        ))}
      </ol>
      <p className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-task-text-muted">
        <span className="inline-flex items-center gap-1.5"><span aria-hidden className="size-2 rounded-full bg-task-overdue" />Red: overdue or delayed</span>
        <span className="inline-flex items-center gap-1.5"><span aria-hidden className="size-2 rounded-full bg-task-warning" />Amber: due soon or high priority</span>
        <span className="inline-flex items-center gap-1.5"><span aria-hidden className="size-2 rounded-full bg-success" />Green: done on time</span>
        <span>Change the dates and store in the filters below; every tab and number follows them.</span>
      </p>
    </section>
  );
}

/**
 * Rarely used, irreversible admin actions, kept behind one "Admin actions" menu
 * so they cannot be pressed by accident next to everyday buttons.
 */
export function TaskControlAdminMenu({ onDeleteAll, onResetStatistics }: Readonly<{ onDeleteAll: () => void; onResetStatistics: () => void }>) {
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
    <div className="relative" ref={ref}>
      <button aria-expanded={open} aria-haspopup="menu" className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-task-border bg-task-bg px-3 text-sm font-medium text-task-text hover:bg-task-muted" onClick={() => setOpen((value) => !value)} type="button">
        <MoreHorizontal aria-hidden className="size-4" />Admin actions<ChevronDown aria-hidden className="size-3.5" />
      </button>
      {open ? (
        <div className="absolute right-0 z-30 mt-1 w-64 rounded-xl border border-task-border bg-task-bg p-1 shadow-lift" role="menu">
          <button className="flex w-full flex-col items-start rounded-lg px-3 py-2 text-left text-sm hover:bg-task-muted" onClick={() => choose(onResetStatistics)} role="menuitem" type="button">
            <span className="font-medium">Reset task statistics</span>
            <span className="text-xs text-task-text-muted">Count FMS completions from now on. Asks to confirm.</span>
          </button>
          <button className="flex w-full flex-col items-start rounded-lg px-3 py-2 text-left text-sm text-task-overdue hover:bg-task-overdue/10" onClick={() => choose(onDeleteAll)} role="menuitem" type="button">
            <span className="font-semibold">Delete all tasks</span>
            <span className="text-xs text-task-text-muted">Removes every task for the company. Asks to confirm.</span>
          </button>
        </div>
      ) : null}
    </div>
  );
}
