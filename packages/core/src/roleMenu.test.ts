import { describe, expect, it } from "vitest";
import {
  ALL_MENU_ITEMS,
  USER_ROLES,
  canAccessPage,
  isImplementedPage,
  getImplementedMenuForRole,
  getLauncherMenuForRole,
  getMenuForRole,
  getPageForPath,
} from "./roleMenu";

describe("task workspace navigation", () => {
  it("exposes one Tasks menu item", () => {
    const taskItems = getMenuForRole("manager").filter((item) => item.path.startsWith("/tasks"));
    expect(taskItems).toEqual([{ id: "checklist_tasks", label: "Tasks", path: "/tasks" }]);
  });

  it("keeps prior task URLs routed to the combined workspace", () => {
    expect(getPageForPath("/tasks")).toBe("checklist_tasks");
    expect(getPageForPath("/tasks/checklist")).toBe("checklist_tasks");
    expect(getPageForPath("/tasks/delegation")).toBe("checklist_tasks");
    expect(getPageForPath("/tasks/in-loop")).toBe("checklist_tasks");
    expect(getPageForPath("/tasks/import")).toBe("checklist_tasks");
    expect(getPageForPath("/tasks/assigning-left")).toBe("checklist_tasks");
    // Assigned FMS work is a Tasks surface. It must not require builder access
    // or fall through to Dashboard when opened from Home or Notifications.
    expect(getPageForPath("/tasks/fms")).toBe("checklist_tasks");
    expect(getPageForPath("/tasks/fms?instance=i&stage=s&form=f")).toBe("checklist_tasks");
  });

  it("keeps unfinished menu destinations out of implemented navigation", () => {
    expect(getImplementedMenuForRole("staff").every((item) => item.id !== "meeting_ai")).toBe(true);
  });

  it("builds the approved launcher from shared descriptions", () => {
    expect(getLauncherMenuForRole("staff").map((item) => item.id)).toEqual([
      "home",
      "dashboard",
      "fms_builder",
      "forms_library",
      "availability",
      "reports",
      "ask_kiara",
      "settings",
      "attendance",
      "training",
    ]);
  });

  it("gives every role the Ask Kiara section, placed before Settings", () => {
    for (const role of USER_ROLES) expect(canAccessPage(role, "ask_kiara")).toBe(true);
    expect(getPageForPath("/ask-kiara")).toBe("ask_kiara");
    expect(isImplementedPage("ask_kiara")).toBe(true);
    const ids = ALL_MENU_ITEMS.map((item) => item.id);
    expect(ids.indexOf("ask_kiara")).toBe(ids.indexOf("settings") - 1);
  });

  it("retires Recurring / To-Do as a destination while old links still open", () => {
    for (const role of USER_ROLES) {
      expect(getMenuForRole(role)).not.toContainEqual(expect.objectContaining({ id: "recurring_todo" }));
      // Every role can open Tasks, so the old address never lands on a denial.
      expect(canAccessPage(role, getPageForPath("/recurring-todo")!)).toBe(true);
    }
    expect(isImplementedPage("recurring_todo")).toBe(false);
    expect(getPageForPath("/recurring-todo")).toBe("checklist_tasks");
  });

  it("gives leaders one Task Control destination for templates, progress and evidence", () => {
    const item = { id: "task_templates", label: "Task Control", path: "/task-templates" };
    expect(getMenuForRole("manager")).toContainEqual(item);
    expect(getMenuForRole("hr")).toContainEqual(item);
  });

  it("retires the separate evidence destination into Task Control", () => {
    expect(getPageForPath("/task-evidence")).toBe("task_templates");
    expect(getMenuForRole("super_admin")).not.toContainEqual(expect.objectContaining({ id: "task_evidence" }));
    expect(canAccessPage("manager", "task_evidence")).toBe(false);
  });
});
