import type { IconType } from "@/components/icons/createIcon";
import { Suspense, useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { Moon, Plus, Search, Sun } from "@/components/icons";
import { type LauncherMenuItem, type PageId } from "@jewelos/core";
import { Button } from "@/components/ui";
import { AccountMenu } from "./AccountMenu";
import { useRoleLabel } from "./useRoleLabel";
import type { Branch, UserProfile } from "@/types";
import { cn } from "@/lib/utils";
import { useKeyboardOpen } from "@/lib/useKeyboardOpen";
import { lazyPage, prefetchPagesWhenIdle } from "@/lib/lazyPage";
import { ClassicTopBar, mainDestinations, pageTone, PhoneTabBar } from "./ClassicChrome";
import { hasPages, SectionChromeProvider, SectionPagesContext, useSectionChromeState, type SectionPage, type SectionTab } from "./sectionChrome";
import { PagesButton, PagesNote } from "./SectionPages";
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

const AllApps = lazyPage("all-apps", () => import("./AllApps").then((module) => ({ default: module.AllApps })));

function dayGreeting(): string {
  const hour = new Date().getHours();
  return hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
}

// Loaded on the first Ctrl K / Find a section, so it never weighs on startup.
const SectionSwitcher = lazyPage("section-switcher", () => import("./SectionSwitcher").then((module) => ({ default: module.SectionSwitcher })));

/** Shorter names and the order of a CRM's pages in the phone's bottom bar. */
const PHONE_TAB: Readonly<Record<string, Pick<SectionTab, "short" | "phoneOrder">>> = {
  walkin: { phoneOrder: 0 }, dashboard: { phoneOrder: 1 }, follow_ups: { phoneOrder: 2 }, not_bought: { phoneOrder: 4 }, clients: { short: "Clients", phoneOrder: 3 },
  purchase_shifted: { phoneOrder: 5 }, referrals: { short: "Referrals", phoneOrder: 6 }, gifts: { short: "Gifts", phoneOrder: 7 },
};

export type ShellNavItem = Readonly<{
  Icon: IconType;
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
  /** Always right after its section: not offered in "Customize sidebar". */
  fixed?: boolean;
  /** Pages inside this entry, shown as an expandable group in the menu (the CRMs, owner 2026-12-17). */
  children?: readonly ShellNavChild[];
  /** Downloads the section's code when the person points at or focuses its menu entry. */
  preload?: (() => void) | undefined;
}>;

/** A page inside a menu entry. */
export type ShellNavChild = Readonly<{
  key: string; label: string; path: string; Icon: IconType; selected: boolean;
  /** Its own pages (Clients of CRM V1): behind its button in the bars and by name in Ctrl K, not in the menu. */
  pages?: readonly Omit<SectionPage, "onSelect">[]; pagesHint?: string; onPagesOpen?: () => void;
  /** Shown until the person has seen it: points to the button. */
  note?: string | undefined;
}>;

/** Whether a menu entry is the one being shown. */
export function navItemSelected(item: ShellNavItem, currentPage: PageId): boolean {
  return item.id === currentPage && (item.selected ?? true);
}

export function ApplicationShell({
  badges,
  customRole,
  branch,
  children,
  currentPage,
  developerModeActive = false,
  developerModeControl,
  developerSectionControls,
  drawerOpen,
  kiaraBadge,
  launcherItems,
  onOpenKiara,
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
  /** The person's role, when the company made it. */
  customRole?: string | undefined;
  branch: Branch | null;
  children: ReactNode;
  currentPage: PageId;
  developerModeActive?: boolean;
  developerModeControl?: ReactNode;
  developerSectionControls?: ReactNode;
  drawerOpen: boolean;
  /** Questions waiting for this person's answer. */
  kiaraBadge?: number | undefined;
  /** Opens the Kiara chat; left out where Kiara is not offered. */
  onOpenKiara?: (() => void) | undefined;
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
  const roleLabel = useRoleLabel(profile, customRole);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  // Focus on a computer: the menu stays docked at the left unless the person hides it (remembered on this device).
  const wide = useMediaQuery("(min-width: 1024px)");
  const computer = useMediaQuery("(min-width: 768px)");
  const [alerts, setAlerts] = useState(0);
  const [sidebarHidden, setSidebarHidden] = useState(readSidebarHidden);
  const changeSidebarHidden = useCallback((hidden: boolean) => {
    setSidebarHidden(hidden);
    try { window.localStorage.setItem(SIDEBAR_HIDDEN_KEY, hidden ? "1" : "0"); } catch { /* optional convenience */ }
  }, []);
  const docked = focus && wide && !sidebarHidden;
  const sidebarOrder = useSidebarOrder(profile.id, profile.tenant_id, docked || drawerOpen || (!focus && computer), ui.canManage);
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
  // To the top only after the step is written, so Back finds the page left where it was.
  const openPage = (nextPath: string) => { navigate(nextPath); if (nextPath !== path && window.scrollY > 0) window.scrollTo(0, 0); };
  const branchName = branch?.name ?? "Branch unavailable";
  const current = nav.find((item) => navItemSelected(item, currentPage));
  const settingsPath = nav.find((item) => item.id === "settings")?.path;
  // Focus names the page in the top bar; Home is the day's work.
  const focusTitle = currentPage === "home" ? "Today" : current?.label ?? "JewelOS";
  // Classic: a section's own pages (its menu group, or the tabs the page hands over) fill the bars.
  const classicTitle = current?.label ?? (currentPage === "ask_kiara" ? "Ask Kiara" : "JewelOS");
  const { setTabs, tabs: pageTabs } = useSectionChromeState();
  const sectionTabs: readonly SectionTab[] = pageTabs ?? current?.children?.map((child) => ({
    key: child.key, label: child.label, Icon: child.Icon, selected: child.selected, onSelect: () => navigate(child.pages?.[0]?.path ?? child.path), ...PHONE_TAB[child.key],
    ...(child.pages ? { pages: child.pages.map((page) => ({ ...page, onSelect: () => openPage(page.path) })), pagesHint: child.pagesHint, onPagesOpen: child.onPagesOpen } : {}),
  })) ?? [];
  const pagesTab = sectionTabs.find(hasPages) ?? null;
  const noted = pagesTab ? current?.children?.find((child) => child.note) : undefined;
  const currentTab = sectionTabs.find((tab) => tab.selected)?.label;
  const chrome = useMemo(() => ({ title: classicTitle, current: currentTab, setTabs }), [classicTitle, currentTab, setTabs]);
  const alertsInBottomBar = nav.some((item) => item.id === "notifications");

  useEffect(() => prefetchPagesWhenIdle([focus ? NavigationDrawer.preload : AllApps.preload]), [focus]);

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
      {docked ? <Suspense fallback={<div aria-hidden className="fixed inset-y-3 left-3 z-40 w-64 rounded-[1.75rem]" data-focus-sidebar="" />}><NavigationDrawer key={profile.id + ui.canManage} sidebarOrder={sidebarOrder} badges={badges} branchName={branchName} compact={compact} currentPage={currentPage} descriptions={descriptions} docked items={nav} logoUrl={theme === "dark" ? logoDarkUrl : logoLightUrl} onClose={() => changeSidebarHidden(true)} onLogout={onLogout} onNavigate={navigateFromDrawer} onOpenSearch={() => setSwitcherOpen(true)} profileId={profile.id} profileName={profile.employee_name} roleLabel={roleLabel} /></Suspense> : null}
      <div className={docked ? (compact ? "lg:pl-[6rem]" : "lg:pl-[17.5rem]") : undefined} data-focus-docked={docked ? "" : undefined}>
        <InterfaceNotices onOpenSettings={settingsPath ? () => navigate(settingsPath) : undefined} />
        {focus ? <FocusBoundary onFailure={ui.reportFocusFailure}><FocusTopBar
          actions={<>
            <button aria-keyshortcuts="Control+K Meta+K" aria-label="Find a section" className={cn("hidden min-h-11 items-center gap-2 rounded-lg border border-task-border px-3 text-sm text-task-text-muted hover:text-task-text md:inline-flex", docked && pagesTab && "lg:max-2xl:hidden")} onClick={() => setSwitcherOpen(true)} type="button"><Search aria-hidden className="size-4" /><span className="hidden lg:inline">Find a section</span></button>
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
          pages={pagesTab ? <PagesButton focus tab={pagesTab} /> : null}
          title={focusTitle}
        /></FocusBoundary> : <ClassicTopBar
          account={<AccountMenu branchName={branchName} developerMode={developerModeControl} navigate={navigate} onLogout={onLogout} onThemeChange={onThemeChange} profile={profile} roleLabel={roleLabel} settingsPath={settingsPath} theme={theme} />}
          bell={<span className={sectionTabs.length || !alertsInBottomBar ? undefined : "hidden md:block"}><NotificationBell onNavigate={navigate} onUnread={setAlerts} profileId={profile.id} /></span>}
          current={current}
          currentPage={currentPage}
          developerRow={developerModeActive && developerSectionControls ? developerSectionControls : undefined}
          drawerOpen={drawerOpen}
          greeting={dayGreeting()}
          kiaraBadge={kiaraBadge}
          onNewTask={onQuickCreateTask}
          onOpenKiara={onOpenKiara}
          onOpenMenu={() => onDrawerOpenChange(true)}
          onSearch={() => setSwitcherOpen(true)}
          profileId={profile.id} profileName={profile.employee_name}
          tabs={sectionTabs}
          themeToggle={<ThemeToggle onChange={onThemeChange} theme={theme} variant="switch" />}
          title={classicTitle}
        />}

        <main className="pb-mobile-nav min-h-[calc(100dvh_-_3.5rem_-_env(safe-area-inset-top))] md:min-h-[calc(100vh_-_4rem)]">
          <div className={focus ? cn(fullBleed ? "w-full p-4 sm:p-6 [&>section]:max-w-none [&>section]:mx-0" : "mx-auto max-w-7xl p-4 sm:p-6 [&:has(>[data-wide-page])]:max-w-none") : "w-full px-4 pb-6 pt-1 [&>section]:mx-0 [&>section]:max-w-none md:px-4 md:py-5 lg:px-6"}><SectionPagesContext.Provider value={pagesTab}>{focus ? children : <SectionChromeProvider value={chrome}>{children}</SectionChromeProvider>}</SectionPagesContext.Provider></div>
        </main>
      </div>

      {focus
        ? <FocusBoundary onFailure={ui.reportFocusFailure}><FocusBottomNav menuOpen={drawerOpen} nav={nav} onNavigate={navigate} onOpenMenu={() => onDrawerOpenChange(true)} path={path} /></FocusBoundary>
        : <PhoneTabBar label={classicTitle} tabs={sectionTabs.length > 1 ? sectionTabs : mainDestinations({ alerts, currentPage, menuOpen: drawerOpen, nav, navigate, onOpenMenu: () => onDrawerOpenChange(true) })} tone={sectionTabs.length > 1 ? pageTone(currentPage) : "gold"} />}
      {noted?.note && noted.onPagesOpen ? <PagesNote onSeen={noted.onPagesOpen} text={noted.note} /> : null}
      {drawerOpen && !focus ? <Suspense fallback={null}><AllApps badges={badges} branchName={branchName} currentPage={currentPage} descriptions={descriptions} extra={developerModeControl} items={nav} logoUrl={theme === "dark" ? logoDarkUrl : logoLightUrl} onClose={closeDrawer} onLogout={onLogout} onNavigate={navigateFromDrawer} onNewTask={onQuickCreateTask} onThemeChange={onThemeChange} profileId={profile.id} profileName={profile.employee_name} roleLabel={roleLabel} sidebarOrder={sidebarOrder} theme={theme} /></Suspense> : null}
      {drawerOpen && focus ? <Suspense fallback={null}><NavigationDrawer key={profile.id + ui.canManage} sidebarOrder={sidebarOrder} badges={badges} branchName={branchName} currentPage={currentPage} descriptions={descriptions} items={nav} logoUrl={theme === "dark" ? logoDarkUrl : logoLightUrl} onClose={closeDrawer} onLogout={onLogout} onNavigate={navigateFromDrawer} onOpenSearch={openDrawerSearch} profileId={profile.id} profileName={profile.employee_name} roleLabel={roleLabel} /></Suspense> : null}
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
