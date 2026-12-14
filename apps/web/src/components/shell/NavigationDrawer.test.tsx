// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Home } from "lucide-react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_SECTION_CONTROLS, builtinAccessContext, getAccessibleMenu, getLauncherMenuForRole } from "@jewelos/core";
import { NavigationDrawer } from "./NavigationDrawer";
import type { ShellNavItem } from "./ApplicationShell";

const items: readonly ShellNavItem[] = [
  { Icon: Home, id: "home", label: "Home", path: "/" },
  { Icon: Home, id: "checklist_tasks", label: "Tasks", path: "/tasks" },
];

vi.mock("@/lib/useMediaQuery", () => ({ useIsMobile: () => true }));

afterEach(cleanup);

describe("NavigationDrawer", () => {
  it("shows Forms Library to an authorized staff member in the mobile web drawer", () => {
    const access = builtinAccessContext({ id: "staff-1", user_role: "staff" });
    const accessible = new Set(getAccessibleMenu(access, DEFAULT_SECTION_CONTROLS).map((item) => item.id));
    const launcherItems = getLauncherMenuForRole("super_admin")
      .filter((item) => accessible.has(item.id))
      .map((item) => ({ ...item, Icon: Home }));
    render(<NavigationDrawer branchName="Bandra" currentPage="home" logoUrl="/wordmark.svg" items={launcherItems} onClose={vi.fn()} onLogout={vi.fn()} onOpenSearch={vi.fn()} onNavigate={vi.fn()} profileName="Asha Shah" roleLabel="Staff" />);

    expect(screen.getByRole("button", { name: /^Forms Library/ }).querySelector('svg[aria-hidden="true"]')).toBeTruthy();
  });

  it("shows CRM and CRM V2 as two entries of one section, with only the open one selected", async () => {
    const onNavigate = vi.fn();
    const crm: readonly ShellNavItem[] = [
      { Icon: Home, id: "crm", label: "CRM", path: "/crm", selected: false },
      { Icon: Home, id: "crm", label: "CRM V2", path: "/crm/v2", navKey: "crm_v2", description: "Walk-ins and CRM V2 clients", selected: true },
    ];
    render(<NavigationDrawer branchName="Bandra" currentPage="crm" logoUrl="/wordmark.svg" items={crm} onClose={vi.fn()} onLogout={vi.fn()} onOpenSearch={vi.fn()} onNavigate={onNavigate} profileName="Asha Shah" roleLabel="Staff" />);
    const v2 = screen.getByRole("button", { name: /^CRM V2/ });
    expect(v2.getAttribute("aria-current")).toBe("page");
    expect(screen.getByRole("button", { name: /^CRM$/ }).getAttribute("aria-current")).toBeNull();
    fireEvent.click(v2);
    expect(onNavigate).toHaveBeenCalledWith("/crm/v2");
  });

  it("navigates through the drawer and closes it", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const onNavigate = vi.fn();
    render(<NavigationDrawer branchName="Bandra" currentPage="home" logoUrl="/wordmark.svg" items={items} onClose={onClose} onLogout={vi.fn()} onOpenSearch={vi.fn()} onNavigate={onNavigate} profileName="Asha Shah" roleLabel="Staff" />);

    await user.click(screen.getByRole("button", { name: /^Tasks/ }));

    expect(onNavigate).toHaveBeenCalledWith("/tasks");
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("keeps the menu modal and closes it from Escape", () => {
    const onClose = vi.fn();
    render(<NavigationDrawer branchName="Bandra" currentPage="home" logoUrl="/wordmark.svg" items={items} onClose={onClose} onLogout={vi.fn()} onOpenSearch={vi.fn()} onNavigate={vi.fn()} profileName="Asha Shah" roleLabel="Staff" />);

    const dialog = screen.getByRole("dialog", { name: "Navigation" });
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    fireEvent.keyDown(document, { key: "Escape" });

    expect(onClose).toHaveBeenCalledOnce();
  });
});
