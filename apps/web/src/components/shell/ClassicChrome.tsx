import { useEffect, useRef, useState, type ReactNode } from "react";
import { groupNavigation, orderSidebarItems, type PageId } from "@jewelos/core";
import { Bell, CheckCircle2, DotsNine, Home, MoreHorizontal, Phone, Plus, Search, Sparkles, X, type IconType } from "@/components/icons";
import { Avatar, IconTile, type Tone } from "@/components/kit";
import { cn } from "@/lib/utils";
import { navItemSelected, type ShellNavItem } from "./ApplicationShell";
import type { SectionTab } from "./sectionChrome";

/**
 * Classic's frame (premium design, docs/design/premium): on a computer a dark rail of sections and one top bar with the
 * section's pages; on a phone a top bar and a bottom bar. Inside a section that has pages, the bottom bar shows those
 * pages, and the nine dots open every section. `nav` is the menu App already resolved; nothing here decides access.
 */

const PAGE_TONE: Partial<Record<PageId, Tone>> = {
  home: "gold", dashboard: "gold", reports: "gold", checklist_tasks: "slate", task_templates: "slate", fms_builder: "slate", forms_library: "amber",
  crm: "rose", calls: "green", marketing: "amber", sales_recording: "rose", attendance: "amber", availability: "green", users: "slate",
  notifications: "gold", ask_kiara: "dark", dropdown_master: "slate", settings: "slate",
};
export const pageTone = (id: PageId): Tone => PAGE_TONE[id] ?? "slate";

const itemKey = (item: ShellNavItem) => item.navKey ?? item.id;
/** Every section in the company's order; alerts have their own place in the bars. */
export function railItems(nav: readonly ShellNavItem[], order: readonly string[] | null | undefined): readonly ShellNavItem[] {
  const items = groupNavigation(nav).flatMap((group) => group.items).filter((item) => item.id !== "notifications");
  return order?.length ? orderSidebarItems(items, order) : items;
}

export function SectionRail({ badges, currentPage, drawerOpen, logoUrl, nav, navigate, onOpenMenu, order }: Readonly<{
  badges?: Readonly<Record<string, number>> | undefined; currentPage: PageId; drawerOpen: boolean; logoUrl: string; nav: readonly ShellNavItem[]; navigate: (path: string) => void; onOpenMenu: () => void; order: readonly string[] | null | undefined;
}>) {
  const list = useRef<HTMLDivElement>(null);
  // The section on screen is in view when the rail is longer than the window.
  useEffect(() => { list.current?.querySelector<HTMLElement>("[aria-current]")?.scrollIntoView?.({ block: "nearest" }); }, [currentPage]);
  return (
    <nav aria-label="Main sections" className="fixed inset-y-0 left-0 z-30 hidden w-[5.75rem] flex-col bg-hero px-1.5 pb-3 pt-4 text-hero-text dark:border-r dark:border-task-border md:flex">
      <button aria-label="MK Jewels, go to Home" className="mx-auto mb-3 flex min-h-11 w-full items-center justify-center rounded-xl px-2 hover:bg-hero-text/10" onClick={() => navigate("/")} type="button"><img alt="" className="h-auto w-full max-w-[4.25rem]" src={logoUrl} /></button>
      <div className="no-scrollbar min-h-0 flex-1 space-y-1 overflow-y-auto overscroll-contain" ref={list}>
        {railItems(nav, order).map((item) => {
          const selected = navItemSelected(item, currentPage);
          const Icon = item.Icon;
          const count = badges?.[item.id];
          return <button aria-current={selected ? "page" : undefined} className={cn("flex w-full flex-col items-center gap-1 rounded-xl px-0.5 py-1.5 text-center text-xs leading-[0.9375rem] transition-colors", selected ? "font-bold text-hero-text" : "font-medium text-hero-muted hover:bg-hero-text/10 hover:text-hero-text")} key={itemKey(item)} onClick={() => navigate(item.path)} onFocus={item.preload} onPointerEnter={item.preload} type="button">
            <span className={cn("relative grid h-[2.125rem] w-[3.25rem] place-items-center rounded-xl", selected && "bg-hero-gold text-on-gold")}><Icon size={23} weight={selected ? "fill" : "regular"} />{count ? <CountDot count={count} /> : null}</span>
            <span className="max-w-full break-words">{item.label}</span>
          </button>;
        })}
      </div>
      <button aria-expanded={drawerOpen} aria-haspopup="dialog" aria-label="All apps" className="mt-2 flex w-full flex-col items-center gap-1 rounded-xl py-2 text-xs font-medium text-hero-muted hover:bg-hero-text/10 hover:text-hero-text" onClick={onOpenMenu} type="button"><DotsNine size={24} />All apps</button>
    </nav>
  );
}

