export const USER_ROLES = [
  "super_admin",
  "admin",
  "manager",
  "hr",
  "crm",
  "staff",
  "doer",
  "housekeeping",
] as const;

export type UserRole = (typeof USER_ROLES)[number];

export const PAGE_IDS = [
  "home",
  "dashboard",
  "crm",
  "checklist_tasks",
  // Retired as a destination (2026-10-21): recurring work is created in Tasks and
  // managed in Task Control. The id stays because the database section-availability
  // and permission contracts still declare it.
  "recurring_todo",
  "task_templates",
  // Retired as a destination: evidence is now a panel inside Task Control. The id
  // stays because the database section-availability contract still declares it.
  "task_evidence",
  "delegation_tasks",
  "fms_tasks",
  "fms_builder",
  "forms_library",
  "meeting_ai",
  "notifications",
  "users",
  "availability",
  "reports",
  "dropdown_master",
  "settings",
  "ask_kiara",
  "sales_recording",
  "marketing",
  "attendance",
  "calls",
  "training",
] as const;

export type PageId = (typeof PAGE_IDS)[number];

export type MenuItem = Readonly<{
  id: PageId;
  label: string;
  path: string;
}>;

export type LauncherMenuItem = MenuItem & Readonly<{ description: string }>;

export const ALL_MENU_ITEMS: readonly MenuItem[] = [
  { id: "home", label: "Home", path: "/" },
  { id: "dashboard", label: "Dashboard", path: "/dashboard" },
  // The CRM opens on its Client database; /crm stays the Overview (owner brief 2026-12-04).
  { id: "crm", label: "CRM", path: "/crm" },
  { id: "checklist_tasks", label: "Tasks", path: "/tasks" },
  { id: "task_templates", label: "Task Control", path: "/task-templates" },
  { id: "fms_builder", label: "FMS", path: "/fms" },
  { id: "forms_library", label: "Forms Library", path: "/forms" },
  { id: "meeting_ai", label: "Meeting AI", path: "/meeting-ai" },
  { id: "notifications", label: "Notifications", path: "/notifications" },
  { id: "users", label: "Users", path: "/users" },
  { id: "availability", label: "Availability", path: "/availability" },
  { id: "reports", label: "Reports", path: "/reports" },
  { id: "dropdown_master", label: "Dropdown Master", path: "/dropdown-master" },
  { id: "ask_kiara", label: "Ask Kiara", path: "/ask-kiara" },
  { id: "settings", label: "Settings", path: "/settings" },
  { id: "sales_recording", label: "Store Intelligence", path: "/sales-recording" },
  { id: "marketing", label: "Marketing", path: "/marketing" },
  { id: "attendance", label: "Attendance", path: "/attendance" },
  // Calling is a section of its own, on the CRM V1 client database (owner 2026-12-21, migration 0591).
  { id: "calls", label: "Calls", path: "/calls" },
  { id: "training", label: "Training Videos", path: "/training" },
] as const;

export const IMPLEMENTED_PAGE_IDS: readonly PageId[] = [
  "home",
  "dashboard",
  "checklist_tasks",
  "task_templates",
  "users",
  "availability",
  "dropdown_master",
  "forms_library",
  "fms_tasks",
  "fms_builder",
  "notifications",
  "crm",
  "reports",
  "settings",
  "ask_kiara",
  "sales_recording",
  "marketing",
  "attendance",
  "calls",
  "training",
] as const;

const IMPLEMENTED_PAGES = new Set<PageId>(IMPLEMENTED_PAGE_IDS);

const APP_DESCRIPTIONS: Partial<Readonly<Record<PageId, string>>> = {
  home: "See today's authorized work, linked forms, FMS stages, and activity.",
  dashboard: "Review truthful operational analytics and transparent formulas.",
  crm: "Manage clients, walk-ins, interactions, follow-ups, and documents.",
  fms_tasks: "Run assigned stages and authorized workflows.",
  fms_builder: "Run live workflows and design versioned process flows.",
  forms_library: "Browse, fill, and manage authorized forms and submissions.",
  users: "Browse employees by department and manage authorized accounts.",
  availability: "Record real working availability.",
  task_templates: "Track progress, chase overdue work, review evidence, and manage every task template in one place.",
  dropdown_master: "Maintain active master values.",
  reports: "Preview fixed reports and manage private CSV exports.",
  settings: "Manage account preferences and authorized organization defaults.",
  ask_kiara: "Ask about your work, using JewelOS, and company SOPs.",
  sales_recording: "Record customer conversations, see summaries and coaching, and (managers) review the team.",
  marketing: "Campaigns, what each agency promised and did, and what came out of it.",
  attendance: "Check in and out, your days, corrections, leave and salary slips.",
  calls: "Call your clients, log every call and follow-up, and see calling numbers.",
  training: "Short videos that show how to use each section you can open.",
};

const COMMON_WORK_PAGES: readonly PageId[] = [
  "attendance",
  "home",
  "dashboard",
  "checklist_tasks",
  "fms_builder",
  "forms_library",
  "meeting_ai",
  "notifications",
  "availability",
  "reports",
  "settings",
  "ask_kiara",
  "training",
];

