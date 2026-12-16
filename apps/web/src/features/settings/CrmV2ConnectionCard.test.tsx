// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ store: vi.fn(), problems: vi.fn(), retry: vi.fn() }));
vi.mock("@jewelos/data/customers/crmIntegration", () => ({
  crmV2Store: mocks.store,
  loadCustomerCaptureProblems: mocks.problems, retryCustomerCapture: mocks.retry,
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { CrmV2ConnectionCard } from "./CrmV2ConnectionCard";

const report = {
  v2: { clients: 4, interactions: 9 }, archived: {}, v2_by_source: { crm_walkin: 3, app_form: 1 }, moved_from_main_by_0536: 2,
  pending_visits: 1, pending_visits_older_than_today: 0, referrals_with_v2_customers: 0, gift_entries_with_v2_customers: 0, capture_log: {}, batches: [],
};

afterEach(() => { cleanup(); vi.clearAllMocks(); });

it("says what goes where and offers no way to link the two CRMs (0567)", async () => {
  mocks.problems.mockResolvedValue([]);
  await act(async () => { render(<CrmV2ConnectionCard />); });
  expect(screen.getByText(/Nothing from CRM V1 goes to CRM V2/)).toBeTruthy();
  expect(screen.queryByRole("button", { name: /Link|Isolate/ })).toBeNull();
});

it("shows the dry run and archives only with the exact words and a reason", async () => {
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