function CountDot({ count }: Readonly<{ count: number }>) {
  return <span className="absolute -right-0.5 -top-1 min-w-4 rounded-full bg-hero px-1 text-center text-[11px] font-bold leading-4 text-hero-text ring-2 ring-task-bg dark:bg-gold dark:text-on-gold">{count > 99 ? "99+" : count}</span>;
}

export function ClassicTopBar({ account, bell, current, currentPage, developerRow, drawerOpen, greeting, kiaraBadge = 0, onNewTask, onOpenKiara, onOpenMenu, onSearch, profileName, tabs, title }: Readonly<{
  account: ReactNode; bell: ReactNode; current: ShellNavItem | undefined; currentPage: PageId; developerRow?: ReactNode; drawerOpen: boolean; greeting: string; kiaraBadge?: number | undefined; onOpenKiara?: (() => void) | undefined; onNewTask?: (() => void) | undefined;
  onOpenMenu: () => void; onSearch: () => void; profileName: string; tabs: readonly SectionTab[]; title: string;
}>) {
  const home = currentPage === "home";
  return (
    <header className="sticky top-0 z-30 bg-obsidian pl-[max(0.5rem,env(safe-area-inset-left))] pr-[max(0.5rem,env(safe-area-inset-right))] pt-[env(safe-area-inset-top)] md:border-b md:border-task-border md:bg-task-bg md:px-4 lg:px-6">
      <div className="flex h-14 min-w-0 items-center gap-1 md:h-16 md:gap-3">
        <button aria-controls={drawerOpen ? "navigation-drawer" : undefined} aria-expanded={drawerOpen} aria-haspopup="dialog" aria-label="Open navigation" className={cn("grid size-11 shrink-0 place-items-center rounded-full text-task-text hover:bg-task-text/5 md:hidden", home && "hidden")} onClick={onOpenMenu} type="button"><DotsNine size={24} /></button>
        {home ? <span className="ml-2 mr-1 md:hidden"><Avatar name={profileName} size={42} tone="gold" /></span> : null}
        {current ? <IconTile className="hidden md:grid" icon={current.Icon as IconType} size={40} tone={pageTone(current.id)} /> : null}
        <div className="min-w-0 flex-1 md:flex-none">
          {home ? <p className="truncate text-[13px] leading-4 text-task-text-muted md:hidden">{greeting}</p> : null}
          <p className="truncate text-xl font-extrabold leading-7 tracking-[-0.02em] text-task-text md:text-2xl">{home ? <><span className="md:hidden">{profileName}</span><span className="hidden md:inline">{title}</span></> : title}</p>
        </div>
        {tabs.length ? <div className="hidden min-w-0 flex-1 xl:block"><SectionPills tabs={tabs} title={title} /></div> : <span className="hidden flex-1 md:block" />}
        {tabs.length ? <span className="hidden flex-1 md:block xl:hidden" /> : null}
        <button aria-keyshortcuts="Control+K Meta+K" aria-label="Find a section" className={cn("size-11 shrink-0 place-items-center rounded-full text-task-text hover:bg-task-text/5 md:flex md:h-10 md:w-auto md:items-center md:gap-2 md:bg-obsidian md:px-3.5 md:text-sm md:text-task-text-muted md:ring-1 md:ring-inset md:ring-task-border 2xl:w-64", tabs.length ? "hidden" : "grid")} onClick={onSearch} type="button"><Search size={20} /><span className="hidden 2xl:inline">Search</span><kbd className="ml-auto hidden font-sans text-xs font-semibold 2xl:inline">Ctrl K</kbd></button>
        {onOpenKiara ? <button aria-label={kiaraBadge ? `Ask Kiara, ${kiaraBadge} questions waiting for you` : "Ask Kiara"} className="relative grid size-11 shrink-0 place-items-center rounded-full text-task-text hover:bg-task-text/5" onClick={onOpenKiara} title="Ask Kiara" type="button"><Sparkles size={22} weight="duotone" />{kiaraBadge ? <CountDot count={kiaraBadge} /> : null}</button> : null}
        {onNewTask ? <button className="hidden h-10 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full bg-gold pl-3.5 pr-4 text-sm font-bold text-on-gold hover:brightness-105 md:inline-flex" onClick={onNewTask} type="button"><Plus size={18} />New task</button> : null}
        {bell}
        <span className={home ? "hidden md:block" : "hidden md:block"}>{account}</span>
      </div>
      {tabs.length ? <div className="hidden pb-2 md:block xl:hidden"><SectionPills tabs={tabs} title={title} /></div> : null}
      {developerRow ? <div className="border-t border-task-border px-2 py-2 md:px-0">{developerRow}</div> : null}
    </header>
  );
}

