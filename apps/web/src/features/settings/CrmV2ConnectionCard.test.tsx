// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ mode: vi.fn(), setMode: vi.fn(), store: vi.fn(), problems: vi.fn(), retry: vi.fn() }));
vi.mock("@jewelos/data/customers/crmIntegration", () => ({
  loadCrmIntegrationMode: mocks.mode, setCrmIntegrationMode: mocks.setMode, crmV2Store: mocks.store,
  loadCustomerCaptureProblems: mocks.problems, retryCustomerCapture: mocks.retry,
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { CrmV2ConnectionCard } from "./CrmV2ConnectionCard";

const report = {
  mode: "isolated", v2: { clients: 4, interactions: 9 }, archived: {}, v2_by_source: { crm_walkin: 3, app_form: 1 }, moved_from_main_by_0536: 2,
  pending_visits: 1, pending_visits_older_than_today: 0, referrals_with_v2_customers: 0, gift_entries_with_v2_customers: 0, capture_log: {}, batches: [],
};

afterEach(() => { cleanup(); vi.clearAllMocks(); });

it("switches to linked only with a reason, sending the version it showed", async () => {
  mocks.mode.mockResolvedValue({ mode: "isolated", can_change: true, version: 1, history: [] });
  mocks.problems.mockResolvedValue([]);
  mocks.setMode.mockResolvedValue({ mode: "linked", can_change: true, version: 2, history: [] });
  await act(async () => { render(<CrmV2ConnectionCard />); });
  expect(screen.getByText("Isolated")).toBeTruthy();
  const link = screen.getByRole("button", { name: "Link to the main database" }) as HTMLButtonElement;
  expect(link.disabled).toBe(true);
  fireEvent.change(screen.getByLabelText(/Why are you switching to linked/), { target: { value: "Project manager approved" } });
  await act(async () => { fireEvent.click(link); });
  expect(mocks.setMode).toHaveBeenCalledWith("linked", "Project manager approved", 1);
  expect(screen.getByText("Linked")).toBeTruthy();
});

it("shows the dry run and archives only with the exact words and a reason", async () => {
  mocks.mode.mockResolvedValue({ mode: "isolated", can_change: true, version: 1, history: [] });
  mocks.problems.mockResolvedValue([{ submission_id: "s1", form: "Instagram enquiry", at: "2026-12-15T05:00:00Z", result: "failed", error: "boom" }]);
  mocks.store.mockResolvedValueOnce(report).mockResolvedValueOnce({ ...report, v2: { clients: 0 }, archived: { clients: 4 } });
  await act(async () => { render(<CrmV2ConnectionCard />); });
  expect(screen.getByText("Instagram enquiry")).toBeTruthy();
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Check the CRM V2 store" })); });
  expect(mocks.store).toHaveBeenCalledWith("inventory");
  expect(screen.getByText("Customers").nextSibling?.textContent).toContain("4");
  fireEvent.click(screen.getByRole("button", { name: "Archive for a fresh start" }));
  const archive = screen.getByRole("button", { name: "Archive" }) as HTMLButtonElement;
  fireEvent.change(screen.getByLabelText("Why"), { target: { value: "UAT fresh start" } });
  fireEvent.change(screen.getByLabelText("Type ARCHIVE CRM V2"), { target: { value: "archive" } });
  expect(archive.disabled).toBe(true);
  fireEvent.change(screen.getByLabelText("Type ARCHIVE CRM V2"), { target: { value: "ARCHIVE CRM V2" } });
  await act(async () => { fireEvent.click(archive); });
  expect(mocks.store).toHaveBeenLastCalledWith("archive", "ARCHIVE CRM V2", "UAT fresh start");
  expect(screen.getByRole("button", { name: "Restore the archive" })).toBeTruthy();
});
