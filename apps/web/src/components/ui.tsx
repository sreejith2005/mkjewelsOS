import { createContext, useContext, useEffect, useId, useRef, type ButtonHTMLAttributes, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { X } from "@/components/icons";
import { useBackLayer } from "@/lib/backStack";
import { cn } from "@/lib/utils";
import { useReadingClass } from "@/components/reading";

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "danger" | "ghost";
};

export function Button({ className, variant = "primary", ...props }: ButtonProps) {
  const variants = {
    // Dark ink on gold in both themes: white on gold failed contrast in the light theme.
    primary: "bg-gold-sheen font-bold text-on-gold hover:brightness-[1.05]",
    secondary: "border border-task-border bg-charcoal text-champagne hover:bg-task-muted",
    danger: "border border-transparent bg-tint-rose text-tint-rose-ink hover:brightness-95",
    ghost: "text-task-text-muted hover:bg-task-text/5 hover:text-task-text",
  } as const;
  return (
    <button
      // Hooks for the Focus presentation's own button shape (index.css); no effect in Classic.
      data-ui="button"
      data-variant={variant}
      className={cn(
        "inline-flex min-h-11 select-none md:min-h-10 items-center justify-center gap-2 rounded-full px-4 py-2 text-sm font-semibold transition-[background-color,border-color,color,box-shadow,transform,filter] duration-150 active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-50 disabled:shadow-none disabled:active:scale-100 [&_svg]:shrink-0",
        variants[variant],
        className,
      )}
      {...props}
    />
  );
}

/** Open dialogs in opening order. Escape closes only the one on top: a dialog nested inside
 *  another (a confirmation inside a workspace dialog) is on top of it, else the last opened. */
// Dialogs render in a portal, so nesting is tracked through React (a dialog opened inside another is deeper), not the DOM.
const ModalDepth = createContext(0);
const openModals: { dialog: HTMLElement; depth: number }[] = [];
const topModal = () => openModals.reduce<{ dialog: HTMLElement; depth: number } | undefined>((top, item) => !top || item.depth >= top.depth ? item : top, undefined)?.dialog;

