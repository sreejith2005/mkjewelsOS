import { PageTitle } from "@/components/shell/sectionChrome";
import { createPortal } from "react-dom";
import { useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { AlertTriangle, ArrowLeft, ChevronDown, ChevronLeft, ChevronRight, X } from "@/components/icons";
import { Button } from "@/components/ui";
import { cn } from "@/lib/utils";
import { useReadingClass } from "@/components/reading";
import { ALL_MENU_ITEMS, crmPageName, getPageForPath } from "@jewelos/core";
import { pageBefore, stepBackOr, useBackLayer, useBackTab } from "@/lib/backStack";

/**
 * The CRM's own presentation pieces, built only on the JewelOS semantic
 * tokens, so every CRM screen has one type scale, one density and one way of
 * showing loading, empty and failed states. No data is read here.
 */

/** Page title row: a compact title, one line of context, and the page's own actions. */
export function CrmPageHeader({ title, meta, actions, back, children, inline = false }: {
  title: ReactNode; meta?: ReactNode; actions?: ReactNode; back?: ReactNode; children?: ReactNode; /** On a computer the line of context stands beside the title. */ inline?: boolean;
}) {
  return (
    <header className="mb-4">
      {back}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className={cn("min-w-0", inline && "md:flex md:flex-wrap md:items-baseline md:gap-x-3")}>
          <PageTitle>{title}</PageTitle>
          {meta ? <div className="mt-1 max-w-3xl text-sm text-task-text-muted">{meta}</div> : null}
        </div>
        {actions ? <div className="flex flex-wrap items-center gap-2 sm:justify-end">{actions}</div> : null}
      </div>
      {children}
    </header>
  );
}

/** What Back is called: the page this one was opened from, else `fallback` (where Back goes without one). */
export function backLabel(fallback: string): string {
  const from = pageBefore();
  if (!from) return `Back to ${fallback}`;
  const page = getPageForPath(from), name = crmPageName(from) ?? (page ? ALL_MENU_ITEMS.find((item) => item.id === page)?.label : undefined);
  return name ? `Back to ${name}` : "Back";
}


/**
 * The way back to where a page was opened from: one step back, like the
 * browser's and the phone's Back. `onClick` is where it goes when there is no
 * earlier step (the page was opened from a link or a notification);
 * `historyBack` false: `onClick` decides alone (it already walks the history).
 */
export function BackButton({ label, onClick, historyBack = true }: { label: string; onClick: () => void; historyBack?: boolean }) {
  return (
    <button className="-ml-1 mb-1 inline-flex min-h-9 items-center gap-1.5 rounded-lg px-1 text-[13px] font-semibold text-task-text-muted hover:text-task-text focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold" onClick={() => { if (historyBack) stepBackOr(onClick); else onClick(); }} type="button">
      <ArrowLeft aria-hidden className="h-4 w-4" />{label}
    </button>
  );
}

export type PillTone = "neutral" | "muted" | "gold" | "success" | "warning" | "danger";
const PILL: Record<PillTone, string> = {
  neutral: "bg-tint-slate text-tint-slate-ink",
  muted: "bg-task-muted text-task-text-muted",
  gold: "bg-tint-gold text-tint-gold-ink",
  success: "bg-tint-green text-tint-green-ink",
  warning: "bg-tint-amber text-tint-amber-ink",
  danger: "bg-tint-rose text-tint-rose-ink",
};

/** A short status word. Its meaning is always in the text, never only in the colour. */
export function Pill({ tone = "neutral", children, title, className, icon }: { tone?: PillTone; children: ReactNode; title?: string; className?: string; icon?: ReactNode }) {
  return (
    <span className={cn("inline-flex h-6 max-w-full shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2.5 text-xs font-semibold leading-4", PILL[tone], className)} title={title}>
      {icon ? <span aria-hidden className="inline-flex shrink-0 [&>svg]:h-3.5 [&>svg]:w-3.5">{icon}</span> : null}
      <span className="min-w-0 truncate">{children}</span>
    </span>
  );
}

/** A titled region of a page. */
export function Panel({ title, count, action, children, className, bodyClassName, id }: {
  title: ReactNode; count?: number | string | undefined; action?: ReactNode; children: ReactNode; className?: string; bodyClassName?: string; id?: string;
}) {
  return (
    // A white card on the grey page: the title, its count and its action, then the content.
    <section aria-labelledby={id ? `${id}-title` : undefined} className={cn("ds-card flex min-w-0 flex-col px-4 py-3 sm:px-5", className)} id={id}>
      <header className="flex min-h-11 flex-wrap items-center gap-x-2">
        <h2 className="flex min-w-0 flex-1 items-center gap-2 text-[1.0625rem] font-extrabold tracking-[-0.02em] text-task-text" id={id ? `${id}-title` : undefined}>
          <span className="truncate">{title}</span>
          {count !== undefined ? <span className="rounded-full bg-tint-slate px-2 py-0.5 text-xs font-semibold tabular-nums text-tint-slate-ink">{count}</span> : null}
        </h2>
        {action}
      </header>
      <div className={cn("flex-1 py-2", bodyClassName)}>{children}</div>
    </section>
  );
}

/** A group that opens and closes, with the open state owned by the caller when given. */
export function Disclosure({ title, count, children, defaultOpen = false, open: controlled, onToggle, className, meta }: {
  title: ReactNode; count?: number | undefined; children: ReactNode; defaultOpen?: boolean; open?: boolean; onToggle?: (open: boolean) => void; className?: string; meta?: ReactNode;
}) {
  const [own, setOwn] = useState(defaultOpen);
  const open = controlled ?? own;
  const bodyId = useId();
  const toggle = () => { const next = !open; if (controlled === undefined) setOwn(next); onToggle?.(next); };
  return (
    <div className={cn("min-w-0", className)}>
      <button aria-controls={bodyId} aria-expanded={open} className="flex min-h-10 w-full items-center gap-2 text-left text-[13px] font-semibold text-task-text hover:text-gold-secondary focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold" onClick={toggle} type="button">
        <ChevronDown aria-hidden className={cn("h-4 w-4 shrink-0 text-task-text-muted transition-transform motion-reduce:transition-none", !open && "-rotate-90")} />
        <span className="min-w-0 flex-1 truncate">{title}</span>
        {count !== undefined ? <span className="text-xs font-normal tabular-nums text-task-text-muted">{count}</span> : null}
        {meta}
      </button>
      {open ? <div id={bodyId}>{children}</div> : null}
    </div>
  );
}

/** One headline fact: a short label above a value. */
export function KeyFact({ label, value, hint, tone }: { label: string; value: ReactNode; hint?: ReactNode; tone?: "danger" | "gold" | undefined }) {
  return (
    <div className="min-w-0 px-3 py-2">
      <dt className="truncate text-xs text-task-text-muted">{label}</dt>
      <dd className={cn("truncate text-sm font-semibold text-task-text", tone === "danger" && "text-danger")}>{value}</dd>
      {hint ? <dd className="truncate text-xs text-task-text-muted">{hint}</dd> : null}
    </div>
  );
}

/** Layout-matched placeholder rows while the first page loads. */
export function SkeletonRows({ rows = 6, label = "Loading" }: { rows?: number; label?: string }) {
  return (
    <div aria-busy="true" aria-label={label} role="status">
      {Array.from({ length: rows }, (_, index) => (
        <div className="flex items-center gap-4 border-b border-task-border px-3 py-3 last:border-b-0" key={index}>
          <span className="h-3.5 w-1/3 animate-pulse rounded bg-task-muted motion-reduce:animate-none" />
          <span className="h-3.5 w-1/6 animate-pulse rounded bg-task-muted motion-reduce:animate-none" />
          <span className="hidden h-3.5 w-1/5 animate-pulse rounded bg-task-muted motion-reduce:animate-none sm:block" />
        </div>
      ))}
      <span className="sr-only">{label}…</span>
    </div>
  );
}

/** A request that failed: what the server said, and a way to try again. */
export function ErrorPanel({ message, onRetry, retrying = false }: { message: string; onRetry?: (() => void) | undefined; retrying?: boolean }) {
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-2xl bg-tint-rose px-4 py-3 text-sm font-medium text-tint-rose-ink" role="alert">
      <AlertTriangle aria-hidden className="h-4 w-4 shrink-0" />
      <span className="min-w-0 flex-1">{message}</span>
      {onRetry ? <Button className="min-h-9" disabled={retrying} onClick={onRetry} variant="secondary">{retrying ? "Trying again…" : "Retry"}</Button> : null}
    </div>
  );
}

