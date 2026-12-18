import { useState, type ReactNode } from "react";
import { ChevronDown, SlidersHorizontal } from "lucide-react";
import { cn } from "@/lib/utils";
import { useInterface } from "@/theme/InterfaceContext";

const storageKey = (id: string) => `jewelos.filters.${id}.open`;
function readOpen(id: string, fallback: boolean): boolean {
  try { const value = window.localStorage.getItem(storageKey(id)); return value === null ? fallback : value === "1"; } catch { return fallback; }
}
function storeOpen(id: string, open: boolean) {
  try { window.localStorage.setItem(storageKey(id), open ? "1" : "0"); } catch { /* optional convenience */ }
}

/**
 * One "Filters" button that opens and closes a page's filter panel. While it
 * is closed, `summary` says what the page is showing (for example the period),
 * so nothing is hidden silently. Open or closed is remembered per page on this
 * device only; the filters themselves keep working the same either way.
 */
export function CollapsibleFilters({ children, defaultOpen = false, id, summary }: Readonly<{
  children: ReactNode;
  defaultOpen?: boolean;
  /** Names the page, e.g. "task-control"; used for the remembered state and the panel id. */
  id: string;
  summary?: ReactNode;
}>) {
  const focus = useInterface().applied === "focus";
  const [open, setOpen] = useState(() => readOpen(id, defaultOpen));
  // Focus shows what is applied as chips ("Filtered by"), as enterprise list views do.
  const chips = focus && typeof summary === "string" ? summary.split(" · ").filter(Boolean) : null;
  const toggle = () => setOpen((value) => { storeOpen(id, !value); return !value; });
  return (
    <div className="space-y-3" data-focus-filters="">
      <div className="flex flex-wrap items-center gap-2" data-focus-filterbar="">
        <button
          aria-controls={`filters-${id}`}
          aria-expanded={open}
          className={cn("inline-flex min-h-10 items-center gap-2 rounded-full border px-4 text-sm font-semibold transition-colors", open ? "border-gold/50 bg-gold/10 text-gold-secondary" : "border-task-border bg-task-bg text-task-text hover:border-gold/40 hover:bg-gold/5")}
          onClick={toggle}
          type="button"
        >
          <SlidersHorizontal aria-hidden className="size-4" />
          {open && !focus ? "Hide filters" : "Filters"}
          <ChevronDown aria-hidden className={cn("size-4 transition-transform", open && "rotate-180")} />
        </button>
        {chips ? <ul aria-label="Applied filters" className="flex min-w-0 flex-wrap gap-1.5">{chips.map((chip, index) => <li className="focus-chip" key={`${index}-${chip}`}>{chip}</li>)}</ul>
          : summary ? <span className="min-w-0 truncate text-sm text-task-text-muted">{summary}</span> : null}
      </div>
      {open ? <div data-focus-filter-panel="" id={`filters-${id}`}>{children}</div> : null}
    </div>
  );
}
