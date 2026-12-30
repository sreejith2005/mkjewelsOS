// @vitest-environment jsdom

import { useState } from "react";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CRM_V2_CLIENTS_PATH, CRM_V2_PATH, type PageId } from "@jewelos/core";
import { Home } from "@/components/icons";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { UserProfile } from "@/types";
import { ApplicationShell, type ShellNavItem } from "./ApplicationShell";

vi.mock("@jewelos/data/settings/sidebarOrder", () => ({
  loadSidebarOrder: vi.fn().mockResolvedValue([]),
  saveSidebarOrder: vi.fn(),
}));

vi.mock("@/features/notifications/NotificationBell", () => ({ NotificationBell: () => <button type="button">Notifications</button> }));

const profile: UserProfile = {
  account_status: "active", auth_user_id: "test-auth", branch_id: "test-branch",
  buddy_id: null, created_at: null, created_by: null, department_id: "test-department",
  designation_id: null, email: "staff@example.test", employee_code: "TEST-1",
  employee_name: "Test Employee", first_name: null, id: "test-profile",
  is_login_enabled: true, last_name: null, official_email: null, official_mobile: null,
  personal_email: null, personal_mobile: null, removed_at: null, removed_by: null, reports_to_user_id: null, more_manager_ids: [],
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

function ShellHarness({ navigate, onLogout = async () => {}, onQuickCreateTask, currentPage = "checklist_tasks", path = "/tasks", items = nav }: {
  navigate: (path: string) => void;
  onLogout?: () => Promise<void>;
  onQuickCreateTask?: () => void;
  currentPage?: PageId;
  path?: string;
  items?: readonly ShellNavItem[];
}) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  return (
    <ApplicationShell
      branch={null} currentPage={currentPage} drawerOpen={drawerOpen} launcherItems={[]}
      logoDarkUrl="/logo-dark.svg" logoLightUrl="/logo-light.svg" nav={items}
      navigate={navigate} onDrawerOpenChange={setDrawerOpen} onLogout={onLogout} onQuickCreateTask={onQuickCreateTask}
      path={path} profile={profile}
      theme="dark" onThemeChange={vi.fn()}
    >
      Section content
    </ApplicationShell>
  );
}

describe("navigation stays behind the menu button", () => {
  it("keeps All apps closed on CRM V2 until it is asked for", () => {
    render(<ShellHarness currentPage="crm" navigate={vi.fn()} path="/crm/v2" />);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("button", { name: "Open navigation" }).getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("navigation", { name: "Main sections" })).toBeNull();
  });
});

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

