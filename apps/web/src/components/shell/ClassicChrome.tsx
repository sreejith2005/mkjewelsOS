import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import type { PageId } from "@jewelos/core";
import { CheckCircle2, DotsNine, Home, Menu, Phone, Plus, Search, Sparkles, type IconType } from "@/components/icons";
import { IconTile, type Tone } from "@/components/kit";
import { PersonAvatar } from "@/features/profile/PersonAvatar";
import { cn } from "@/lib/utils";
import type { ShellNavItem } from "./ApplicationShell";
import { hasPages, type SectionTab } from "./sectionChrome";
import { PagesButton, TabSheet } from "./SectionPages";

/**
 * Classic's frame (premium design, docs/design/premium; sidebar as the owner asked on 2026-12-23): on a computer one top
 * bar with the section's pages, whose menu button opens the sidebar over the page; on a phone a top bar and a bottom bar.
 * The phone's bottom bar is the same on every page (owner 2026-12-30): Home, Tasks, Calls, CRM, All apps. Alerts are the bell of the top bar. A section's own
 * pages open from the menu button at the top left. `nav` is the menu App already resolved; nothing here decides access.
 */

const PAGE_TONE: Partial<Record<PageId, Tone>> = {
  home: "gold", dashboard: "gold", reports: "gold", checklist_tasks: "slate", task_templates: "slate", fms_builder: "slate", forms_library: "amber",
  crm: "rose", calls: "green", marketing: "amber", sales_recording: "rose", attendance: "amber", availability: "green", users: "slate",
  notifications: "gold", ask_kiara: "dark", dropdown_master: "slate", settings: "slate", training: "gold",
};
export const pageTone = (id: PageId): Tone => PAGE_TONE[id] ?? "slate";

function CountDot({ count }: Readonly<{ count: number }>) {
  return <span className="absolute -right-0.5 -top-1 min-w-4 rounded-full bg-hero px-1 text-center text-[11px] font-bold leading-4 text-hero-text ring-2 ring-task-bg dark:bg-gold dark:text-on-gold">{count > 99 ? "99+" : count}</span>;
}

