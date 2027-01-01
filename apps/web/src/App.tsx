import { Suspense, useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { usePathname } from "@/lib/usePathname";
import {
  Building2,
  CalendarCheck,
  CheckSquare,
  ClipboardList,
  Bell, BellRinging, ChartLine, CheckSquareOffset, ClockUser, DiamondsFour, IdCard, Repeat, Store, UsersThree, Waveform, Workflow,
  Eye,
  EyeOff,
  FileSpreadsheet,
  FolderCheck,
  Home,
  LayoutDashboard,
  ListChecks,
  ListFilter,
  Loader2,
  Megaphone,
  Settings,
  Sparkles,
  UserPlus,
  Users,
  Wrench,
  Gift,
  ShoppingBag,
  BarChart3,
  Briefcase,
  CalendarDays,
  TerminalSquare,
  PhoneCall,
  PlayCircle,
  Rocket,
  BadgeCheck, Broom, Copy, PieChart,
} from "@/components/icons";
import { isJewelOSWebShell } from "@/features/recording/nativeCapture";
import { useClientPages } from "@/features/customers/useClientPages";
import { setReleaseAudience, useReleaseState } from "@/lib/release";
import {
  ALL_MENU_ITEMS, CLIENT_PAGES, parseCustomerMasterPath, type ClientPage, CRM_MENU_PAGES, CRM_STORE_PATHS, CRM_V2_PATH, crmMenuPageOfPath, crmStoreOfPath, type CrmMenuPage, type CrmStore, DEFAULT_SECTION_CONTROLS, validateSectionControls, FEATURE_REGISTRY, isFeatureEnabled, isFeatureSwitchedOn, type SectionControls,
  builtinAccessContext,
  getAccessibleMenu,
  getLauncherMenuForRole,
  getPageForPath,
  hasPermission,
  isImplementedPage,
  resolvePageAccess,
  type PageId, type PermissionKey,
  LEGACY_RECURRING_TODO_PATH, legacyRecurringTodoDestination, LEGACY_AVAILABILITY_PATH, attendanceStatusPath, attendanceMode, canUseWorkingStatus,
  isManagePage, marketingMenu, marketingRoute, type MarketingMenuEntry,
  QUERY_STUDIO_PATH,
  CALL_SHEET_PATH,
  DEVELOPER_MODE_PATH,
  PUBLISH_UPDATE_PATH,
} from "@jewelos/core";
import { AuthProvider, useAuth } from "@/auth/AuthContext";
import { supabase } from "@jewelos/api-client";
import { Button, Notice } from "@/components/ui";
import { PhoneActionsDock } from "./components/shell/PhoneActionsDock";
import { ApplicationShell } from "@/components/shell/ApplicationShell";
import { PhotoHost } from "@/features/profile/PhotoHost";
import { pageTone } from "@/components/shell/ClassicChrome";
import { AuthLayout, BrandedLoading, PageLoading } from "@/components/shell/BrandScreens";
import { LazyPageErrorBoundary } from "@/components/LazyPageErrorBoundary";
import { customerFormServices } from "@/features/customers/formLookup";
import type { ReportSources } from "@/features/reports/reportTabs";
import { FormCrmServicesContext } from "@/features/forms/crmServicesContext";
import { lazyPage, prefetchPagesWhenIdle, shouldSkipPrefetch } from "@/lib/lazyPage";
import { useKiaraEscalationBadge } from "@/features/assistant/useKiaraEscalationBadge";
import { DailyChecklistGate } from "@/features/daily-checklists/DailyChecklistGate";
import { GlobalVoiceTaskButton } from "@/features/tasks/GlobalVoiceTaskButton";
import { KiaraWidget } from "@/features/assistant/KiaraWidget";
import { ThemeProvider, useTheme } from "@/theme/ThemeContext";
import { InterfaceProvider, registerFocusPreload, useInterface } from "@/theme/InterfaceContext";
import { FocusBoundary } from "@/theme/FocusBoundary";
import { useIsMobile } from "@/lib/useMediaQuery";
import { SectionMaintenanceNotice } from "@/components/SectionMaintenanceNotice";
import { RecordingBanner } from "@/features/recording/RecordingBanner";
import { useTenantRealtimeRefresh } from "@/features/realtime/useTenantRealtimeRefresh";
import { saveSectionControls } from "@/features/settings/sectionControlsApi";
// Transparent gold wordmark cut from the MK Jewels logo, so it sits on any surface in both themes.
import wordmarkUrl from "@/assets/mk-jewels-wordmark.png";
import { Toaster, toast } from "sonner";
import { replaceUrl, stepBackOr } from "@/lib/backStack";
import { FeatureProvider, PartUnavailable } from "@/lib/features";
import { tourSeen, welcomeSeen } from "@/features/training/journeySeen";
import { UpdateGate } from "@/components/UpdateGate";
import { openBeforeCheckIn, useCheckInGate } from "@/features/attendance/useCheckInGate";

const AttendancePage = lazyPage("attendance", () => import("@/features/attendance/AttendancePage").then((module) => ({ default: module.AttendancePage })));
const CallsSection = lazyPage("calls", () => import("@/features/calling/CallsSection").then((module) => ({ default: module.CallsSection })));
const MarketingPage = lazyPage("marketing", () => import("@/features/marketing/MarketingWorkspace").then((module) => ({ default: module.MarketingWorkspace })));
const StoreIntelligencePage = lazyPage("sales-recording", () => import("@/pages/StoreIntelligencePage").then((module) => ({ default: module.StoreIntelligencePage })));
const HomePage = lazyPage("home", () => import("@/features/home/HomeView").then((module) => ({ default: module.HomeView })));
// Focus' Today (company interface "Focus"). Downloaded only when Focus is shown,
// before it replaces Classic on screen (InterfaceProvider), never for Classic.
// The page inside the after-call card that floats over other apps (app 4, 0600).
const CallSheetWindow = lazyPage("call-sheet-window", () => import("@/features/calling/phoneCalls").then((module) => ({ default: module.CallSheetWindow })));
// The card over other apps after a call: its code downloads together with the app, not after signing in.
if (window.location.pathname === CALL_SHEET_PATH) void CallSheetWindow.preload();
const PublishUpdatePage = lazyPage("publish-update", () => import("@/features/settings/ownerPages").then((module) => ({ default: module.PublishUpdatePage })));
const DeviceReport = lazyPage("device-report", () => import("@/features/notifications/phoneStart").then((module) => ({ default: module.DeviceReport })));
// "Calls are not coming": for people told when a phone's calls stop (0657).
const CallPhoneProblems = lazyPage("call-problems", () => import("@/features/calling/phoneCalls").then((module) => ({ default: module.CallPhoneProblems })));
const CallingHost = lazyPage("calling", () => import("@/features/calling/phoneCalls").then((module) => ({ default: module.CallingHost })));
const FocusHomePage = lazyPage("focus-home", () => import("@/features/home/focus/FocusHomeView").then((module) => ({ default: module.FocusHomeView })));
registerFocusPreload(FocusHomePage.preload);
// Phone alerts are on for everyone; asks only what the phone itself must be asked (0600, 0603).
const PhoneAlertsPrompt = lazyPage("phone-alerts", () => import("@/features/notifications/phoneStart").then((module) => ({ default: module.PhoneAlertsPrompt })));
const TrainingPage = lazyPage("training", () => import("@/features/training/journeys").then((module) => ({ default: module.TrainingPage })));
// The journey of a new installation (owner 2026-12-24): before the first sign-in, then the person's own sections.
const WelcomeJourney = lazyPage("welcome-journey", () => import("@/features/training/journeys").then((module) => ({ default: module.WelcomeJourney })));
const FeatureTour = lazyPage("feature-tour", () => import("@/features/training/journeys").then((module) => ({ default: module.FeatureTour })));
const DashboardPage = lazyPage("dashboard", () => import("@/features/analytics/DashboardView").then((module) => ({ default: module.DashboardView })));
const DropdownMasterPage = lazyPage("dropdown-master", () => import("@/pages/DropdownMasterPage").then((module) => ({ default: module.DropdownMasterPage })));
const FormsPage = lazyPage("forms", () => import("@/pages/FormsPage").then((module) => ({ default: module.FormsPage })));
const FMSBuilderPage = lazyPage("fms", () => import("@/pages/FMSBuilderPage").then((module) => ({ default: module.FMSBuilderPage })));
const NotificationsPage = lazyPage("notifications", () => import("@/pages/NotificationsPage").then((module) => ({ default: module.NotificationsPage })));
// The CRM section is the customer master database (customer schema in this project). The ported
// original CRM (@jewelos/crm-ui) and its separate project were retired on 2026-11-20 (owner).
const CrmWorkspacePage = lazyPage("crm-workspace", () => import("@/pages/CrmWorkspacePage").then((module) => ({ default: module.CrmWorkspacePage })));
const TasksPage = lazyPage("tasks", () => import("@/pages/TasksPage").then((module) => ({ default: module.TasksPage })));
const TasksCalendarPage = lazyPage("tasks-calendar", () => import("@/pages/TasksCalendarPage").then((module) => ({ default: module.TasksCalendarPage })));
const FmsAssignedWorkPage = lazyPage("fms-assigned-work", () => import("@/pages/FmsAssignedWorkPage").then((module) => ({ default: module.FmsAssignedWorkPage })));
const TaskTemplatesPage = lazyPage("task-templates", () => import("@/pages/TaskTemplatesPage").then((module) => ({ default: module.TaskTemplatesPage })));
const TaskBulkImportPage = lazyPage("task-bulk-import", () => import("@/pages/taskImportPages").then((module) => ({ default: module.TaskBulkImportPage })));
// A Process Coordinator's "All" list for one work type (0599).
const PcWorkPage = lazyPage("pc-work", () => import("@/features/home/pcWork/PcWorkPage").then((module) => ({ default: module.PcWorkPage })));
const AssigningLeftPage = lazyPage("assigning-left", () => import("@/pages/taskImportPages").then((module) => ({ default: module.AssigningLeftPage })));
const TeamDirectoryPage = lazyPage("team-directory", () => import("@/pages/TeamDirectoryPage").then((module) => ({ default: module.TeamDirectoryPage })));
const ReportsPage = lazyPage("reports", () => import("@/pages/ReportsPage").then((module) => ({ default: module.ReportsPage })));
const QueryStudioPage = lazyPage("query-studio", () => import("@/features/queryStudio/QueryStudioPage").then((module) => ({ default: module.QueryStudioPage })));
const DeveloperModePage = lazyPage("developer-mode", () => import("@/features/settings/ownerPages").then((module) => ({ default: module.DeveloperModePage })));
const SettingsPage = lazyPage("settings", () => import("@/pages/SettingsPage").then((module) => ({ default: module.SettingsPage })));
const AskKiaraPage = lazyPage("ask-kiara", () => import("@/pages/AskKiaraPage").then((module) => ({ default: module.AskKiaraPage })));
// Settings only: kept off the startup bundle (enterprise shell, 2026-12-08).
// The topbar's "New task": the same composer the voice button opens, loaded on first use.
const QuickTaskComposer = lazyPage("quick-task", () => import("@/features/tasks/GlobalVoiceTaskComposer").then((module) => ({ default: module.GlobalVoiceTaskComposer })));
const PermissionManagementPage = lazyPage("permission-management", () => import("@/features/permissions/PermissionManagementPage").then((module) => ({ default: module.PermissionManagementPage })));

// The code each menu section opens with, downloaded in the background after
// sign-in so switching sections does not wait for a download.
const PAGE_PRELOADS: Partial<Record<PageId, readonly (() => Promise<void>)[]>> = {
  home: [HomePage.preload],
  dashboard: [DashboardPage.preload],
  checklist_tasks: [TasksPage.preload, FmsAssignedWorkPage.preload],
  task_templates: [TaskTemplatesPage.preload],
  forms_library: [FormsPage.preload],
  fms_builder: [FMSBuilderPage.preload],
  notifications: [NotificationsPage.preload],
  users: [TeamDirectoryPage.preload],
  reports: [ReportsPage.preload],
  dropdown_master: [DropdownMasterPage.preload],
  settings: [SettingsPage.preload],
  ask_kiara: [AskKiaraPage.preload],
  crm: [CrmWorkspacePage.preload],
  sales_recording: [StoreIntelligencePage.preload],
  marketing: [MarketingPage.preload],
  attendance: [AttendancePage.preload],
  calls: [CallsSection.preload],
  training: [TrainingPage.preload],
};

// Downloaded while idle: only the phone bar's destinations, the likeliest next
// step after sign-in. Every other section downloads when the person points at,
// focuses or touches its menu entry (2026-12-18: idle-loading every permitted
// section fetched over 1 MB of gzip JavaScript for a Super Admin on every start).
const IDLE_PRELOAD_PAGES: readonly PageId[] = ["home", "checklist_tasks", "notifications"];

/** Starts a section's code download on intent, unless the device asked to save data. */
function preloadOnIntent(id: PageId): (() => void) | undefined {
  const preloads = PAGE_PRELOADS[id];
  if (!preloads?.length) return undefined;
  return () => {
    if (shouldSkipPrefetch((navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection)) return;
    for (const preload of preloads) void preload();
  };
}

const PAGE_ICONS: Record<PageId, typeof Home> = {
  sales_recording: Waveform,
  marketing: Megaphone,
  attendance: ClockUser,
  calls: PhoneCall,
  training: PlayCircle,
  home: Home,
  dashboard: LayoutDashboard,
  crm: UsersThree,
  checklist_tasks: CheckSquareOffset,
  recurring_todo: CalendarCheck,
  task_templates: ListChecks,
  task_evidence: FolderCheck,
  delegation_tasks: ClipboardList,
  fms_tasks: Workflow,
  fms_builder: Workflow,
  forms_library: ClipboardList,
  meeting_ai: ClipboardList,
  notifications: Bell,
  users: IdCard,
  availability: ClockUser,
  reports: BarChart3,
  dropdown_master: ListFilter,
  settings: Settings,
  ask_kiara: Sparkles,
};

/** The icons of a CRM's pages in the menu, as on the CRM's own screens. */
const CRM_PAGE_ICONS: Record<CrmMenuPage, typeof Home> = {
  walkin: Store, dashboard: ChartLine, follow_ups: BellRinging, purchase_shifted: Repeat, not_bought: ShoppingBag, referrals: UserPlus, clients: Users, gifts: Gift,
};
const CLIENT_PAGE_ICONS: Record<ClientPage, typeof Home> = { list: UsersThree, home: PieChart, verified: BadgeCheck, standards: Broom, review: Copy };
const MARKETING_PAGE_ICONS: Partial<Record<MarketingMenuEntry["key"], typeof Home>> = { campaigns: Megaphone, todo: CheckSquare, calendar: CalendarDays, manage: Briefcase };

// Workspace, analytics and data-management pages use the whole content area and
// set their own readable limits inside (tables, side panels, centred chat column).
// Pages not listed here keep the shell's centred reading column.
const FULL_WIDTH_PAGES = new Set<PageId>([
  "home",
  "dashboard",
  "crm",
  "checklist_tasks",
  "task_templates",
  "reports",
  "settings",
  "fms_builder",
  "fms_tasks",
  "forms_library",
  "users",
  "availability",
  "dropdown_master",
  "ask_kiara",
  "marketing",
  "training",
]);

function LoginPage() {
  const { signIn, statusMessage } = useAuth();
  const { theme, setTheme } = useTheme();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      setError(await signIn(username.trim(), password));
    } catch (error) {
      setError(error instanceof Error ? error.message : "Sign-in failed");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthLayout onThemeChange={setTheme} theme={theme}>
        <h1 className="text-center text-3xl font-extrabold tracking-[-0.02em] text-white">Welcome back</h1>
        <p className="mb-6 mt-1 text-center text-sm text-soft-grey">Sign in to JewelOS</p>
        {statusMessage ? <div className="mb-5"><Notice tone="danger">{statusMessage}</Notice></div> : null}
        {error ? <div className="mb-5"><Notice tone="danger">{error}</Notice></div> : null}
        <form className="space-y-4" onSubmit={submit}>
          <label className="block">
            <span className="label">Username or work email</span>
            <input
              autoCapitalize="none"
              autoComplete="username"
              className="field"
              onChange={(event) => setUsername(event.target.value.toLowerCase())}
              required
              spellCheck={false}
              value={username}
            />
          </label>
          <label className="block">
            <span className="label">Password</span>
            <span className="relative block">
              <input
                autoComplete="current-password"
                className="field pr-12"
                onChange={(event) => setPassword(event.target.value)}
                required
                type={showPassword ? "text" : "password"}
                value={password}
              />
              <button aria-label={showPassword ? "Hide password" : "Show password"} aria-pressed={showPassword} className="absolute inset-y-0 right-0 flex w-12 items-center justify-center rounded-r-lg text-task-text-muted transition-colors hover:text-gold-secondary" onClick={() => setShowPassword((shown) => !shown)} type="button">
                {showPassword ? <EyeOff className="size-[18px]" /> : <Eye className="size-[18px]" />}
              </button>
            </span>
          </label>
          <Button className="mt-2 min-h-12 w-full text-base" disabled={submitting} type="submit">
            {submitting ? <><Loader2 className="size-4 animate-spin" />Signing in…</> : "Sign in"}
          </Button>
          <p className="text-center text-xs text-soft-grey">Forgot your password? Ask your Super Admin to set a new one. To change it yourself, open Settings after signing in.</p>
        </form>
    </AuthLayout>
  );
}

function ResetPasswordPage() {
  const { logout, session } = useAuth();
  const { theme, setTheme } = useTheme();
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (password.length < 8) return setError("Use at least 8 characters.");
    if (password !== confirmPassword) return setError("Passwords do not match.");
    if (!session) return setError("This recovery link is invalid or has expired. Request a new one from sign in.");
    setError(null);
    setSubmitting(true);
    const { error: updateError } = await supabase.auth.updateUser({ password });
    setSubmitting(false);
    if (updateError) return setError(updateError.message);
    setSuccess(true);
  };

  return <AuthLayout onThemeChange={setTheme} theme={theme}>
      <h1 className="mb-1 text-center text-3xl font-extrabold tracking-[-0.02em] text-white">Set your password</h1>
      <p className="mb-6 text-center text-sm text-soft-grey">Choose a new password for your JewelOS account.</p>
      {error ? <div className="mb-5"><Notice tone="danger">{error}</Notice></div> : null}
      {success ? <div className="space-y-5"><Notice tone="success">Password updated. You can now sign in.</Notice><Button className="w-full" onClick={() => void logout()}>Return to sign in</Button></div> : <form className="space-y-4" onSubmit={submit}>
        <label className="block"><span className="label">New password</span><input autoComplete="new-password" className="field" minLength={8} onChange={(event) => setPassword(event.target.value)} required type="password" value={password} /></label>
        <label className="block"><span className="label">Confirm new password</span><input autoComplete="new-password" className="field" minLength={8} onChange={(event) => setConfirmPassword(event.target.value)} required type="password" value={confirmPassword} /></label>
        <Button className="mt-2 min-h-12 w-full text-base" disabled={submitting} type="submit">{submitting ? "Updating…" : "Update password"}</Button>
      </form>}
  </AuthLayout>;
}

