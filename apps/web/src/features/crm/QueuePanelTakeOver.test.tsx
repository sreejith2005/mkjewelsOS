// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ queue: vi.fn(), takeOver: vi.fn(), access: { permissions: { "crm.view": true, "crm.walkin": true } as Record<string, boolean> } }));
vi.mock("@/auth/AuthContext", () => ({ useOptionalAuth: () => ({ access: mocks.access }) }));
vi.mock("@/features/customers/useVerifyStatuses", () => ({ useVerifyStatuses: () => ({}) }));
vi.mock("./api", async (importOriginal) => ({ ...(await importOriginal<object>()), loadCrmQueue: mocks.queue, takeOverCrmWalkin: mocks.takeOver }));

import { QueuePanel } from "./CrmWalkinView";

const entry = {
  id: "q-1", token: "BAN-007", branch_id: "b", branch: "Bandra", business_day: "2026-12-14", client_name: "Asha", phone: "••••••2345",
  client_code: null, is_existing_client: false, assigned_user_id: "u-sreejith", assigned_name: "Sreejith", status: "pending",
  registered_at: "2026-12-14T05:00:00Z", registered_by: "Sreejith", has_draft: true, draft_version: 3, draft_saved_at: null, completed_at: null,
  interaction_code: null, cancel_reason: null, origin_interaction_code: null, can_work: false,
};
const info = { today: "2026-12-15", branches: [], register_branches: [], staff: [] } as never;

afterEach(() => { cleanup(); vi.clearAllMocks(); });

it("offers Take over for a colleague's waiting visit, then opens the same visit (0560)", async () => {
  mocks.queue.mockResolvedValue({ total: 1, rows: [entry], counts: { pending: 1, completed: 0, cancelled: 0, unassigned: 0 }, can_manage: false });
  mocks.takeOver.mockResolvedValue({ ...entry, assigned_name: "Sanket", can_work: true });
  const navigate = vi.fn();
  await act(async () => { render(<QueuePanel visitPath={(id) => `/crm/v2/walk-in/${id}`} info={info} navigate={navigate} refresh={0} />); });
  expect(screen.queryByRole("button", { name: "Continue" })).toBeNull();
  expect(screen.getByText(/Waiting since 2026-12-14/)).toBeTruthy();
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Take over" })); });
  expect(mocks.takeOver).toHaveBeenCalledWith("q-1");
  expect(navigate).toHaveBeenCalledWith(expect.stringContaining("q-1"));
});

it("says why a take-over failed and does not open the visit", async () => {
  mocks.queue.mockResolvedValue({ total: 1, rows: [entry], counts: { pending: 1, completed: 0, cancelled: 0, unassigned: 0 }, can_manage: false });
  mocks.takeOver.mockRejectedValue(new Error("Only a waiting visit can be taken over"));
  const navigate = vi.fn();
  await act(async () => { render(<QueuePanel visitPath={(id) => `/crm/v2/walk-in/${id}`} info={info} navigate={navigate} refresh={0} />); });
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Take over" })); });
  expect(screen.getByText("Only a waiting visit can be taken over")).toBeTruthy();
  expect(navigate).not.toHaveBeenCalled();
});

it("keeps Continue for your own visit", async () => {
  mocks.queue.mockResolvedValue({ total: 1, rows: [{ ...entry, can_work: true, business_day: "2026-12-15" }], counts: { pending: 1, completed: 0, cancelled: 0, unassigned: 0 }, can_manage: false });
  await act(async () => { render(<QueuePanel visitPath={(id) => `/crm/v2/walk-in/${id}`} info={info} navigate={vi.fn()} refresh={0} />); });
  expect(screen.getByRole("button", { name: "Continue" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Take over" })).toBeNull();
});