describe("application navigation drawer", () => {
  it.each([
    { path: "/users", page: "users", label: "Users" },
    { path: "/tasks/import", page: "checklist_tasks", label: "Tasks" },
    { path: "/task-templates", page: "task_templates", label: "Task Control" },
    { path: "/settings/permissions", page: "settings", label: "Settings" },
    { path: "/crm/master", page: "crm", label: "CRM" },
    { path: CRM_V2_PATH, page: "crm", label: "CRM V2" },
    { path: CRM_V2_CLIENTS_PATH, page: "crm", label: "CRM V2" },
  ] as const)("shows $label as the only current section at $path", async ({ path, page, label }) => {
    const user = userEvent.setup();
    const onCrmV2 = path === CRM_V2_PATH || path.startsWith(`${CRM_V2_PATH}/`);
    const items: readonly ShellNavItem[] = [
      { Icon: Home, id: "crm", label: "CRM", path: "/crm", selected: !onCrmV2 },
      { Icon: Home, id: "crm", label: "CRM V2", path: CRM_V2_PATH, navKey: "crm_v2", selected: onCrmV2 },
      { Icon: Home, id: "task_templates", label: "Task Control", path: "/task-templates" },
      ...nav,
    ];
    render(<ShellHarness currentPage={page} items={items} navigate={vi.fn()} path={path} />);

    await user.click(screen.getByRole("button", { name: "Open navigation" }));
    const drawer = await screen.findByRole("dialog", { name: "Navigation" });
    const selected = within(drawer).getAllByRole("button", { current: "page" });
    expect(selected.map((item) => item.textContent)).toEqual([label]);

    await user.click(within(drawer).getByRole("button", { name: "Close navigation" }));
    await user.click(screen.getByRole("button", { name: "Find a section" }));
    await screen.findByRole("combobox", { name: "Search sections and actions" });
    const currentOptions = screen.getAllByRole("option").filter((item) => within(item).queryByText("Current"));
    expect(currentOptions.map((item) => item.textContent)).toEqual([`${label}Current`]);
  });

  it("starts closed, even with an old saved sidebar preference", () => {
    window.localStorage.setItem("jewelos:sidebar", "expanded");
    render(<ShellHarness navigate={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Open navigation" }).getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("navigation", { name: "Application navigation" })).toBeNull();
    expect(screen.queryByRole("complementary", { name: "Sidebar" })).toBeNull();
  });

  it("shows an icon inside each section and highlights the current one", async () => {
    const user = userEvent.setup();
    render(<ShellHarness navigate={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: "Open navigation" }));
    const primary = await screen.findByRole("navigation", { name: "Application navigation" });
    expect(within(primary).getAllByRole("group").map((group) => group.getAttribute("aria-label"))).toEqual(["Main", "Work", "Team", "Insights", "Administration"]);
    expect(within(primary).getByRole("button", { name: "Tasks" }).getAttribute("aria-current")).toBe("page");
    for (const button of within(primary).getAllByRole("button")) {
      expect(button.querySelector('svg[aria-hidden="true"]')).toBeTruthy();
    }
  });

  it.each(nav)("opens $label and fully closes the drawer", async (item) => {
    const user = userEvent.setup();
    const navigate = vi.fn();
    render(<ShellHarness navigate={navigate} />);
    await user.click(screen.getByRole("button", { name: "Open navigation" }));
    const primary = await screen.findByRole("navigation", { name: "Application navigation" });
    await user.click(within(primary).getByRole("button", { name: item.label }));
    expect(navigate).toHaveBeenCalledExactlyOnceWith(item.path);
    expect(screen.queryByRole("dialog", { name: "Navigation" })).toBeNull();
  });

  it("finds a section by name inside All apps and opens it", async () => {
    const user = userEvent.setup();
    const navigate = vi.fn();
    render(<ShellHarness navigate={navigate} />);
    await user.click(screen.getByRole("button", { name: "Open navigation" }));
    const drawer = await screen.findByRole("dialog", { name: "Navigation" });
    await user.type(within(drawer).getByRole("searchbox", { name: "Find a section" }), "drop");
    expect(within(within(drawer).getByRole("navigation", { name: "Application navigation" })).getAllByRole("button").map((button) => button.textContent)).toEqual(["Dropdown Master"]);
    await user.keyboard("{Enter}");
    expect(navigate).toHaveBeenCalledExactlyOnceWith("/dropdown-master");
    expect(screen.queryByRole("dialog", { name: "Navigation" })).toBeNull();
  });

  it("dismisses with Escape and restores focus to the hamburger", async () => {
    const user = userEvent.setup();
    render(<ShellHarness navigate={vi.fn()} />);
    const trigger = screen.getByRole("button", { name: "Open navigation" });
    await user.click(trigger);
    await screen.findByRole("dialog", { name: "Navigation" });
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "Navigation" })).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });
});

