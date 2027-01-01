import { InfoNote } from "@/components/InfoNote";
import { useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { AlertTriangle, ChevronDown, ChevronLeft, ChevronRight, Inbox, Loader2, Star, X } from "@/components/icons";
import { CHAT_OUTCOME_LABEL, scoreBand, SCORE_BAND_LABEL, STAR_WORD, type ChatOutcome, type ConversationStatusText, type ScoreBand } from "@jewelos/core";
import { Chip, type Tone } from "@/components/kit";
import { Button } from "@/components/ui";
import { cn } from "@/lib/utils";
import { useBackLayer } from "@/lib/backStack";

/** A calm card: the one surface style used across Store Intelligence. */
export function Panel({ title, action, children, className, info }: {
  title?: string; action?: ReactNode; children: ReactNode; className?: string;
  /** How it is counted, behind an "i". */
  info?: string;
}) {
  const id = useId();
  return <section aria-labelledby={title ? id : undefined} className={cn("ds-card min-w-0 p-4 shadow-card sm:p-5", className)}>
    {title ? <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <div className="min-w-0"><div className="flex flex-wrap items-center gap-x-1"><h2 className="text-base font-extrabold tracking-[-0.02em] text-task-text" id={id}>{title}</h2>{info ? <InfoNote label={title} text={info} /> : null}</div></div>
      {action}
    </div> : null}
    {children}
  </section>;
}

const PILL_TONES = {
  neutral: "border-task-border bg-task-muted text-task-text-muted",
  progress: "border-gold/30 bg-gold/10 text-task-text",
  success: "border-success/30 bg-tint-green text-tint-green-ink",
  attention: "border-warning/40 bg-warning/10 text-task-text",
} as const;
export function StatusPill({ status }: { status: ConversationStatusText }) {
  return <span className={cn("inline-flex min-h-6 items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 text-xs font-semibold", PILL_TONES[status.tone])}>
    {status.tone === "progress" ? <Loader2 aria-hidden className="size-3 animate-spin motion-reduce:animate-none" /> : null}
    {status.tone === "attention" ? <AlertTriangle aria-hidden className="size-3" /> : null}
    {status.label}
  </span>;
}

export const OUTCOME_TONE: Readonly<Record<ChatOutcome, Tone>> = { converted: "green", follow_up: "amber", lost: "rose" };
export function OutcomeChip({ outcome }: { outcome: ChatOutcome | null }) {
  return outcome ? <Chip tone={OUTCOME_TONE[outcome]}>{CHAT_OUTCOME_LABEL[outcome]}</Chip> : null;
}
export const BAND_TONE: Readonly<Record<ScoreBand, Tone>> = { excellent: "green", good: "green", average: "amber", below: "rose" };
/** The score out of 100. Its band is a colour for the eye and a word for everyone else. */
export function ScorePill({ score, managerScored = false }: { score: number | null; managerScored?: boolean }) {
  if (score === null) return null;
  const word = SCORE_BAND_LABEL[scoreBand(score)];
  return <Chip className="min-w-9 justify-center text-sm font-extrabold tabular-nums" tone={BAND_TONE[scoreBand(score)]}><span title={`${word}${managerScored ? ", scored by a manager" : ""}`}>{Math.round(score)}<span className="sr-only"> out of 100, {word}</span></span></Chip>;
}
export function Stars({ value, size = 16 }: { value: number; size?: number }) {
  return <span aria-label={`${value} of 5 stars, ${STAR_WORD[value] ?? ""}`} className="inline-flex shrink-0 gap-0.5" role="img">{[1, 2, 3, 4, 5].map((n) => <Star aria-hidden className={n <= value ? "text-hero-gold" : "text-task-border"} key={n} size={size} weight="fill" />)}</span>;
}
/** A row of figures in one card. A figure with onClick filters or opens what is behind it. */
export function StatStrip({ items, label, plain = false }: { label: string; /** Already inside a card. */ plain?: boolean; items: readonly Readonly<{ label: string; value: ReactNode; dot?: string; onClick?: () => void; selected?: boolean }>[] }) {
  const cell = "flex min-w-[5.5rem] flex-[1_0_auto] flex-col gap-0.5 rounded-xl px-3 py-2 text-left";
  return <div aria-label={label} className={cn("scroll-x no-scrollbar flex gap-1", plain ? "-mx-3" : "ds-card p-1.5")} role="group">{items.map((item) => {
    const body = <><span className="flex items-center gap-1.5 whitespace-nowrap text-xs font-medium text-task-text-muted">{item.dot ? <span aria-hidden className={cn("size-2 rounded-full", item.dot)} /> : null}{item.label}</span><span className="truncate text-xl font-extrabold tabular-nums tracking-[-0.02em] text-task-text">{item.value ?? "—"}</span></>;
    return item.onClick ? <button aria-pressed={item.selected ?? false} className={cn(cell, "hover:bg-task-muted", item.selected && "bg-tint-gold")} key={item.label} onClick={item.onClick} type="button">{body}</button> : <div className={cell} key={item.label}>{body}</div>;
  })}</div>;
}
/** A filter as a pill: gold once something is chosen. */
export function PillSelect<T extends string>({ label, value, options, onChange, all }: { label: string; value: T | ""; options: readonly Readonly<{ value: T; label: string }>[]; onChange: (value: T | "") => void; /** The words for no filter. Left out: a choice is always made. */ all?: string }) {
  return <span className="relative inline-flex shrink-0">
    <select aria-label={label} className={cn("min-h-11 max-w-[13rem] cursor-pointer appearance-none truncate rounded-full border py-0 pl-4 pr-9 text-sm font-semibold md:min-h-9", value && all !== undefined ? "border-gold bg-tint-gold text-tint-gold-ink" : "border-task-border bg-task-bg text-task-text")}
      onChange={(event) => onChange(event.target.value as T | "")} value={value}>
      {all === undefined ? null : <option value="">{all}</option>}
      {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
    </select>
    <ChevronDown aria-hidden className="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2" />
  </span>;
}
export function Pager({ offset, limit, total, onOffset, busy }: { offset: number; limit: number; total: number; onOffset: (offset: number) => void; busy?: boolean }) {
  if (total <= limit && !offset) return null;
  return <nav aria-label="Pages" className="flex items-center justify-end gap-1 text-sm text-task-text-muted">
    <span className="mr-2 tabular-nums">{Math.min(offset + 1, total)}–{Math.min(offset + limit, total)} of {total}</span>
    <Button aria-label="Previous page" className="size-11 p-0" disabled={!offset || busy} onClick={() => onOffset(Math.max(0, offset - limit))} type="button" variant="secondary"><ChevronLeft aria-hidden /></Button>
    <Button aria-label="Next page" className="size-11 p-0" disabled={offset + limit >= total || busy} onClick={() => onOffset(offset + limit)} type="button" variant="secondary"><ChevronRight aria-hidden /></Button>
  </nav>;
}

export function EmptyState({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return <div className="flex flex-col items-center gap-2 rounded-2xl border border-dashed border-task-border px-4 py-10 text-center">
    <Inbox aria-hidden className="size-8 text-task-text-muted" />
    <p className="text-base font-semibold text-task-text">{title}</p>
    {children ? <div className="max-w-md text-sm text-task-text-muted">{children}</div> : null}
    {action ? <div className="mt-2">{action}</div> : null}
  </div>;
}
export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return <div className="flex flex-col items-start gap-3 rounded-2xl border border-danger/30 bg-danger/5 p-4" role="alert">
    <p className="text-sm text-task-text">{message}</p>
    {onRetry ? <Button onClick={onRetry} type="button" variant="secondary">Try again</Button> : null}
  </div>;
}
/** Placeholder rows while the first load runs; never fake numbers. */
export function SkeletonRows({ rows = 4, label = "Loading" }: { rows?: number; label?: string }) {
  return <div aria-busy="true" aria-label={label} className="space-y-3" role="status">
    {Array.from({ length: rows }, (_, index) => <div className="h-16 animate-pulse rounded-xl bg-task-muted motion-reduce:animate-none" key={index} />)}
    <span className="sr-only">{label}…</span>
  </div>;
}

/** The section's tabs where the shell draws none: links with arrow-key movement. */
export function TabBar<T extends string>({ items, current, onSelect, label }: { items: readonly Readonly<{ id: T; label: string; href: string }>[]; current: T; onSelect: (id: T) => void; label: string }) {
  const refs = useRef<(HTMLElement | null)[]>([]);
  // Keep the current tab visible in a horizontally scrolling bar (phones).
  useEffect(() => { refs.current[items.findIndex((item) => item.id === current)]?.scrollIntoView?.({ block: "nearest", inline: "nearest" }); }, [current, items]);
  const move = (event: ReactKeyboardEvent, index: number) => {
    const delta = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (!delta) return;
    event.preventDefault(); refs.current[(index + delta + items.length) % items.length]?.focus();
  };
  return <nav aria-label={label} className="scroll-x no-scrollbar -mx-1 flex gap-1 px-1 py-1">{items.map((item, index) => <a aria-current={item.id === current ? "page" : undefined}
    className={cn("inline-flex min-h-11 shrink-0 items-center rounded-full px-4 text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold", item.id === current ? "bg-hero text-hero-text dark:bg-gold dark:text-on-gold" : "text-task-text-muted hover:bg-task-muted hover:text-task-text")}
    href={item.href} key={item.id} onClick={(event) => { if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return; event.preventDefault(); onSelect(item.id); }}
    onKeyDown={(event) => move(event, index)} ref={(element) => { refs.current[index] = element; }}>{item.label}</a>)}</nav>;
}

/**
 * Side drawer on wide screens, bottom sheet on phones. Focus moves in, is trapped,
 * Escape closes, and focus returns to the opener.
 */
export function Drawer({ title, onClose, children, footer }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode }) {
  // Back (browser, phone) closes it, one step at a time (lib/backStack).
  useBackLayer(onClose);
  const titleId = useId(); const panel = useRef<HTMLElement>(null); const closeRef = useRef(onClose); closeRef.current = onClose;
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const overflow = document.body.style.overflow; document.body.style.overflow = "hidden";
    const frame = requestAnimationFrame(() => (panel.current?.querySelector<HTMLElement>("[data-autofocus]") ?? panel.current)?.focus());
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") { event.preventDefault(); closeRef.current(); } };
    document.addEventListener("keydown", onKey);
    return () => { cancelAnimationFrame(frame); document.removeEventListener("keydown", onKey); document.body.style.overflow = overflow; opener?.focus(); };
  }, []);
  const trap = (event: ReactKeyboardEvent) => {
    if (event.key !== "Tab" || !panel.current) return;
    const focusable = [...panel.current.querySelectorAll<HTMLElement>('a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex="0"]')];
    const first = focusable[0]; const last = focusable.at(-1);
    if (!first || !last) return;
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  };
  return <div className="fixed inset-0 z-50 flex items-end justify-end bg-obsidian/60 backdrop-blur-sm duration-200 animate-in fade-in motion-reduce:animate-none sm:items-stretch" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <section aria-labelledby={titleId} aria-modal="true" className="flex max-h-[88dvh] w-full flex-col rounded-t-3xl border border-task-border bg-task-bg text-task-text shadow-lift duration-300 animate-in slide-in-from-bottom-8 motion-reduce:animate-none sm:max-h-none sm:w-[26rem] sm:rounded-none sm:rounded-l-2xl sm:slide-in-from-bottom-0 sm:slide-in-from-right-8"
      onKeyDown={trap} ref={panel} role="dialog" tabIndex={-1}>
      <header className="flex items-center justify-between gap-3 border-b border-task-border px-4 py-3">
        <h2 className="text-lg font-extrabold tracking-[-0.02em]" id={titleId}>{title}</h2>
        <Button aria-label="Close" className="size-11 p-0 text-task-text-muted hover:bg-task-muted hover:text-task-text" onClick={onClose} type="button" variant="ghost"><X /></Button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4">{children}</div>
      {footer ? <footer className="flex gap-2 border-t border-task-border px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">{footer}</footer> : null}
    </section>
  </div>;
}