export function ClassicTopBar({ account, bell, current, currentPage, developerRow, drawerOpen, greeting, kiaraBadge = 0, onNewTask, onOpenKiara, onOpenMenu, onSearch, profileId, profileName, tabs, themeToggle, title }: Readonly<{
  account: ReactNode; bell: ReactNode; current: ShellNavItem | undefined; currentPage: PageId; developerRow?: ReactNode; drawerOpen: boolean; greeting: string; kiaraBadge?: number | undefined; onOpenKiara?: (() => void) | undefined; onNewTask?: (() => void) | undefined;
  onOpenMenu: () => void; onSearch: () => void; profileId: string; profileName: string; tabs: readonly SectionTab[]; themeToggle: ReactNode; title: string;
}>) {
  const home = currentPage === "home";
  // The button of a tab with pages needs room, so the search field stays an icon a little longer.
  const roomy = !tabs.some(hasPages);
  // Phone: the menu button opens the section's own pages; a section without any opens every section, as on a computer.
  const [pagesOpen, setPagesOpen] = useState(false);
  const closePages = useCallback(() => setPagesOpen(false), []);
  useEffect(() => { setPagesOpen(false); }, [currentPage]);
  const ownPages = tabs.length > 1;
  const chosen = tabs.find((tab) => tab.selected);
  const waiting = tabs.some((tab) => !tab.selected && tab.badge);
  return (<>
    {pagesOpen && ownPages ? <TabSheet label={title} left name={`${title} pages`} onClose={closePages} tabs={tabs} tone={pageTone(currentPage)} /> : null}
    <header className="sticky top-0 z-30 bg-obsidian pl-[max(0.5rem,env(safe-area-inset-left))] pr-[max(0.5rem,env(safe-area-inset-right))] pt-[env(safe-area-inset-top)] md:border-b md:border-task-border md:bg-task-bg md:px-4 lg:px-6">
      <div className="flex h-14 min-w-0 items-center md:h-16 md:gap-3">
        {ownPages ? <button aria-description={waiting ? "Work is waiting" : undefined} aria-expanded={pagesOpen} aria-haspopup="dialog" aria-label={`${title} pages, open the list`} className="relative grid size-11 shrink-0 place-items-center rounded-full text-task-text hover:bg-task-text/5 md:hidden" onClick={() => setPagesOpen(true)} type="button"><Menu size={24} />{waiting ? <span aria-hidden className="absolute right-1.5 top-1.5 size-2 rounded-full bg-gold ring-2 ring-task-bg" /> : null}</button> : null}
        <button aria-controls={drawerOpen ? "navigation-drawer" : undefined} aria-expanded={drawerOpen} aria-haspopup="dialog" aria-label="Open navigation" className={cn("grid size-11 shrink-0 place-items-center rounded-full text-task-text hover:bg-task-text/5", (home || ownPages) && "hidden md:grid")} onClick={onOpenMenu} title="Menu" type="button"><Menu size={24} /></button>
        {home ? <button aria-controls={drawerOpen ? "navigation-drawer" : undefined} aria-expanded={drawerOpen} aria-haspopup="dialog" aria-label="Your profile, settings and all apps" className="ml-1.5 mr-2 grid size-11 shrink-0 place-items-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold md:hidden" onClick={onOpenMenu} type="button"><PersonAvatar id={profileId} name={profileName} size={42} tone="gold" /></button> : null}
        {current ? <IconTile className="hidden md:grid" icon={current.Icon as IconType} size={40} tone={pageTone(current.id)} /> : null}
        <div className="min-w-0 flex-1 md:flex-none">
          {home ? <p className="truncate text-[13px] leading-4 text-task-text-muted md:hidden">{greeting}</p> : null}
          <p className={cn("truncate font-extrabold leading-7 tracking-[-0.02em] text-task-text md:text-2xl", home ? "text-lg" : "text-xl")}>{home ? <><span className="md:hidden">{profileName}</span><span className="hidden md:inline">{title}</span></> : title}</p>
          {ownPages && chosen ? <p className="-mt-0.5 truncate text-[13px] leading-4 text-task-text-muted md:hidden" data-testid="phone-page-name">{chosen.short ?? chosen.label}</p> : null}
        </div>
        {tabs.length ? <div className="hidden min-w-0 flex-1 xl:block"><SectionPills tabs={tabs} title={title} /></div> : <span className="hidden flex-1 md:block" />}
        {tabs.length ? <span className="hidden flex-1 md:block xl:hidden" /> : null}
        <button aria-keyshortcuts="Control+K Meta+K" aria-label="Find a section" className={cn("size-11 shrink-0 place-items-center rounded-full text-task-text hover:bg-task-text/5 md:flex md:h-10 md:w-auto md:items-center md:gap-2 md:bg-obsidian md:px-3.5 md:text-sm md:text-task-text-muted md:ring-1 md:ring-inset md:ring-task-border", roomy ? "2xl:w-64" : "min-[1800px]:w-64", tabs.length ? "hidden" : "hidden min-[480px]:grid")} onClick={onSearch} type="button"><Search size={20} /><span className={cn("hidden", roomy ? "2xl:inline" : "min-[1800px]:inline")}>Search</span><kbd className={cn("ml-auto hidden font-sans text-xs font-semibold", roomy ? "2xl:inline" : "min-[1800px]:inline")}>Ctrl K</kbd></button>
        {onOpenKiara ? <button aria-label={kiaraBadge ? `Ask Kiara, ${kiaraBadge} questions waiting for you` : "Ask Kiara"} className="relative grid size-11 shrink-0 place-items-center rounded-full text-task-text hover:bg-task-text/5" onClick={onOpenKiara} title="Ask Kiara" type="button"><Sparkles size={22} weight="duotone" />{kiaraBadge ? <CountDot count={kiaraBadge} /> : null}</button> : null}
        {onNewTask ? <button className="hidden h-10 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full bg-gold pl-3.5 pr-4 text-sm font-bold text-on-gold hover:brightness-105 md:inline-flex" onClick={onNewTask} type="button"><Plus size={18} />New task</button> : null}
        {themeToggle}
        {bell}
        <span className={home ? "hidden md:block" : "hidden md:block"}>{account}</span>
      </div>
      {tabs.length ? <div className="hidden pb-2 md:block xl:hidden"><SectionPills tabs={tabs} title={title} /></div> : null}
      {developerRow ? <div className="border-t border-task-border px-2 py-2 md:px-0">{developerRow}</div> : null}
    </header>
  </>);
}