/** Nothing to show, said plainly, with the next step when there is one. */
export function EmptyState({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="px-4 py-8 text-center">
      <p className="text-sm font-semibold text-task-text">{title}</p>
      {children ? <p className="mx-auto mt-1 max-w-md text-[13px] text-task-text-muted">{children}</p> : null}
      {action ? <div className="mt-3">{action}</div> : null}
    </div>
  );
}

/** Previous / page n of m / Next, for server pages. */
export function Pager({ page, total, size, loading, onPage, label = "Pages" }: {
  page: number; total: number; size: number; loading?: boolean; onPage: (page: number) => void; label?: string;
}) {
  if (total <= size) return null;
  const pages = Math.ceil(total / size);
  return (
    <nav aria-label={label} className="flex items-center justify-between gap-2 py-2">
      <Button className="min-h-9 px-3" disabled={page === 0 || loading} onClick={() => onPage(page - 1)} variant="secondary"><ChevronLeft aria-hidden className="h-4 w-4" />Previous</Button>
      <span className="text-[13px] tabular-nums text-task-text-muted">Page {(page + 1).toLocaleString("en-IN")} of {pages.toLocaleString("en-IN")}</span>
      <Button className="min-h-9 px-3" disabled={page + 1 >= pages || loading} onClick={() => onPage(page + 1)} variant="secondary">Next<ChevronRight aria-hidden className="h-4 w-4" /></Button>
    </nav>
  );
}