function SectionPills({ tabs, title }: Readonly<{ tabs: readonly SectionTab[]; title: string }>) {
  const row = useRef<HTMLElement>(null);
  const chosen = tabs.find((tab) => tab.selected)?.key;
  useEffect(() => { row.current?.querySelector<HTMLElement>("[aria-current]")?.scrollIntoView?.({ block: "nearest", inline: "nearest" }); }, [chosen]);
  return <nav aria-label={`${title} pages`} className="scroll-x no-scrollbar flex gap-0.5" ref={row}>{tabs.map((tab) => (
    <button aria-current={tab.selected ? "page" : undefined} className={cn("inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3.5 text-sm", tab.selected ? "bg-hero font-bold text-hero-text dark:bg-gold dark:text-on-gold" : "font-medium text-task-text hover:bg-task-text/5")} key={tab.key} onClick={tab.onSelect} title={tab.short ? tab.label : undefined} type="button">{tab.short ?? tab.label}{tab.badge ? <span className={cn("min-w-5 rounded-full px-1.5 text-center text-xs font-bold leading-5 tabular-nums", tab.selected ? "bg-hero-text/20" : "bg-tint-rose text-tint-rose-ink")}>{tab.badge > 99 ? "99+" : tab.badge}</span> : null}</button>
  ))}</nav>;
}

const TASK_PAGES: ReadonlySet<PageId> = new Set<PageId>(["checklist_tasks"]);
/** Home, Tasks, one everyday section, Alerts, All apps: only what the person may open. */
export function mainDestinations({ alerts, currentPage, menuOpen, nav, navigate, onOpenMenu }: Readonly<{ alerts?: number | undefined; currentPage: PageId; menuOpen: boolean; nav: readonly ShellNavItem[]; navigate: (path: string) => void; onOpenMenu: () => void }>): readonly SectionTab[] {
  const find = (id: PageId) => nav.find((item) => item.id === id);
  const go = (item: ShellNavItem, label: string, Icon: IconType, badge?: number): SectionTab => ({ key: item.id, label, Icon, badge, selected: !menuOpen && (item.id === currentPage || (item.id === "checklist_tasks" && TASK_PAGES.has(currentPage))), onSelect: () => navigate(item.path) });
  const [home, tasks, notifications] = [find("home"), find("checklist_tasks"), find("notifications")];
  // Calls for the people who call; the others get the section they use every day instead.
  const everyday = find("calls") ?? find("attendance") ?? find("crm") ?? find("reports");
  return [
    ...(home ? [go(home, "Home", Home)] : []),
    ...(tasks ? [go(tasks, "Tasks", CheckCircle2)] : []),
    ...(everyday ? [go(everyday, everyday.label, everyday.id === "calls" ? Phone : everyday.Icon as IconType)] : []),
    ...(notifications ? [go(notifications, "Alerts", Bell, alerts)] : []),
    { key: "all", label: "All apps", Icon: DotsNine, selected: menuOpen, onSelect: onOpenMenu },
  ];
}

const BAR_ACCENT: Readonly<Record<Tone, string>> = {
  gold: "bg-tint-gold text-tint-gold-ink", slate: "bg-tint-gold text-tint-gold-ink", dark: "bg-tint-gold text-tint-gold-ink",
  green: "bg-tint-green text-tint-green-ink", rose: "bg-tint-rose text-tint-rose-ink", amber: "bg-tint-green text-tint-green-ink",
};
/** The phone's bottom bar. More than five pages: the last place opens the rest. */
export function PhoneTabBar({ tabs, tone, label, moreOpenInitially = false }: Readonly<{ tabs: readonly SectionTab[]; tone: Tone; label: string; moreOpenInitially?: boolean }>) {
  const [more, setMore] = useState(moreOpenInitially);
  const overflow = tabs.length > 5;
  const ordered = [...tabs].sort((a, b) => (a.phoneOrder ?? 4) - (b.phoneOrder ?? 4));
  const shown = overflow ? ordered.slice(0, 4) : tabs;
  const rest = overflow ? ordered.slice(4) : [];
  const inRest = rest.find((tab) => tab.selected);
  const signature = tabs.find((tab) => tab.selected)?.key;
  useEffect(() => setMore(false), [signature, label]);
  return (
    <>
      {more ? <MoreSheet label={label} onClose={() => setMore(false)} tabs={rest} tone={tone} /> : null}
      <nav aria-label="Mobile navigation" className="fixed inset-x-0 bottom-0 z-40 border-t border-task-border bg-task-bg pb-[env(safe-area-inset-bottom)] md:hidden">
        <div className="mx-auto grid max-w-lg px-1.5 py-1.5" style={{ gridTemplateColumns: `repeat(${shown.length + (overflow ? 1 : 0)}, minmax(0, 1fr))` }}>
          {shown.map((tab) => <TabButton accent={BAR_ACCENT[tone]} key={tab.key} tab={tab} />)}
          {overflow ? <TabButton accent={BAR_ACCENT[tone]} expanded={more} tab={{ key: "more", label: inRest?.short ?? inRest?.label ?? "More", Icon: inRest?.Icon ?? MoreHorizontal, selected: Boolean(inRest), badge: rest.reduce((sum, tab) => sum + (tab.selected ? 0 : tab.badge ?? 0), 0) || undefined, onSelect: () => setMore((open) => !open) }} /> : null}
        </div>
      </nav>
    </>
  );
}

