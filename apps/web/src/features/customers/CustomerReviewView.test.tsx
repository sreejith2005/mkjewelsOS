// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { CustomerClientPage, CustomerReviewItem, CustomerReviewSide } from "./api";

const mocks = vi.hoisted(() => ({ list: vi.fn(), decide: vi.fn(), queue: vi.fn(), clientPage: vi.fn(), filters: vi.fn(), rule: vi.fn() }));
vi.mock("./api", () => ({ loadCustomerReviewList: mocks.list, decideCustomerReview: mocks.decide, decideCustomerRuleItems: mocks.rule, loadCustomerReviewQueue: mocks.queue, loadCustomerClientPage: mocks.clientPage, loadCustomerListFilters: mocks.filters }));

import { CustomerReviewView } from "./CustomerReviewView";
import { resetCrmSessionState } from "./crmSessionReset";
import { rememberView } from "./crmSession";

const side = (code: string, name: string, phone: string, extra: Partial<CustomerReviewSide> = {}): CustomerReviewSide => ({
  client_code: code, name, other_names: [], phones: [phone], franchise: "Mumbai", segment: "lead", city: "Mumbai", first_source: "Runo calling",
  first_origin: null, first_seen_at: "2026-01-04T05:00:00Z", last_contacted_at: null, interaction_count: 2, sheet_rows: 3, ...extra,
});
const joined: CustomerReviewItem = {
  id: "r1", kind: "joined", note: "joined automatically on a shared other name", created_at: "2026-11-20T06:00:00Z",
  a: side("MKC-100010", "Vikram Rao", "919820038001", { other_names: ["Asha Rao"] }), b: side("MKC-100011", "Asha Rao", "919820038002"), linking_rows: null,
};
const possible: CustomerReviewItem = {
  id: "r2", kind: "possible", note: null, created_at: "2026-11-20T06:00:00Z",
  a: side("MKC-100020", "Mohan Das", "919820038003"), b: side("MKC-100021", "Mohan Das", "919820038004", { city: "Pune" }),
  linking_rows: [{ source: "Account list", sheet_row: 7 }],
};
const page = (code: string, name: string): CustomerClientPage => ({
  client: { id: code, client_code: code, primary_name: name, segment: "lead" }, family: null, phones: [{ phone: "919820038003", kind: "primary" }], names: [{ name, source: null, last_seen_at: "2026-11-01T00:00:00Z" }],
  identifiers: [], referred_by: null, field_sources: {}, needs_review_count: 0,
  answers: [{ field_key: "dob", label: "Date of birth", value: "1990-04-12", source: "runo", source_label: "Runo", observed_at: "2026-11-01T00:00:00Z", is_current: true, needs_review: false, has_column: true }],
  follow_ups: [], appointments: [], products: [], sheet_rows: [], archived: false, archive_reason: null,
});
const handlers = () => ({ onOpenClient: vi.fn() });
function deferred<T>() { let resolve!: (value: T) => void; let reject!: (reason: unknown) => void; const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; }

beforeEach(() => {
  resetCrmSessionState();
  // These tests cover the pair queues; "By rule" (the default since 0537) has its own tests.
  rememberView("review-tab", "possible");
  mocks.list.mockResolvedValue([joined, possible]);
  // The kinds switch shows counts from the shared list options; a failure there only hides them.
  mocks.filters.mockRejectedValue(new Error("not needed here"));
  mocks.clientPage.mockImplementation((code: string) => Promise.resolve(page(code, code === "MKC-100020" ? "Mohan Das" : "Someone")));
});
afterEach(() => { cleanup(); vi.resetAllMocks(); });

