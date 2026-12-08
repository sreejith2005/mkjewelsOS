import { useState, type ComponentType } from "react";
import { ChevronLeft, ChevronRight, Gem, Search } from "lucide-react";
import { groupNavigation, type PageId } from "@jewelos/core";
import { initials } from "@/lib/format";
import { cn } from "@/lib/utils";
import { NavCountBadge } from "./NavCountBadge";

export type DockNavItem = Readonly<{
  Icon: ComponentType<{ className?: string }>;
  id: PageId;
  label: string;
  path: string;
}>;

const STORAGE_KEY = "jewelos:sidebar";

/**
 * The dock's expanded state on this device. Without a saved choice it starts
 * expanded on wide screens and collapsed on narrower laptops and tablets, so
 * the page keeps its width there. Storage failures (private mode, some
 * WebViews) fall back to that default; the choice is not sensitive.
 */
export function initialSidebarExpanded(): boolean {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved === "expanded") return true;
    if (saved === "collapsed") return false;
  } catch { /* fall through to the default */ }
  return typeof window.matchMedia === "function" ? window.matchMedia("(min-width: 1280px)").matches : true;
}

export function saveSidebarExpanded(expanded: boolean) {
  try { window.localStorage.setItem(STORAGE_KEY, expanded ? "expanded" : "collapsed"); } catch { /* the choice lasts for this visit only */ }
}

type Tooltip = Readonly<{ label: string; top: number }>;

/**
 * Desktop navigation: a floating dock fixed beside the content (enterprise
 * shell, 2026-12-08; replaces the 2026-11-11 hamburger drawer). Expanded it
 * shows icons, labels and business-function groups; collapsed it is an icon
 * rail with tooltips. Items come only from the accessible menu, so a section a
 * person may not open never appears. Phones keep the bottom bar and drawer.
 */