export const ROLE_PAGES: Readonly<Record<UserRole, readonly PageId[]>> = {
  super_admin: PAGE_IDS,
  admin: PAGE_IDS.filter((page) => page !== "dropdown_master"),
  manager: [...COMMON_WORK_PAGES, "crm", "calls", "users", "reports", "task_templates", "sales_recording", "marketing"],
  hr: [
    "attendance",
    "home",
    "dashboard",
    "checklist_tasks",
    "notifications",
    "users",
    "availability",
    "reports",
    "settings",
    "task_templates",
    "ask_kiara",
    "training",
  ],
  crm: [...COMMON_WORK_PAGES, "crm", "calls", "reports"],
  staff: COMMON_WORK_PAGES,
  doer: ["attendance", "home", "dashboard", "checklist_tasks", "fms_builder", "notifications", "availability", "reports", "settings", "ask_kiara", "training"],
  housekeeping: [
    "attendance",
    "home",
    "dashboard",
    "checklist_tasks",
    "notifications",
    "availability",
    "reports",
    "settings",
    "ask_kiara",
    "training",
  ],
};

export function allowedPages(role: UserRole): readonly PageId[] {
  return ROLE_PAGES[role];
}

export function getMenuForRole(role: UserRole): readonly MenuItem[] {
  const allowed = new Set(allowedPages(role));
  return ALL_MENU_ITEMS.filter((item) => allowed.has(item.id));
}

export function isImplementedPage(page: PageId): boolean {
  return IMPLEMENTED_PAGES.has(page);
}

export function getImplementedMenuForRole(role: UserRole): readonly MenuItem[] {
  return getMenuForRole(role).filter((item) => isImplementedPage(item.id));
}

export function getLauncherMenuForRole(role: UserRole): readonly LauncherMenuItem[] {
  return getImplementedMenuForRole(role).flatMap((item) => {
    const description = APP_DESCRIPTIONS[item.id];
    return description ? [{ ...item, description }] : [];
  });
}

export function canAccessPage(role: UserRole, page: PageId): boolean {
  return allowedPages(role).includes(page);
}

export const TASK_IN_LOOP_PATH = "/tasks/in-loop";

/**
 * The retired Recurring / To-Do address. Notifications and bookmarks still carry
 * it; it is authorized as Tasks (every role has Tasks) and the shell then
 * replaces it with the destination for the viewer's role
 * (`legacyRecurringTodoDestination`).
 */
export const LEGACY_RECURRING_TODO_PATH = "/recurring-todo";

/**
 * Availability's board is Attendance > Team > Working status since 0609 (owner 2026-12-23). Old links, bookmarks and
 * insights still carry /availability (with ?employee_id=); App replaces them with this address, and Attendance then
 * decides what the person may see.
 */
export const LEGACY_AVAILABILITY_PATH = "/availability";
export function attendanceStatusPath(employeeId?: string | null): string {
  return `/attendance?tab=team&view=status${employeeId ? `&employee_id=${encodeURIComponent(employeeId)}` : ""}`;
}

/** Query Studio sits inside Reports (owner 2026-12-19); query_studio.run decides who may open it (migration 0586). */
export const QUERY_STUDIO_PATH = "/reports/query-studio";
/** The page inside the Android app's floating after-call card (app 4, 0600): only the call's form. */
export const CALL_SHEET_PATH = "/calls/sheet";
/** Developer Mode is a Settings page of its own (owner 2026-12-19); developer_mode.manage opens it. */
export const DEVELOPER_MODE_PATH = "/settings/developer";
/** Publish update (0650): a new version goes from Super Admins to everyone. */
export const PUBLISH_UPDATE_PATH = "/settings/updates";

export function getPageForPath(path: string): PageId | undefined {
  path = path.split(/[?#]/, 1)[0] ?? path;
  // Task evidence used to be its own destination; it is now a panel inside Task
  // Control, so old links and bookmarks land on the workspace that absorbed it.
  if (path === "/task-evidence") return "task_templates";
  if (path === LEGACY_RECURRING_TODO_PATH) return "checklist_tasks";
  if (path === "/tasks/checklist" || path === "/tasks/delegation" || path === TASK_IN_LOOP_PATH || path === "/tasks/import" || path === "/tasks/assigning-left") return "checklist_tasks";
  // Permission management lives inside Settings; the page itself additionally
  // requires the protected permissions.manage permission.
  if (path === "/settings/permissions") return "settings";
  // Each Settings section has its own address (/settings/<section>); the page decides which ones the person may open.
  if (/^\/settings\/[a-z0-9-]+$/.test(path)) return "settings";
  if (path === QUERY_STUDIO_PATH) return "reports";
  if (path === CALL_SHEET_PATH) return "calls";
  // Assigned FMS work is protected by Tasks access, independently of builder access.
  if (path === "/tasks/fms") return "checklist_tasks";
  // A Process Coordinator's "All" list for one work type (0599); the server checks who is a coordinator.
  if (path === "/tasks/coordinator") return "checklist_tasks";
  return ALL_MENU_ITEMS.find((item) => item.path === path)?.id;
}