const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';
const openDrawers: HTMLElement[] = [];

/**
 * A side panel on a computer and a full-screen sheet on a phone. It keeps
 * focus inside while open, closes on Escape, and gives focus back to the
 * control that opened it.
 */
export function Drawer({ title, onClose, children, footer, width = "md", side = "right", description, hero, locked = false }: {
  title: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; width?: "md" | "lg" | "xl"; description?: ReactNode;
  /** "left" is a menu: never as wide as the phone, so the page stays in sight beside it. */
  side?: "left" | "right";
  /** A dark top with who or what this is about; the white sheet with the title starts under it. */
  hero?: ReactNode;
  /** Must be answered before going on: no Close button, and Escape, Back and a touch beside it do nothing. */
  locked?: boolean;
}) {
  // Back (browser, phone) closes it, one step at a time (lib/backStack).
  useBackLayer(onClose, !locked);
  const reading = useReadingClass();
  const titleId = useId();
  const panelRef = useRef<HTMLElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = locked ? () => undefined : onClose;
  useEffect(() => {
    const restore = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const panel = panelRef.current;
    if (panel) openDrawers.push(panel);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const frame = window.requestAnimationFrame(() => (panel?.querySelector<HTMLElement>("[data-autofocus]") ?? panel)?.focus());
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && openDrawers.at(-1) === panel) { event.preventDefault(); onCloseRef.current(); }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      window.cancelAnimationFrame(frame);
      document.removeEventListener("keydown", onKey);
      if (panel) openDrawers.splice(openDrawers.indexOf(panel), 1);
      document.body.style.overflow = previousOverflow;
      restore?.focus();
    };
  }, []);
  const trap = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.key !== "Tab" || !panelRef.current) return;
    const items = [...panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
    const first = items[0]; const last = items.at(-1);
    if (!first || !last) return;
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  };
  // In a portal for the same reason as Modal: a blurred or transformed card would clip a fixed panel.
  const markup = (
    <div className={cn("fixed inset-0 z-50 flex bg-obsidian/60", side === "right" && "justify-end")} onMouseDown={(event) => { if (event.target === event.currentTarget && !locked) onClose(); }}>
      <section aria-labelledby={titleId} aria-modal="true" className={cn(
        "flex h-full w-full flex-col bg-task-bg text-task-text shadow-2xl outline-none", reading,
        hero ? "overflow-hidden" : "pt-[env(safe-area-inset-top)]",
        side === "left" ? "max-w-[min(20rem,85vw)] pl-[env(safe-area-inset-left)]" : "sm:rounded-l-[26px]",
        side === "left" ? null : width === "md" ? "sm:max-w-md" : width === "lg" ? "sm:max-w-2xl" : "sm:max-w-4xl",
      )} data-ui="sheet" onKeyDown={trap} ref={panelRef} role="dialog" tabIndex={-1}>
        {hero ? <div className="hero-card-green relative shrink-0 px-5 pb-12 pt-[max(1.25rem,env(safe-area-inset-top))]">{hero}<button aria-label="Close" className="absolute right-3 top-[max(0.75rem,env(safe-area-inset-top))] grid size-11 place-items-center rounded-full text-hero-muted hover:text-hero-text" onClick={onClose} type="button"><X aria-hidden className="h-5 w-5" /></button></div> : null}
        <header className={cn("flex shrink-0 items-center gap-2 px-4 sm:px-5", hero ? "relative -mt-7 min-h-16 rounded-t-[26px] bg-task-bg pt-2" : "min-h-16")}>
          <div className="min-w-0 flex-1">
            <h2 className={cn("font-extrabold tracking-[-0.02em]", hero ? "text-[1.375rem] leading-7" : "truncate text-lg")} id={titleId}>{title}</h2>
            {description ? <p className="truncate text-xs text-task-text-muted">{description}</p> : null}
          </div>
          {hero || locked ? null : <Button aria-label="Close" className="size-11 shrink-0 rounded-full bg-task-muted p-0" onClick={onClose} variant="ghost"><X aria-hidden className="h-5 w-5" /></Button>}
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-4 pt-1 sm:px-5">{children}</div>
        {footer ? <footer className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-task-border px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">{footer}</footer> : null}
      </section>
    </div>
  );
  return typeof document === "undefined" ? markup : createPortal(markup, document.body);
}