describe("topbar", () => {
  it("switches between day and night", async () => {
    const onThemeChange = vi.fn();
    render(<ApplicationShell branch={null} currentPage="home" drawerOpen={false} launcherItems={[]} logoDarkUrl="" logoLightUrl="" nav={nav} navigate={vi.fn()} onDrawerOpenChange={vi.fn()} onLogout={vi.fn()} onThemeChange={onThemeChange} path="/" profile={profile} theme="light">Page</ApplicationShell>);
    const toggle = within(screen.getByRole("banner")).getByRole("switch", { name: "Dark mode" });
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    await userEvent.setup().click(toggle);
    expect(onThemeChange).toHaveBeenCalledExactlyOnceWith("dark");
  });

  it("names the section on screen", () => {
    render(<ShellHarness navigate={vi.fn()} />);
    expect(within(screen.getByRole("banner")).getByText("Tasks")).toBeTruthy();
  });

  it("shows a section's own pages in the top bar, and on a phone in the menu at the left, under the same bottom bar as everywhere", async () => {
    const user = userEvent.setup();
    const navigate = vi.fn();
    const child = (key: string, label: string, selected = false) => ({ key, label, path: `/crm/${key}`, Icon: Home, selected });
    const items: readonly ShellNavItem[] = [...nav, { Icon: Home, id: "crm", label: "CRM V1", path: "/crm/walkin", selected: true,
      children: [child("walkin", "Walk-in", true), child("dashboard", "Dashboard"), child("purchase_shifted", "Purchase Shifted"), child("not_bought", "Not Bought"), child("referrals", "Add Referrals"), child("clients", "Client Database")] }];
    render(<ShellHarness currentPage="crm" items={items} navigate={navigate} path="/crm/walkin" />);
    const pages = screen.getAllByRole("navigation", { name: "CRM V1 pages" })[0] as HTMLElement;
    expect(within(pages).getAllByRole("button").map((button) => button.textContent)).toEqual(["Walk-in", "Dashboard", "Purchase Shifted", "Not Bought", "Referrals", "Clients"]);
    const bar = within(screen.getByRole("navigation", { name: "Mobile navigation" }));
    expect(bar.getAllByRole("button").map((button) => button.textContent)).toEqual(["Home", "Tasks", "CRM", "Reports", "All apps"]);
    expect(screen.getByTestId("phone-page-name").textContent).toBe("Walk-in");
    const menu = screen.getByRole("button", { name: "CRM V1 pages, open the list" });
    await user.click(menu);
    const list = within(screen.getByRole("dialog", { name: "CRM V1 pages" }));
    expect(list.getAllByRole("button").map((button) => button.textContent)).toEqual(["", "Walk-in", "Dashboard", "Purchase Shifted", "Not Bought", "Add Referrals", "Client Database"]);
    expect(list.getByRole("button", { name: "Walk-in" }).getAttribute("aria-current")).toBe("page");
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(menu);
    await user.click(menu);
    await user.click(within(screen.getByRole("dialog", { name: "CRM V1 pages" })).getByRole("button", { name: "Purchase Shifted" }));
    expect(navigate).toHaveBeenCalledWith("/crm/purchase_shifted");
    expect(screen.queryByRole("dialog")).toBeNull();
    // Home is always the app's own Home.
    await user.click(bar.getByRole("button", { name: "Home" }));
    expect(navigate).toHaveBeenLastCalledWith("/");
  });

  it("offers in the phone's bottom bar only sections the person may open", () => {
    render(<ShellHarness currentPage="home" navigate={vi.fn()} path="/" />);
    expect(within(screen.getByRole("navigation", { name: "Mobile navigation" })).getAllByRole("button").map((button) => button.textContent)).toEqual(["Home", "Tasks", "Reports", "All apps"]);
  });

  it("has Calls and CRM in the phone's bottom bar and the alerts in the top bar", async () => {
    const navigate = vi.fn();
    const items: readonly ShellNavItem[] = [...nav,
      { Icon: Home, id: "notifications", label: "Notifications", path: "/notifications" },
      { Icon: Home, id: "attendance", label: "Attendance", path: "/attendance" },
      { Icon: Home, id: "calls", label: "Calls", path: "/calls" },
      { Icon: Home, id: "crm", label: "CRM V1", path: "/crm/walkin" },
      { Icon: Home, id: "crm", label: "CRM V2", path: CRM_V2_PATH, navKey: "crm_v2", selected: false }];
    const { unmount } = render(<ShellHarness currentPage="home" items={items} navigate={navigate} path="/" />);
    const bar = () => within(screen.getByRole("navigation", { name: "Mobile navigation" }));
    expect(bar().getAllByRole("button").map((button) => button.textContent)).toEqual(["Home", "Tasks", "Calls", "CRM", "All apps"]);
    const bell = within(screen.getByRole("banner")).getByRole("button", { name: "Notifications" });
    expect(bell.closest(".hidden")).toBeNull();
    await userEvent.setup().click(bar().getByRole("button", { name: "CRM" }));
    expect(navigate).toHaveBeenCalledExactlyOnceWith("/crm/walkin");
    unmount();
    // On CRM V2 the button stays with CRM V2.
    render(<ShellHarness currentPage="crm" items={items.map((item) => item.id === "crm" ? { ...item, selected: item.navKey === "crm_v2" } : item)} navigate={navigate} path={CRM_V2_PATH} />);
    const crm = bar().getByRole("button", { name: "CRM" });
    expect(crm.getAttribute("aria-current")).toBe("page");
    await userEvent.setup().click(crm);
    expect(navigate).toHaveBeenLastCalledWith(CRM_V2_PATH);
  });

  it("opens All apps, with Settings, from the profile photo on Home", async () => {
    const user = userEvent.setup();
    const navigate = vi.fn();
    render(<ShellHarness currentPage="home" navigate={navigate} onQuickCreateTask={vi.fn()} path="/" />);
    const photo = screen.getByRole("button", { name: "Your profile, settings and all apps" });
    await user.click(photo);
    const apps = await screen.findByRole("dialog", { name: "Navigation" });
    expect(photo.getAttribute("aria-expanded")).toBe("true");
    expect(within(apps).getByRole("button", { name: "Sign out" })).toBeTruthy();
    // Owner 2026-12-30: neither belongs here; the theme switch is in the top bar.
    expect(within(apps).queryByRole("button", { name: /New task|Dark mode|Light mode/ })).toBeNull();
    await user.click(within(apps).getByRole("button", { name: "Settings" }));
    expect(navigate).toHaveBeenCalledExactlyOnceWith("/settings");
    expect(screen.queryByRole("dialog", { name: "Navigation" })).toBeNull();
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
