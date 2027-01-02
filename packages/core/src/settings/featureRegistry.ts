import type { PageId } from "../roleMenu.ts";
import { CRM_MENU_PAGES } from "../customerMaster/crmMenu.ts";
import { MARKETING_MENU_PAGES } from "../marketing/menu.ts";

/**
 * Developer Mode's parts below the sections (owner request 2026-12-23).
 *
 * A section (a PageId) is switched by `section_availability`; each part listed here (a CRM, a CRM's page, a tab of a
 * section, a Settings page) by `feature_availability`, keyed by the ids below. A part is open only when it and every
 * part and section above it are on, so switching a section off closes everything in it without losing the parts'
 * own choices. The database keeps the same list (`feature_registry()`, migration 0608), checked by
 * featureRegistry.migration.test.ts.
 *
 * `server`: the database refuses the part's own requests while it is off (feature_enabled / assert_feature_enabled).
 * Parts without it share their data with parts that stay open (Calls reads CRM V1 clients, Home reads Tasks), so
 * only their screens close; their section's own switch still closes everything on the server.
 */
export type FeatureNode = Readonly<{
  id: string;
  parent: string;
  label: string;
  server?: boolean;
}>;

const node = (id: string, parent: string, label: string, server = false): FeatureNode => ({ id, parent, label, ...(server ? { server } : {}) });

/** CRM pages whose own requests the database refuses while the page is off (wrappers named after them, 0608). */
// Dashboard, Purchase Shifted, Not Bought and Follow-ups are left out: Reports, Home and the follow-up lists read the
// same functions.
const CRM_SERVER_PAGES = new Set(["walkin", "referrals", "clients", "gifts"]);

const crmStore = (store: "v1" | "v2", label: string): FeatureNode[] => [
  node(`crm.${store}`, "crm", label, true),
  ...CRM_MENU_PAGES.map((page) => node(`crm.${store}.${page.id}`, `crm.${store}`, page.label, CRM_SERVER_PAGES.has(page.id))),
];

