// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { CustomerRuleReviewItem, CustomerRuleReviewOverview, CustomerRuleReviewSide } from "@jewelos/core";

const mocks = vi.hoisted(() => ({
  overview: vi.fn(), items: vi.fn(), decide: vi.fn(), decideRule: vi.fn(), undo: vi.fn(),
  ask: vi.fn(), mergeItems: vi.fn(), merge: vi.fn(), unmerge: vi.fn(), page: vi.fn(),
}));
vi.mock("./api", () => ({
  loadCustomerClientPage: mocks.page, loadCustomerRuleReview: mocks.overview, loadCustomerRuleItems: mocks.items, decideCustomerRuleItems: mocks.decide,
  decideCustomerRule: mocks.decideRule, undoCustomerRuleBatch: mocks.undo, loadCustomerListFilters: vi.fn().mockResolvedValue({}),
  askCustomerDupAi: mocks.ask, loadCustomerRuleMergeItems: mocks.mergeItems, mergeCustomerRulePairs: mocks.merge, unmergeCustomerRulePairs: mocks.unmerge,
}));

import { CustomerRuleReview } from "./CustomerRuleReview";
import { resetCrmSessionState } from "./crmSessionReset";

const side = (code: string, name: string): CustomerRuleReviewSide => ({
  client_code: code, name, other_names: [], phones: ["919820053701"], city: "Mumbai", pincode: null, segment: "buyer", first_source: "Walk-in",
  first_seen_at: null, interaction_count: 1,
});
const overview: CustomerRuleReviewOverview = {
  rules: { R1: { open: 4906, rejected: 0, decided: 0 }, R5: { open: 1925, rejected: 2, decided: 0 }, S1: { open: 25399, rejected: 0, decided: 0 }, N1: { open: 18383, rejected: 0, decided: 0 } },
  unsorted: 0,
  batches: [{ id: "b0", rule: "R2", action: "approve", items: 12, at: "2026-12-11T06:00:00Z", by: "Owner", undone_at: null }],
};
const items: CustomerRuleReviewItem[] = [
  { id: "i1", kind: "shared_phone", rule: "R1", proposal: "same", evidence: { relation: "same_after_cleanup" }, other_name: "ASHA MEHTA INSTA", other_name_source: "Runo", a: side("MKC-1", "Asha Mehta"), b: null },
  { id: "i2", kind: "shared_phone", rule: "R1", proposal: "same", evidence: { relation: "same_after_cleanup" }, other_name: "asha mehta 12-08", other_name_source: "Zoho", a: side("MKC-2", "Asha Mehta"), b: null },
];

