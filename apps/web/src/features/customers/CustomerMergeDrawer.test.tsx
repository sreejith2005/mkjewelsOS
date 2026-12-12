// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { CustomerMergeCompare, CustomerMergeSide } from "@jewelos/core";

const mocks = vi.hoisted(() => ({ candidates: vi.fn(), compare: vi.fn(), merge: vi.fn(), merges: vi.fn(), undo: vi.fn() }));
vi.mock("./api", () => ({
  loadCustomerMergeCandidates: mocks.candidates, loadCustomerMergeCompare: mocks.compare, mergeCustomers: mocks.merge,
  loadCustomerMerges: mocks.merges, undoCustomerMerge: mocks.undo,
}));

import { CustomerMergeDrawer, CustomerMergesPanel } from "./CustomerMergeDrawer";

const side = (code: string, name: string, phone: string, first: string): CustomerMergeSide => ({
  client_code: code, name, first_seen_at: first, names: [name], phones: [{ phone, kind: "primary" }], segment: "lead", verify_status: null,
  data_problems: null, household_code: null, family_others: 0, referred_by: null, referrals_given: 0, interactions: 2, purchases: 0, last_purchase_at: null, sheets: ["Runo calling"], corrections: 0,
});
const compare: CustomerMergeCompare = {
  a: side("MKC-100001", "Meera Shah", "919820054601", "2026-10-01T00:00:00Z"),
  b: side("MKC-100002", "Meera S", "919820054602", "2026-11-01T00:00:00Z"),
  fields: [
    { key: "address", label: "Address", card: "Address", choose: false, a: "Old flat, Thane", b: "New flat, Kalyan", match: "different" },
    { key: "feedback", label: "Feedback", card: "Feedback", choose: false, a: null, b: "Wants a necklace", match: "only_b" },
    { key: "dob", label: "Date of birth", card: "Dates", choose: false, a: null, b: null, match: "empty" },
  ],
  same_franchise: true, same_family: false, both_have_family: false, stays: "MKC-100001",
};

beforeEach(() => {
  mocks.candidates.mockResolvedValue([{ client_code: "MKC-100002", name: "Meera S", phone: "919820054602", city: null, segment: "lead", household_code: null, same_family: false, data_problems: null, first_seen_at: null }]);
  mocks.compare.mockResolvedValue(compare);
  mocks.merge.mockResolvedValue({ kept: "MKC-100001", merged: "MKC-100002", change: "ch1", merge_record: "m1" });
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

it("finds the other customer, compares, takes a chosen value, checks and merges", async () => {
  const onMerged = vi.fn();
  render(<CustomerMergeDrawer clientCode="MKC-100001" onClose={vi.fn()} onMerged={onMerged} />);
  fireEvent.change(screen.getByLabelText("Find the other customer"), { target: { value: "Meera" } });
  fireEvent.click(await screen.findByRole("button", { name: /Meera S/ }));
  expect(mocks.compare).toHaveBeenCalledWith("MKC-100001", "MKC-100002");
  expect(await screen.findByText("Different")).toBeTruthy();
  expect(screen.queryByText("Date of birth")).toBeNull();
  fireEvent.click(screen.getByLabelText("Keep Address: New flat, Kalyan"));
  fireEvent.click(screen.getByRole("button", { name: "Check the merge" }));
  expect(screen.getByText(/Values taken from MKC-100002: Address/)).toBeTruthy();
  fireEvent.change(screen.getByLabelText(/Why are they the same person/), { target: { value: "Confirmed on call" } });
  fireEvent.click(screen.getByRole("button", { name: "Merge into MKC-100001" }));
  await waitFor(() => expect(onMerged).toHaveBeenCalledWith("MKC-100001"));
  expect(mocks.merge).toHaveBeenCalledWith("MKC-100001", "MKC-100002", ["address"], "Confirmed on call");
});

it("keeps the other record instead when chosen, so nothing is taken across", async () => {
  render(<CustomerMergeDrawer clientCode="MKC-100001" onClose={vi.fn()} onMerged={vi.fn()} />);
  fireEvent.change(screen.getByLabelText("Find the other customer"), { target: { value: "Meera" } });
  fireEvent.click(await screen.findByRole("button", { name: /Meera S/ }));
  await screen.findByText("Different");
  fireEvent.click(screen.getByRole("radio", { name: /MKC-100002/ }));
  fireEvent.click(screen.getByRole("button", { name: "Check the merge" }));
  fireEvent.click(screen.getByRole("button", { name: "Merge into MKC-100002" }));
  await waitFor(() => expect(mocks.merge).toHaveBeenCalledWith("MKC-100002", "MKC-100001", [], null));
});

it("lists merged customers and undoes a merge", async () => {
  const onChanged = vi.fn();
  vi.spyOn(window, "confirm").mockReturnValue(true);
  mocks.merges.mockResolvedValue([{ merged_code: "MKC-100002", merged_name: "Meera S", at: "2026-12-12T10:00:00Z", reason: "manual_merge", change: "ch1", by: "Owner", undone_at: null, can_undo: true }]);
  mocks.undo.mockResolvedValue({ reversed: true, rows: 9, conflicts: [] });
  render(<CustomerMergesPanel clientCode="MKC-100001" onChanged={onChanged} refresh={0} />);
  fireEvent.click(await screen.findByRole("button", { name: "Undo merge" }));
  await waitFor(() => expect(onChanged).toHaveBeenCalled());
  expect(mocks.undo).toHaveBeenCalledWith("ch1");
});
