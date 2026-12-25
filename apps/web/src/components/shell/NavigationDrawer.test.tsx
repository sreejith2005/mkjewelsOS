// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Home } from "@/components/icons";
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
  it("saves a custom order and restores the default with an empty order", async () => {
    const user = userEvent.setup();
    const save = vi.fn().mockResolvedValue(undefined);
    const props = { branchName: "Bandra", currentPage: "home", logoUrl: "/wordmark.svg",
      items, onClose: vi.fn(), onLogout: vi.fn(), onOpenSearch: vi.fn(), onNavigate: vi.fn(),
      profileId: "me", profileName: "Asha Shah", roleLabel: "Staff", sidebarOrder: { order: [], save } } as const;
    const view = render(<NavigationDrawer {...props} />);
    const customize = screen.getByRole("button", { name: "Customize sidebar" });
    expect(customize.closest("header")).toBe(screen.getByRole("button", { name: "Close navigation" }).closest("header"));
    expect(customize.closest("header")).not.toBeNull();
    await user.click(customize);
    await user.click(screen.getByRole("button", { name: "Move Tasks up" }));
    await user.click(screen.getByRole("button", { name: "Save for everyone" }));
    expect(save).toHaveBeenCalledWith(["checklist_tasks", "home"], []);
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Customize sidebar" })).toBeNull());

    view.rerender(<NavigationDrawer {...props} docked compact sidebarOrder={{ order: ["checklist_tasks", "home"], save }} />);
    expect(within(screen.getByRole("navigation", { name: "Application navigation" })).getAllByRole("button")[0]?.textContent).toContain("Tasks");
    const dockedCustomize = screen.getByRole("button", { name: "Customize sidebar" });
    expect(dockedCustomize.parentElement).toBe(screen.getByRole("button", { name: "Find a section" }).parentElement);
    await user.click(dockedCustomize);
    await user.click(screen.getByRole("button", { name: "Reset to default" }));
    await user.click(screen.getByRole("button", { name: "Save for everyone" }));
    expect(save).toHaveBeenLastCalledWith([], ["checklist_tasks", "home"]);
  });

  it("uses the company order for staff and offers no editor", () => {
    render(<NavigationDrawer branchName="Bandra" currentPage="home" logoUrl="/wordmark.svg" items={items}
      onClose={vi.fn()} onLogout={vi.fn()} onOpenSearch={vi.fn()} onNavigate={vi.fn()} profileId="me" profileName="Asha Shah"
      roleLabel="Staff" sidebarOrder={{ order: ["reports", "checklist_tasks", "home"] }} />);
    const drawer = within(screen.getByRole("navigation", { name: "Application navigation" }));
    expect(drawer.getAllByRole("button").map((button) => button.textContent)).toEqual(["Tasks", "Home"]);
    expect(screen.queryByRole("button", { name: "Customize sidebar" })).toBeNull();
  });

  it("shows Forms Library to an authorized staff member in the mobile web drawer", () => {
    const access = builtinAccessContext({ id: "staff-1", user_role: "staff" });
    const accessible = new Set(getAccessibleMenu(access, DEFAULT_SECTION_CONTROLS).map((item) => item.id));
    const launcherItems = getLauncherMenuForRole("super_admin")
      .filter((item) => accessible.has(item.id))
      .map((item) => ({ ...item, Icon: Home }));
    render(<NavigationDrawer branchName="Bandra" currentPage="home" logoUrl="/wordmark.svg" items={launcherItems} onClose={vi.fn()} onLogout={vi.fn()} onOpenSearch={vi.fn()} onNavigate={vi.fn()} profileId="me" profileName="Asha Shah" roleLabel="Staff" />);

    expect(screen.getByRole("button", { name: /^Forms Library/ }).querySelector('svg[aria-hidden="true"]')).toBeTruthy();
  });

  it("lists a CRM's pages in its own group, opens the group of the page on screen and closes after choosing (owner 2026-12-17)", () => {
    const onNavigate = vi.fn();
    const onClose = vi.fn();
    const page = (key: string, label: string, path: string, selected = false) => ({ key, label, path, Icon: Home, selected });
    const crm: readonly ShellNavItem[] = [
      { Icon: Home, id: "crm", label: "CRM V1", path: "/crm/walkins", selected: true, children: [
        page("walkin", "Walk-in", "/crm/walkins", true), page("dashboard", "Dashboard", "/crm"), page("purchase_shifted", "Purchase Shifted", "/crm/purchase-shifted"),
        page("not_bought", "Not Bought", "/crm/not-bought"), page("referrals", "Add Referrals", "/crm/referrals"), page("clients", "Client Database", "/crm/master"), page("gifts", "Offer Gift Data", "/crm/gifts"),
      ] },
      { Icon: Home, id: "crm", label: "CRM V2", path: "/crm/v2", navKey: "crm_v2", selected: false, children: [page("walkin", "Walk-in", "/crm/v2")] },
    ];
    render(<NavigationDrawer branchName="Bandra" currentPage="crm" logoUrl="/wordmark.svg" items={crm} onClose={onClose} onLogout={vi.fn()} onOpenSearch={vi.fn()} onNavigate={onNavigate} profileId="me" profileName="Asha Shah" roleLabel="Staff" />);
    const v1 = screen.getByRole("list", { name: "CRM V1" });
    expect([...v1.querySelectorAll("li")].map((item) => item.textContent)).toEqual(["Walk-in", "Dashboard", "Purchase Shifted", "Not Bought", "Add Referrals", "Client Database", "Offer Gift Data"]);
    expect(screen.getByRole("button", { name: "Walk-in", current: "page" })).toBeTruthy();
    expect(screen.queryByRole("list", { name: "CRM V2" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^CRM V2/ }));
    expect(screen.getByRole("list", { name: "CRM V2" })).toBeTruthy();
    // The group of the page on screen closes and opens again from its heading too.
    const heading = screen.getByRole("button", { name: /^CRM V1/ });
    fireEvent.click(heading);
    expect(screen.queryByRole("list", { name: "CRM V1" })).toBeNull();
    expect(heading.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(heading);
    expect(screen.getByRole("list", { name: "CRM V1" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Dashboard" }));
    expect(onNavigate).toHaveBeenCalledWith("/crm");
    expect(onClose).toHaveBeenCalled();
  });

  it("shows CRM and CRM V2 as two entries of one section, with only the open one selected", async () => {
    const onNavigate = vi.fn();
    const crm: readonly ShellNavItem[] = [
      { Icon: Home, id: "crm", label: "CRM", path: "/crm", selected: false },
      { Icon: Home, id: "crm", label: "CRM V2", path: "/crm/v2", navKey: "crm_v2", description: "Walk-ins and CRM V2 clients", selected: true },
    ];
    render(<NavigationDrawer branchName="Bandra" currentPage="crm" logoUrl="/wordmark.svg" items={crm} onClose={vi.fn()} onLogout={vi.fn()} onOpenSearch={vi.fn()} onNavigate={onNavigate} profileId="me" profileName="Asha Shah" roleLabel="Staff" />);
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
    render(<NavigationDrawer branchName="Bandra" currentPage="home" logoUrl="/wordmark.svg" items={items} onClose={onClose} onLogout={vi.fn()} onOpenSearch={vi.fn()} onNavigate={onNavigate} profileId="me" profileName="Asha Shah" roleLabel="Staff" />);

    await user.click(screen.getByRole("button", { name: /^Tasks/ }));

    expect(onNavigate).toHaveBeenCalledWith("/tasks");
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("keeps the menu modal and closes it from Escape", () => {
    const onClose = vi.fn();
    render(<NavigationDrawer branchName="Bandra" currentPage="home" logoUrl="/wordmark.svg" items={items} onClose={onClose} onLogout={vi.fn()} onOpenSearch={vi.fn()} onNavigate={vi.fn()} profileId="me" profileName="Asha Shah" roleLabel="Staff" />);

    const dialog = screen.getByRole("dialog", { name: "Navigation" });
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    fireEvent.keyDown(document, { key: "Escape" });

    expect(onClose).toHaveBeenCalledOnce();
  });
});
