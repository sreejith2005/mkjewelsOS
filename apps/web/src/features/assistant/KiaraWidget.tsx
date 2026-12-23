import { Suspense, useEffect, useRef, useState } from "react";
import { Sparkles, X } from "@/components/icons";
import { lazyPage } from "@/lib/lazyPage";
import { cn } from "@/lib/utils";
import { FLOATING_BUTTON_CLASSES, FLOATING_HIDDEN_CLASSES, FLOATING_LEVEL_CLASSES, useFloatingAutoHide } from "@/features/tasks/GlobalVoiceTaskButton";
import { useBackLayer } from "@/lib/backStack";

const AskKiaraPage = lazyPage("ask-kiara", () => import("@/pages/AskKiaraPage").then((module) => ({ default: module.AskKiaraPage })));

/**
 * Ask Kiara as a chat pinned to the bottom-right corner of every page (owner,
 * 2026-12-09), like a website chat. The chat code loads the first time it is
 * opened and then stays mounted, so closing and reopening keeps the
 * conversation. On a phone it fills the screen; on a computer it is a panel
 * above the button. `badge` counts questions waiting for this person's answer
 * (the full Kiara page lists them).
 */
export function KiaraWidget({ badge = 0, inBar = false, onNavigate, openSignal = 0, raised = false }: Readonly<{ badge?: number; /** The top bar holds the button (Classic); the chat still opens in the corner. */ inBar?: boolean; /** Changes each time the top bar's button is pressed. */ openSignal?: number; onNavigate: (path: string) => void; /** Above a page's own bottom-right button (Tasks' Create Task). */ raised?: boolean }>) {
  const [open, setOpen] = useState(false);
  const scrolledAway = useFloatingAutoHide();
  const [loaded, setLoaded] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!openSignal) return;
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setLoaded(true);
    setOpen((value) => !value);
  }, [openSignal]);
  const close = () => { setOpen(false); window.requestAnimationFrame(() => (button.current ?? opener.current)?.focus()); };
  // Back (browser, phone) closes the chat while it is open (lib/backStack).
  useBackLayer(close, open);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      // A dialog opened from inside the chat closes first.
      if (event.key !== "Escape" || document.querySelector("[role=dialog][aria-modal=true]")) return;
      if (panel.current?.contains(document.activeElement) || document.activeElement === document.body) close();
    };
    document.addEventListener("keydown", onKey);
    const timer = window.setTimeout(() => panel.current?.querySelector<HTMLTextAreaElement>("textarea")?.focus(), 120);
    return () => { document.removeEventListener("keydown", onKey); window.clearTimeout(timer); };
  }, [open]);

  return (
    <>
      {loaded ? (
        <div
          aria-labelledby="kiara-widget-title"
          className={cn(
            "fixed z-40 flex flex-col overflow-hidden border-task-border bg-task-bg shadow-lift",
            // Phones: the whole screen. Tablets and computers: a panel above the button. No md:inset-auto:
            // tailwind-merge drops an earlier md:bottom-* when it follows (the 2026-12-09 "nothing opens" bug).
            "max-md:inset-0 max-md:pb-[env(safe-area-inset-bottom)] max-md:pt-[env(safe-area-inset-top)]",
            "md:right-8 md:w-[25rem] md:rounded-3xl md:border lg:w-[27rem]",
            inBar ? "md:bottom-4 md:h-[min(44rem,calc(100dvh-6rem))]" : raised ? "md:bottom-48 md:h-[min(40rem,calc(100dvh-14rem))]" : "md:bottom-28 md:h-[min(42rem,calc(100dvh-9rem))]",
            open ? "duration-200 animate-in fade-in slide-in-from-bottom-2" : "hidden",
          )}
          hidden={!open}
          ref={panel}
          role="dialog"
        >
          <Suspense fallback={<div aria-label="Loading Kiara" className="skeleton m-4 flex-1 rounded-2xl" role="status" />}>
            <AskKiaraPage onClose={close} onNavigate={onNavigate} search="" variant="widget" />
          </Suspense>
        </div>
      ) : null}
      {inBar ? null : <button
        aria-expanded={open}
        aria-label={open ? "Close Kiara" : badge ? `Ask Kiara, ${badge} questions waiting for you` : "Ask Kiara"}
        className={cn(
          "fixed right-3 z-40 grid size-12 place-items-center rounded-full bg-gold-sheen text-on-gold shadow-gold hover:brightness-105 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold md:right-8 md:size-14",
          FLOATING_BUTTON_CLASSES,
          FLOATING_LEVEL_CLASSES[raised ? 1 : 0],
          scrolledAway && !open && FLOATING_HIDDEN_CLASSES,
          open && "max-md:hidden",
        )}
        onClick={() => { if (open) close(); else { setLoaded(true); setOpen(true); } }}
        onFocus={() => AskKiaraPage.preload()}
        onMouseEnter={() => AskKiaraPage.preload()}
        ref={button}
        title="Ask Kiara"
        type="button"
      >
        {open ? <X aria-hidden className="size-6" /> : <Sparkles aria-hidden className="size-6" />}
        {badge && !open ? <span aria-hidden className="absolute -right-0.5 -top-0.5 grid min-w-5 place-items-center rounded-full bg-task-overdue px-1 text-xs font-bold text-white">{badge > 99 ? "99+" : badge}</span> : null}
      </button>}
    </>
  );
}
