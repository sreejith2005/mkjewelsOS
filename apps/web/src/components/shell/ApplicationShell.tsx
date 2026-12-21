import { Suspense, useCallback, useEffect, useState, type ComponentType, type ReactNode } from "react";
import { ChevronRight, Menu, Moon, Plus, Search, Sun } from "lucide-react";
import { navigationGroupLabel, type LauncherMenuItem, type PageId } from "@jewelos/core";
import { Button } from "@/components/ui";
import { AccountMenu } from "./AccountMenu";
import { useRoleLabel } from "./useRoleLabel";
import type { Branch, UserProfile } from "@/types";
import { cn } from "@/lib/utils";
import { useKeyboardOpen } from "@/lib/useKeyboardOpen";
import { lazyPage, prefetchPagesWhenIdle } from "@/lib/lazyPage";
import { MobileBottomNav } from "./MobileBottomNav";
import { NotificationBell } from "@/features/notifications/NotificationBell";
import { ThemeToggle, type Theme } from "@/components/ThemeToggle";
import type { SwitcherAction } from "./SectionSwitcher";
import { FocusBottomNav, FocusTopBar } from "./FocusChrome";
import { InterfaceNotices } from "./InterfaceNotices";
import { registerFocusPreload, useInterface } from "@/theme/InterfaceContext";
import { updateFocusAppearance, useFocusAppearance } from "@/theme/focusAppearance";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { useSidebarOrder } from "./useSidebarOrder";
import { FocusBoundary } from "@/theme/FocusBoundary";

// Loaded in the background after startup so opening the menu does not wait.
const NavigationDrawer = lazyPage("app-navigation", () => import("./NavigationDrawer").then((module) => ({ default: module.NavigationDrawer })));
// Focus keeps the menu docked beside the page on a computer, so it is part of Focus' first paint.
registerFocusPreload(NavigationDrawer.preload);

const SIDEBAR_HIDDEN_KEY = "jewelos.focus-sidebar-hidden";
function readSidebarHidden(): boolean {
  try { return window.localStorage.getItem(SIDEBAR_HIDDEN_KEY) === "1"; } catch { return false; }
}

// Loaded on the first Ctrl K / Find a section, so it never weighs on startup.
const SectionSwitcher = lazyPage("section-switcher", () => import("./SectionSwitcher").then((module) => ({ default: module.SectionSwitcher })));

export type ShellNavItem = Readonly<{
  Icon: ComponentType<{ className?: string }>;
  id: PageId;
  label: string;
  path: string;
  /**
   * Entries that share a page id can use their own key, description, and selection
   * within that page.
   */
  navKey?: string;
  description?: string | undefined;
  selected?: boolean;
  /** Pages inside this entry, shown as an expandable group in the menu (the CRMs, owner 2026-12-17). */
  children?: readonly ShellNavChild[];
  /** Downloads the section's code when the person points at or focuses its menu entry. */
  preload?: (() => void) | undefined;
}>;

/** A page inside a menu entry. */
export type ShellNavChild = Readonly<{ key: string; label: string; path: string; Icon: ComponentType<{ className?: string }>; selected: boolean }>;

/** Whether a menu entry is the one being shown. */
export function navItemSelected(item: ShellNavItem, currentPage: PageId): boolean {
  return item.id === currentPage && (item.selected ?? true);
}

