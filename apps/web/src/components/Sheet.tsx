import { useEffect, useId, useRef, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * A side sheet: the default way to show one record's detail without leaving
 * the page (design system, 2026-12-09). Right side on a tablet or computer,
 * full screen on a phone, with one scroll area. Esc and the backdrop close it,
 * focus stays inside while open and returns to the trigger afterwards.
 */
export function Sheet({ children, description, onClose, title, width = "lg" }: Readonly<{
  children: ReactNode;
  description?: ReactNode;
  onClose: () => void;
  title: ReactNode;
  width?: "md" | "lg" | "xl";
}>) {
  const titleId = useId();
  const panelRef = useRef<HTMLElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const restore = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const frame = window.requestAnimationFrame(() => panelRef.current?.focus());
    const onKeyDown = (event: KeyboardEvent) => {
      // A dialog opened from inside the sheet handles its own Esc first.
      if (event.key !== "Escape" || event.defaultPrevented) return;
      const open = [...document.querySelectorAll('[role="dialog"][aria-modal="true"]')];
      if (open.at(-1) !== panelRef.current) return;
      event.preventDefault();
      onCloseRef.current();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      window.cancelAnimationFrame(frame);
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previousOverflow;
      restore?.focus();
    };
  }, []);

  const trapFocus = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.key !== "Tab" || !panelRef.current) return;
    const focusable = [...panelRef.current.querySelectorAll<HTMLElement>(
      'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])',
    )];
    const first = focusable[0];
    const last = focusable.at(-1);
    if (!first || !last) return;
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-obsidian/50 backdrop-blur-[2px] duration-200 animate-in fade-in" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section
        aria-labelledby={titleId}
        aria-modal="true"
        // Hook for the Focus presentation's sheet surface (index.css); no effect in Classic.
        data-ui="sheet"
        className={cn(
          "flex h-full w-full flex-col bg-task-bg text-task-text shadow-lift outline-none duration-300 ease-out animate-in slide-in-from-right-8 md:my-3 md:mr-3 md:h-[calc(100%-1.5rem)] md:rounded-3xl md:border md:border-task-border",
          width === "md" ? "md:max-w-md" : width === "xl" ? "md:max-w-3xl" : "md:max-w-xl",
        )}
        onKeyDown={trapFocus}
        ref={panelRef}
        role="dialog"
        tabIndex={-1}
      >
        <header className="flex shrink-0 items-start gap-3 border-b border-task-border px-4 pb-3 pt-[max(0.75rem,env(safe-area-inset-top))] sm:px-5">
          <div className="min-w-0 flex-1 pt-1">
            <h2 className="truncate text-lg font-semibold" id={titleId}>{title}</h2>
            {description ? <div className="mt-0.5 text-sm text-task-text-muted">{description}</div> : null}
          </div>
          <button aria-label="Close" className="flex size-11 shrink-0 items-center justify-center rounded-full text-task-text-muted hover:bg-task-muted hover:text-task-text" onClick={onClose} type="button"><X aria-hidden className="size-5" /></button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-5">{children}</div>
      </section>
    </div>
  );
}
