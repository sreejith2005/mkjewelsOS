// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { TrustedSourcesPage, VerificationOverview } from "@jewelos/core";

const mocks = vi.hoisted(() => ({ overview: vi.fn(), sources: vi.fn(), preview: vi.fn(), set: vi.fn(), remove: vi.fn(), filters: vi.fn() }));
vi.mock("./api", () => ({
  loadVerificationOverview: mocks.overview, loadTrustedSources: mocks.sources, previewTrustedSource: mocks.preview,
  setTrustedSource: mocks.set, removeTrustedSource: mocks.remove, loadCustomerListFilters: mocks.filters,
}));

import { CustomerVerifiedView } from "./CustomerVerifiedView";
import { resetCrmSessionState } from "./crmSessionReset";

const overview: VerificationOverview = {
  filtered_by_evidence: false, customers: 1000, numbers: 1400, verified: 250, number_verified: 20, needs_check: 5, wrong_number_customers: 12,
  not_verified: 713, verified_numbers: 280, wrong_numbers: 14, do_not_contact: 3, by_method: { staff: 40, trusted_source: 230 },
  by_employee: [{ id: "u1", name: "Asha", customers: 40, numbers: 42, wrong_numbers: 12, checks: 60 }],
  by_sheet: [{ source: "software_account_list", label: "Billing software", customers: 230 }],
  weeks: [{ week: "2026-12-07", staff: 40, trusted_source: 230 }], employees: [{ id: "u1", name: "Asha" }], trusted_sheets: 1,
};
const sheets: TrustedSourcesPage = {
  can_manage: true, history: [],
  sources: [{ source: "walkin", label: "Walk-in dataset", one_time: false, franchise_code: null, rows: 900, customers: 800, counted_at: "2026-12-10T05:00:00Z", trust: null, removing: false, preview: null }],
};

beforeEach(() => {
  resetCrmSessionState();
  mocks.overview.mockResolvedValue(overview);
  mocks.sources.mockResolvedValue(sheets);
  mocks.filters.mockRejectedValue(new Error("not needed here"));
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

it("shows the verified counts and opens the list behind a tile", async () => {
  const onOpenList = vi.fn();
  render(<CustomerVerifiedView onOpenList={onOpenList} />);
  const tile = await screen.findByRole("button", { name: /250\s*Verified/ });
  fireEvent.click(tile);
  expect(onOpenList).toHaveBeenCalledWith({ verification: "verified" });
  expect(screen.getByRole("button", { name: "Asha" })).toBeTruthy();
  expect(screen.getByText(/numbers verified \(20%\)/)).toBeTruthy();
});

it("trusts a sheet only after its preview is counted", async () => {
  mocks.preview.mockResolvedValue({ wanted_at: "2026-12-10T06:00:00Z", counted_at: "2026-12-10T06:01:00Z", rows_seen: 900, ready: true,
    result: { rows: 900, rows_without_number: 10, customers: 800, numbers: 820, become_verified: 700, already_verified: 50, staff_checked_numbers: 30, staff_wrong_numbers: 4 } });
  mocks.set.mockResolvedValue(sheets);
  render(<CustomerVerifiedView onOpenList={vi.fn()} />);
  fireEvent.click(await screen.findByRole("button", { name: "Trust…" }));
  const dialog = await screen.findByRole("dialog");
  await waitFor(() => expect(within(dialog).getByText("Become verified")).toBeTruthy());
  fireEvent.click(within(dialog).getByLabelText("Purchase"));
  fireEvent.click(within(dialog).getByRole("button", { name: "Trust this sheet" }));
  await waitFor(() => expect(mocks.set).toHaveBeenCalledWith("walkin", ["name", "phone", "purchase"], "both", null));
});

it("names each tab with its spreadsheet and finds MASTER DATABASE by search (migration 0530)", async () => {
  mocks.sources.mockResolvedValue({ ...sheets, sources: [
    { ...sheets.sources[0]!, source: "master_sheet", label: "Source not recorded", sheet: "MK CENTRALIZED CLIENT DATABASE", tab: "MASTER DATABASE" },
    { ...sheets.sources[0]!, source: "master_no_name", label: "Source not recorded", sheet: "MK CENTRALIZED CLIENT DATABASE", tab: "NO NAME" },
    { ...sheets.sources[0]!, sheet: "Walk-in sheet (Mumbai)", tab: "WALKIN DATASET" },
  ] });
  render(<CustomerVerifiedView onOpenList={vi.fn()} />);
  expect(await screen.findByText("MK CENTRALIZED CLIENT DATABASE · 2")).toBeTruthy();
  fireEvent.change(screen.getByPlaceholderText(/Find a sheet or tab/), { target: { value: "master database" } });
  expect(screen.getByText("MASTER DATABASE")).toBeTruthy();
  expect(screen.queryByText("NO NAME")).toBeNull();
  expect(screen.queryByText("WALKIN DATASET")).toBeNull();
});