export function ApplicationShell({
  badges,
  branch,
  children,
  currentPage,
  developerModeActive = false,
  developerModeControl,
  developerSectionControls,
  drawerOpen,
  launcherItems,
  logoDarkUrl,
  logoLightUrl,
  nav,
  navigate,
  onDrawerOpenChange,
  onLogout,
  onQuickCreateTask,
  path,
  profile,
  theme,
  onThemeChange,
  fullBleed = false,
}: {
  /** Counts shown next to navigation items, by page id. */
  badges?: Readonly<Record<string, number>> | undefined;
  branch: Branch | null;
  children: ReactNode;
  currentPage: PageId;
  developerModeActive?: boolean;
  developerModeControl?: ReactNode;
  developerSectionControls?: ReactNode;
  drawerOpen: boolean;
  launcherItems: readonly LauncherMenuItem[];
  logoDarkUrl: string;
  logoLightUrl: string;
  nav: readonly ShellNavItem[];
  navigate: (path: string) => void;
  onDrawerOpenChange: (open: boolean) => void;
  onLogout: () => Promise<void>;
  /** Offered as "New task" only when the person may assign tasks; opens the existing task composer. */
  onQuickCreateTask?: (() => void) | undefined;
  path: string;
  profile: UserProfile;
  theme: Theme;
  onThemeChange: (theme: Theme) => void;
  fullBleed?: boolean;
}) {
  useKeyboardOpen();
  const ui = useInterface();
  const focus = ui.applied === "focus";
  const roleLabel = useRoleLabel(profile);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  // Focus on a computer: the menu stays docked at the left unless the person hides it (remembered on this device).
  const wide = useMediaQuery("(min-width: 1024px)");
  const [sidebarHidden, setSidebarHidden] = useState(readSidebarHidden);
  const changeSidebarHidden = useCallback((hidden: boolean) => {
    setSidebarHidden(hidden);
    try { window.localStorage.setItem(SIDEBAR_HIDDEN_KEY, hidden ? "1" : "0"); } catch { /* optional convenience */ }
  }, []);
  const docked = focus && wide && !sidebarHidden;
  const sidebarOrder = useSidebarOrder(profile.id, profile.tenant_id, docked || drawerOpen, ui.canManage);
  const appearance = useFocusAppearance();
  const compact = docked && appearance.sidebar === "dock";
  // "[" folds the docked menu into icons and back, as in the reference (never while typing).
  useEffect(() => {
    if (!docked) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "[" || event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target;
      if (target instanceof HTMLElement && (target.isContentEditable || target.matches("input, textarea, select"))) return;
      event.preventDefault();
      updateFocusAppearance({ sidebar: appearance.sidebar === "dock" ? "open" : "dock" });
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [appearance.sidebar, docked]);
  const closeDrawer = useCallback(() => onDrawerOpenChange(false), [onDrawerOpenChange]);
  const openDrawerSearch = () => {
    closeDrawer();
    setSwitcherOpen(true);
  };
  const navigateFromDrawer = (nextPath: string) => {
    if (nextPath !== path && window.scrollY > 0) window.scrollTo(0, 0);
    navigate(nextPath);
  };
  const branchName = branch?.name ?? "Branch unavailable";
  const current = nav.find((item) => navItemSelected(item, currentPage));
  const group = navigationGroupLabel(currentPage);
  const settingsPath = nav.find((item) => item.id === "settings")?.path;
  // Focus names the page in the top bar; Home is the day's work.
  const focusTitle = currentPage === "home" ? "Today" : current?.label ?? "JewelOS";
  const alertsInBottomBar = nav.some((item) => item.id === "notifications");

  useEffect(() => prefetchPagesWhenIdle([NavigationDrawer.preload]), []);

  // Ctrl K / Cmd K opens the section switcher anywhere in the app.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === "k") {
        event.preventDefault();
        if (drawerOpen) closeDrawer();
        setSwitcherOpen((open) => !open);
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [closeDrawer, drawerOpen]);

  const descriptions = new Map(launcherItems.map((item) => [item.id, item.description]));
  const switcherActions: SwitcherAction[] = [
    ...(onQuickCreateTask ? [{ id: "new-task", Icon: Plus, label: "New task", description: "Assign a task, by voice or by typing", run: onQuickCreateTask }] : []),
    { id: "theme", Icon: theme === "dark" ? Sun : Moon, label: theme === "dark" ? "Switch to light mode" : "Switch to dark mode", description: "Change the colour theme on this device", run: () => onThemeChange(theme === "dark" ? "light" : "dark") },
  ];

  return (
    // `overflow-x-clip` on a normal element is a real clip: unlike the body
    // rule it cannot be bypassed by mobile Chrome zooming out to fit, or by
    // panning, when a page still has something wider than the screen. It does
    // not create a scroll container, so the sticky header keeps working.
    <div className="relative isolate min-h-screen overflow-x-clip bg-obsidian">
      <div aria-hidden className="app-backdrop pointer-events-none fixed inset-0 -z-10" />
      {docked ? <Suspense fallback={<div aria-hidden className="fixed inset-y-3 left-3 z-40 w-64 rounded-[1.75rem]" data-focus-sidebar="" />}><NavigationDrawer key={profile.id + ui.canManage} sidebarOrder={sidebarOrder} badges={badges} branchName={branchName} compact={compact} currentPage={currentPage} descriptions={descriptions} docked items={nav} logoUrl={theme === "dark" ? logoDarkUrl : logoLightUrl} onClose={() => changeSidebarHidden(true)} onLogout={onLogout} onNavigate={navigateFromDrawer} onOpenSearch={() => setSwitcherOpen(true)} profileName={profile.employee_name} roleLabel={roleLabel} /></Suspense> : null}
      <div className={docked ? (compact ? "lg:pl-[6rem]" : "lg:pl-[17.5rem]") : undefined} data-focus-docked={docked ? "" : undefined}>
        <InterfaceNotices onOpenSettings={settingsPath ? () => navigate(settingsPath) : undefined} />
        {focus ? <FocusBoundary onFailure={ui.reportFocusFailure}><FocusTopBar
          actions={<>
            <button aria-keyshortcuts="Control+K Meta+K" aria-label="Find a section" className="hidden min-h-11 items-center gap-2 rounded-lg border border-task-border px-3 text-sm text-task-text-muted hover:text-task-text md:inline-flex" onClick={() => setSwitcherOpen(true)} type="button"><Search aria-hidden className="size-4" /><span className="hidden lg:inline">Find a section</span></button>
            {onQuickCreateTask ? <Button className="hidden md:inline-flex" onClick={onQuickCreateTask}><Plus aria-hidden />New task</Button> : null}
            {developerModeControl}
            <span className="hidden md:inline-flex"><ThemeToggle onChange={onThemeChange} theme={theme} /></span>
            <span className={alertsInBottomBar ? "hidden md:inline-flex" : "inline-flex"}><NotificationBell onNavigate={navigate} profileId={profile.id} /></span>
            <AccountMenu branchName={branchName} navigate={navigate} onLogout={onLogout} profile={profile} roleLabel={roleLabel} settingsPath={settingsPath} />
          </>}
          developerRow={developerModeActive && developerSectionControls ? developerSectionControls : undefined}
          docked={docked}
          drawerOpen={drawerOpen}
          logoUrl={theme === "dark" ? logoDarkUrl : logoLightUrl}
          onHome={() => navigate("/")}
          onOpenDrawer={() => { if (focus && wide) changeSidebarHidden(false); else onDrawerOpenChange(true); }}
          title={focusTitle}
        /></FocusBoundary> : <>{/* Desktop: a floating bar whose bottom edge is 4rem from the top, the offset pages' own sticky bars use (top-16). */}
        <header className={cn(
          "sticky top-0 z-30 flex items-center bg-task-bg/90 md:top-3 px-3 pl-[max(0.75rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))] backdrop-blur-xl supports-[backdrop-filter]:bg-task-bg/75",
          "md:mx-3 md:mt-3 md:rounded-2xl md:border md:border-task-border md:bg-charcoal/85 md:px-3 md:shadow-card md:supports-[backdrop-filter]:bg-charcoal/70",
          developerModeActive ? "min-h-[calc(3.5rem_+_env(safe-area-inset-top))] flex-wrap pb-2 pt-[calc(0.5rem_+_env(safe-area-inset-top))] md:min-h-[3.25rem] md:py-2" : "h-[calc(3.5rem_+_env(safe-area-inset-top))] pt-[env(safe-area-inset-top)] md:h-[3.25rem] md:pt-0",
        )}>
          <div className="flex w-full min-w-0 items-center gap-2">
            <Button aria-controls={drawerOpen ? "navigation-drawer" : undefined} aria-expanded={drawerOpen} aria-haspopup="dialog" aria-label="Open navigation" className="-ml-1 size-11 shrink-0 p-0 md:ml-0" onClick={() => onDrawerOpenChange(true)} variant="ghost">
              <Menu aria-hidden />
            </Button>
            {/* Phones: the wordmark. It gives way first, so the controls on the right never overlap it. */}
            <button aria-label="MK Jewels, go to Home" className="mr-1 flex min-h-10 min-w-0 flex-1 items-center overflow-hidden rounded-lg px-1 transition-opacity hover:opacity-85 md:hidden" onClick={() => navigate("/")} type="button">
              <img alt="MK Jewels" className="h-4 w-auto min-w-0 max-w-full object-contain object-left drop-shadow-[0_1px_0_rgb(var(--color-gold-secondary)/0.35)] sm:h-[18px]" src={theme === "dark" ? logoDarkUrl : logoLightUrl} />
            </button>
            {/* Computers: where you are. Pages keep their own headings; this is the trail, not a second title. */}
            <nav aria-label="Breadcrumb" className="hidden min-w-0 flex-1 md:block">
              <ol className="flex min-w-0 items-center gap-1.5 text-sm">
                <li className="shrink-0"><button className="rounded-md px-1 text-task-text-muted transition-colors hover:text-gold-secondary" onClick={() => navigate("/")} type="button">MK Jewels</button></li>
                {group && group !== "Main" ? <><li aria-hidden className="text-task-text-muted/60"><ChevronRight className="size-3.5" /></li><li className="shrink-0 text-task-text-muted">{group}</li></> : null}
                {current && current.id !== "home" ? <><li aria-hidden className="text-task-text-muted/60"><ChevronRight className="size-3.5" /></li><li aria-current="page" className="min-w-0 truncate font-semibold text-task-text">{current.label}</li></> : null}
              </ol>
            </nav>
            <div className="flex shrink-0 items-center gap-1.5 md:gap-2">
              <button aria-keyshortcuts="Control+K Meta+K" aria-label="Find a section" className="hidden min-h-9 items-center gap-2 rounded-full border border-task-border bg-task-muted/60 px-3 text-xs font-medium text-task-text-muted transition-colors hover:border-gold/40 hover:text-task-text md:inline-flex" onClick={() => setSwitcherOpen(true)} type="button">
                <Search aria-hidden className="size-3.5" /><span className="hidden lg:inline">Search</span><kbd className="hidden rounded border border-task-border bg-task-bg px-1 font-sans text-[10px] font-semibold lg:inline">Ctrl K</kbd>
              </button>
              {onQuickCreateTask ? <button className="hidden min-h-9 items-center gap-1.5 rounded-full bg-gold-sheen px-3.5 text-xs font-semibold text-on-gold shadow-gold transition hover:brightness-105 md:inline-flex" onClick={onQuickCreateTask} type="button"><Plus aria-hidden className="size-3.5" />New task</button> : null}
              <span className="hidden items-center gap-2 rounded-full border border-task-border bg-task-muted/60 px-3 py-1.5 text-xs font-medium text-champagne xl:inline-flex"><span aria-hidden className="size-1.5 rounded-full bg-success" />{branchName}</span>
              {developerModeControl}
              <ThemeToggle onChange={onThemeChange} theme={theme} />
              <NotificationBell onNavigate={navigate} profileId={profile.id} />
              <AccountMenu branchName={branchName} navigate={navigate} onLogout={onLogout} profile={profile} roleLabel={roleLabel} settingsPath={nav.find((item) => item.id === "settings")?.path} />
            </div>
          </div>
          {developerModeActive && developerSectionControls ? <div className="mt-2 w-full border-t border-gold/20 pt-2">{developerSectionControls}</div> : null}
          {/* Phones: the gold hairline under the header, the one brand accent it carries on every screen. */}
          <span aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 h-px bg-task-border md:hidden" />
          <span aria-hidden className="gold-rule pointer-events-none absolute inset-x-0 bottom-0 h-px opacity-70 md:inset-x-6 md:opacity-50" />
        </header></>}

        <main className="pb-mobile-nav min-h-[calc(100dvh_-_3.5rem_-_env(safe-area-inset-top))] md:min-h-[calc(100vh_-_4rem)]">
          <div className={cn(fullBleed ? "w-full p-4 sm:p-6 [&>section]:max-w-none [&>section]:mx-0" : "mx-auto max-w-7xl p-4 sm:p-6 [&:has(>[data-wide-page])]:max-w-none")}>{children}</div>
        </main>
      </div>

      {focus
        ? <FocusBoundary onFailure={ui.reportFocusFailure}><FocusBottomNav menuOpen={drawerOpen} nav={nav} onNavigate={navigate} onOpenMenu={() => onDrawerOpenChange(true)} path={path} /></FocusBoundary>
        : <MobileBottomNav menuOpen={drawerOpen} onNavigate={navigate} onOpenMenu={() => onDrawerOpenChange(true)} path={path} />}
      {drawerOpen ? <Suspense fallback={null}><NavigationDrawer key={profile.id + ui.canManage} sidebarOrder={sidebarOrder} badges={badges} branchName={branchName} currentPage={currentPage} descriptions={descriptions} items={nav} logoUrl={theme === "dark" ? logoDarkUrl : logoLightUrl} onClose={closeDrawer} onLogout={onLogout} onNavigate={navigateFromDrawer} onOpenSearch={openDrawerSearch} profileName={profile.employee_name} roleLabel={roleLabel} /></Suspense> : null}
      {switcherOpen ? (
        <Suspense fallback={null}>
          <SectionSwitcher
            actions={switcherActions}
            currentPage={currentPage}
            navigate={navigate}
            onClose={() => setSwitcherOpen(false)}
            sections={nav.filter((item) => item.id !== "notifications").map((item) => ({ ...item, description: item.description ?? descriptions.get(item.id) }))}
          />
        </Suspense>
      ) : null}
    </div>
  );
}
