// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { CustomerListRow } from "@jewelos/core";
const mocks = vi.hoisted(() => ({ loadCustomerList: vi.fn(), loadCrmV2Client360: vi.fn(), loadCrmV2Timeline: vi.fn(), loadCrmNotBought: vi.fn(), loadCrmPurchaseShifted: vi.fn(), loadCrmWalkinList: vi.fn() }));
vi.mock("@/features/customers/api", () => ({ CUSTOMER_LIST_PAGE_SIZE: 50, loadCustomerList: mocks.loadCustomerList }));
vi.mock("@jewelos/data/customers/crmV2", () => ({ isCrmV2Merged: (value: object) => "merged_into" in value, loadCrmV2Client360: mocks.loadCrmV2Client360, loadCrmV2Timeline: mocks.loadCrmV2Timeline }));
vi.mock("@/features/crm/api", () => mocks);
import { CrmFollowUpsView, byDue } from "./CrmFollowUpsView";
import { dueLabel } from "./ClientHead";

const row = (code: string, name: string, due: string): CustomerListRow => ({ client_id: code, client_code: code, household_code: null, primary_name: name, primary_phone: "••••••4821", segment: "lead", lifecycle_stage: "visited",
  city: "Mumbai", community: null, first_source: null, first_seen_at: null, last_contacted_at: null, last_attempt_at: null, interaction_count: 0, successful_interaction_count: 0, next_follow_up_at: due });
const wide = (matches: boolean) => vi.stubGlobal("matchMedia", (query: string) => ({ matches: matches && query.includes("min-width"), media: query, addEventListener: () => {}, removeEventListener: () => {} }));
beforeEach(() => {
  mocks.loadCustomerList.mockResolvedValue({ total: 2, rows: [row("MKV-2", "Zzq Later", "2026-12-21T05:30:00Z"), row("MKV-1", "Zzq First", "2026-12-20T05:30:00Z")] });
  mocks.loadCrmNotBought.mockResolvedValue({ counts: { open: 7 } });
  mocks.loadCrmPurchaseShifted.mockRejectedValue(new Error("not allowed"));
  mocks.loadCrmWalkinList.mockResolvedValue({ counts: { all: 9 } });
});
afterEach(() => { cleanup(); vi.clearAllMocks(); vi.unstubAllGlobals(); });

it("reads this CRM's own clients, earliest first, and leaves out a count that cannot be read", async () => {
  wide(false);
  const navigate = vi.fn();
  render(<CrmFollowUpsView navigate={navigate} store="v2" />);
  const names = (await screen.findAllByText(/^Zzq/)).map((item) => item.textContent);
  expect(names).toEqual(["Zzq First", "Zzq Later"]);
  expect(mocks.loadCustomerList).toHaveBeenCalledWith(expect.objectContaining({ followUpDue: true }), 0, "v2");
  expect(await screen.findByText("Not bought, open")).toBeTruthy();
  expect(screen.queryByText("Purchase shifted")).toBeNull();
  fireEvent.click(screen.getByText("Zzq First"));
  expect(navigate).toHaveBeenCalledWith("/crm/v2/clients/MKV-1");
  cleanup();
  render(<CrmFollowUpsView navigate={navigate} store="v1" />);
  await waitFor(() => expect(mocks.loadCustomerList).toHaveBeenLastCalledWith(expect.anything(), 0, "main"));
});

it("opens nobody by itself on a wide screen: each client opened is counted", async () => {
  wide(true);
  mocks.loadCrmV2Client360.mockResolvedValue({ merged_into: "MKV-9" });
  mocks.loadCrmV2Timeline.mockResolvedValue({ entries: [] });
  render(<CrmFollowUpsView navigate={vi.fn()} store="v2" />);
  await screen.findByText("Zzq First");
  expect(screen.getByText("Choose a client")).toBeTruthy();
  expect(mocks.loadCrmV2Client360).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Zzq First"));
  expect(await screen.findByText("This client was merged")).toBeTruthy();
  expect(mocks.loadCrmV2Client360).toHaveBeenCalledTimes(1);
});

it("says when a follow-up is due by the day in India", () => {
  const now = Date.parse("2026-12-22T10:00:00Z");
  expect(dueLabel("2026-12-20T20:00:00Z", now)).toEqual({ text: "1 day late", late: true });
  expect(dueLabel("2026-12-22T11:30:00Z", now)).toEqual({ text: "Today, 5:00 pm", late: false });
  expect(dueLabel("2026-12-22T19:00:00Z", now).text).toBe("Tomorrow");
  expect(byDue([row("b", "B", "2026-12-22"), { ...row("c", "C", ""), next_follow_up_at: null }, row("a", "A", "2026-12-21")]).map((item) => item.client_code)).toEqual(["a", "b", "c"]);
});