export function DesktopSidebar({ badges, branchName, currentPage, expanded, items, navigate, onExpandedChange, onOpenSearch, profileName, roleLabel }: Readonly<{
  badges?: Readonly<Record<string, number>> | undefined;
  branchName: string;
  currentPage: PageId;
  expanded: boolean;
  items: readonly DockNavItem[];
  navigate: (path: string) => void;
  onExpandedChange: (expanded: boolean) => void;
  onOpenSearch: () => void;
  profileName: string;
  roleLabel: string;
}>) {
  const [tooltip, setTooltip] = useState<Tooltip | null>(null);
  const groups = groupNavigation(items);
  // A label beside the icon, placed on the dock itself: the navigation list scrolls, so a label
  // drawn inside it would be clipped. Measured against the dock, whose blur makes it the
  // containing block for anything positioned inside it.
  const showTooltip = (label: string, target: HTMLElement) => {
    if (expanded) return;
    const box = target.getBoundingClientRect();
    const dock = target.closest("aside")?.getBoundingClientRect();
    setTooltip({ label, top: box.top - (dock?.top ?? 0) + box.height / 2 });
  };
  const hideTooltip = () => setTooltip(null);
  const toggle = () => { hideTooltip(); onExpandedChange(!expanded); };

  return (
    <aside
      aria-label="Sidebar"
      className={cn(
        "fixed bottom-3 left-3 top-3 z-30 hidden flex-col rounded-3xl border border-task-border bg-charcoal/85 shadow-lift backdrop-blur-xl transition-[width] duration-300 ease-out supports-[backdrop-filter]:bg-charcoal/70 motion-reduce:transition-none md:flex",
        expanded ? "w-64" : "w-20",
      )}
      data-expanded={expanded}
    >
      <div className={cn("flex items-center gap-3 px-3 pb-2 pt-4", !expanded && "justify-center")}>
        <button aria-label="MK Jewels, go to Home" className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-gold-sheen text-on-gold shadow-gold transition-transform hover:scale-[1.03]" onClick={() => navigate("/")} type="button">
          <Gem aria-hidden className="size-5" />
        </button>
        {expanded ? (
          <div className="min-w-0">
            <p className="truncate font-display text-lg font-semibold leading-tight text-white">MK Jewels</p>
            <p className="truncate text-xs text-soft-grey">{branchName}</p>
          </div>
        ) : null}
      </div>
      <button
        aria-expanded={expanded}
        aria-label={expanded ? "Collapse sidebar" : "Expand sidebar"}
        className="absolute -right-3 top-7 flex size-6 items-center justify-center rounded-full border border-task-border bg-task-bg text-task-text-muted shadow-card transition-colors hover:text-gold-secondary"
        onClick={toggle}
        title={expanded ? "Collapse sidebar" : "Expand sidebar"}
        type="button"
      >
        {expanded ? <ChevronLeft aria-hidden className="size-3.5" /> : <ChevronRight aria-hidden className="size-3.5" />}
      </button>

      <div className="px-3 pb-2">
        <button
          aria-label="Find a section"
          aria-keyshortcuts="Control+K Meta+K"
          className={cn("flex min-h-10 w-full items-center gap-2 rounded-xl border border-task-border bg-task-muted/70 text-sm text-task-text-muted transition-colors hover:border-gold/40 hover:text-task-text", expanded ? "px-3" : "justify-center")}
          onBlur={hideTooltip}
          onClick={onOpenSearch}
          onFocus={(event) => showTooltip("Find a section (Ctrl K)", event.currentTarget)}
          onMouseEnter={(event) => showTooltip("Find a section (Ctrl K)", event.currentTarget)}
          onMouseLeave={hideTooltip}
          type="button"
        >
          <Search aria-hidden className="size-4 shrink-0" />
          {expanded ? <><span className="flex-1 truncate text-left">Find a section…</span><kbd className="rounded-md border border-task-border bg-task-bg px-1.5 font-sans text-[10px] font-semibold">Ctrl K</kbd></> : null}
        </button>
      </div>

      <nav aria-label="Primary navigation" className="no-scrollbar flex-1 overflow-y-auto px-3 pb-3" onScroll={hideTooltip}>
        {groups.map((group) => (
          <div className="pt-2" key={group.id} role="group" aria-label={group.label}>
            {expanded
              ? <p aria-hidden className="px-3 pb-1 pt-1.5 text-[10px] font-semibold uppercase tracking-[0.18em] text-soft-grey">{group.label}</p>
              : <span aria-hidden className="mx-auto mb-1.5 mt-1 block h-px w-6 bg-task-border" />}
            <ul className="space-y-0.5">
              {group.items.map(({ Icon, ...item }) => {
                const selected = currentPage === item.id;
                const count = badges?.[item.id];
                return (
                  <li key={item.id}>
                    <button
                      aria-current={selected ? "page" : undefined}
                      aria-label={expanded ? undefined : count ? `${item.label}, ${count} open` : item.label}
                      className={cn(
                        "group relative flex min-h-10 w-full items-center gap-3 rounded-xl text-left text-sm transition-[background-color,color,box-shadow] duration-150 active:scale-[0.99]",
                        expanded ? "px-3" : "justify-center",
                        selected ? "bg-gold-sheen font-semibold text-on-gold shadow-gold" : "text-champagne hover:bg-gold/10 hover:text-gold-secondary",
                      )}
                      onBlur={hideTooltip}
                      onClick={() => { hideTooltip(); navigate(item.path); }}
                      onFocus={(event) => showTooltip(item.label, event.currentTarget)}
                      onMouseEnter={(event) => showTooltip(item.label, event.currentTarget)}
                      onMouseLeave={hideTooltip}
                      type="button"
                    >
                      <Icon className={cn("size-[18px] shrink-0 transition-colors", selected ? "text-on-gold" : "text-soft-grey group-hover:text-gold-secondary")} />
                      {expanded ? <span className="min-w-0 flex-1 truncate">{item.label}</span> : null}
                      {expanded ? <NavCountBadge count={count} label="open questions for you" /> : count ? <span aria-hidden className="absolute right-3 top-2 size-2 rounded-full bg-task-accent ring-2 ring-charcoal" /> : null}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      <div className={cn("m-3 mt-0 flex items-center gap-3 rounded-2xl border border-task-border bg-task-muted/60 p-2", !expanded && "justify-center")}>
        <span aria-hidden className="flex size-9 shrink-0 items-center justify-center rounded-full bg-gold/15 text-xs font-semibold text-gold-secondary">{initials(profileName)}</span>
        {expanded ? (
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-white">{profileName}</p>
            <p className="truncate text-[11px] font-semibold uppercase tracking-wider text-gold-secondary">{roleLabel}</p>
          </div>
        ) : <span className="sr-only">{profileName}, {roleLabel}</span>}
      </div>

      {tooltip ? (
        <span className="pointer-events-none absolute left-[5.5rem] z-50 h-7 whitespace-nowrap rounded-lg bg-obsidian px-2.5 text-xs font-semibold leading-7 text-white shadow-lift ring-1 ring-task-border duration-150 animate-in fade-in" role="tooltip" style={{ top: tooltip.top - 14 }}>
          {tooltip.label}
        </span>
      ) : null}
    </aside>
  );
}
