import { hasPermission, isFeatureId, type AccessContext } from "@jewelos/core";

/**
 * Settings as separate pages (/settings/<id>). Each section names who may open it, using the same
 * checks its cards always used; the server still enforces every save. Only the open section's
 * components mount, so a section's own data (calendar, purge counts, diagnostics, checklists) loads
 * only when that section is opened.
 */
export type SettingsSectionId =
  | "account" | "security" | "preferences" | "calendar" | "interface"
  | "organization" | "branch" | "task-penalties" | "daily-checklists"
  | "customer-security" | "crm-v2" | "data-maintenance"
  | "permissions" | "developer" | "diagnostics";

export type SettingsGroup = "Personal" | "Organization" | "Data & security" | "Administration";

/** `open`: Developer Mode's parts (settings.<id>, 0607). Pages that are not parts (account, password, preferences,
 * Permission management, Developer Mode) never close, so nobody is locked out of their account or of the switches. */
export type SettingsContext = Readonly<{ access: AccessContext | null; role: string | null; focus: boolean; open?: (part: string) => boolean }>;

const partOpen = (section: SettingsSection, context: SettingsContext) => !isFeatureId(`settings.${section.id}`) || (context.open?.(`settings.${section.id}`) ?? true);

export type SettingsSection = Readonly<{
  id: SettingsSectionId;
  label: string;
  group: SettingsGroup;
  visible: (context: SettingsContext) => boolean;
  /** Opens a page of its own instead of rendering inside Settings. */
  path?: string;
}>;

const can = (key: Parameters<typeof hasPermission>[1]) => ({ access }: SettingsContext) => hasPermission(access, key);
const superAdmin = ({ role }: SettingsContext) => role === "super_admin";
const always = () => true;

export const SETTINGS_SECTIONS: readonly SettingsSection[] = [
  { id: "account", label: "Account & identity", group: "Personal", visible: always },
  { id: "security", label: "Password & session", group: "Personal", visible: always },
  { id: "preferences", label: "My preferences", group: "Personal", visible: always },
  { id: "calendar", label: "Google Calendar", group: "Personal", visible: always },
  // The company look (Classic or Focus) and, while Focus is on or previewed, each person's Appearance (colours, frost, menu).
  { id: "interface", label: "Company interface & appearance", group: "Organization", visible: always },
  { id: "organization", label: "Organization settings", group: "Organization", visible: always },
  { id: "branch", label: "Branch report defaults", group: "Organization", visible: can("settings.manage_branch") },
  { id: "task-penalties", label: "Task penalty points", group: "Organization", visible: can("settings.manage_organization") },
  { id: "daily-checklists", label: "Daily checklists", group: "Organization", visible: always },
  { id: "customer-security", label: "Customer data security", group: "Data & security", visible: can("settings.manage_organization") },
  { id: "crm-v2", label: "CRM V2 data", group: "Data & security", visible: superAdmin },
  { id: "data-maintenance", label: "Data maintenance", group: "Data & security", visible: superAdmin },
  { id: "permissions", label: "Permission management", group: "Administration", visible: can("permissions.manage"), path: "/settings/permissions" },
  { id: "developer", label: "Developer mode", group: "Administration", visible: can("developer_mode.manage"), path: "/settings/developer" },
  { id: "diagnostics", label: "Report diagnostics", group: "Administration", visible: ({ role }) => role === "super_admin" || role === "admin" },
];

export const SETTINGS_GROUPS: readonly SettingsGroup[] = ["Personal", "Organization", "Data & security", "Administration"];

/** Old in-page anchors (#settings-...) and renamed sections still open the right page. */
const LEGACY: Readonly<Record<string, SettingsSectionId>> = {
  "settings-account": "account", "settings-session": "security", "settings-password": "security", "settings-preferences": "preferences",
  "settings-calendar": "calendar", "settings-google-calendar": "calendar", "settings-appearance": "interface", "settings-interface": "interface",
  "settings-company-interface": "interface", "settings-organization": "organization", "settings-organization-defaults": "organization",
  "settings-branch-reports": "branch", "settings-task-penalties": "task-penalties", "settings-customer-security": "customer-security",
  "settings-crm-v2": "crm-v2", "settings-permissions": "permissions", "settings-developer": "developer",
  "settings-report-diagnostics": "diagnostics", "settings-data-purge": "data-maintenance",
};

export function visibleSettingsSections(context: SettingsContext): SettingsSection[] {
  return SETTINGS_SECTIONS.filter((section) => section.visible(context) && partOpen(section, context));
}

/**
 * The section a path (and hash) asks for: `null` for the Settings index, "denied" for a section the
 * person may not open or that does not exist (they get the index with a note, never a blank page).
 */
export function resolveSettingsSection(path: string, hash: string, context: SettingsContext): SettingsSectionId | null | "denied" {
  const slug = path.replace(/^\/settings\/?/, "").split("/")[0] ?? "";
  const legacy = hash.startsWith("#") ? LEGACY[hash.slice(1)] : undefined;
  // Appearance moved into Company interface (2026-12-19); its old address still opens it.
  const wanted = (slug === "appearance" ? "interface" : slug) || legacy || null;
  if (!wanted) return null;
  const section = SETTINGS_SECTIONS.find((item) => item.id === wanted);
  return section && section.visible(context) && partOpen(section, context) ? section.id : "denied";
}