it("lists joins first, then flags, in one queue, and compares the selected pair field by field", async () => {
  render(<CustomerReviewView {...handlers()} />);
  const queue = within(await screen.findByRole("navigation", { name: "Review queue" }));
  expect(queue.getByText("Joined automatically (1)")).toBeTruthy();
  expect(queue.getByText("To decide (1)")).toBeTruthy();
  // The first item is selected; only its pair is on screen.
  expect(screen.getByRole("article", { name: "MKC-100010 and MKC-100011" })).toBeTruthy();
  expect(screen.queryByRole("article", { name: "MKC-100020 and MKC-100021" })).toBeNull();
  fireEvent.click(queue.getByRole("button", { name: /Mohan Das · Mohan Das/ }));
  const pair = within(screen.getByRole("article", { name: "MKC-100020 and MKC-100021" }));
  expect(pair.getAllByText("Mohan Das").length).toBeGreaterThanOrEqual(2);
  expect(pair.getByText("Linked by 1 sheet row: Account list row 7")).toBeTruthy();
  // City differs (Mumbai / Pune) and is marked so in words, not only in colour.
  const city = pair.getByText((_, element) => element?.tagName === "DT" && (element.textContent ?? "").startsWith("City")).closest("div") as HTMLElement;
  expect(within(city).getAllByText("Differs").length).toBeGreaterThan(0);
  // Fuller details come only for this pair's two active records.
  await waitFor(() => expect(pair.getAllByText("12 April 1990")).toHaveLength(2));
  expect(mocks.clientPage).toHaveBeenCalledWith("MKC-100020");
  expect(mocks.clientPage).toHaveBeenCalledWith("MKC-100021");
  expect(mocks.clientPage).not.toHaveBeenCalledWith("MKC-100011");
  fireEvent.click(pair.getByRole("button", { name: /^Differences/ }));
  expect(pair.queryByText("Franchise")).toBeNull();
  // Similarities shows only what is the same: the franchise, not the city that differs.
  fireEvent.click(pair.getByRole("button", { name: /^Similarities/ }));
  expect(pair.getByText((_, element) => element?.tagName === "DT" && (element.textContent ?? "").startsWith("Franchise"))).toBeTruthy();
  expect(pair.queryByText((_, element) => element?.tagName === "DT" && (element.textContent ?? "").startsWith("City"))).toBeNull();
});

it("shows a record joined automatically as historical, never as an active customer", async () => {
  render(<CustomerReviewView {...handlers()} />);
  const pair = within(await screen.findByRole("article", { name: "MKC-100010 and MKC-100011" }));
  expect(pair.getByText("Historical")).toBeTruthy();
  expect(pair.getByText(/Merged into MKC-100010; a snapshot from when it was joined/)).toBeTruthy();
  // Both records offer the same "View profile"; the historical one opens the customer it is part of now.
  const views = pair.getAllByRole("button", { name: "View profile" });
  expect(views).toHaveLength(2);
  fireEvent.click(views[1]!);
  const dialog = within(await screen.findByRole("dialog"));
  expect(dialog.getByText(/MKC-100011 was merged into MKC-100010 and has no profile of its own/)).toBeTruthy();
  await waitFor(() => expect(mocks.clientPage).toHaveBeenCalledWith("MKC-100010"));
  // The merged record's own profile is never asked for.
  expect(mocks.clientPage).not.toHaveBeenCalledWith("MKC-100011");
});

it("same person merges once, however often it is pressed, and moves to the next pair", async () => {
  const saving = deferred<{ result: "merged"; client_code: string }>();
  mocks.decide.mockReturnValue(saving.promise);
  render(<CustomerReviewView {...handlers()} />);
  fireEvent.click(within(await screen.findByRole("navigation", { name: "Review queue" })).getByRole("button", { name: /Mohan Das · Mohan Das/ }));
  const pair = within(screen.getByRole("article", { name: "MKC-100020 and MKC-100021" }));
  fireEvent.click(pair.getByRole("button", { name: "Same person (merge)" }));
  fireEvent.click(pair.getByRole("button", { name: "Same person (merge)" }));
  expect(mocks.decide).toHaveBeenCalledTimes(1);
  expect(mocks.decide).toHaveBeenCalledWith("r2", true);
  await act(async () => saving.resolve({ result: "merged", client_code: "MKC-100020" }));
  expect(await screen.findByText("MKC-100020 and MKC-100021: Merged into one customer.")).toBeTruthy();
  expect(screen.queryByRole("article", { name: "MKC-100020 and MKC-100021" })).toBeNull();
  expect(screen.getByRole("article", { name: "MKC-100010 and MKC-100011" })).toBeTruthy();
});