export function Modal({
  title,
  children,
  onClose,
  tone = "dark",
  wide = false,
  stickyHeader = true,
  mobileFullscreen = false,
  fitted = false,
  overNavigationDrawer = false,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  tone?: "dark" | "light";
  wide?: boolean;
  stickyHeader?: boolean;
  /** A keyboard-aware full-screen form on phones; desktop dialogs keep their size. */
  mobileFullscreen?: boolean;
  /** The dialog itself never scrolls: its content shares the height (a flex column) and scrolls its own part. */
  fitted?: boolean;
  overNavigationDrawer?: boolean;
}) {
  // Back (browser, phone) closes the dialog, one step at a time (lib/backStack).
  useBackLayer(onClose);
  const titleId = useId();
  const depth = useContext(ModalDepth) + 1;
  const reading = useReadingClass();
  const dialogRef = useRef<HTMLElement>(null);
  const backdropRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  const restoreFocusRef = useRef<HTMLElement | null>(null);
  onCloseRef.current = onClose;

  useEffect(() => {
    if ((!mobileFullscreen && !fitted) || !window.visualViewport) return;
    const viewport = window.visualViewport;
    let focusFrame = 0;
    const fitViewport = () => {
      if (!backdropRef.current) return;
      backdropRef.current.style.height = `${viewport.height}px`;
      backdropRef.current.style.top = `${viewport.offsetTop}px`;
      // Keyboard opening can also pan the visual viewport. Keep the input in
      // the dialog's own scroll area, clear of its header and action bar.
      // Scroll after applying the new viewport height, so a field that fitted
      // before the keyboard opened is brought into the remaining space.
      window.cancelAnimationFrame(focusFrame);
      focusFrame = window.requestAnimationFrame(() => {
        const focused = document.activeElement;
        if (focused instanceof HTMLElement && focused !== dialogRef.current && dialogRef.current?.contains(focused)) {
          focused.scrollIntoView?.({ block: "nearest", behavior: "instant" });
        }
      });
    };
    fitViewport();
    viewport.addEventListener("resize", fitViewport);
    viewport.addEventListener("scroll", fitViewport);
    return () => {
      window.cancelAnimationFrame(focusFrame);
      viewport.removeEventListener("resize", fitViewport);
      viewport.removeEventListener("scroll", fitViewport);
    };
  }, [mobileFullscreen, fitted]);

  useEffect(() => {
    restoreFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    if (!overNavigationDrawer) document.body.style.overflow = "hidden";
    const frame = window.requestAnimationFrame(() => {
      const preferred = dialogRef.current?.querySelector<HTMLElement>("[autofocus],[data-autofocus]");
      (preferred ?? dialogRef.current)?.focus();
    });
    const dialog = dialogRef.current;
    const entry = dialog ? { dialog, depth } : null;
    if (entry) openModals.push(entry);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && (!dialog || topModal() === dialog)) {
        event.preventDefault();
        onCloseRef.current();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      window.cancelAnimationFrame(frame);
      document.removeEventListener("keydown", onKeyDown);
      if (entry) openModals.splice(openModals.indexOf(entry), 1);
      if (!overNavigationDrawer) document.body.style.overflow = previousOverflow;
      restoreFocusRef.current?.focus();
    };
  }, [overNavigationDrawer]);

  const trapFocus = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.key !== "Tab" || !dialogRef.current) return;
    const focusable = [...dialogRef.current.querySelectorAll<HTMLElement>(
      'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])',
    )].filter((element) => element.offsetParent !== null);
    const first = focusable[0];
    const last = focusable.at(-1);
    if (!first || !last) return;
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  // In a portal: a card with backdrop-filter or a transform would otherwise become the dialog's frame and clip it.
  const markup = (
    <div
      ref={backdropRef}
      className={cn("fixed inset-0 z-50 flex items-end justify-center bg-hero/45 p-0 duration-200 animate-in fade-in sm:items-center sm:p-4", mobileFullscreen && "transition-none", overNavigationDrawer && "z-[90]")}
      onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}
    >
      <section
        aria-labelledby={titleId}
        aria-modal="true"
        // Hook for the Focus presentation's dialog surface (index.css); no effect in Classic.
        data-ui="modal"
        role="dialog"
        ref={dialogRef}
        tabIndex={-1}
        onKeyDown={trapFocus}
        className={cn(
          "max-h-[92dvh] w-full overflow-y-auto overscroll-contain rounded-t-[1.75rem] p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl duration-300 ease-out animate-in slide-in-from-bottom-8 sm:max-h-[90dvh] sm:rounded-[1.75rem] sm:duration-200 sm:slide-in-from-bottom-0 sm:zoom-in-95",
          tone === "light" ? "border border-task-border bg-task-bg text-task-text" : "glass-card",
          reading,
          wide ? "sm:max-w-4xl" : "sm:max-w-lg",
          // Duration utilities otherwise transition every property, including
          // height: that delay hides the focused field during keyboard resize.
          fitted && "flex max-h-[min(92dvh,100%)] flex-col overflow-hidden transition-none sm:max-h-[min(90dvh,100%)] [@media(max-height:640px)]:max-h-full",
          mobileFullscreen && "h-full max-h-full rounded-none pt-0 scroll-pb-24 scroll-pt-20 transition-none sm:h-auto sm:max-h-[90dvh] sm:rounded-3xl",
        )}
      >
        {/* Filling forms can let the title scroll with the questions. */}
        <header
          className={cn(
            "-mx-5 -mt-5 mb-5 flex items-center justify-between gap-3 px-5 pb-3 pt-2 sm:pt-5",
            // A sticky edge sits inside the dialog's p-5 padding; -top-5 pins the
            // header to the real top edge so scrolled content cannot show above it.
            stickyHeader && (mobileFullscreen ? "sticky top-0 z-10" : "sticky -top-5 z-10"),
            // Full-screen forms start at the scrollport edge. Avoid a negative
            // vertical margin on this sticky header, including its paint area.
            mobileFullscreen && "mt-0",
            fitted && "mb-3 shrink-0 [@media(max-height:480px)]:mb-1 [@media(max-height:480px)]:pb-0 [@media(max-height:480px)]:pt-2",
            tone === "light" ? "bg-task-bg" : "bg-charcoal",
          )}
        >
          <span aria-hidden className="absolute inset-x-0 top-2 mx-auto h-1 w-10 rounded-full bg-task-text-muted/40 sm:hidden" />
          <h2 className={cn("min-w-0 flex-1 pt-4 text-xl font-extrabold tracking-[-0.02em] sm:pt-0", "text-task-text")} id={titleId}>{title}</h2>
          <Button aria-label="Close dialog" className={cn("mt-4 size-11 shrink-0 p-0 sm:mt-0", tone === "light" && "text-task-text-muted hover:bg-task-muted hover:text-task-text")} onClick={onClose} variant="ghost">
            <X />
          </Button>
        </header>
        <ModalDepth.Provider value={depth}>{children}</ModalDepth.Provider>
      </section>
    </div>
  );
  return typeof document === "undefined" ? markup : createPortal(markup, document.body);
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="label">{label}</span>
      {children}
    </label>
  );
}

export function Notice({ children, tone = "neutral" }: { children: ReactNode; tone?: "neutral" | "danger" | "success" | "task" }) {
  const tones = {
    neutral: "border-transparent bg-tint-slate text-tint-slate-ink",
    danger: "border-transparent bg-tint-rose text-tint-rose-ink",
    success: "border-transparent bg-tint-green text-tint-green-ink",
    task: "border-task-border bg-task-bg text-task-text-muted",
  } as const;
  return <div className={cn("rounded-2xl border p-3.5 text-sm leading-relaxed", tones[tone])}>{children}</div>;
}
