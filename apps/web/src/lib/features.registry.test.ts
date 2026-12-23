import { describe, expect, it } from "vitest";
import { CALLS_TABS, FEATURE_REGISTRY, PAGE_IDS } from "@jewelos/core";
import { ATTENDANCE_TABS } from "@/features/attendance/AttendancePage";
import { TAB_REPORTS } from "@/features/reports/reportTabs";
import { SETTINGS_SECTIONS } from "@/features/settings/settingsSections";
import { SI_TABS } from "@/features/storeIntelligence/routes";
import { TASK_TAB_PARTS } from "@/features/tasks/taskTabs";
import { NOTIFICATION_TABS } from "@/pages/NotificationsPage";

// A new tab or Settings page must be added to Developer Mode (packages/core/src/settings/featureRegistry.ts and the
// next migration's feature_registry()), or listed here as deliberately not switchable, with the reason.
const parts = new Set(FEATURE_REGISTRY.map((item) => item.id));
const NOT_SWITCHABLE = new Set([
  // A person must always reach their own account; the owner must always reach the switches and permissions.
  "settings.account", "settings.security", "settings.preferences", "settings.permissions", "settings.developer",
]);

describe("Developer Mode covers every tab", () => {
  const cases: [string, readonly string[]][] = [
    ["attendance", ATTENDANCE_TABS],
    ["calls", CALLS_TABS],
    ["notifications", NOTIFICATION_TABS],
    ["reports", Object.keys(TAB_REPORTS)],
    ["sales_recording", SI_TABS],
    ["checklist_tasks", [...TASK_TAB_PARTS]],
    ["settings", SETTINGS_SECTIONS.map((section) => section.id)],
  ];
  it.each(cases)("%s", (section, tabs) => {
    expect(PAGE_IDS as readonly string[]).toContain(section);
    const missing = tabs.map((tab) => `${section}.${tab}`).filter((id) => !parts.has(id) && !NOT_SWITCHABLE.has(id));
    expect(missing).toEqual([]);
  });
});