function TabButton({ accent, expanded, tab }: Readonly<{ accent: string; expanded?: boolean; tab: SectionTab }>) {
  const opensMenu = expanded !== undefined || tab.key === "all";
  return <button aria-current={tab.selected && !opensMenu ? "page" : undefined} aria-expanded={opensMenu ? expanded ?? tab.selected : undefined} className={cn("flex min-h-[3.25rem] min-w-0 flex-col items-center justify-center gap-1 rounded-2xl text-xs leading-[0.875rem]", tab.selected ? "font-bold text-task-text" : "font-medium text-task-text-muted")} onClick={tab.onSelect} type="button">
    <span className={cn("relative grid h-8 w-[3.75rem] place-items-center rounded-full transition-colors duration-150 motion-reduce:transition-none", tab.selected && accent)}><tab.Icon size={24} weight={tab.selected ? "fill" : "regular"} />{tab.badge ? <span className="absolute right-0.5 top-0"><span className="block min-w-4 rounded-full bg-hero px-1 text-center text-[11px] font-bold leading-4 text-hero-text dark:bg-gold dark:text-on-gold">{tab.badge > 99 ? "99+" : tab.badge}</span></span> : null}</span>
    <span className="max-w-full truncate">{tab.short ?? tab.label}</span>
  </button>;
}

function MoreSheet({ label, onClose, tabs, tone }: Readonly<{ label: string; onClose: () => void; tabs: readonly SectionTab[]; tone: Tone }>) {
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const before = document.activeElement;
    panel.current?.querySelector<HTMLElement>("button")?.focus();
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") { event.preventDefault(); onClose(); } };
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("keydown", onKey); if (before instanceof HTMLElement) before.focus(); };
  }, [onClose]);
  return <div className="fixed inset-0 z-[39] md:hidden">
    <div aria-hidden className="absolute inset-0 bg-hero/45 duration-150 animate-in fade-in motion-reduce:animate-none" onClick={onClose} />
    <div aria-label={`More ${label} pages`} className="absolute inset-x-0 bottom-0 max-h-[80dvh] overflow-y-auto rounded-t-[1.75rem] bg-task-bg px-4 pb-[calc(5.25rem+env(safe-area-inset-bottom))] pt-4 shadow-lift duration-200 animate-in slide-in-from-bottom-8 motion-reduce:animate-none" ref={panel} role="dialog">
      <div className="mb-1 flex items-center justify-between"><p className="text-lg font-extrabold tracking-[-0.02em] text-task-text">{label}</p><button aria-label="Close" className="grid size-11 place-items-center rounded-full text-task-text-muted hover:bg-task-muted" onClick={onClose} type="button"><X size={20} /></button></div>
      <ul>{tabs.map((tab) => <li key={tab.key}><button aria-current={tab.selected ? "page" : undefined} className={cn("flex min-h-14 w-full items-center gap-3 rounded-2xl px-2 text-left text-[15px] font-semibold text-task-text", tab.selected ? "bg-tint-gold" : "hover:bg-task-muted")} onClick={() => { onClose(); tab.onSelect(); }} type="button"><IconTile icon={tab.Icon} size={40} tone={tone} /><span className="flex-1">{tab.label}</span>{tab.badge ? <span className="rounded-full bg-tint-rose px-2 text-xs font-bold leading-5 text-tint-rose-ink">{tab.badge}</span> : null}</button></li>)}</ul>
    </div>
  </div>;
}
