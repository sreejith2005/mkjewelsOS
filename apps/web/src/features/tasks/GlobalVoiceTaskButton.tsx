import { Suspense, useCallback, useEffect, useState } from "react";
import { Loader2, Mic } from "@/components/icons";
import type { UserProfile } from "@/types";
import { Button } from "@/components/ui";
import { cn } from "@/lib/utils";
import { lazyPage } from "@/lib/lazyPage";

const GlobalVoiceTaskComposer = lazyPage("global-voice-task", () => import("./GlobalVoiceTaskComposer").then((module) => ({ default: module.GlobalVoiceTaskComposer })));

/**
 * The app-wide "assign by voice" control. Offering it is a usability choice
 * only: the composer it opens writes through the same audited task RPC, and
 * the voice Edge Function checks `tasks.voice_assign` itself.
 *
 * `raised` lifts it above a page's own bottom-right action (the Tasks page
 * Create Task button) so the two never overlap; `level` stacks it higher still
 * (above the Ask Kiara chat button, 2026-12-09). Each level is one button high.
 */
export const FLOATING_LEVEL_CLASSES = [
  "bottom-[calc(5rem+env(safe-area-inset-bottom))] md:bottom-8",
  "bottom-[calc(8.75rem+env(safe-area-inset-bottom))] md:bottom-28",
  "bottom-[calc(12.5rem+env(safe-area-inset-bottom))] md:bottom-48",
] as const;

/**
 * Phones and touch tablets: the floating buttons sit over the page, so they
 * step aside while the person scrolls down to read and come back as soon as
 * they scroll up (or are near the top). Computers with a mouse keep them in
 * place. `floating-action` also hides them while the phone keyboard is up
 * (index.css).
 */
export const FLOATING_BUTTON_CLASSES = "floating-action transition-[transform,opacity] duration-200 motion-reduce:transition-none";
export const FLOATING_HIDDEN_CLASSES = "pointer-events-none translate-y-24 opacity-0";

export function useFloatingAutoHide(): boolean {
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const phone = window.matchMedia("(max-width: 767px), (pointer: coarse)");
    let last = window.scrollY;
    let frame = 0;
    const read = () => {
      frame = 0;
      const y = window.scrollY;
      if (!phone.matches || y < 80) setHidden(false);
      else if (y > last + 8) setHidden(true);
      else if (y < last - 8) setHidden(false);
      if (Math.abs(y - last) > 8 || y < 80) last = y;
    };
    const onScroll = () => { if (!frame) frame = window.requestAnimationFrame(read); };
    const onChange = () => { if (!phone.matches) setHidden(false); };
    window.addEventListener("scroll", onScroll, { passive: true });
    phone.addEventListener?.("change", onChange);
    return () => {
      window.removeEventListener("scroll", onScroll);
      phone.removeEventListener?.("change", onChange);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, []);
  return hidden;
}

export function GlobalVoiceTaskButton({ level, phoneOnly = false, profile, raised = false }: { level?: 0 | 1 | 2; /** Classic on a computer: "New task" in the top bar opens the same composer. */ phoneOnly?: boolean; profile: UserProfile; raised?: boolean }) {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const close = useCallback(() => { setOpen(false); setLoading(false); }, []);
  const ready = useCallback(() => setLoading(false), []);
  const hidden = useFloatingAutoHide();
  const position = cn("fixed right-3 z-20 md:right-8", FLOATING_BUTTON_CLASSES, FLOATING_LEVEL_CLASSES[level ?? (raised ? 1 : 0)], hidden && FLOATING_HIDDEN_CLASSES, phoneOnly && "md:hidden");

  return (
    <>
      {open ? null : <div className={position}>
        <Button aria-label="Assign a task by voice" className="size-14 rounded-[1.25rem] bg-gold p-0 text-on-gold shadow-lift" onClick={() => { setLoading(true); setOpen(true); }} title="Assign a task by voice"><Mic className="size-6" /></Button>
      </div>}
      {open && loading ? <div className={position}>
        <span aria-label="Opening voice task" className="flex size-14 items-center justify-center rounded-[1.25rem] bg-gold text-on-gold shadow-lift" role="status"><Loader2 className="size-6 animate-spin" /></span>
      </div> : null}
      {open ? <Suspense fallback={null}><GlobalVoiceTaskComposer onClose={close} onReady={ready} profile={profile} /></Suspense> : null}
    </>
  );
}
