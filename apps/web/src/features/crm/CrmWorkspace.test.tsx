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
  expect(within(nav).getAllByRole("link").map((link) => link.textContent)).toEqual(["Dashboard", "Client walk-in", "Purchase shifted", "Not bought", "Client database"]);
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

it("asks before registering a number already registered today, and resends a failed request with the same key", async () => {
  mocks.register
    .mockRejectedValueOnce(new Error("Network down"))
    .mockResolvedValueOnce({ result: "needs_confirmation", confirmation_key: "confirm-1", entries: [{ id: "x", token: "BAN-000", branch: "Bandra", client_name: "Asha", assigned_name: null, status: "pending", registered_at: "2026-12-07T04:00:00Z" }] })
    .mockResolvedValueOnce({ result: "registered", repeated_request: false, entry });
  render(<CrmWorkspacePage navigate={navigate} path="/crm/walk-in" search="" />);
  fireEvent.change(await screen.findByLabelText("Client name"), { target: { value: "Asha" } });
  fireEvent.change(screen.getByLabelText("Mobile"), { target: { value: "98200 12345" } });
  fireEvent.click(screen.getByRole("button", { name: "Register walk-in" }));
  expect(await screen.findByText("Network down")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Register walk-in" }));
  fireEvent.click(await screen.findByRole("button", { name: "Register a separate visit" }));
  expect(await screen.findByText(/Registered Asha/)).toBeTruthy();
  // The queue beside the form reads again after the registration.
  await waitFor(() => expect(mocks.queue.mock.calls.length).toBeGreaterThanOrEqual(2));
  const [first, retry, confirmed] = mocks.register.mock.calls.map((call) => call[0]);
  expect(retry.idempotency_key).toBe(first.idempotency_key);
  expect(retry.confirmation_key).toBeNull();
  expect(confirmed).toEqual(expect.objectContaining({ confirmation_key: "confirm-1", branch_id: BANDRA, client_name: "Asha", phone: "98200 12345" }));
  expect(confirmed.idempotency_key).not.toBe(first.idempotency_key);
  expect(screen.getByText(/Given to Riya/)).toBeTruthy();
});

it("prefills a Purchase Shifted walk-in from the address", async () => {
  render(<CrmWorkspacePage navigate={navigate} path="/crm/walk-in" search={`?name=Leena&phone=9820099999&branch=${BANDRA}&origin=33333333-3333-4333-8333-333333333333`} />);
  expect(((await screen.findByLabelText("Client name")) as HTMLInputElement).value).toBe("Leena");
  expect((screen.getByLabelText("Mobile") as HTMLInputElement).value).toBe("9820099999");
  expect(screen.getByText("This visit is linked to the earlier Purchase Shifted visit.")).toBeTruthy();
});

it("shows the register form and the day's queue on one page, by name and phone without tokens", async () => {
  mocks.queue.mockResolvedValue({ total: 1, rows: [{ ...entry, has_draft: true, client_code: "MKC-000123", is_existing_client: true }], counts: { pending: 1, completed: 0, cancelled: 0, unassigned: 0 }, can_manage: false });
  render(<CrmWorkspacePage navigate={navigate} path="/crm/walk-in" search="" />);
  expect(await screen.findByLabelText("Client name")).toBeTruthy();
  const queue = screen.getByRole("region", { name: "Today's walk-ins" });
  expect(await within(queue).findByText("Asha")).toBeTruthy();
  expect(within(queue).getByText(/MKC-000123/)).toBeTruthy();
  expect(within(queue).getByText("Draft saved")).toBeTruthy();
  expect(screen.queryByText(/BAN-001/)).toBeNull();
  expect(screen.queryByRole("button", { name: "Queue" })).toBeNull();
  fireEvent.click(within(queue).getByRole("button", { name: "Continue" }));
  expect(navigate).toHaveBeenCalledWith(expect.stringContaining(entry.id));
});