function IncompleteAccount({ unavailable = false }: { unavailable?: boolean }) {
  const { logout, retrySession, statusMessage } = useAuth();
  return (
    <main className="flex min-h-[100dvh] items-center justify-center bg-obsidian px-5">
      <section className="glass-card max-w-lg rounded-3xl p-8 text-center duration-500 animate-in fade-in slide-in-from-bottom-4">
        <span className="mx-auto mb-4 flex size-14 items-center justify-center rounded-2xl bg-gold-sheen text-on-gold shadow-gold"><Building2 className="size-7" /></span>
        <h1 className="text-3xl font-extrabold tracking-[-0.02em] text-gold-secondary">{unavailable ? "Could not connect to JewelOS" : "Account setup incomplete"}</h1>
        <p className="mt-3 text-sm text-champagne">{statusMessage}</p>
        <Button className="mt-6" onClick={unavailable ? () => void retrySession() : () => void logout()} variant="secondary">
          {unavailable ? "Retry" : "Sign out"}
        </Button>
      </section>
    </main>
  );
}

const noop = () => undefined;

// The last section controls read in this tab, per company: pages open with them, so a part switched off in Developer
// Mode is not drawn before the fresh read arrives, and a failed read keeps them instead of opening everything.
const CONTROLS_CACHE = "jewelos.section-controls.";
function cachedControls(tenantId: string | null | undefined): SectionControls | null {
  if (!tenantId) return null;
  try { const raw = window.sessionStorage.getItem(CONTROLS_CACHE + tenantId); return raw ? validateSectionControls(JSON.parse(raw)) : null; } catch { return null; }
}

