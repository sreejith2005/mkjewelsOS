import { useEffect, useState } from "react";
import { Plus, X } from "@/components/icons";
import { cn } from "@/lib/utils";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { FLOATING_BUTTON_CLASSES, FLOATING_LEVEL_CLASSES } from "@/features/tasks/GlobalVoiceTaskButton";

/**
 * Phones, both presentations: when a page has two or more floating actions
 * (voice task, Ask Kiara, the page's own "+"), they fold behind one "Actions"
 * button instead of stacking three circles over rows, checklists and footers.
 * Tapping it lifts the actions above it; choosing one, tapping outside or
 * Escape folds them again. Nothing about the actions themselves changes: each
 * keeps its own permission check and behaviour. Computers keep them as they are.
 */
export function PhoneActionsDock({ count }: Readonly<{ count: number }>) {
  const phone = useMediaQuery("(max-width: 767px)");
  const active = phone && count >= 2;
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const root = document.documentElement;
    if (!active) { delete root.dataset.fabDock; return; }
    root.dataset.fabDock = open ? "open" : "closed";
    return () => { delete root.dataset.fabDock; };
  }, [active, open]);

  useEffect(() => {
    if (!active || !open) return;
    // Any tap after opening (on an action or elsewhere) folds the actions; the tapped action still runs.
    const fold = (event: Event) => {
      if (event.target instanceof Element && event.target.closest("[data-fab-trigger]")) return;
      setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    document.addEventListener("click", fold, true);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("click", fold, true); document.removeEventListener("keydown", onKey); };
  }, [active, open]);

  if (!active) return null;
  return <button
    aria-expanded={open}
    aria-label={open ? "Close actions" : "Actions"}
    className={cn("fixed right-3 z-40 flex size-14 items-center justify-center rounded-[1.25rem] bg-gold text-on-gold shadow-lift", FLOATING_BUTTON_CLASSES, FLOATING_LEVEL_CLASSES[0])}
    data-fab-trigger=""
    onClick={() => setOpen((value) => !value)}
    type="button"
  >
    {open ? <X aria-hidden className="size-5" /> : <Plus aria-hidden className="size-6" />}
  </button>;
}
