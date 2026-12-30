import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, X } from "@/components/icons";
import { IconTile, type Tone } from "@/components/kit";
import { useBackLayer } from "@/lib/backStack";
import { cn } from "@/lib/utils";
import type { SectionPage, SectionTab } from "./sectionChrome";

/**
 * The pages of one tab (owner 2026-12-29): a button that always says how many there are, a menu under it on a computer and
 * a sheet from the bottom on a phone. Both are drawn above the page, so the row of tabs cannot cut them off.
 */

const phone = () => window.matchMedia?.("(max-width: 767px)").matches ?? false;
/** 60,512 as "60.5K". */
const SHORT = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });
const waitingIn = (tab: SectionTab) => tab.pages?.some((page) => page.badge) ?? false;
/** Customize's cards let a little of the page through; what is read over a page does not. */
const SOLID = { backgroundColor: "rgb(var(--focus-raised, var(--color-task-bg)))" };
const inNewTab = (event: ReactMouseEvent) => event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0;

export function PagesButton({ tab, name = tab.short ?? tab.label, focus = false, className }: Readonly<{ tab: SectionTab; name?: string; focus?: boolean; className?: string }>) {
  const [open, setOpen] = useState<"menu" | "sheet" | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  const pages = tab.pages ?? [];
  const show = () => { setOpen(phone() ? "sheet" : "menu"); tab.onPagesOpen?.(); };
  const close = useCallback((refocus = true) => { setOpen(null); if (refocus) button.current?.focus(); }, []);
  const title = className?.includes("md:hidden") ?? false;
  const dark = tab.selected && !title;
  return <>
    <button aria-controls={open === "menu" ? menuId : undefined} aria-current={dark ? "true" : undefined} aria-description={waitingIn(tab) ? "Work is waiting" : undefined} aria-expanded={open !== null} aria-haspopup="menu" aria-label={`${name}, ${pages.length} pages`}
      className={cn("inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-full ring-1 ring-inset focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-gold",
        title ? "min-h-11 bg-task-bg pl-4 pr-1.5 text-lg ring-task-border" : "h-9 pl-3.5 pr-1 text-sm",
        dark ? focus ? "focus-ink font-bold ring-transparent" : "bg-hero font-bold text-hero-text ring-transparent dark:bg-gold dark:text-on-gold" : "bg-task-bg font-bold text-task-text ring-task-text/35 hover:bg-task-muted", className)}
      data-pages-button="" onClick={() => open ? close() : show()} onKeyDown={(event) => { if (event.key === "ArrowDown" && !open) { event.preventDefault(); show(); } }} ref={button} title={tab.pagesHint} type="button">
      {name}{waitingIn(tab) ? <span aria-hidden className={cn("size-2 rounded-full bg-gold", dark && !focus && "dark:bg-on-gold")} data-waiting="" /> : null}
      <span aria-hidden className={cn("inline-flex h-7 items-center gap-1 rounded-full bg-gold pl-2.5 pr-1.5 text-xs font-bold text-on-gold", dark && !focus && "dark:bg-on-gold dark:text-gold")}>{pages.length} pages<ChevronDown className={cn("size-3.5 transition-transform motion-reduce:transition-none", open && "rotate-180")} /></span>
    </button>
    {open === "menu" ? <PagesMenu anchor={button} id={menuId} label={name} onClose={close} pages={pages} /> : null}
    {open === "sheet" ? createPortal(<TabSheet label={tab.short ?? tab.label} onClose={close} tabs={pages} tone="gold" />, document.body) : null}
  </>;
}

/** What stands on a row, in the menu and in the sheet. */
function Row({ page, tone, id }: Readonly<{ page: SectionTab & { hint?: string }; tone: Tone; id?: string }>) {
  return <>{page.hint ? <page.Icon aria-hidden className={cn("mx-1 size-[22px] shrink-0", page.selected ? "text-tint-gold-ink" : "text-task-text-label")} /> : <IconTile icon={page.Icon} size={40} tone={tone} />}
    <span className="min-w-0 flex-1"><span className="block text-[15px] font-bold text-task-text" id={id}>{page.label}</span>{page.hint ? <span className="block text-[13px] leading-[1.125rem] text-task-text-label" id={id ? `${id}-hint` : undefined}>{page.hint}</span> : null}</span>
    {page.badge ? <span className={cn("rounded-full px-2.5 text-xs font-bold leading-6 tabular-nums", page.hint ? "bg-tint-gold text-tint-gold-ink" : "bg-tint-rose text-tint-rose-ink")} title={page.hint ? `${page.badge.toLocaleString("en-IN")} waiting` : undefined}>{page.hint ? SHORT.format(page.badge) : page.badge}</span> : null}
    {page.selected && page.hint ? <Check aria-hidden className="size-5 shrink-0 text-tint-gold-ink" /> : null}</>;
}