function AppShell() {
  const { access, branch, logout, preferences, profile } = useAuth();
  const ui = useInterface();
  const { theme, setTheme } = useTheme();
  const { navigate, path, search } = usePathname();
  const [kiaraSignal, setKiaraSignal] = useState(0);
  const [quickTaskOpen, setQuickTaskOpen] = useState(false);
  const closeQuickTask = useCallback(() => setQuickTaskOpen(false), []);
  const [drawerOpen, setDrawerOpen] = useState(false);
  useEffect(() => setDrawerOpen(false), [path, search]);
  const [sectionControls, setSectionControlsState] = useState(() => cachedControls(profile?.tenant_id) ?? DEFAULT_SECTION_CONTROLS);
  // Pages wait for the first read when this tab has none kept, at most a few seconds.
  const [controlsReady, setControlsReady] = useState(() => cachedControls(profile?.tenant_id) !== null);
  const [savingSectionControls, setSavingSectionControls] = useState(false);
  const setSectionControls = useCallback((next: SectionControls) => {
    setSectionControlsState(next);
    try { if (profile?.tenant_id) window.sessionStorage.setItem(CONTROLS_CACHE + profile.tenant_id, JSON.stringify(next)); } catch { /* private mode: kept in memory only */ }
  }, [profile?.tenant_id]);
  const refreshSectionControls = useCallback(async () => {
    const { data, error } = await supabase.rpc("get_section_availability");
    // Maintenance controls are a convenience overlay, never an access-control
    // dependency: a failed read keeps the last controls read (all open when there
    // are none), and the database still checks every section and server-checked part.
    if (!error) { try { setSectionControls(validateSectionControls(data)); } catch { /* keep the last good controls */ } }
    setControlsReady(true);
  }, [setSectionControls]);
  useEffect(() => {
    if (controlsReady) return;
    const timer = window.setTimeout(() => setControlsReady(true), 4_000);
    return () => window.clearTimeout(timer);
  }, [controlsReady]);
  useEffect(() => {
    let active = true;
    void refreshSectionControls().then(() => { if (!active) return; });
    return () => { active = false; };
  }, [profile?.id, refreshSectionControls]);
  useTenantRealtimeRefresh({ tenantId: profile?.tenant_id, topics: ["settings"], refresh: refreshSectionControls });
  useEffect(() => {
    document.documentElement.dataset.tableDensity = preferences.table_density;
    return () => { delete document.documentElement.dataset.tableDensity; };
  }, [preferences.table_density]);
  // Recurring / To-Do retired (2026-10-21). Notifications and bookmarks still
  // carry its address, so it is replaced, not pushed, with where that work now is.
  useEffect(() => {
    if (path !== LEGACY_RECURRING_TODO_PATH || !profile) return;
    const target = legacyRecurringTodoDestination(profile.user_role);
    replaceUrl(target);
    navigate(target);
  }, [navigate, path, profile]);
  // Availability's board is Attendance > Team > Working status since 0609; old links (and ?employee_id=) land there.
  useEffect(() => {
    if (path !== LEGACY_AVAILABILITY_PATH || !profile) return;
    const target = attendanceStatusPath(new URLSearchParams(window.location.search).get("employee_id"));
    replaceUrl(target);
    navigate(target);
  }, [navigate, path, profile]);
  // Management insights, Supervision and everyone's performance moved from the Dashboard to Reports (2026-12-23).
  // Notifications, bookmarks and saved views still carry the old address.
  useEffect(() => {
    const { search: old } = window.location;
    if (path !== "/dashboard" || !profile || !old) return;
    let current = true;
    void import("@/features/reports/reportViews").then(({ movedDashboardPath }) => {
      const target = current ? movedDashboardPath(old) : null;
      if (target) { replaceUrl(target); navigate(target); }
    }).catch(() => undefined);
    return () => { current = false; };
  }, [navigate, path, profile]);
  // Navigation, route guard, and maintenance overlay all come from one
  // decision: feature availability first, then the user's permission.
  const effectiveAccess = useMemo(() => access ?? (profile ? builtinAccessContext(profile) : null), [access, profile]);
  // Developer Mode's parts (0608): open when the part, the parts above it and its section are on. People who manage
  // Developer Mode keep every part open, as they keep every section.
  const managesControls = effectiveAccess !== null && hasPermission(effectiveAccess, "developer_mode.manage");
  const featureOpen = useCallback((id: string) => managesControls || isFeatureEnabled(sectionControls, id), [managesControls, sectionControls]);
  // Until the day's check-in only Attendance, Leave and Training Videos open, for people who must check in (0620).
  const gate = useCheckInGate(profile?.id, path);
  const waitsForCheckIn = gate.waiting;
  const seesAudit = effectiveAccess !== null && hasPermission(effectiveAccess, "attendance.audit") && featureOpen("attendance.audit");
  // Attendance holds Availability's board and leave since 0609; people with only Availability see just those.
  const attendanceView = effectiveAccess ? attendanceMode(effectiveAccess, sectionControls) : null;
  const workingStatusOpen = effectiveAccess !== null && canUseWorkingStatus(effectiveAccess, sectionControls)
    && hasPermission(effectiveAccess, "availability.manage_others") && featureOpen("attendance.team.status");
  // A screen aid: the badge RPC itself answers 0 without assistant.answer_escalations.
  const kiaraBadge = useKiaraEscalationBadge(profile?.tenant_id, effectiveAccess !== null
    && hasPermission(effectiveAccess, "assistant.answer_escalations")
    && resolvePageAccess(effectiveAccess, sectionControls, "ask_kiara") === "allowed");
  const menu = useMemo(() => (effectiveAccess ? getAccessibleMenu(effectiveAccess, sectionControls) : []).filter((item) => !waitsForCheckIn || openBeforeCheckIn(item.id)), [effectiveAccess, sectionControls, waitsForCheckIn]);
  // Dashboard is part of Home since 2026-12-09: its menu item goes when Home is open to the person.
  const homeIncludesDashboard = menu.some((item) => item.id === "home");
  // Ask Kiara is the chat in the bottom-right corner of every page since
  // 2026-12-09, so it leaves the menu; /ask-kiara stays for chats and Kiara tools.
  const kiaraFloating = menu.some((item) => item.id === "ask_kiara");
  const inMenu = useCallback((id: PageId) => !(homeIncludesDashboard && id === "dashboard") && !(kiaraFloating && id === "ask_kiara"), [homeIncludesDashboard, kiaraFloating]);
  // CRM V2 is its own menu entry (owner 2026-12-14) inside the CRM section: same section switch and page,
  // shown to people with CRM V2. The database checks CRM V2 on every read and write; this only shows the entry.
  const crmV2InMenu = effectiveAccess !== null && hasPermission(effectiveAccess, "crm.version_two");
  const onCrmV2 = path === CRM_V2_PATH || path.startsWith(`${CRM_V2_PATH}/`);
  // Each CRM is a group of its pages in the menu (owner 2026-12-17): Walk-in, Dashboard, Purchase Shifted, Not Bought,
  // Add Referrals, Client Database, Offer Gift Data. The CRM opens on Walk-in. The pages check access again.
  const clientPages = useMemo(() => CLIENT_PAGES.filter((page) => !page.permission || (effectiveAccess !== null && hasPermission(effectiveAccess, page.permission))), [effectiveAccess]);
  const clientView = parseCustomerMasterPath(path)?.view;
  const clientInfo = useClientPages({
    active: (path === "/crm" || path.startsWith("/crm/")) && crmStoreOfPath(path) === "v1" && clientPages.length > 1 && featureOpen("crm.v1.clients"),
    canReview: clientPages.some((page) => page.id === "review"), path, person: profile?.id,
  });
  const crmPages = useCallback((store: CrmStore) => CRM_MENU_PAGES
    .filter((page) => (!page.permission || (effectiveAccess !== null && hasPermission(effectiveAccess, page.permission))) && featureOpen(`crm.${store}.${page.id}`))
    .map((page) => ({
      key: page.id, label: page.label, path: CRM_STORE_PATHS[store][page.path], Icon: CRM_PAGE_ICONS[page.id],
      selected: (path === "/crm" || path.startsWith("/crm/")) && crmStoreOfPath(path) === store && crmMenuPageOfPath(path) === page.id,
      // CRM V1's client pages open from one button (owner 2026-12-29); CRM V2 has one client page.
      ...(store === "v1" && page.id === "clients" ? {
        pages: clientPages.map((item) => ({ key: item.id, label: item.label, hint: item.hint, path: item.path, Icon: CLIENT_PAGE_ICONS[item.id], selected: clientView === item.id, badge: item.id === "review" ? clientInfo.waiting || undefined : undefined })),
        pagesHint: `Show the ${clientPages.length} client pages`, onPagesOpen: clientInfo.told,
        // Not where a visit's form is being filled.
        note: clientInfo.note && !/^\/crm\/(walkins\/|form-setup)/.test(path) ? `Client pages are here now. Press to see all ${clientPages.length}.` : undefined,
      } : {}),
    })), [effectiveAccess, featureOpen, path, clientPages, clientView, clientInfo.waiting, clientInfo.note, clientInfo.told]);
  // Marketing is a group of its pages too (owner 2026-12-17), so the section needs no menu of its own.
  const marketingPages = useMemo(() => {
    const page = marketingRoute(path)?.page;
    return marketingMenu((key) => effectiveAccess !== null && hasPermission(effectiveAccess, key), (id) => featureOpen(`marketing.${id}`))
      .map((entry) => ({ ...entry, Icon: MARKETING_PAGE_ICONS[entry.key] ?? Megaphone, selected: !!page && (isManagePage(page) ? entry.key === "manage" : entry.key === page) }));
  }, [effectiveAccess, featureOpen, path]);
  // Query Studio is a page of Reports (owner 2026-12-19), shown with query_studio.run; the server checks it on every run.
  const canQueryStudio = effectiveAccess !== null && hasPermission(effectiveAccess, "query_studio.run") && featureOpen("reports.query_studio");
  // Which figures Reports may show: the same section and permission checks as those sections; every read is checked again.
  const reportSources = useMemo<ReportSources>(() => {
    const open = (id: PageId) => effectiveAccess !== null && resolvePageAccess(effectiveAccess, sectionControls, id) === "allowed";
    const may = (key: PermissionKey) => effectiveAccess !== null && hasPermission(effectiveAccess, key);
    return {
      // Everyone's work needs the EM report permission; without it, only the person's own (0607).
      tasks: may("dashboard.view_team_performance") ? "team" : open("dashboard") ? "me" : null, insights: open("dashboard"), attendance: open("attendance") && may("attendance.view_team"),
      calls: !open("calls") ? null : may("crm.review_calls") ? "team" : "me", crmV1: open("crm"), crmV2: open("crm") && crmV2InMenu, queryStudio: canQueryStudio,
    };
  }, [canQueryStudio, crmV2InMenu, effectiveAccess, sectionControls]);
  const reportsPages = useMemo(() => canQueryStudio ? [
    { key: "reports", label: "Reports", path: "/reports", Icon: FileSpreadsheet, selected: path === "/reports" },
    { key: "query_studio", label: "Query Studio", path: QUERY_STUDIO_PATH, Icon: TerminalSquare, selected: path === QUERY_STUDIO_PATH },
  ] : null, [canQueryStudio, path]);
  // Publish update (0651): the newest version is the Super Admins' until one of them publishes it.
  const publishes = managesControls && !waitsForCheckIn;
  const release = useReleaseState();
  useEffect(() => { setReleaseAudience(access ? hasPermission(access, "developer_mode.manage") ? "super_admin" : "everyone" : null); }, [access]);
  useEffect(() => () => setReleaseAudience(null), []);
  const nav = useMemo(() => menu.filter((item) => inMenu(item.id)).flatMap((item) => {
    const entry = { ...item, Icon: PAGE_ICONS[item.id], label: item.label, preload: preloadOnIntent(item.id) };
    if (item.id === "reports" && reportsPages) return [{ ...entry, selected: path === "/reports" || path === QUERY_STUDIO_PATH, children: reportsPages }];
    if (item.id === "marketing") return [{ ...entry, selected: path === "/marketing" || path.startsWith("/marketing/"), children: marketingPages }];
    if (item.id === "settings" && publishes) return [{ ...entry, selected: path !== PUBLISH_UPDATE_PATH }, { ...entry, navKey: "publish_update", fixed: true, Icon: Rocket, label: release.waiting ? "Publish update (new)" : "Publish update", path: PUBLISH_UPDATE_PATH, description: "Give everyone the newest version", selected: path === PUBLISH_UPDATE_PATH }];
    if (item.id !== "crm") return [entry];
    // Each CRM opens on its first open page; a CRM switched off in Developer Mode leaves the menu.
    const v1Pages = featureOpen("crm.v1") ? crmPages("v1") : [];
    const v2Pages = crmV2InMenu && featureOpen("crm.v2") ? crmPages("v2") : [];
    return [
      ...(v1Pages[0] ? [{ ...entry, label: "CRM V1", path: v1Pages[0].path, selected: !onCrmV2, children: v1Pages }] : []),
      ...(v2Pages[0] ? [{ ...entry, navKey: "crm_v2", Icon: DiamondsFour, label: "CRM V2", path: v2Pages[0].path, description: "Walk-ins and CRM V2 clients", selected: onCrmV2, children: v2Pages }] : []),
    ];
  }), [menu, inMenu, crmV2InMenu, onCrmV2, crmPages, featureOpen, marketingPages, reportsPages, path, publishes, release.waiting]);
  // A CRM page switched off moves to the first open page of that CRM, then of the other; null when none is open.
  const crmClosedTarget = useMemo(() => {
    if (!(path === "/crm" || path.startsWith("/crm/"))) return undefined;
    const store = crmStoreOfPath(path);
    const page = crmMenuPageOfPath(path);
    if (featureOpen(`crm.${store}`) && (!page || featureOpen(`crm.${store}.${page}`))) return undefined;
    const openPages = (other: CrmStore) => (other === "v2" && !crmV2InMenu) || !featureOpen(`crm.${other}`) ? [] : crmPages(other);
    return (openPages(store)[0] ?? openPages(store === "v1" ? "v2" : "v1")[0])?.path ?? null;
  }, [crmPages, crmV2InMenu, featureOpen, path]);
  useEffect(() => {
    if (!crmClosedTarget || !controlsReady) return;
    replaceUrl(crmClosedTarget);
    navigate(crmClosedTarget);
  }, [controlsReady, crmClosedTarget, navigate]);
  const launcherItems = useMemo(() => {
    const accessible = new Set(menu.map((item) => item.id));
    // The Super Admin launcher lists every implemented section with its
    // description; keep only the ones this user can open.
    return getLauncherMenuForRole("super_admin")
      .filter((item) => accessible.has(item.id) && inMenu(item.id));
  }, [menu, inMenu]);
  // Any form fills a customer's details from their phone number, for people allowed into CRM (2026-11-04;
  // from the customer master database since 2026-11-20).
  const crmLookupAllowed = !waitsForCheckIn && effectiveAccess !== null && resolvePageAccess(effectiveAccess, sectionControls, "crm") === "allowed";
  // JewelOS Calling: calls made from the phone are saved from any page, for people in the Calls section (migration 0591).
  const callsOpen = !waitsForCheckIn && effectiveAccess !== null && resolvePageAccess(effectiveAccess, sectionControls, "calls") === "allowed";
  const callingAllowed = callsOpen && hasPermission(effectiveAccess, "crm.make_calls");
  // The phone's own call history is taken only for people chosen for it (migration 0615; the server checks too).
  // Also of people who do not call from JewelOS themselves (0657). In the Android app the server is asked for everyone in Calls:
  // by official number (0665) the person's number decides, not the permission.
  const phoneHistory = callsOpen && (hasPermission(effectiveAccess, "calls.phone_history") || isJewelOSWebShell());
  // The tour opens by itself once per person on a new installation, and again from Training Videos.
  const [tourReplay, setTourReplay] = useState(false);
  const [tourDone, setTourDone] = useState(false);
  const closeTour = useCallback(() => { setTourReplay(false); setTourDone(true); }, []);
  const trainingAllowed = effectiveAccess !== null && resolvePageAccess(effectiveAccess, sectionControls, "training") === "allowed";
  const tourWaiting = !!profile && !tourDone && !tourSeen(profile.id) && (!controlsReady || trainingAllowed);
  const tourOpen = trainingAllowed && controlsReady && gate.ready && !waitsForCheckIn && (tourReplay || tourWaiting);
  const menuKey = menu.map((item) => item.id).filter((id) => IDLE_PRELOAD_PAGES.includes(id)).join(",");
  useEffect(() => {
    if (!menuKey) return;
    return prefetchPagesWhenIdle((menuKey.split(",") as PageId[]).flatMap((id) => id === "home" && ui.applied === "focus" ? [FocusHomePage.preload] : PAGE_PRELOADS[id] ?? []));
  }, [menuKey, ui.applied]);
  if (!profile || !effectiveAccess) return null;
  const isSuperAdmin = hasPermission(effectiveAccess, "developer_mode.manage");
  const disabledSectionCount = ALL_MENU_ITEMS.filter((item) => isImplementedPage(item.id) && sectionControls.section_availability[item.id] === false).length
    + FEATURE_REGISTRY.filter((item) => !isFeatureSwitchedOn(sectionControls, item.id)).length;
  const persistSectionControls = async (nextControls: typeof sectionControls) => {
    setSavingSectionControls(true);
    try {
      setSectionControls(await saveSectionControls(nextControls));
    } catch {
      toast.error("Unable to save Developer Mode. Please refresh and retry.");
    } finally {
      setSavingSectionControls(false);
    }
  };
  // Every /crm/* path belongs to the CRM section (web only; the shared path map is unchanged).
  // Every /sales-recording/* path belongs to Store Intelligence and every /marketing/* path to Marketing.
  const requestedPage = path === "/crm" || path.startsWith("/crm/") ? "crm" : path.startsWith("/sales-recording/") ? "sales_recording" : path.startsWith("/marketing/") ? "marketing" : getPageForPath(path) ?? "home";
  // Permission management sits under Settings but depends only on the
  // protected permission, so a Super Admin can never be locked out of it.
  const showPermissionManagement = path === "/settings/permissions" && hasPermission(effectiveAccess, "permissions.manage");
  const requestedAccess = showPermissionManagement ? "allowed" : waitsForCheckIn && !openBeforeCheckIn(requestedPage) ? "denied" : resolvePageAccess(effectiveAccess, sectionControls, requestedPage);
  // A section the user may not open lands on their Dashboard (as before) or,
  // when that is not permitted either, on their first permitted section.
  const fallbackPage = waitsForCheckIn && menu.some((item) => item.id === "attendance") ? "attendance" : menu.some((item) => item.id === "home") ? "home" : menu.some((item) => item.id === "dashboard") ? "dashboard" : menu[0]?.id;
  const currentPage: PageId = requestedAccess === "denied" ? fallbackPage ?? requestedPage : requestedPage;
  const pageAccess = requestedAccess === "denied" && !fallbackPage ? "denied" : requestedAccess === "denied" ? "allowed" : requestedAccess;
  // Voice assignment everywhere, offered on the same terms as inside Tasks:
  // the database-resolved key, and only while the Tasks section is open.
  // Not on Ask Kiara: the floating button would cover its Send button, and Kiara
  // has its own voice input (Phase 7) that must not be confused with task voice.
  const canUseGlobalVoice = !waitsForCheckIn && (access ? hasPermission(access, "tasks.voice_assign") : false)
    && resolvePageAccess(effectiveAccess, sectionControls, "checklist_tasks") === "allowed"
    && currentPage !== "ask_kiara" && currentPage !== "sales_recording";
  // Quick delegation (Home and Dashboard) is an explicit per-person grant (0517);
  // the pinned-people RPCs check it again. The mic inside it still needs voice assignment.
  const canQuickDelegate = (access ? hasPermission(access, "tasks.quick_delegation") : false)
    && resolvePageAccess(effectiveAccess, sectionControls, "checklist_tasks") === "allowed";
  const canVoiceDelegate = access ? hasPermission(access, "tasks.voice_assign") : false;
  // The Kiara chat button stays off Kiara's own page and Store Intelligence (its record button sits there).
  // ... nor on Calls, where the dial pad button takes its place.
  const kiaraShown = kiaraFloating && currentPage !== "ask_kiara" && currentPage !== "sales_recording" && currentPage !== "calls";
  const homeApps = (["crm", "calls", "attendance", "reports", "task_templates", "forms_library", "fms_builder", "marketing"] as const).flatMap((id) => {
    const item = nav.find((entry) => entry.id === id);
    return item ? [{ key: item.id, label: item.id === "crm" ? "CRM" : item.label, path: item.path, Icon: item.Icon, tone: pageTone(item.id) }] : [];
  });
  const pageContent = showPermissionManagement ? <PermissionManagementPage onBack={() => stepBackOr(() => navigate("/settings"))} />
    : path === DEVELOPER_MODE_PATH && isSuperAdmin && !waitsForCheckIn ? <DeveloperModePage controls={sectionControls} onBack={() => stepBackOr(() => navigate("/settings"))} onOpenPermissions={navigate} onSave={persistSectionControls} saving={savingSectionControls} />
    : path === PUBLISH_UPDATE_PATH && isSuperAdmin && !waitsForCheckIn ? <PublishUpdatePage onBack={() => stepBackOr(() => navigate("/settings"))} />
    : !controlsReady || !gate.ready ? <PageLoading />
    : pageAccess === "denied" ? <div className="p-4"><Notice tone="danger">No sections are available to your account. Contact your Super Admin.</Notice></div>
    : pageAccess === "disabled" ? <SectionMaintenanceNotice section={currentPage === "checklist_tasks" ? "Tasks" : currentPage === "forms_library" ? "Forms Library" : currentPage === "fms_builder" ? "FMS" : currentPage === "dropdown_master" ? "Dropdown Master" : currentPage === "task_templates" ? "Task Control" : currentPage.replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase())} /> : (currentPage === "home" || (currentPage === "dashboard" && homeIncludesDashboard)) ? ui.applied === "focus" ? <FocusBoundary onFailure={ui.reportFocusFailure}><FocusHomePage canAddMember={nav.some((item) => item.id === "users") && (hasPermission(effectiveAccess, "users.manage") || hasPermission(effectiveAccess, "users.manage_scoped"))} canManageOthers={hasPermission(effectiveAccess, "permissions.manage")} canQuickDelegate={canQuickDelegate} canReports={resolvePageAccess(effectiveAccess, sectionControls, "dashboard") === "allowed"} canVoice={canVoiceDelegate} crmV2={crmV2InMenu && featureOpen("crm.v2") && hasPermission(effectiveAccess, "crm.view") && resolvePageAccess(effectiveAccess, sectionControls, "crm") === "allowed"} focusReports={currentPage === "dashboard"} notificationsPath={nav.find((item) => item.id === "notifications")?.path} onNavigate={navigate} /></FocusBoundary> : <HomePage apps={homeApps} attendance={nav.some((item) => item.id === "attendance") && hasPermission(effectiveAccess, "attendance.check_in") && featureOpen("home.check_in")} canManageOthers={hasPermission(effectiveAccess, "permissions.manage")} canQuickDelegate={canQuickDelegate} canReports={resolvePageAccess(effectiveAccess, sectionControls, "dashboard") === "allowed"} canVoice={canVoiceDelegate} crmV2={crmV2InMenu && featureOpen("crm.v2") && hasPermission(effectiveAccess, "crm.view") && resolvePageAccess(effectiveAccess, sectionControls, "crm") === "allowed"} focusReports={currentPage === "dashboard"} notificationsPath={nav.find((item) => item.id === "notifications")?.path} onNavigate={navigate} />
    : currentPage === "dashboard" ? <div className="text-task-text"><DashboardPage /></div>
    : currentPage === "reports" && path === QUERY_STUDIO_PATH ? canQueryStudio ? <QueryStudioPage onNavigate={navigate} sources={reportSources} /> : <div className="p-4"><Notice>Query Studio is not available to your account. Ask your Super Admin.</Notice></div>
    : currentPage === "reports" ? <ReportsPage navigate={navigate} sources={reportSources} />
    : currentPage === "sales_recording" ? <StoreIntelligencePage navigate={navigate} path={path} search={search} />
    : currentPage === "marketing" ? <MarketingPage navigate={navigate} path={path} search={search} />
    : currentPage === "attendance" ? <AttendancePage audit={seesAudit} mode={attendanceView ?? "full"} navigate={navigate} search={requestedPage === "attendance" || requestedPage === "availability" ? search : ""} workingStatus={workingStatusOpen} />
    : currentPage === "calls" ? <CallsSection navigate={navigate} search={search} />
    : currentPage === "training" ? <TrainingPage access={effectiveAccess} controls={sectionControls} navigate={navigate} onShowTour={() => setTourReplay(true)} search={search} />
    : currentPage === "settings" ? <SettingsPage onNavigate={navigate} path={path} />
    : currentPage === "users" ? <TeamDirectoryPage />
    : currentPage === "dropdown_master" ? <DropdownMasterPage />
      : currentPage === "checklist_tasks" ? path === "/tasks" && new URLSearchParams(search).get("view") === "calendar" ? <TasksCalendarPage onNavigate={navigate} search={search} /> : path === "/tasks/import" ? <TaskBulkImportPage onBack={() => navigate("/tasks")} /> : path === "/tasks/assigning-left" ? <AssigningLeftPage /> : path === "/tasks/fms" ? <FmsAssignedWorkPage key={search} onNavigate={navigate} /> : path === "/tasks/coordinator" ? <PcWorkPage onNavigate={navigate} search={search} /> : <TasksPage path={path} />
      : currentPage === "task_templates" ? <TaskTemplatesPage onNavigate={navigate} />
      : currentPage === "availability" ? <PageLoading />
          : currentPage === "forms_library" ? <FormsPage />
              : currentPage === "fms_builder" ? <FMSBuilderPage />
                : currentPage === "notifications" ? <NotificationsPage onNavigate={navigate} />
                : currentPage === "ask_kiara" ? <AskKiaraPage onNavigate={navigate} search={search} />
                : currentPage === "crm" ? crmClosedTarget === null ? <PartUnavailable part={`crm.${crmStoreOfPath(path)}`} /> : crmClosedTarget ? <PageLoading /> : <CrmWorkspacePage navigate={navigate} path={path} search={search} />
            : <div className="text-task-text"><DashboardPage /></div>;

  // Create Task on Tasks takes the corner; Kiara moves up. New Walk-in is in the CRM page headings since 2026-12-17.
  const classic = ui.applied !== "focus";
  // Only Home and Tasks keep the button: elsewhere it covers list actions.
  const voiceFloats = !classic || ["home", "dashboard", "checklist_tasks"].includes(currentPage);
  const pageHasFloatingAction = currentPage === "checklist_tasks" && (!classic || (path !== "/tasks/import" && path !== "/tasks/assigning-left" && path !== "/tasks/fms" && !(path === "/tasks" && new URLSearchParams(search).get("view") === "calendar")));
  // Inside the floating after-call card (Android app 4): only the call's form, without the app's menus.
  if (path === CALL_SHEET_PATH) return <Suspense fallback={<PageLoading />}><CallSheetWindow allowed={callingAllowed} canV2={crmV2InMenu} phoneHistory={phoneHistory} person={profile?.id ?? null} /></Suspense>;
  return (
    <FeatureProvider open={featureOpen}>
    <FormCrmServicesContext.Provider value={crmLookupAllowed ? customerFormServices : undefined}>
    <ApplicationShell
      badges={kiaraBadge ? { ask_kiara: kiaraBadge } : undefined}
      branch={branch}
      customRole={access?.customRole}
      currentPage={currentPage === "dashboard" && homeIncludesDashboard ? "home" : currentPage}
      developerModeControl={isSuperAdmin && !waitsForCheckIn ? <button aria-current={path === DEVELOPER_MODE_PATH ? "page" : undefined} aria-label={`Developer Mode${disabledSectionCount ? `, ${disabledSectionCount} switched off` : ""}`} className={`relative flex h-9 shrink-0 items-center gap-2 rounded-full border px-2.5 text-xs font-semibold transition md:h-8 md:px-3 ${path === DEVELOPER_MODE_PATH ? "border-gold bg-gold-sheen text-on-gold shadow-gold" : "border-gold/30 text-gold-secondary hover:bg-gold/10"}`} onClick={() => navigate(DEVELOPER_MODE_PATH)} type="button"><Wrench aria-hidden className="size-4 md:hidden" /><span aria-hidden className={`size-2 rounded-full ${disabledSectionCount ? "bg-task-overdue" : "bg-success"}`} /><span aria-hidden className="hidden md:inline">Developer Mode{disabledSectionCount ? ` · ${disabledSectionCount} off` : ""}</span></button> : undefined}
      kiaraBadge={kiaraBadge}
      onOpenKiara={kiaraShown ? () => setKiaraSignal((value) => value + 1) : undefined}
      launcherItems={launcherItems}
      logoDarkUrl={wordmarkUrl}
      logoLightUrl={wordmarkUrl}
      drawerOpen={drawerOpen}
      nav={nav}
      navigate={navigate}
      onDrawerOpenChange={setDrawerOpen}
      onLogout={logout}
      onQuickCreateTask={canUseGlobalVoice ? () => setQuickTaskOpen(true) : undefined}
      path={path}
      profile={profile}
      theme={theme}
      onThemeChange={setTheme}
      fullBleed={FULL_WIDTH_PAGES.has(currentPage)}
    >
      {waitsForCheckIn ? <div className="mb-3 px-3 pt-3 md:px-0 md:pt-0"><Notice>Check in to open the rest of JewelOS.</Notice></div> : null}
      <PhotoHost canView={access?.effectiveRole === "super_admin"} />
      <RecordingBanner employeeId={profile.id} hidden={path === "/sales-recording/record"} onOpen={() => navigate("/sales-recording/record")} />
      <LazyPageErrorBoundary onNavigate={navigate} resetKey={path}><Suspense fallback={<PageLoading />}>{pageContent}</Suspense></LazyPageErrorBoundary>
    </ApplicationShell>
    {kiaraShown ? <KiaraWidget badge={kiaraBadge} inBar={classic} openSignal={kiaraSignal} onNavigate={navigate} raised={pageHasFloatingAction} /> : null}
    {canUseGlobalVoice && voiceFloats ? <GlobalVoiceTaskButton level={((pageHasFloatingAction ? 1 : 0) + (kiaraShown && !classic ? 1 : 0)) as 0 | 1 | 2} phoneOnly={classic} profile={profile} /> : null}
    <PhoneActionsDock count={(pageHasFloatingAction ? 1 : 0) + (kiaraShown && !classic ? 1 : 0) + (canUseGlobalVoice && voiceFloats ? 1 : 0)} />
    {quickTaskOpen && canUseGlobalVoice ? <Suspense fallback={null}><QuickTaskComposer onClose={closeQuickTask} onReady={noop} profile={profile} /></Suspense> : null}
    {/* One thing at a time: the daily checklist and the alerts question wait for the tour. */}
    {tourOpen ? <Suspense fallback={null}><FeatureTour access={effectiveAccess} controls={sectionControls} name={profile.employee_name} navigate={navigate} onDone={closeTour} /></Suspense> : null}
    {tourOpen || tourWaiting || waitsForCheckIn || !gate.ready ? null : <>
      <DailyChecklistGate profileId={profile.id} />
      <Suspense fallback={null}><PhoneAlertsPrompt key={profile.id} profileId={profile.id} /></Suspense>
    </>}
    <Suspense fallback={null}><DeviceReport key={profile.id} person={profile.id} /></Suspense>
    {callsOpen && hasPermission(effectiveAccess, "calls.phone_alerts") ? <Suspense fallback={null}><CallPhoneProblems key={profile.id} navigate={navigate} /></Suspense> : null}
    {callingAllowed || phoneHistory ? <Suspense fallback={null}><CallingHost canCall={callingAllowed} canV2={crmV2InMenu} navigate={navigate} onSignOut={() => void logout()} person={profile?.id ?? null} phoneHistory={phoneHistory} /></Suspense> : null}
    </FormCrmServicesContext.Provider>
    </FeatureProvider>
  );
}

