// @vitest-environment jsdom

import { useState } from "react";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Home } from "lucide-react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { UserProfile } from "@/types";
import { ApplicationShell, type ShellNavItem } from "./ApplicationShell";

vi.mock("@/features/notifications/NotificationBell", () => ({ NotificationBell: () => null }));

const profile: UserProfile = {
  account_status: "active", auth_user_id: "test-auth", branch_id: "test-branch",
  buddy_id: null, created_at: null, created_by: null, department_id: "test-department",
  designation_id: null, email: "staff@example.test", employee_code: "TEST-1",
  employee_name: "Test Employee", first_name: null, id: "test-profile",
  is_login_enabled: true, last_name: null, official_email: null, official_mobile: null,
  personal_email: null, personal_mobile: null, removed_at: null, removed_by: null, reports_to_user_id: null,
  secondary_buddy_id: null, tenant_id: "test-tenant", updated_at: null, updated_by: null,
  user_role: "staff", username: null, week_off: [], working_status: "active",
};

const nav: readonly ShellNavItem[] = [
  { Icon: Home, id: "home", label: "Home", path: "/" },
  { Icon: Home, id: "checklist_tasks", label: "Tasks", path: "/tasks" },
  { Icon: Home, id: "users", label: "Users", path: "/users" },
  { Icon: Home, id: "reports", label: "Reports", path: "/reports" },
  { Icon: Home, id: "dropdown_master", label: "Dropdown Master", path: "/dropdown-master" },
  { Icon: Home, id: "settings", label: "Settings", path: "/settings" },
];

afterEach(() => { cleanup(); window.localStorage.clear(); });

function ShellHarness({ navigate, onLogout = async () => {}, expanded = true, onQuickCreateTask }: { navigate: (path: string) => void; onLogout?: () => Promise<void>; expanded?: boolean; onQuickCreateTask?: () => void }) {
  const [sidebarOpen, setSidebarOpen] = useState(expanded);
  return (
    <ApplicationShell
      branch={null} currentPage="checklist_tasks" drawerOpen={false} launcherItems={[]}
      logoDarkUrl="/logo-dark.svg" logoLightUrl="/logo-light.svg" nav={nav}
      navigate={navigate} onDrawerOpenChange={vi.fn()} onLogout={onLogout} onQuickCreateTask={onQuickCreateTask}
      path="/tasks" profile={profile} sidebarOpen={sidebarOpen} setSidebarOpen={setSidebarOpen}
      theme="dark" onThemeChange={vi.fn()}
    >
      Section content
    </ApplicationShell>
  );
}

describe("account menu", () => {
  it("opens the account menu, dismisses with Escape, and signs out", async () => {
    const user = userEvent.setup();
    const onLogout = vi.fn().mockResolvedValue(undefined);
    render(<ShellHarness navigate={vi.fn()} onLogout={onLogout} />);
    const trigger = screen.getByRole("button", { name: "Account menu" });
    await user.click(trigger);
    expect(screen.getByRole("region", { name: "Your account" })).toBeTruthy();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("region", { name: "Your account" })).toBeNull();
    expect(document.activeElement).toBe(trigger);
    await user.click(trigger);
    await user.click(screen.getByRole("button", { name: "Sign out" }));
    expect(onLogout).toHaveBeenCalledOnce();
  });

  it("opens Settings from the account menu", async () => {
    const user = userEvent.setup();
    const navigate = vi.fn();
    render(<ShellHarness navigate={navigate} />);
    await user.click(screen.getByRole("button", { name: "Account menu" }));
    await user.click(within(screen.getByRole("region", { name: "Your account" })).getByRole("button", { name: "Settings" }));
    expect(navigate).toHaveBeenCalledWith("/settings");
    expect(screen.queryByRole("region", { name: "Your account" })).toBeNull();
  });
});

