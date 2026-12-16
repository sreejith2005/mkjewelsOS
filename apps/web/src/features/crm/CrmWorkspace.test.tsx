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

vi.mock("@jewelos/data/customers/crmAnalytics", () => ({ loadCrmAnalytics: vi.fn(), loadCrmAnalyticsOptions: vi.fn().mockRejectedValue(new Error("not needed")), loadCrmAnalyticsDrill: vi.fn() }));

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

it("gives CRM V1 the same pages as CRM V2, at its own addresses, without needing CRM V2 (0566)", async () => {
  const { rerender } = render(<CrmWorkspacePage navigate={navigate} path="/crm" search="" />);
  const nav = await screen.findByRole("navigation", { name: "CRM V1" });
  expect(within(nav).getAllByRole("link").map((link) => [link.textContent, link.getAttribute("href")])).toEqual([
    ["Dashboard", "/crm"], ["Walk-in", "/crm/walkins"], ["Purchase Shifted", "/crm/purchase-shifted"], ["Not Bought", "/crm/not-bought"], ["Client Database", "/crm/master"],
  ]);
  expect(within(nav).getByRole("link", { name: "Dashboard" }).getAttribute("aria-current")).toBe("page");
  // The page names its CRM and does not explain it (owner 2026-12-16).
  expect(document.body.textContent).not.toMatch(/Main client database|comes here/);
  fireEvent.click(within(nav).getByRole("link", { name: "Not Bought" }));
  expect(navigate).toHaveBeenCalledWith("/crm/not-bought");
  rerender(<CrmWorkspacePage navigate={navigate} path="/crm/not-bought" search="" />);
  expect(within(nav).getByRole("link", { name: "Not Bought" }).getAttribute("aria-current")).toBe("page");
  await screen.findByRole("heading", { name: /Not bought/i });
});

it("opens CRM V1 on its dashboard with every report, and the visits behind a figure", async () => {
  render(<CrmWorkspacePage navigate={navigate} path="/crm" search="" />);
  for (const tab of ["Overview", "CRM Performance", "Clients & Walk-ins", "Sources & Places", "Products & Reasons", "Referrals & Family"]) {
    expect(await screen.findByRole("button", { name: tab })).toBeTruthy();
  }
  fireEvent.click((await screen.findAllByRole("button", { name: /^Bought/ }))[0]!);
  await waitFor(() => expect(mocks.drill).toHaveBeenCalledWith({ period: "this_month" }, "bought", 0));
});

it("opens a CRM V1 walk-in from its own list", async () => {
  window.history.replaceState({}, "", "/crm/walkins");
  mocks.queue.mockResolvedValue({ total: 1, rows: [entry], counts: { pending: 1, completed: 0, cancelled: 0, unassigned: 0 }, can_manage: false });
  render(<CrmWorkspacePage navigate={navigate} path="/crm/walkins" search="" />);
  fireEvent.click((await screen.findAllByRole("button", { name: /^(Open|Continue|Start)/ }))[0]!);
  expect(navigate).toHaveBeenCalledWith(`/crm/walkins/${entry.id}`);
  window.history.replaceState({}, "", "/");
});

it("refuses a section opened by address without its permission, and a CRM V2 customer in CRM V1", async () => {
  render(<CrmWorkspacePage navigate={navigate} path="/crm/offer-gifts" search="" />);
  expect(await screen.findByText("You cannot open this page")).toBeTruthy();
  cleanup();
  render(<CrmWorkspacePage navigate={navigate} path="/crm/clients/MKV-100021" search="" />);
  expect(await screen.findByText("No CRM V1 customer has the ID MKV-100021.")).toBeTruthy();
  cleanup();
  render(<CrmWorkspacePage navigate={navigate} path="/crm/v2" search="" />);
  expect(await screen.findByText("You cannot open CRM V2")).toBeTruthy();
});

it("sends an older walk-in address to CRM V2, keeping what it carried", async () => {
  mocks.access.permissions = { "crm.view": true, "crm.walkin": true, "crm.version_two": true };
  render(<CrmWorkspacePage navigate={navigate} path="/crm/walk-in" search={`?name=Leena&phone=9820099999&branch=${BANDRA}&origin=33333333-3333-4333-8333-333333333333`} />);
  await waitFor(() => expect(navigate).toHaveBeenCalledWith(`/crm/v2?q=9820099999&branch=${BANDRA}&origin=33333333-3333-4333-8333-333333333333`));
  cleanup();
  render(<CrmWorkspacePage navigate={navigate} path={`/crm/walk-in/visit/${entry.id}`} search="" />);
  await waitFor(() => expect(navigate).toHaveBeenCalledWith(`/crm/v2/walk-in/${entry.id}`));
});