function AuthenticatedApp() {
  const { status } = useAuth();
  const { bootstrapping } = useInterface();
  const [welcomed, setWelcomed] = useState(welcomeSeen);
  // The company interface is read with the session; the brief wait (bounded in
  // InterfaceProvider) avoids drawing Classic and then replacing it with Focus.
  if (status === "loading" || (status === "authenticated" && bootstrapping)) {
    return <BrandedLoading label="Loading JewelOS…" />;
  }
  if (status === "incomplete") return <IncompleteAccount />;
  if (status === "unavailable") return <IncompleteAccount unavailable />;
  if (status !== "authenticated") return <><LoginPage />{welcomed ? null : <Suspense fallback={null}><WelcomeJourney onDone={() => setWelcomed(true)} /></Suspense>}</>;
  return <AppShell />;
}

function AppToaster() {
  const { theme } = useTheme();
  const isMobile = useIsMobile();
  // Bottom-right would sit under the mobile navigation bar, so on a phone the
  // toast comes down from the top where nothing covers it.
  const focus = useInterface().applied === "focus";
  // Focus: new work, delays, FMS steps and every other alert rise from the bottom centre, above the phone bar.
  if (focus) return <Toaster
    offset={24}
    mobileOffset={{ bottom: 88 }}
    position="bottom-center"
    theme={theme}
    toastOptions={{ classNames: { toast: "focus-toast", title: "focus-toast-title", description: "focus-toast-description", actionButton: "focus-toast-action" } }}
    visibleToasts={4}
  />;
  return <Toaster
    position={isMobile ? "top-center" : "bottom-right"}
    richColors
    theme={theme}
    toastOptions={{ style: { fontSize: "0.9375rem" } }}
  />;
}

export function App() {
  return (
    <ThemeProvider><AuthProvider><InterfaceProvider enabled={window.location.pathname !== "/reset-password"}>{window.location.pathname === "/reset-password" ? <ResetPasswordPage /> : <AuthenticatedApp />}<AppToaster /></InterfaceProvider></AuthProvider><UpdateGate /></ThemeProvider>
  );
}
