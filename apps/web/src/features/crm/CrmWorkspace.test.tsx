// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  access: { permissions: {} as Record<string, boolean> },
  workspace: vi.fn(), dashboard: vi.fn(), drill: vi.fn(), register: vi.fn(), queue: vi.fn(),
}));
vi.mock("@/auth/AuthContext", () => ({ useOptionalAuth: () => ({ access: mocks.access }) }));
vi.mock("@/features/crm/api", () => ({
  CRM_PAGE_SIZE: 50,
  loadCrmNotBought: vi.fn().mockResolvedValue({ from: "2026-12-07", total: 0, rows: [], counts: { open_clients: 0, open: 0, converted: 0, all: 0 } }),
  loadCrmWorkspace: mocks.workspace, loadCrmDashboard: mocks.dashboard, loadCrmDashboardDrill: mocks.drill,
  registerCrmWalkin: mocks.register, loadCrmQueue: mocks.queue,
  requestKey: (() => { let n = 0; return () => `key-${++n}`; })(),
}));

import { CrmWorkspacePage } from "@/pages/CrmWorkspacePage";
import { resetCrmWorkspaceCache } from "./CrmShared";

const BANDRA = "11111111-1111-4111-8111-111111111111";
const info = {
  today: "2026-12-07", home_branch_id: BANDRA, not_bought_from: "2026-09-09",
  register_branches: [{ id: BANDRA, name: "Bandra" }], branches: [{ id: BANDRA, name: "Bandra" }], staff: [],
  walkin_form: { purpose: "walkin", configured: false },
};
const entry = {
  id: "22222222-2222-4222-8222-222222222222", token: "BAN-001", branch_id: BANDRA, branch: "Bandra", business_day: "2026-12-07",
  client_name: "Asha", phone: "919820012345", client_code: null, is_existing_client: false, assigned_user_id: "u1", assigned_name: "Riya",
  status: "pending", registered_at: "2026-12-07T05:00:00Z", registered_by: null, has_draft: false, draft_version: 0, draft_saved_at: null,
  completed_at: null, interaction_code: null, cancel_reason: null, origin_interaction_code: null,
};
const dashboard = {
  period: { from: "2026-12-07", to: "2026-12-07", today: "2026-12-07" },
  totals: { walkins: 5, bought: 3, not_bought: 2, unique_clients: 4, new_clients: 1, repeat_clients: 3 },
  branches: [], crms: [], salespeople: [], trend: { by: "day", rows: [] }, recent: [], lifecycle: null, options: { branches: [] },
};

const navigate = vi.fn();
beforeEach(() => {
  resetCrmWorkspaceCache();
  mocks.access.permissions = { "crm.view": true, "crm.walkin": true };
  mocks.workspace.mockResolvedValue(info);
  mocks.dashboard.mockResolvedValue(dashboard);
  mocks.drill.mockResolvedValue({ total: 0, rows: [] });
  mocks.queue.mockResolvedValue({ total: 0, rows: [], counts: { pending: 0, completed: 0, cancelled: 0, unassigned: 0 }, can_manage: false });
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

it("shows the permitted CRM destinations directly and marks the current one", async () => {
  render(<CrmWorkspacePage navigate={navigate} path="/crm" search="" />);
  const nav = screen.getByRole("navigation", { name: "CRM sections" });
  expect(within(nav).getAllByRole("link").map((link) => link.textContent)).toEqual(["Dashboard", "Purchase shifted", "Not bought", "Client database"]);
  expect(within(nav).getByRole("link", { name: "Dashboard" }).getAttribute("aria-current")).toBe("page");
  expect(screen.queryByRole("button", { name: /Open the CRM menu/ })).toBeNull();
  expect(await screen.findByRole("heading", { name: "Today" })).toBeTruthy();
});

it("navigates directly and marks the destination current on the new route", async () => {
  const { rerender } = render(<CrmWorkspacePage navigate={navigate} path="/crm" search="" />);
  const nav = screen.getByRole("navigation", { name: "CRM sections" });
  const link = within(nav).getByRole("link", { name: "Not bought" });
  expect(link.getAttribute("href")).toBe("/crm/not-bought");
  fireEvent.click(link);
  expect(navigate).toHaveBeenCalledWith("/crm/not-bought");
  rerender(<CrmWorkspacePage navigate={navigate} path="/crm/not-bought" search="" />);
  expect(within(nav).getByRole("link", { name: "Not bought" }).getAttribute("aria-current")).toBe("page");
  await screen.findByRole("heading", { name: /Not bought/i });
});

it("narrows the dashboard to a store, a day, and back", async () => {
  mocks.dashboard.mockResolvedValue({
    ...dashboard,
    branches: [{ key: BANDRA, label: "Bandra", walkins: 5, bought: 3, not_bought: 2 }],
    trend: { by: "day", rows: [{ day: "2026-12-06", walkins: 2, bought: 1, not_bought: 1 }, { day: "2026-12-07", walkins: 3, bought: 2, not_bought: 1 }] },
  });
  render(<CrmWorkspacePage navigate={navigate} path="/crm" search="" />);
  fireEvent.click(await screen.findByRole("button", { name: /^Bandra/ }));
  await waitFor(() => expect(mocks.dashboard).toHaveBeenLastCalledWith({ period: "today", branches: [BANDRA] }));
  fireEvent.click(await screen.findByRole("button", { name: /6 Dec.*2026: 2 walk-ins/ }));
  await waitFor(() => expect(mocks.dashboard).toHaveBeenLastCalledWith({ period: "custom", from: "2026-12-06", to: "2026-12-06", branches: [BANDRA] }));
  fireEvent.click(await screen.findByRole("button", { name: "Remove Store: Bandra" }));
  await waitFor(() => expect(mocks.dashboard).toHaveBeenLastCalledWith({ period: "custom", from: "2026-12-06", to: "2026-12-06" }));
  fireEvent.click(await screen.findByRole("button", { name: "Clear all" }));
  await waitFor(() => expect(mocks.dashboard).toHaveBeenLastCalledWith({ period: "today" }));
});

it("refuses a section opened by address without its permission", async () => {
  render(<CrmWorkspacePage navigate={navigate} path="/crm/offer-gifts" search="" />);
  expect(await screen.findByText("You cannot open this CRM section")).toBeTruthy();
});

it("opens the visits behind a dashboard figure with the same filters", async () => {
  render(<CrmWorkspacePage navigate={navigate} path="/crm" search="" />);
  fireEvent.click(await screen.findByRole("button", { name: "Bought: 3. Show the list" }));
  await waitFor(() => expect(mocks.drill).toHaveBeenCalledWith({ period: "today" }, "bought", 0));
  expect(mocks.dashboard).toHaveBeenCalledWith({ period: "today" });
});

it("sends an older walk-in address to CRM V2, keeping what it carried", async () => {
  mocks.access.permissions = { "crm.view": true, "crm.walkin": true, "crm.version_two": true };
  render(<CrmWorkspacePage navigate={navigate} path="/crm/walk-in" search={`?name=Leena&phone=9820099999&branch=${BANDRA}&origin=33333333-3333-4333-8333-333333333333`} />);
  await waitFor(() => expect(navigate).toHaveBeenCalledWith(`/crm/v2?q=9820099999&branch=${BANDRA}&origin=33333333-3333-4333-8333-333333333333`));
  cleanup();
  render(<CrmWorkspacePage navigate={navigate} path={`/crm/walk-in/visit/${entry.id}`} search="" />);
  await waitFor(() => expect(navigate).toHaveBeenCalledWith(`/crm/v2/walk-in/${entry.id}`));
});