function PagesMenu({ anchor, id, label, onClose, pages }: Readonly<{ anchor: Readonly<{ current: HTMLButtonElement | null }>; id: string; label: string; onClose: (refocus?: boolean) => void; pages: readonly SectionPage[] }>) {
  const menu = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState({ left: 8, top: 8 });
  useBackLayer(() => onClose());
  useLayoutEffect(() => {
    const put = () => {
      const at = anchor.current?.getBoundingClientRect();
      if (!at || !menu.current) return;
      // The window became a phone's, where the button is another one.
      if (!at.width && window.innerWidth) { if (phone()) onClose(false); return; }
      const width = document.documentElement.clientWidth;
      setPlace({ left: Math.max(8, Math.min(at.left - 45, width - menu.current.offsetWidth - 8)), top: at.bottom + 8 });
    };
    put();
    menu.current?.querySelector<HTMLElement>("a")?.focus({ preventScroll: true });
    const outside = (event: PointerEvent) => { const target = event.target as Node; if (!menu.current?.contains(target) && !anchor.current?.contains(target)) onClose(false); };
    window.addEventListener("resize", put); document.addEventListener("scroll", put, true); document.addEventListener("pointerdown", outside);
    return () => { window.removeEventListener("resize", put); document.removeEventListener("scroll", put, true); document.removeEventListener("pointerdown", outside); };
  }, [anchor, onClose]);
  const onKeyDown = (event: ReactKeyboardEvent) => {
    const rows = [...(menu.current?.querySelectorAll<HTMLElement>("a") ?? [])], at = rows.indexOf(document.activeElement as HTMLElement);
    const to = { ArrowDown: (at + 1) % rows.length, ArrowUp: (at - 1 + rows.length) % rows.length, Home: 0, End: rows.length - 1 }[event.key];
    if (to !== undefined) { event.preventDefault(); rows[to]?.focus(); }
    else if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); onClose(); }
    else if (event.key === " ") { event.preventDefault(); rows[at]?.click(); }
    // From the button, so Tab goes on from there and not from the end of the document.
    else if (event.key === "Tab") onClose();
  };
  return createPortal(
    <div aria-label={label} className="fixed z-40 w-[min(22.5rem,calc(100vw-1rem))] overflow-y-auto rounded-2xl border border-task-border bg-task-bg p-2 shadow-lift" id={id} onKeyDown={onKeyDown} ref={menu} role="menu" style={{ ...SOLID, ...place, maxHeight: `calc(100dvh - ${place.top + 8}px)` }}>
      {pages.map((page) => <a aria-current={page.selected ? "page" : undefined} aria-describedby={`${id}-${page.key}-hint`} aria-label={page.badge ? `${page.label}, ${page.badge.toLocaleString("en-IN")} waiting` : page.label}
        className={cn("flex min-h-14 items-center gap-3 rounded-xl px-2.5 py-2 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-gold", page.selected ? "bg-tint-gold" : "hover:bg-task-muted")}
        href={page.path} key={page.key} onClick={(event) => { if (inNewTab(event)) return; event.preventDefault(); onClose(); page.onSelect(); }} role="menuitem" tabIndex={-1}><Row id={`${id}-${page.key}`} page={page} tone="gold" /></a>)}
    </div>, document.body);
}