it("different people separates a join", async () => {
  mocks.decide.mockResolvedValue({ result: "separated", client_code: "MKC-100010" });
  render(<CustomerReviewView {...handlers()} />);
  const pair = await screen.findByRole("article", { name: "MKC-100010 and MKC-100011" });
  fireEvent.click(within(pair).getByRole("button", { name: "Different people" }));
  expect(await screen.findByText("MKC-100010 and MKC-100011: Separated into two customers.")).toBeTruthy();
  expect(mocks.decide).toHaveBeenCalledWith("r1", false);
});

it("reads the queue again after a decision whose answer did not arrive, without sending it again", async () => {
  mocks.decide.mockRejectedValue(new Error("The request took too long. Please try again in a moment."));
  render(<CustomerReviewView {...handlers()} />);
  const pair = await screen.findByRole("article", { name: "MKC-100010 and MKC-100011" });
  mocks.list.mockResolvedValue([possible]);
  fireEvent.click(within(pair).getByRole("button", { name: "Same person" }));
  expect(await screen.findByText(/The queue is being read again/)).toBeTruthy();
  await waitFor(() => expect(mocks.list).toHaveBeenCalledTimes(2));
  expect(mocks.decide).toHaveBeenCalledTimes(1);
  expect(await screen.findByRole("article", { name: "MKC-100020 and MKC-100021" })).toBeTruthy();
});

it("shows the server's refusal with a retry, and does not retry by itself", async () => {
  mocks.list.mockRejectedValue(new Error("Section access denied"));
  render(<CustomerReviewView {...handlers()} />);
  expect(await screen.findByText("Section access denied")).toBeTruthy();
  expect(mocks.list).toHaveBeenCalledTimes(1);
  mocks.list.mockResolvedValue([possible]);
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(await screen.findByRole("article", { name: "MKC-100020 and MKC-100021" })).toBeTruthy();
});

it("same name, different numbers: merge or keep separate (migration 0453)", async () => {
  mocks.queue.mockResolvedValue({ total: 1, items: [{ id: "q1", kind: "same_name", note: null, created_at: "2026-11-28T06:00:00Z", other_name: null, other_name_rows: null,
    a: side("MKC-100030", "Meera Kapoor", "919820053001"), b: side("MKC-100031", "Meera Kapoor", "919820053002") }] });
  mocks.decide.mockResolvedValue({ result: "merged", client_code: "MKC-100030" });
  render(<CustomerReviewView {...handlers()} />);
  fireEvent.click(screen.getByRole("tab", { name: "Same name, different numbers" }));
  const pair = await screen.findByRole("article", { name: "MKC-100030 and MKC-100031" });
  expect(mocks.queue).toHaveBeenCalledWith("same_name");
  // Only the chosen kind is read.
  expect(mocks.queue).not.toHaveBeenCalledWith("shared_phone");
  expect(screen.getByText("1 to decide")).toBeTruthy();
  fireEvent.click(within(pair).getByRole("button", { name: "Same person (merge)" }));
  expect(await screen.findByText("MKC-100030 and MKC-100031: Merged into one customer.")).toBeTruthy();
  expect(mocks.decide).toHaveBeenCalledWith("q1", true);
});