export const FEATURE_REGISTRY: readonly FeatureNode[] = [
  // Home's blocks that come from other work.
  node("home.check_in", "home", "Check-in card"),
  node("home.team_check_in", "home", "Who has checked in (Process Coordinators)", true),
  node("home.your_work", "home", "Your work (Process Coordinators)"),
  node("home.follow_ups", "home", "Delegated and follow-ups"),
  node("home.shifted_clients", "home", "Shifted clients"),
  // Two separate CRMs on one section (0566).
  ...crmStore("v1", "CRM V1"),
  ...crmStore("v2", "CRM V2"),
  // Tasks: the lists, Supervising and the calendar.
  // The same ids and labels as TASK_SUBSECTION_LABELS and TASK_CONTROL_TAB_LABELS (checked by featureRegistry.test.ts),
  // written out so the app's first screen does not load the Tasks modules.
  node("checklist_tasks.mine", "checklist_tasks", "My Tasks"),
  node("checklist_tasks.delegated", "checklist_tasks", "Delegated"),
  node("checklist_tasks.inLoop", "checklist_tasks", "In Loop"),
  node("checklist_tasks.fms", "checklist_tasks", "FMS"),
  node("checklist_tasks.fms.handed_over", "checklist_tasks.fms", "Handed over", true),
  node("checklist_tasks.all", "checklist_tasks", "All Tasks"),
  node("checklist_tasks.supervising", "checklist_tasks", "Supervising"),
  node("checklist_tasks.calendar", "checklist_tasks", "Calendar"),
  node("task_templates.overview", "task_templates", "Overview"),
  node("task_templates.people", "task_templates", "People"),
  node("task_templates.assigned", "task_templates", "Assigned", true),
  node("task_templates.tasks", "task_templates", "Tasks"),
  node("task_templates.review", "task_templates", "Review"),
  node("fms_builder.runs", "fms_builder", "Runs"),
  node("fms_builder.ai_assistant", "fms_builder", "AI assistant"),
  node("fms_builder.data_migration", "fms_builder", "Data migration", true),
  node("notifications.inbox", "notifications", "Inbox"),
  node("notifications.reminders", "notifications", "Reminders", true),
  node("notifications.templates", "notifications", "Templates", true),
  node("notifications.rules", "notifications", "Rules", true),
  node("notifications.logs", "notifications", "Logs", true),
  node("reports.overview", "reports", "Overview"),
  node("reports.em", "reports", "EM report"),
  node("reports.insights", "reports", "Management insights"),
  node("reports.supervision", "reports", "Supervision"),
  node("reports.tasks", "reports", "Tasks"),
  node("reports.attendance", "reports", "Attendance"),
  node("reports.crm", "reports", "CRM"),
  node("reports.calls", "reports", "Calls"),
  node("reports.fms", "reports", "FMS"),
  node("reports.forms", "reports", "Forms"),
  node("reports.query_studio", "reports", "Query Studio", true),
  node("attendance.today", "attendance", "Overview"),
  node("attendance.days", "attendance", "My days"),
  node("attendance.requests", "attendance", "Requests"),
  node("attendance.leave", "attendance", "Leave"),
  node("attendance.team", "attendance", "Team"),
  // Availability's board, inside Team since 0609; its section switch (availability) still closes it too.
  node("attendance.team.status", "attendance.team", "Working status"),
  node("attendance.salary", "attendance", "Salary", true),
  node("attendance.salary.calculation", "attendance.salary", "Calculation", true),
  node("attendance.setup", "attendance", "Setup", true),
  node("attendance.audit", "attendance", "Audit", true),
  node("calls.home", "calls", "Overview"),
  node("calls.log", "calls", "Call log"),
  node("calls.allocations", "calls", "To call"),
  node("calls.follow_ups", "calls", "Follow-ups", true),
  node("calls.team", "calls", "Team", true),
  node("calls.diagnostics", "calls", "Diagnostics", true),
  node("calls.lists", "calls", "Lists", true),
  node("calls.insights", "calls", "Insights", true),
  node("calls.settings", "calls", "Settings", true),
  ...MARKETING_MENU_PAGES.map((page) => node(`marketing.${page.id}`, "marketing", page.label)),
  node("sales_recording.today", "sales_recording", "Overview", true),
  node("sales_recording.conversations", "sales_recording", "Chats"),
  node("sales_recording.live", "sales_recording", "Live", true),
  node("sales_recording.people", "sales_recording", "Customer names and who decides", true),
  node("sales_recording.actions", "sales_recording", "Follow-ups"),
  node("sales_recording.coaching", "sales_recording", "Team"),
  node("sales_recording.sop", "sales_recording", "SOP", true),
  node("sales_recording.insights", "sales_recording", "Reports"),
  node("sales_recording.devices", "sales_recording", "Devices", true),
  node("sales_recording.settings", "sales_recording", "Settings"),
  node("users.roles", "users", "Roles"),
  node("users.coordinators", "users", "Process coordinators"),
  node("users.numbers", "users", "Official numbers", true),
  node("users.forms", "users", "Form access", true),
  node("users.franchise_setup", "users", "Setup by franchise", true),
  // Settings pages. Account, password and personal preferences, Permission management and Developer Mode are not
  // listed: a person must always reach their own account, and the owner must never lock themselves out.
  node("settings.calendar", "settings", "Google Calendar"),
  node("settings.interface", "settings", "Company interface & appearance"),
  node("settings.organization", "settings", "Organization settings", true),
  node("settings.branch", "settings", "Branch report defaults"),
  node("settings.task-penalties", "settings", "Task penalty points"),
  node("settings.daily-checklists", "settings", "Daily checklists"),
  node("settings.customer-security", "settings", "Customer data security"),
  node("settings.crm-v2", "settings", "CRM V2 data"),
  node("settings.data-maintenance", "settings", "Data maintenance"),
  node("settings.diagnostics", "settings", "Report diagnostics"),
];

export type FeatureId = string;

const BY_ID: ReadonlyMap<string, FeatureNode> = new Map(FEATURE_REGISTRY.map((item) => [item.id, item]));

export function isFeatureId(value: string): boolean {
  return BY_ID.has(value);
}

export function featureNode(id: string): FeatureNode | undefined {
  return BY_ID.get(id);
}

/** The part's parents up to its section, nearest first; the last one is the section's PageId. */
export function featureAncestors(id: string): readonly string[] {
  const chain: string[] = [];
  let current = BY_ID.get(id)?.parent;
  while (current !== undefined) {
    chain.push(current);
    current = BY_ID.get(current)?.parent;
  }
  return chain;
}

export function featureSection(id: string): PageId | undefined {
  const chain = featureAncestors(id);
  return chain[chain.length - 1] as PageId | undefined;
}

/** The parts directly under a section or part, in the order above. */
export function featureChildren(parent: string): readonly FeatureNode[] {
  return FEATURE_REGISTRY.filter((item) => item.parent === parent);
}

export const DEFAULT_FEATURE_AVAILABILITY: Readonly<Record<string, boolean>> = Object.freeze(
  Object.fromEntries(FEATURE_REGISTRY.map((item) => [item.id, true])),
);