function SectionPills({ tabs, title }: Readonly<{ tabs: readonly SectionTab[]; title: string }>) {
  const row = useRef<HTMLElement>(null);
  const close = tabs.some(hasPages);
  const chosen = tabs.find((tab) => tab.selected)?.key;
  useEffect(() => { row.current?.querySelector<HTMLElement>("[aria-current]")?.scrollIntoView?.({ block: "nearest", inline: "nearest" }); }, [chosen]);
  return <nav aria-label={`${title} pages`} className="scroll-x no-scrollbar flex gap-0.5" ref={row}>{tabs.map((tab) => hasPages(tab)
    // Stays in sight at the edge when the row scrolls sideways.
    ? <PagesButton className="sticky inset-x-0 z-10" key={tab.key} tab={tab} /> : (
    <button aria-current={tab.selected ? "page" : undefined} className={cn("inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3.5 text-sm", close && "xl:px-2 min-[1800px]:px-3.5", tab.selected ? "bg-hero font-bold text-hero-text dark:bg-gold dark:text-on-gold" : "font-medium text-task-text hover:bg-task-text/5")} key={tab.key} onClick={tab.onSelect} title={tab.short ? tab.label : undefined} type="button">{tab.short ?? tab.label}{tab.badge ? <span className={cn("min-w-5 rounded-full px-1.5 text-center text-xs font-bold leading-5 tabular-nums", tab.selected ? "bg-hero-text/20" : "bg-tint-rose text-tint-rose-ink")}>{tab.badge > 99 ? "99+" : tab.badge}</span> : null}</button>
  ))}</nav>;
}

const TASK_PAGES: ReadonlySet<PageId> = new Set<PageId>(["checklist_tasks"]);
/** Home, Tasks, Calls, CRM, All apps: only what the person may open. */
export function mainDestinations({ currentPage, menuOpen, nav, navigate, onOpenMenu }: Readonly<{ currentPage: PageId; menuOpen: boolean; nav: readonly ShellNavItem[]; navigate: (path: string) => void; onOpenMenu: () => void }>): readonly SectionTab[] {
  const find = (id: PageId) => nav.find((item) => item.id === id);
  const go = (item: ShellNavItem, label: string, Icon: IconType): SectionTab => ({ key: item.id, label, Icon, selected: !menuOpen && (item.id === currentPage || (item.id === "checklist_tasks" && TASK_PAGES.has(currentPage))), onSelect: () => navigate(item.path) });
  const [home, tasks] = [find("home"), find("checklist_tasks")];
  // With two CRMs the one on screen, otherwise the first, as in Home's shortcuts.
  const crm = nav.find((item) => item.id === "crm" && item.id === currentPage && (item.selected ?? true)) ?? find("crm");
  // Calls and CRM; a person without one of them gets the next section they use every day instead.
  const everyday = [find("calls"), crm, find("attendance"), find("reports")].filter((item) => item !== undefined).slice(0, 2);
  return [
    ...(home ? [go(home, "Home", Home)] : []),
    ...(tasks ? [go(tasks, "Tasks", CheckCircle2)] : []),
    ...everyday.map((item) => go(item, item.id === "crm" ? "CRM" : item.label, item.id === "calls" ? Phone : item.Icon as IconType)),
    { key: "all", label: "All apps", Icon: DotsNine, selected: menuOpen, onSelect: onOpenMenu },
  ];
}

/** The phone's bottom bar, the same on every page. */
export function PhoneTabBar({ tabs }: Readonly<{ tabs: readonly SectionTab[] }>) {
  return (
    <nav aria-label="Mobile navigation" className="fixed inset-x-0 bottom-0 z-40 border-t border-task-border bg-task-bg pb-[env(safe-area-inset-bottom)] md:hidden">
      <div className="mx-auto grid max-w-lg px-1.5 py-1.5" style={{ gridTemplateColumns: `repeat(${tabs.length}, minmax(0, 1fr))` }}>
        {tabs.map((tab) => <TabButton key={tab.key} tab={tab} />)}
      </div>
    </nav>
  );
}

function TabButton({ tab }: Readonly<{ tab: SectionTab }>) {
  const opensMenu = tab.key === "all";
  return <button aria-current={tab.selected && !opensMenu ? "page" : undefined} aria-expanded={opensMenu ? tab.selected : undefined} className={cn("flex min-h-[3.25rem] min-w-0 flex-col items-center justify-center gap-1 rounded-2xl text-xs leading-[0.875rem]", tab.selected ? "font-bold text-task-text" : "font-medium text-task-text-muted")} onClick={tab.onSelect} type="button">
    <span className={cn("relative grid h-8 w-[3.75rem] place-items-center rounded-full transition-colors duration-150 motion-reduce:transition-none", tab.selected && "bg-tint-gold text-tint-gold-ink")}><tab.Icon size={24} weight={tab.selected ? "fill" : "regular"} /></span>
    <span className="max-w-full truncate">{tab.label}</span>
  </button>;
}