/** A segmented choice (All / Clients / Leads), with counts when known. */
export function Segmented<T extends string>({ label, value, options, onChange, fill = false, className, historyKey }: {
  label: string; value: T; options: readonly Readonly<{ value: T; label: string; count?: number | undefined }>[]; onChange: (value: T) => void;
  /** Share the full width equally (a page-level switch); otherwise as wide as its labels. */
  fill?: boolean; className?: string;
  /** The choice switches the page's view: each switch is one step, so Back shows the previous view (lib/backStack). */
  historyKey?: string | undefined;
}) {
  const step = useBackTab(historyKey, value, onChange, options.map((option) => option.value));
  const choose = historyKey ? step : onChange;
  return (
    <div aria-label={label} className={cn(
      "rounded-full bg-tint-slate p-1",
      // The tabs of a page keep their size; a filter grows with the page it is on.
      historyKey && "reading-keep",
      fill ? "grid w-full auto-cols-fr grid-flow-col" : "scroll-x no-scrollbar inline-flex max-w-full shrink-0",
      className,
    )} role="group">
      {options.map((option) => (
        <button aria-pressed={value === option.value} className={cn(
          "inline-flex min-h-9 items-center gap-1.5 rounded-full px-3.5 text-sm font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold motion-reduce:transition-none",
          fill ? "min-w-0 flex-col justify-center gap-0 px-1.5 py-1 text-center leading-tight sm:flex-row sm:gap-1.5" : "shrink-0",
          value === option.value ? "bg-task-bg text-task-text shadow-sm" : "text-task-text-muted hover:text-task-text",
        )} key={option.value} onClick={() => choose(option.value)} type="button">
          {option.label}
          {option.count !== undefined ? <span className="font-normal tabular-nums opacity-80">{option.count.toLocaleString("en-IN")}</span> : null}
        </button>
      ))}
    </div>
  );
}

/** A count in a small space: 60,549 → "60.5K", 1,027 → "1,027". */
export function compactCount(value: number): string {
  return value >= 10_000 ? new Intl.NumberFormat("en-IN", { notation: "compact", maximumFractionDigits: 1 }).format(value) : value.toLocaleString("en-IN");
}