it("same name, different numbers: family member asks how they are related, then records it (migration 0571)", async () => {
  mocks.queue.mockResolvedValue({ total: 1, items: [{ id: "q1", kind: "same_name", note: null, created_at: "2026-11-28T06:00:00Z", other_name: null, other_name_rows: null,
    a: side("MKC-100030", "Meera Kapoor", "919820053001"), b: side("MKC-100031", "Meera Kapoor", "919820053002") }] });
  mocks.rule.mockResolvedValue({ done: 1, batch: "b1" });
  render(<CustomerReviewView {...handlers()} />);
  fireEvent.click(screen.getByRole("tab", { name: "Same name, different numbers" }));
  const pair = await screen.findByRole("article", { name: "MKC-100030 and MKC-100031" });
  expect(within(pair).getByRole("button", { name: "Different people" })).toBeTruthy();
  fireEvent.click(within(pair).getByRole("button", { name: "Family member" }));
  expect(mocks.rule).not.toHaveBeenCalled();
  const picker = within(within(pair).getByRole("region", { name: "Family member" }));
  fireEvent.click(picker.getByRole("radio", { name: "Son" }));
  fireEvent.click(picker.getByRole("radio", { name: "Not sure" }));
  expect(picker.getByText(/is .*'s son \(not sure\)/)).toBeTruthy();
  fireEvent.click(picker.getByRole("button", { name: "Save as family" }));
  await waitFor(() => expect(mocks.rule).toHaveBeenCalledWith(["q1"], "family", null, { relation: "son", sure: false }));
  expect(mocks.decide).not.toHaveBeenCalled();
  expect(await screen.findByText(/Saved as family/)).toBeTruthy();
});

it("one number, different names: shows the other name as no separate record, and splits it off", async () => {
  mocks.queue.mockResolvedValue({ total: 1, items: [{ id: "q2", kind: "shared_phone", note: null, created_at: "2026-11-28T06:00:00Z", other_name: "Kiran Mehta", other_name_rows: 2,
    a: side("MKC-100040", "Asha Mehta", "919820053003"), b: null }] });
  mocks.decide.mockResolvedValue({ result: "split", client_code: "MKC-100041" });
  render(<CustomerReviewView {...handlers()} />);
  fireEvent.click(screen.getByRole("tab", { name: "One number, different names" }));
  const item = within(await screen.findByRole("article", { name: "MKC-100040 and Kiran Mehta" }));
  expect(item.getByText(/is written on 2 sheet rows with this number/)).toBeTruthy();
  expect(item.getByText(/not a separate record/)).toBeTruthy();
  expect(item.getByText("Other name")).toBeTruthy();
  expect(item.getAllByRole("button", { name: "View profile" })).toHaveLength(2);
  fireEvent.click(item.getByRole("button", { name: "Different people (split off)" }));
  expect(await screen.findByText("MKC-100040 and Kiran Mehta: Split off as its own customer in the same family.")).toBeTruthy();
  expect(mocks.decide).toHaveBeenCalledWith("q2", false);
});

it("previews an active record over the comparison, and opens its full profile on request", async () => {
  const on = handlers();
  render(<CustomerReviewView {...on} />);
  fireEvent.click(within(await screen.findByRole("navigation", { name: "Review queue" })).getByRole("button", { name: /Mohan Das · Mohan Das/ }));
  const pair = within(screen.getByRole("article", { name: "MKC-100020 and MKC-100021" }));
  fireEvent.click(pair.getAllByRole("button", { name: "View profile" })[0]!);
  const preview = within(await screen.findByRole("dialog"));
  expect(await preview.findByText("12 April 1990")).toBeTruthy();
  fireEvent.click(preview.getByRole("button", { name: /Open full profile/ }));
  expect(on.onOpenClient).toHaveBeenCalledWith("MKC-100020");
  // The pair is still selected for when the person comes back.
  cleanup();
  render(<CustomerReviewView {...handlers()} />);
  expect(await screen.findByRole("article", { name: "MKC-100020 and MKC-100021" })).toBeTruthy();
  expect(mocks.list).toHaveBeenCalledTimes(1);
});