export function Tick({ checked, onChange, children }: { checked: boolean; onChange: (on: boolean) => void; children: ReactNode }) {
  return <label className="flex min-h-11 items-center gap-3 text-sm text-task-text"><input checked={checked} className="size-5 shrink-0 accent-gold" onChange={(event) => onChange(event.target.checked)} type="checkbox" />{children}</label>;
}
/** Several of a list, with a search for a long one. */
export function TickList({ label, items, chosen, onChange, find = false }: { label: string; items: readonly Readonly<{ id: string; name: string }>[]; chosen: readonly string[]; onChange: (ids: string[]) => void; find?: boolean }) {
  const [filter, setFilter] = useState("");
  return <fieldset><legend className="label">{label} ({chosen.length})</legend>
    {find ? <input aria-label="Find a person" className="field mb-2" onChange={(event) => setFilter(event.target.value)} placeholder="Find a person" type="search" value={filter} /> : null}
    <div className="space-y-1">{items.filter((item) => item.name.toLowerCase().includes(filter.trim().toLowerCase())).map((item) => <Tick checked={chosen.includes(item.id)} key={item.id} onChange={(on) => onChange(on ? [...chosen, item.id] : chosen.filter((id) => id !== item.id))}>{item.name}</Tick>)}</div>
  </fieldset>;
}