describe("desktop dock sidebar", () => {
  it("groups sections by business function and marks the current one", () => {
    render(<ShellHarness navigate={vi.fn()} />);
    const primary = screen.getByRole("navigation", { name: "Primary navigation" });
    expect(within(primary).getAllByRole("group").map((group) => group.getAttribute("aria-label"))).toEqual(["Main", "Work", "Team", "Insights", "Administration"]);
    expect(within(within(primary).getByRole("group", { name: "Administration" })).getAllByRole("button").map((button) => button.textContent)).toEqual(["Dropdown Master", "Settings"]);
    expect(within(primary).getByRole("button", { name: "Tasks" }).getAttribute("aria-current")).toBe("page");
  });

  it.each(nav)("opens $label and stays open", async (item) => {
    const user = userEvent.setup();
    const navigate = vi.fn();
    render(<ShellHarness navigate={navigate} />);
    await user.click(within(screen.getByRole("navigation", { name: "Primary navigation" })).getByRole("button", { name: item.label }));
    expect(navigate).toHaveBeenCalledExactlyOnceWith(item.path);
    expect(screen.getByRole("navigation", { name: "Primary navigation" })).toBeTruthy();
  });

  it("collapses to an icon rail with labels kept for assistive technology and a tooltip on hover", async () => {
    const user = userEvent.setup();
    render(<ShellHarness navigate={vi.fn()} />);
    const toggle = screen.getByRole("button", { name: "Collapse sidebar" });
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    await user.click(toggle);
    expect(screen.getByRole("button", { name: "Expand sidebar" }).getAttribute("aria-expanded")).toBe("false");
    const reports = within(screen.getByRole("navigation", { name: "Primary navigation" })).getByRole("button", { name: "Reports" });
    expect(reports.textContent).toBe("");
    await user.hover(reports);
    expect(screen.getByRole("tooltip").textContent).toBe("Reports");
    await user.unhover(reports);
    expect(screen.queryByRole("tooltip")).toBeNull();
    expect(screen.getByTestId("shell-content").className).toContain("md:pl-[6.5rem]");
  });

  it("does not list Notifications in the sidebar (the bell opens it)", () => {
    render(<ShellHarness navigate={vi.fn()} />);
    expect(within(screen.getByRole("navigation", { name: "Primary navigation" })).queryByRole("button", { name: "Notifications" })).toBeNull();
  });
});

describe("topbar", () => {
  it("shows where you are as a breadcrumb", () => {
    render(<ShellHarness navigate={vi.fn()} />);
    const crumbs = screen.getByRole("navigation", { name: "Breadcrumb" });
    expect(crumbs.textContent).toBe("MK JewelsWorkTasks");
    expect(within(crumbs).getByText("Tasks").getAttribute("aria-current")).toBe("page");
  });

  it("offers New task only when the person may assign tasks", async () => {
    const user = userEvent.setup();
    const onQuickCreateTask = vi.fn();
    const { unmount } = render(<ShellHarness navigate={vi.fn()} onQuickCreateTask={onQuickCreateTask} />);
    await user.click(screen.getByRole("button", { name: "New task" }));
    expect(onQuickCreateTask).toHaveBeenCalledOnce();
    unmount();
    render(<ShellHarness navigate={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "New task" })).toBeNull();
  });

  it("opens the section switcher with Ctrl K and goes to the chosen section", async () => {
    const user = userEvent.setup();
    const navigate = vi.fn();
    render(<ShellHarness navigate={navigate} />);
    await user.keyboard("{Control>}k{/Control}");
    const search = await screen.findByRole("combobox", { name: "Search sections and actions" });
    await user.type(search, "drop");
    expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual(["Dropdown Master"]);
    await user.keyboard("{Enter}");
    expect(navigate).toHaveBeenCalledExactlyOnceWith("/dropdown-master");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("closes the section switcher with Escape without navigating", async () => {
    const user = userEvent.setup();
    const navigate = vi.fn();
    render(<ShellHarness navigate={navigate} />);
    await user.click(screen.getAllByRole("button", { name: "Find a section" })[0] as HTMLElement);
    await screen.findByRole("dialog");
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(navigate).not.toHaveBeenCalled();
  });
});
