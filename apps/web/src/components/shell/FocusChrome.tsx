import type { ReactNode } from "react";
import { Bell, CheckCircle2, LayoutGrid, Menu, Sun } from "@/components/icons";
import { TASK_IN_LOOP_PATH } from "@jewelos/core";
import { cn } from "@/lib/utils";
import type { ShellNavItem } from "./ApplicationShell";

/**
 * The Focus presentation's top bar and phone navigation (company interface
 * "Focus"). Same destinations, drawer, account menu and notification bell as
 * Classic; only the composition differs: a solid bar with a hamburger, the
 * page's own title and the essential actions, and a phone bar of the most
 * frequent permitted work. Nothing here decides access: `nav` is the
 * accessible menu App already resolved.
 */

const TASK_PATHS = new Set(["/tasks", "/tasks/checklist", "/tasks/delegation", TASK_IN_LOOP_PATH, "/tasks/fms", "/tasks/import", "/tasks/assigning-left", "/tasks/coordinator"]);

export function FocusTopBar({ actions, docked = false, drawerOpen, logoUrl, onHome, onOpenDrawer, pages, title, developerRow }: Readonly<{
  actions: ReactNode;
  /** The MK Jewels wordmark, on wider screens beside the title. */
  logoUrl: string;
  onHome: () => void;
  drawerOpen: boolean;
  /** The menu is docked beside the page (computers); the hamburger then only brings back a hidden menu. */
  docked?: boolean;
  onOpenDrawer: () => void;
  /** The button for the pages of one tab (CRM V1's Clients). */
  pages?: ReactNode;
  title: string;
  developerRow?: ReactNode;
}>) {
  return (
    // A frosted strip on the rose workspace; on a computer with the menu docked it carries only the page and its actions.
    <header className="focus-topbar sticky top-0 z-30 pl-[max(0.5rem,env(safe-area-inset-left))] pr-[max(0.5rem,env(safe-area-inset-right))] pt-[env(safe-area-inset-top)]" data-focus-chrome="top">
      <div className="flex h-14 min-w-0 items-center gap-1 md:h-16 md:gap-2 md:px-2">
        <button aria-controls={drawerOpen ? "navigation-drawer" : undefined} aria-expanded={drawerOpen} aria-haspopup="dialog" aria-label="Open navigation" className={cn("flex size-12 shrink-0 items-center justify-center rounded-full text-task-text hover:bg-task-text/5", docked && "lg:hidden")} onClick={onOpenDrawer} type="button">
          <Menu aria-hidden className="size-6" strokeWidth={1.75} />
        </button>
        <button aria-label="MK Jewels, go to Today" className={cn("hidden shrink-0 items-center rounded-full px-2 py-3 hover:bg-task-text/5 md:flex", docked && "lg:hidden")} onClick={onHome} type="button"><img alt="MK Jewels" className="h-[18px] w-auto" src={logoUrl} /></button>
        <span aria-hidden className={cn("hidden h-6 w-px bg-task-text/15 md:block", docked && "lg:hidden")} />
        <p className={cn("min-w-0 truncate text-lg font-semibold tracking-tight text-task-text md:text-xl", !pages && "flex-1")} data-focus-page-title>{title}</p>
        {pages ? <div className="flex shrink-0 grow justify-end md:ml-3 md:justify-start">{pages}</div> : null}
        <div className="flex shrink-0 items-center gap-1 md:gap-2">{actions}</div>
      </div>
      {developerRow ? <div className="border-t border-task-text/10 px-2 py-2">{developerRow}</div> : null}
    </header>
  );
}

type Destination = Readonly<{ key: string; label: string; Icon: typeof Bell; selected: boolean; onSelect: () => void; current: boolean }>;

/** Today, Tasks and Notifications when the person may open them, then More (the same drawer). */
export function focusBottomDestinations({ nav, path, menuOpen, onNavigate, onOpenMenu }: Readonly<{
  nav: readonly ShellNavItem[];
  path: string;
  menuOpen: boolean;
  onNavigate: (path: string) => void;
  onOpenMenu: () => void;
}>): Destination[] {
  const has = (id: ShellNavItem["id"]) => nav.find((item) => item.id === id);
  const destinations: Destination[] = [];
  const home = has("home");
  if (home) destinations.push({ key: "home", label: "Today", Icon: Sun, selected: path === "/", current: path === "/", onSelect: () => onNavigate("/") });
  if (has("checklist_tasks")) destinations.push({ key: "tasks", label: "Tasks", Icon: CheckCircle2, selected: TASK_PATHS.has(path), current: TASK_PATHS.has(path), onSelect: () => onNavigate("/tasks") });
  const notifications = has("notifications");
  if (notifications) destinations.push({ key: "notifications", label: "Alerts", Icon: Bell, selected: path === notifications.path, current: path === notifications.path, onSelect: () => onNavigate(notifications.path) });
  destinations.push({ key: "more", label: "More", Icon: LayoutGrid, selected: menuOpen, current: false, onSelect: onOpenMenu });
  return destinations;
}

export function FocusBottomNav(props: Readonly<{
  nav: readonly ShellNavItem[];
  path: string;
  menuOpen: boolean;
  onNavigate: (path: string) => void;
  onOpenMenu: () => void;
}>) {
  const destinations = focusBottomDestinations(props);
  return (
    // A floating frosted strip; the page on screen is a dark pill, as in the docked menu.
    <nav aria-label="Mobile navigation" className="fixed inset-x-0 bottom-0 z-40 px-3 pb-[max(0.5rem,env(safe-area-inset-bottom))] md:hidden" data-focus-chrome="bottom">
      <div className="focus-glass mx-auto grid max-w-lg gap-1 rounded-[1.75rem] p-1.5" style={{ gridTemplateColumns: `repeat(${destinations.length}, minmax(0, 1fr))` }}>
        {destinations.map(({ key, label, Icon, selected, current, onSelect }) => (
          <button
            aria-current={current ? "page" : undefined}
            aria-expanded={key === "more" ? props.menuOpen : undefined}
            className={cn("flex min-h-12 flex-col items-center justify-center gap-1 rounded-[1.25rem] px-1 py-1.5 text-xs font-semibold leading-none transition-colors duration-150 motion-reduce:transition-none", selected ? "focus-ink" : "text-task-text-muted hover:text-task-text")}
            key={key}
            onClick={onSelect}
            type="button"
          >
            <Icon aria-hidden className="size-5" strokeWidth={selected ? 2.25 : 1.75} />
            <span>{label}</span>
          </button>
        ))}
      </div>
    </nav>
  );
}