beforeEach(() => {
  resetCrmSessionState();
  mocks.overview.mockResolvedValue(overview);
  mocks.items.mockResolvedValue({ total: 2, items });
  mocks.decide.mockResolvedValue({ done: 2, batch: "b1" });
  mocks.undo.mockResolvedValue(2);
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

it("shows every rule with its suggestion and counts, and says nothing is merged", async () => {
  render(<CustomerRuleReview onOpenClient={vi.fn()} />);
  expect(await screen.findByText("Same name once tidied")).toBeTruthy();
  expect(screen.getByText("Nothing in common but the name")).toBeTruthy();
  expect(screen.getAllByText(/Nothing is merged, separated or split/).length).toBeGreaterThan(0);
  expect(screen.getByRole("button", { name: /Approve all 4,906/ })).toBeTruthy();
  // No rule fits: a person decides, so there is no Approve all.
  const n1 = screen.getByText("No rule fits").closest("li")!;
  expect(within(n1).queryByRole("button", { name: /Approve all/ })).toBeNull();
});

it("approves every case of a rule after one confirmation, in steps", async () => {
  mocks.decideRule.mockImplementation(async (_rule: string, _action: string, progress: (done: number, remaining: number) => void) => {
    progress(2000, 2906); progress(4906, 0);
    return { done: 4906, batch: "b9" };
  });
  render(<CustomerRuleReview onOpenClient={vi.fn()} />);
  fireEvent.click(await screen.findByRole("button", { name: /Approve all 4,906/ }));
  fireEvent.click(screen.getByRole("button", { name: "Approve all" }));
  await waitFor(() => expect(mocks.decideRule).toHaveBeenCalledWith("R1", "approve", expect.any(Function)));
  expect(await screen.findByText("Approved all 4,906 cases of R1.")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Undo the last decision" }));
  await waitFor(() => expect(mocks.undo).toHaveBeenCalledWith("b9"));
});

it("approves ticked cases from a rule's list, and undoes the batch", async () => {
  render(<CustomerRuleReview onOpenClient={vi.fn()} />);
  const card = (await screen.findByText("Same name once tidied")).closest("li")!;
  fireEvent.click(within(card).getByRole("button", { name: "Review" }));
  fireEvent.click(await screen.findByRole("tab", { name: /List, decide many/ }));
  expect(await screen.findByText("ASHA MEHTA INSTA")).toBeTruthy();
  fireEvent.click(screen.getByRole("checkbox", { name: "Tick every case on this page" }));
  fireEvent.click(screen.getByRole("button", { name: /Approve 2/ }));
  await waitFor(() => expect(mocks.decide).toHaveBeenCalledWith(["i1", "i2"], "approve", null, null));
  expect(await screen.findByText("Approved 2 cases.")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Undo the last decision" }));
  await waitFor(() => expect(mocks.undo).toHaveBeenCalledWith("b1"));
});

it("decides one case with the keyboard", async () => {
  mocks.decide.mockResolvedValue({ done: 1, batch: "b2" });
  render(<CustomerRuleReview onOpenClient={vi.fn()} />);
  const card = (await screen.findByText("Same name once tidied")).closest("li")!;
  fireEvent.click(within(card).getByRole("button", { name: "Review" }));
  fireEvent.click(await screen.findByRole("tab", { name: /List, decide many/ }));
  const list = await screen.findByRole("list", { name: "Cases of R1" });
  await screen.findByText("ASHA MEHTA INSTA");
  fireEvent.keyDown(list, { key: "j" });
  fireEvent.keyDown(list, { key: "r" });
  await waitFor(() => expect(mocks.decide).toHaveBeenCalledWith(["i2"], "reject", null, null));
});

it("asks the AI about ticked No-rule cases after a confirmation, and accepts its suggestion", async () => {
  const n1: CustomerRuleReviewItem[] = [{ ...items[0]!, id: "n1", rule: "N1", proposal: null, ai: { suggestion: "family", confidence: "high", reason: "Same surname", at: "2026-12-11T06:00:00Z" } }];
  mocks.items.mockResolvedValue({ total: 1, items: n1 });
  mocks.ask.mockResolvedValue({ suggested: 1, asked: 1, leftToday: 998, stopped: null });
  mocks.decide.mockResolvedValue({ done: 1, batch: "b5" });
  render(<CustomerRuleReview onOpenClient={vi.fn()} />);
  const card = (await screen.findByText("No rule fits")).closest("li")!;
  fireEvent.click(within(card).getByRole("button", { name: "Review" }));
  fireEvent.click(await screen.findByRole("tab", { name: /List, decide many/ }));
  expect(await screen.findByText("Same surname")).toBeTruthy();
  fireEvent.click(screen.getByRole("checkbox", { name: "Tick every case on this page" }));
  fireEvent.click(screen.getByRole("button", { name: /Ask AI \(1\)/ }));
  expect(screen.getByText(/never numbers, codes or addresses/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Ask AI" }));
  await waitFor(() => expect(mocks.ask).toHaveBeenCalledWith(["n1"], expect.any(Function)));
  fireEvent.click(await screen.findByRole("button", { name: /Accept AI \(1\)/ }));
  await waitFor(() => expect(mocks.decide).toHaveBeenCalledWith(["n1"], "accept_ai", null, null));
});

it("merges confirmed pairs after a confirmation and can undo a merge", async () => {
  mocks.overview.mockResolvedValue({ ...overview, ready_to_merge: 1, merged: 1, ai: { used_today: 0, daily_limit: 1000 } });
  mocks.mergeItems.mockImplementation(async (view: string) => view === "ready"
    ? { total: 1, items: [{ id: "m1", rule: "S3", decided_via: "rule", evidence: null, a: side("MKC-7", "Kiran Shah"), b: side("MKC-8", "Kiran Shah") }] }
    : { total: 1, items: [{ id: "m2", rule: "S3", merged_at: "2026-12-11T06:00:00Z", a: side("MKC-5", "Ravi Jain"), merged_code: "MKC-6", can_undo: true }] });
  mocks.merge.mockResolvedValue(1);
  mocks.unmerge.mockResolvedValue(1);
  render(<CustomerRuleReview onOpenClient={vi.fn()} />);
  fireEvent.click(await screen.findByRole("button", { name: "Review and merge" }));
  fireEvent.click(await screen.findByRole("button", { name: /^Merge$/ }));
  fireEvent.click(within(screen.getByText(/into one customer each/).parentElement!).getByRole("button", { name: "Merge" }));
  await waitFor(() => expect(mocks.merge).toHaveBeenCalledWith(["m1"], expect.any(Function)));
  fireEvent.click(screen.getByRole("tab", { name: /Merged/ }));
  fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
  await waitFor(() => expect(mocks.unmerge).toHaveBeenCalledWith(["m2"]));
});

it("compares a case one by one like the other tabs: both records side by side, the rule's decision on top", async () => {
  const same: CustomerRuleReviewItem[] = [
    { id: "s1", kind: "same_name", rule: "S1", proposal: "same", evidence: { dob: "same", address: "different" }, other_name: null, other_name_source: null,
      a: { ...side("MKC-11", "Kiran Shah"), franchise: "Mumbai", sheet_rows: 3 }, b: { ...side("MKC-12", "Kiran Shah"), city: "Thane", franchise: "Mumbai", sheet_rows: 1 } },
    { id: "s2", kind: "same_name", rule: "S1", proposal: "same", evidence: null, other_name: null, other_name_source: null, a: side("MKC-13", "Ravi Jain"), b: side("MKC-14", "Ravi Jain") },
  ];
  mocks.items.mockResolvedValue({ total: 2, items: same });
  mocks.page.mockRejectedValue(new Error("not needed"));
  mocks.decide.mockResolvedValue({ done: 1, batch: "b2" });
  render(<CustomerRuleReview onOpenClient={vi.fn()} />);
  const card = (await screen.findByText("S1")).closest("li")!;
  fireEvent.click(within(card).getByRole("button", { name: "Review" }));
  // Opens on Compare one by one.
  expect(await screen.findByRole("tab", { name: /Compare one by one/, selected: true })).toBeTruthy();
  const compare = await screen.findByRole("region", { name: "Comparison" });
  expect(within(compare).getAllByText("Kiran Shah")).toHaveLength(2);
  expect(within(compare).getByText("MKC-11")).toBeTruthy();
  expect(within(compare).getByText("MKC-12")).toBeTruthy();
  expect(within(compare).getByText("Thane")).toBeTruthy();
  expect(within(compare).getAllByText("Differs").length).toBeGreaterThan(0);
  expect(screen.getByText("1 of 2")).toBeTruthy();
  // A decided case leaves the server's list.
  mocks.items.mockResolvedValue({ total: 1, items: [same[1]!] });
  fireEvent.click(screen.getByRole("button", { name: /^Approve: / }));
  await waitFor(() => expect(mocks.decide).toHaveBeenCalledWith(["s1"], "approve", null, null));
  // The next case is shown.
  expect(await within(await screen.findByRole("region", { name: "Comparison" })).findAllByText("Ravi Jain")).toHaveLength(2);
});

it("keeps every answer one press away beside a suggestion, and records a family member with its relation (migration 0571)", async () => {
  const cases: CustomerRuleReviewItem[] = [
    { id: "s9", kind: "same_name", rule: "S1", proposal: "different", evidence: null, other_name: null, other_name_source: null, a: side("MKC-21", "Kiran Shah"), b: side("MKC-22", "Kiran Shah") },
  ];
  mocks.items.mockResolvedValue({ total: 1, items: cases });
  mocks.page.mockRejectedValue(new Error("not needed"));
  mocks.decide.mockResolvedValue({ done: 1, batch: "b9" });
  render(<CustomerRuleReview onOpenClient={vi.fn()} />);
  fireEvent.click(within((await screen.findByText("S1")).closest("li")!).getByRole("button", { name: "Review" }));
  expect(await screen.findByRole("button", { name: "Approve: Different people" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Reject" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Same person" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Family member" }));
  expect(mocks.decide).not.toHaveBeenCalled();
  const picker = within(screen.getByRole("region", { name: "Family member" }));
  fireEvent.click(picker.getByRole("radio", { name: "Father" }));
  fireEvent.click(picker.getByRole("button", { name: "Save as family" }));
  await waitFor(() => expect(mocks.decide).toHaveBeenCalledWith(["s9"], "family", null, { relation: "father", sure: true }));
});

it("compares a one-number case with the other name as Record B, and steps with Next", async () => {
  mocks.page.mockRejectedValue(new Error("not needed"));
  render(<CustomerRuleReview onOpenClient={vi.fn()} />);
  const card = (await screen.findByText("R1")).closest("li")!;
  fireEvent.click(within(card).getByRole("button", { name: "Review" }));
  const compare = await screen.findByRole("region", { name: "Comparison" });
  expect(within(compare).getByText("ASHA MEHTA INSTA")).toBeTruthy();
  expect(within(compare).getByText("Other name")).toBeTruthy();
  expect(screen.getByText(/is written with MKC-1's number/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Next case" }));
  expect(await within(await screen.findByRole("region", { name: "Comparison" })).findByText("asha mehta 12-08")).toBeTruthy();
});