/** Progressive disclosure that works with Expand all / Collapse all. */
export function Disclosure({ summary, children, open, onToggle, meta }: { summary: ReactNode; children: ReactNode; open: boolean; onToggle: (open: boolean) => void; meta?: ReactNode }) {
  const id = useId();
  return <div className="rounded-xl border border-task-border">
    <h3><button aria-controls={id} aria-expanded={open} className="flex min-h-12 w-full items-center gap-3 rounded-xl px-3 py-2 text-left hover:bg-task-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold" onClick={() => onToggle(!open)} type="button">
      <span className="min-w-0 flex-1 text-sm font-semibold text-task-text">{summary}</span>
      {meta}
      <ChevronDown aria-hidden className={cn("size-4 shrink-0 text-task-text-muted transition-transform motion-reduce:transition-none", open && "rotate-180")} />
    </button></h3>
    <div className="border-t border-task-border px-3 py-3" hidden={!open} id={id}>{children}</div>
  </div>;
}

/** Shows a "Saved" style confirmation only after the server answered. */
export function useFlash(): [string | null, (message: string) => void] {
  const [message, setMessage] = useState<string | null>(null);
  useEffect(() => { if (!message) return; const timer = setTimeout(() => setMessage(null), 5000); return () => clearTimeout(timer); }, [message]);
  return [message, setMessage];
}
/** "26 Dec, 3:00 pm" in India time. */
export const whenText = (iso: string) => new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
