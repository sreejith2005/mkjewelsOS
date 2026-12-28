import { orderSidebarItems } from "./navigationGroups";
import { describe, expect, it } from "vitest";
import { ALL_MENU_ITEMS, IMPLEMENTED_PAGE_IDS } from "./roleMenu";
import { NAVIGATION_GROUPS, groupNavigation, matchesNavigationQuery, navigationGroupLabel } from "./navigationGroups";

describe("groupNavigation", () => {
  it("groups items by business function and drops empty groups", () => {
    const groups = groupNavigation([
      { id: "settings" }, { id: "home" }, { id: "checklist_tasks" }, { id: "reports" }, { id: "notifications" },
    ] as const);
    expect(groups.map((group) => [group.label, group.items.map((item) => item.id)])).toEqual([
      ["Main", ["home"]],
      ["Work", ["checklist_tasks"]],
      ["Insights", ["reports"]],
      ["Administration", ["settings"]],
    ]);
  });

  it("keeps every entry of a section with more than one (CRM and CRM V2), in order", () => {
    const groups = groupNavigation([{ id: "sales_recording", key: "si" }, { id: "crm", key: "crm" }, { id: "crm", key: "crm_v2" }] as const);
    expect(groups[0]?.items.map((item) => item.key)).toEqual(["crm", "crm_v2", "si"]);
  });

  it("keeps a page no group names, in Main, so it never disappears", () => {
    const groups = groupNavigation([{ id: "dashboard" }, { id: "meeting_ai" }] as const);
    expect(groups[0]?.items.map((item) => item.id)).toEqual(["dashboard", "meeting_ai"]);
  });

  it("places every implemented section except Notifications in exactly one group", () => {
    const grouped = NAVIGATION_GROUPS.flatMap((group) => group.pages);
    expect(new Set(grouped).size).toBe(grouped.length);
    const menuIds = ALL_MENU_ITEMS.map((item) => item.id).filter((id) => IMPLEMENTED_PAGE_IDS.includes(id) && id !== "notifications");
    for (const id of menuIds) expect(grouped).toContain(id);
  });
});

describe("navigationGroupLabel", () => {
  it("names the group for the breadcrumb", () => {
    expect(navigationGroupLabel("task_templates")).toBe("Work");
    expect(navigationGroupLabel("notifications")).toBeNull();
  });
});

describe("matchesNavigationQuery", () => {
  it("matches every term against label and description", () => {
    expect(matchesNavigationQuery("task ctrl", "Task Control", "Oversee your team's ctrl")).toBe(true);
    expect(matchesNavigationQuery("  ", "Home")).toBe(true);
    expect(matchesNavigationQuery("reports leave", "Reports", "Business reports")).toBe(false);
  });
});

it("orders only accessible sidebar sections and appends newly available ones", () => {
  const items = [{ id: "home" }, { id: "crm" }, { id: "crm", navKey: "crm_v2" }, { id: "calls" }] as const;
  expect(orderSidebarItems(items, ["crm_v2", "settings", "home", "crm_v2"])).toEqual([
    items[2], items[0], items[1], items[3],
  ]);
});

it("keeps an entry the saved order does not know right after its section", () => {
  const items = [{ id: "home" as const }, { id: "settings" as const }, { id: "settings" as const, navKey: "publish_update" }, { id: "reports" as const }];
  expect(orderSidebarItems(items, ["reports", "settings", "home"]).map((item) => ("navKey" in item ? item.navKey : item.id))).toEqual(["reports", "settings", "publish_update", "home"]);
});
