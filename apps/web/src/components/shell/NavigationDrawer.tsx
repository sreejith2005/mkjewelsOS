import { useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { ChevronDown, ChevronLeft, Gem, LogOut, Search, SlidersHorizontal, X } from "lucide-react";
import { Button } from "@/components/ui";
import { groupNavigation, orderSidebarItems, sidebarItemKey, type PageId } from "@jewelos/core";
import { initials } from "@/lib/format";
import { useIsMobile } from "@/lib/useMediaQuery";
import { cn } from "@/lib/utils";
import { navItemSelected, type ShellNavChild, type ShellNavItem } from "./ApplicationShell";
import { NavCountBadge } from "./NavCountBadge";
import { SidebarOrderEditor } from "./SidebarOrderEditor";
import type { SidebarOrder } from "./useSidebarOrder";

export function NavigationDrawer({
  badges,
  branchName,
  currentPage,
  descriptions,
  items,
  logoUrl,
  onClose,
  onLogout,
  onNavigate,
  onOpenSearch,
  profileName,
  roleLabel,
  docked = false,
  compact = false,
  sidebarOrder,
}: {
  /** Counts shown next to items, by item id. */
  badges?: Readonly<Record<string, number>> | undefined;
  branchName: string;
  currentPage: PageId;
  descriptions?: ReadonlyMap<PageId, string>;
  items: readonly ShellNavItem[];
  logoUrl: string;
  onClose: () => void;
  onLogout: () => Promise<void>;
  onNavigate: (path: string) => void;
  onOpenSearch: () => void;
  profileName: string;
  roleLabel: string;
  /**
   * Focus on a computer: the same menu kept open beside the page as a sidebar
   * (no backdrop, no focus trap, the page stays usable). `onClose` hides it.
   */
  docked?: boolean;
  /** With `docked`: icons only, a narrow dock (Settings > Appearance > Sidebar: Dock). */
  compact?: boolean;
  sidebarOrder?: SidebarOrder;
}) {
  const phone = useIsMobile();
  const mobile = phone && !docked;
  const drawerRef = useRef<HTMLElement>(null);
  const restoreFocusRef = useRef<HTMLElement | null>(null);
  const titleId = useId();
  const [editingOrder, setEditingOrder] = useState(false);
  const editorOpen = useRef(false);
  const showEditor = (open: boolean) => {
    editorOpen.current = open;
    setEditingOrder(open);
  };
  const groups = mobile ? [] : groupNavigation(items);
  const defaultItems = mobile ? items.filter(({ id }) => id !== "notifications") : groups.flatMap((group) => group.items);
  const customOrder = sidebarOrder?.order;
  const orderedItems = orderSidebarItems(defaultItems, customOrder ?? []);

  useEffect(() => {
    if (docked) return;
    restoreFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const frame = window.requestAnimationFrame(() => drawerRef.current?.focus());
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || editorOpen.current) return;
      event.preventDefault();
      onClose();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      window.cancelAnimationFrame(frame);
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previousOverflow;
      restoreFocusRef.current?.focus();
    };
  }, [docked, onClose]);

  const trapFocus = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.key !== "Tab" || !drawerRef.current) return;
    const focusable = [...drawerRef.current.querySelectorAll<HTMLElement>(
      'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])',
    )].filter((element) => element.offsetParent !== null);
    const first = focusable[0];
    const last = focusable.at(-1);
    if (!first || !last) return;
    if (event.shiftKey && (document.activeElement === first || document.activeElement === drawerRef.current)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  const select = (path: string) => {
    if (!docked) onClose();
    onNavigate(path);
  };

  // Groups opened by the person stay open on this device. The group of the page on screen opens with the menu, and
  // every group's heading then opens and closes it (owner 2026-12-17: the page's own group must close too).
  const [opened, setOpened] = useState<ReadonlySet<string>>(() => {
    const groups = new Set(savedOpenGroups());
    for (const item of items) if (item.children?.some((child) => child.selected) && navItemSelected(item, currentPage)) groups.add(item.navKey ?? item.id);
    return groups;
  });
  const toggle = (key: string) => setOpened((value) => {
    const next = new Set(value);
    if (next.has(key)) next.delete(key); else next.add(key);
    try { window.localStorage.setItem(OPEN_GROUPS_KEY, JSON.stringify([...next])); } catch { /* optional convenience */ }
    return next;
  });

  const renderChild = (child: ShellNavChild, preload?: () => void) => {
    const { Icon } = child;
    return (
      <button aria-current={child.selected ? "page" : undefined} className={cn(
        "group flex w-full items-center gap-2.5 text-left transition-colors",
        mobile ? "min-h-11 rounded-xl px-2.5 text-sm" : "min-h-9 rounded-lg px-3 text-[13px]",
        child.selected ? "bg-gold/15 font-semibold text-task-text" : "text-task-text-muted hover:bg-task-muted hover:text-task-text",
      )} onClick={() => select(child.path)} onFocus={preload} onPointerEnter={preload} onTouchStart={preload} type="button">
        <Icon aria-hidden className={cn("size-4 shrink-0", child.selected ? "text-gold-secondary" : "text-soft-grey group-hover:text-gold-secondary")} />
        <span className="min-w-0 flex-1 truncate">{child.label}</span>
      </button>
    );
  };

  const renderItem = (item: ShellNavItem) => {
    if (item.children?.length) return renderGroup(item, item.children);
    const { Icon, id, label, path } = item;
    const selected = navItemSelected(item, currentPage);
    const description = item.description ?? descriptions?.get(id);
    return (
      <button
        aria-current={selected ? "page" : undefined}
        className={cn(
          "group flex w-full items-center gap-3 text-left transition-colors",
          mobile
            ? "min-h-14 rounded-2xl px-2.5 py-2 active:bg-task-muted"
            : "relative min-h-10 rounded-xl px-3 text-sm transition-[background-color,color,box-shadow] duration-150 active:scale-[0.99]",
          mobile
            ? (selected ? "bg-gold/10 text-task-text" : "text-task-text hover:bg-task-muted")
            : (selected ? "bg-gold-sheen font-semibold text-on-gold shadow-gold" : "text-champagne hover:bg-gold/10 hover:text-gold-secondary"),
        )}
        onClick={() => select(path)}
        title={docked && compact ? label : undefined}
        // Downloads the section's code when the person shows intent, instead of every section at startup.
        onFocus={item.preload}
        onPointerEnter={item.preload}
        onTouchStart={item.preload}
        type="button"
      >
        {mobile ? (
          <span className={cn("flex size-10 shrink-0 items-center justify-center rounded-xl transition-colors", selected ? "bg-gold-sheen text-on-gold shadow-gold" : "bg-task-muted text-task-text-muted group-hover:text-gold-secondary")}>
            <Icon aria-hidden className="size-5" />
          </span>
        ) : (
          <Icon aria-hidden className={cn("size-[18px] shrink-0 transition-colors", selected ? "text-on-gold" : "text-soft-grey group-hover:text-gold-secondary")} />
        )}
        <span className="min-w-0 flex-1">
          <span className={cn("block truncate", mobile && "text-sm font-semibold")}>{label}</span>
          {mobile && description ? <span className="block truncate text-xs text-task-text-muted">{description}</span> : null}
        </span>
        <NavCountBadge count={badges?.[id]} label="open questions for you" />
        {mobile && selected ? <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-gold" /> : null}
      </button>
    );
  };

  const renderGroup = (item: ShellNavItem, children: readonly ShellNavChild[]) => {
    const { Icon, label } = item;
    const key = item.navKey ?? item.id;
    const active = navItemSelected(item, currentPage) && children.some((child) => child.selected);
    const open = opened.has(key);
    const listId = `nav-group-${key}`;
    return (
      <div>
        <button aria-controls={listId} aria-expanded={open} className={cn(
          "group flex w-full items-center gap-3 text-left transition-colors",
          mobile ? "min-h-14 rounded-2xl px-2.5 py-2 text-task-text hover:bg-task-muted" : "min-h-10 rounded-xl px-3 text-sm text-champagne hover:bg-gold/10 hover:text-gold-secondary",
          active && "font-semibold",
        )} onClick={() => toggle(key)} title={docked && compact ? label : undefined} type="button">
          {mobile ? (
            <span className={cn("flex size-10 shrink-0 items-center justify-center rounded-xl", active ? "bg-gold/15 text-gold-secondary" : "bg-task-muted text-task-text-muted")}><Icon aria-hidden className="size-5" /></span>
          ) : <Icon aria-hidden className={cn("size-[18px] shrink-0", active ? "text-gold-secondary" : "text-soft-grey group-hover:text-gold-secondary")} />}
          <span className={cn("min-w-0 flex-1 truncate", mobile && "text-sm font-semibold")}>{label}</span>
          <ChevronDown aria-hidden className={cn("nav-chevron size-4 shrink-0 text-task-text-muted transition-transform motion-reduce:transition-none", open && "rotate-180")} />
        </button>
        {open ? (
          <ul aria-label={label} className={cn("mt-0.5 space-y-0.5 border-l border-task-border", mobile ? "ml-7 pl-2" : "ml-5 pl-2")} id={listId}>
            {children.map((child) => <li key={child.key}>{renderChild(child, item.preload)}</li>)}
          </ul>
        ) : null}
      </div>
    );
  };

  const Panel = docked ? "aside" : "section";
  const customizeButton = sidebarOrder ? (
    <Button aria-label="Customize sidebar" aria-haspopup="dialog"
      className={cn("shrink-0 rounded-xl p-0 text-task-text-muted", mobile ? "size-11" : compact ? "w-7" : "w-10")}
      onClick={() => showEditor(true)} title="Customize sidebar" type="button" variant="ghost">
      <SlidersHorizontal aria-hidden className="size-4" />
    </Button>
  ) : null;
  return (
    <div className={docked ? "contents" : "fixed inset-0 z-[80]"}>
      {docked ? null : <div aria-hidden className="absolute inset-0 bg-obsidian/70 backdrop-blur-sm duration-200 animate-in fade-in motion-reduce:animate-none" onClick={onClose} />}
      <Panel
        aria-labelledby={titleId}
        aria-hidden={editingOrder || undefined}
        aria-modal={docked ? undefined : true}
        data-focus-sidebar={docked ? "" : undefined}
        data-compact={docked && compact ? "" : undefined}
        className={cn(
          "flex flex-col border-task-border duration-300 ease-out animate-in slide-in-from-left motion-reduce:animate-none",
          mobile ? "relative h-full w-[min(20rem,calc(100vw_-_2.5rem))] border-r bg-task-bg text-task-text shadow-2xl"
            : docked ? cn("fixed inset-y-3 left-3 z-40 rounded-[1.75rem] border", compact ? "w-[4.5rem]" : "w-64")
            : "absolute inset-y-3 left-3 w-64 rounded-3xl border bg-charcoal/85 shadow-lift backdrop-blur-xl supports-[backdrop-filter]:bg-charcoal/70",
        )}
        id={docked ? "navigation-sidebar" : "navigation-drawer"}
        onKeyDown={docked ? undefined : trapFocus}
        ref={drawerRef}
        role={docked ? undefined : "dialog"}
        tabIndex={docked ? undefined : -1}
      >
        {mobile ? (
          <header className="relative px-4 pb-4 pt-[max(1rem,env(safe-area-inset-top))]">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <img alt="MK Jewels" className="h-4 w-auto" src={logoUrl} />
                <h2 className="mt-1.5 text-[11px] font-semibold uppercase tracking-[0.2em] text-task-text-muted" id={titleId}>Navigation</h2>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                {customizeButton}
                <Button aria-label="Close navigation" className="size-11 p-0 text-task-text-muted hover:bg-task-muted hover:text-task-text" onClick={onClose} variant="ghost">
                  <X aria-hidden />
                </Button>
              </div>
            </div>
            <div className="mt-4 flex items-center gap-3 rounded-2xl border border-task-border bg-task-muted/70 p-3">
              <span aria-hidden className="flex size-11 shrink-0 items-center justify-center rounded-full bg-gold-sheen text-sm font-bold text-on-gold shadow-gold">{initials(profileName)}</span>
              <span className="min-w-0">
                <span className="block truncate text-sm font-semibold text-task-text">{profileName}</span>
                <span className="mt-0.5 block truncate text-xs text-task-text-muted">{roleLabel} &middot; {branchName}</span>
              </span>
            </div>
            <span aria-hidden className="gold-rule absolute inset-x-0 bottom-0 h-px opacity-60" />
          </header>
        ) : (
          <>
            <h2 className="sr-only" id={titleId}>Navigation</h2>
            <div className="flex items-center gap-3 px-3 pb-2 pt-4">
              <button aria-label="MK Jewels, go to Home" className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-gold-sheen text-on-gold shadow-gold transition-transform hover:scale-[1.03]" onClick={() => select("/")} type="button">
                <Gem aria-hidden className="size-5" />
              </button>
              <div className="min-w-0">
                <p className="truncate font-display text-lg font-semibold leading-tight text-white">MK Jewels</p>
                <p className="truncate text-xs text-soft-grey">{branchName}</p>
              </div>
            </div>
            <button aria-label={docked ? "Hide menu" : "Close navigation"} className="absolute -right-3 top-7 flex size-6 items-center justify-center rounded-full border border-task-border bg-task-bg text-task-text-muted shadow-card transition-colors hover:text-gold-secondary" onClick={onClose} title={docked ? "Hide menu" : "Close navigation"} type="button">
              <ChevronLeft aria-hidden className="size-3.5" />
            </button>
            <div className={cn("flex items-center gap-1 pb-2", compact ? "px-1" : "px-3")}>
              <button aria-label="Find a section" aria-keyshortcuts="Control+K Meta+K" className="flex min-h-10 flex-1 items-center gap-2 rounded-xl border border-task-border bg-task-muted/70 px-3 text-sm text-task-text-muted transition-colors hover:border-gold/40 hover:text-task-text" onClick={onOpenSearch} type="button">
                <Search aria-hidden className="size-4 shrink-0" />
                <span className="flex-1 truncate text-left">Find a section&hellip;</span>
                <kbd className="rounded-md border border-task-border bg-task-bg px-1.5 font-sans text-[10px] font-semibold">Ctrl K</kbd>
              </button>
              {customizeButton}
            </div>
          </>
        )}
        <nav aria-label="Application navigation" className={cn("min-h-0 flex-1 overflow-y-auto overscroll-contain", mobile ? "p-3" : "no-scrollbar px-3 pb-3")}>
          {mobile || customOrder?.length ? (
            <ul className={mobile ? "space-y-1" : "space-y-0.5"}>
              {orderedItems.map((item) => <li key={sidebarItemKey(item)}>{renderItem(item)}</li>)}
            </ul>
          ) : groups.map((group) => (
            <div aria-label={group.label} className="pt-2" key={group.id} role="group">
              <p aria-hidden className="px-3 pb-1 pt-1.5 text-[10px] font-semibold uppercase tracking-[0.18em] text-soft-grey">{group.label}</p>
              <ul className="space-y-0.5">
                {group.items.map((item) => <li key={item.navKey ?? item.id}>{renderItem(item)}</li>)}
              </ul>
            </div>
          ))}
        </nav>
        {mobile ? (
          <div className="shrink-0 border-t border-task-border p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
            <Button className="w-full border-task-border bg-task-bg text-task-overdue hover:border-task-overdue/40 hover:bg-task-overdue/5" onClick={() => void onLogout()} variant="secondary">
              <LogOut aria-hidden />Sign out
            </Button>
          </div>
        ) : (
          <div className="m-3 mt-0 flex shrink-0 items-center gap-3 rounded-2xl border border-task-border bg-task-muted/60 p-2">
            <span aria-hidden className="flex size-9 shrink-0 items-center justify-center rounded-full bg-gold/15 text-xs font-semibold text-gold-secondary">{initials(profileName)}</span>
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-white">{profileName}</p>
              <p className="truncate text-[11px] font-semibold uppercase tracking-wider text-gold-secondary">{roleLabel}</p>
            </div>
          </div>
        )}
      </Panel>
      {editingOrder && sidebarOrder ? <SidebarOrderEditor drawerModal={!docked} items={defaultItems} preference={sidebarOrder} onClose={() => showEditor(false)} /> : null}
    </div>
  );
}

const OPEN_GROUPS_KEY = "jewelos.nav-open-groups";
/** The menu groups this person left open on this device. */
function savedOpenGroups(): ReadonlySet<string> {
  try {
    const value: unknown = JSON.parse(window.localStorage.getItem(OPEN_GROUPS_KEY) ?? "[]");
    return new Set(Array.isArray(value) ? value.filter((key): key is string => typeof key === "string") : []);
  } catch { return new Set(); }
}