/** Pages on a phone: a section's own from the left (`left`, the menu button), or the pages of one tab from the bottom. */
export function TabSheet({ label, left = false, name = label, onClose, tabs, tone }: Readonly<{ label: string; left?: boolean; /** For screen readers. */ name?: string; onClose: () => void; tabs: readonly (SectionTab & { hint?: string })[]; tone: Tone }>) {
  const modal = left || !!tabs[0]?.hint;
  const row = (tab: SectionTab & { hint?: string }) => <button aria-current={tab.selected ? "page" : undefined} className={cn("flex min-h-14 w-full items-center gap-3 rounded-2xl px-2 text-left", tab.hint && "py-2", tab.selected ? "bg-tint-gold" : "hover:bg-task-muted")} onClick={() => { onClose(); tab.onSelect(); }} type="button"><Row page={tab} tone={tone} /></button>;
  const panel = useRef<HTMLDivElement>(null);
  // Back (browser, phone) closes the sheet (lib/backStack).
  useBackLayer(onClose);
  useEffect(() => {
    const before = document.activeElement;
    panel.current?.querySelector<HTMLElement>("button")?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); onClose(); }
      if (event.key !== "Tab" || !panel.current) return;
      // Tab stays inside.
      const rows = [...panel.current.querySelectorAll<HTMLElement>("button")], end = event.shiftKey ? rows[0] : rows.at(-1);
      if (document.activeElement === end || !panel.current.contains(document.activeElement)) { event.preventDefault(); (event.shiftKey ? rows.at(-1) : rows[0])?.focus(); }
    };
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("keydown", onKey); if (before instanceof HTMLElement) before.focus(); };
  }, [onClose]);
  return <div className={cn("fixed inset-0 md:hidden", left ? "z-[80]" : "z-[39]")}>
    <div aria-hidden className="absolute inset-0 bg-hero/45 duration-150 animate-in fade-in motion-reduce:animate-none" onClick={onClose} />
    <div aria-label={name} aria-modal={modal ? true : undefined} className={cn("absolute overflow-y-auto overscroll-contain bg-task-bg shadow-lift duration-200 animate-in motion-reduce:animate-none",
      left ? "inset-y-0 left-0 w-[min(20rem,85vw)] rounded-r-[1.75rem] px-3 pb-[max(1rem,env(safe-area-inset-bottom))] pt-[max(0.75rem,env(safe-area-inset-top))] slide-in-from-left-8"
        : "inset-x-0 bottom-0 max-h-[80dvh] rounded-t-[1.75rem] px-4 pb-[calc(5.25rem+env(safe-area-inset-bottom))] pt-4 slide-in-from-bottom-8")} ref={panel} role="dialog" style={modal ? SOLID : undefined}>
      <div className="mb-1 flex items-center justify-between"><p className="text-lg font-extrabold tracking-[-0.02em] text-task-text">{label}</p><button aria-label="Close" className="grid size-11 place-items-center rounded-full text-task-text-muted hover:bg-task-muted" onClick={onClose} type="button"><X size={20} /></button></div>
      <ul>{tabs.map((tab) => <li key={tab.key}>{left && (tab.pages?.length ?? 0) > 1
        // A tab with pages of its own (Clients of CRM V1): all of them, under its name.
        ? <><p className="px-2 pb-1 pt-3 text-sm font-bold text-task-text-muted">{tab.label}</p><ul className="mb-2 border-l-2 border-task-border pl-1">{tab.pages!.map((page) => <li key={page.key}>{row(page)}</li>)}</ul></>
        : row(tab)}</li>)}</ul>
    </div>
  </div>;
}

/**
 * Said once to each person: where the pages went. It points to the button on screen and steps aside while a dialog is
 * open or something is being typed, so it is never over a form being filled.
 */
export function PagesNote({ text, onSeen }: Readonly<{ text: string; onSeen: () => void }>) {
  const [place, setPlace] = useState<Readonly<{ left: number; top?: number; bottom?: number; arrow: number }> | null>(null);
  useEffect(() => {
    const put = () => {
      const at = [...document.querySelectorAll("[data-pages-button]")].map((item) => item.getBoundingClientRect()).find((rect) => rect.width > 0 && rect.bottom > 0 && rect.top < window.innerHeight);
      const busy = document.querySelector('[role="dialog"],[role="menu"]') || document.activeElement?.matches("input,textarea,select,[contenteditable=true]");
      let next: typeof place = null;
      if (at && !busy) {
        const width = document.documentElement.clientWidth, left = Math.max(8, Math.min(at.left, width - 312));
        next = { left, arrow: Math.max(16, Math.min(at.left + at.width / 2 - left, 280)), ...(at.top > window.innerHeight / 2 ? { bottom: window.innerHeight - at.top + 12 } : { top: at.bottom + 12 }) };
      }
      setPlace((now) => JSON.stringify(now) === JSON.stringify(next) ? now : next);
    };
    put();
    const timer = window.setInterval(put, 250);
    window.addEventListener("resize", put); document.addEventListener("focusin", put);
    return () => { window.clearInterval(timer); window.removeEventListener("resize", put); document.removeEventListener("focusin", put); };
  }, []);
  if (!place) return null;
  const { arrow, ...at } = place;
  return createPortal(
    <div className="fixed z-[41] w-[19rem] max-w-[calc(100vw-1rem)] rounded-2xl bg-gold p-4 text-on-gold shadow-lift" role="status" style={at}>
      <span aria-hidden className={cn("absolute size-3 -translate-x-1/2 rotate-45 bg-gold", at.top === undefined ? "-bottom-1.5" : "-top-1.5")} style={{ left: arrow }} />
      <p className="text-[15px] font-semibold leading-6">{text}</p>
      <button className="mt-2 min-h-10 rounded-full border-2 border-on-gold px-4 text-sm font-bold text-on-gold hover:bg-on-gold/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-gold" onClick={onSeen} type="button">Got it</button>
    </div>, document.body);
}
