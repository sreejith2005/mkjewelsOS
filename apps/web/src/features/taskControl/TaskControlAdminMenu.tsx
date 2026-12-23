import { useEffect, useRef, useState } from "react";
import { ChevronDown, MoreHorizontal } from "@/components/icons";

/**
 * Rarely used, irreversible admin actions, kept behind one "Admin actions" menu
 * so they cannot be pressed by accident next to everyday buttons.
 */
export function TaskControlAdminMenu({ onDeleteAll, onDeleteImported, onResetStatistics }: Readonly<{ onDeleteAll: () => void; onDeleteImported: () => void; onResetStatistics: () => void }>) {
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
          <button className="flex w-full flex-col items-start rounded-lg px-3 py-2 text-left text-sm hover:bg-task-muted" onClick={() => choose(onDeleteImported)} role="menuitem" type="button">
            <span className="font-medium">Delete imported tasks</span>
            <span className="text-xs text-task-text-muted">Preview by due date or recurring import batch.</span>
          </button>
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
