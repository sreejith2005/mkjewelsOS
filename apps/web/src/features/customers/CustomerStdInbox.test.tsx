// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ load: vi.fn(), ids: vi.fn(), review: vi.fn(), edit: vi.fn() }));
vi.mock("./api", () => ({
  loadCustomerStdAiSuggestions: mocks.load, loadCustomerStdAiSuggestionIds: mocks.ids, reviewCustomerStdAi: mocks.review, editCustomerStdAi: mocks.edit,
}));

import { CustomerStdInbox } from "./CustomerStdInbox";

const can = { suggest: true, approve: true, high_impact: true, reference: true, policies: true, reprocess: true, rollback: true };
const item = (id: string, field: string, label: string, written: string, customers: number) => ({
  id, field, field_label: label, field_policy: "reference", field_domain: field, input_key: written.toLowerCase(), customers, examples: [written], sheets: [],
  confidence: 0.7, reason: "Unclear", why_review: "The AI was not sure", outputs: [{ field, status: "ambiguous" }],
});
const page = {
  total: 3, sure: 0, check: 3, shown: 3, sure_ids: [], by_field: { community: { label: "Community", count: 2 }, occupation: { label: "Occupation", count: 1 } },
  reading: [{ field: "occupation", label: "Occupation", spellings: 1203, reading: false }, { field: "gender", label: "Gender", spellings: 0, reading: true }],
  items: [item("r1", "community", "Community", "Kashmiri", 2), item("r2", "community", "Community", "MADAL", 1), item("r3", "occupation", "Occupation", "Engg", 4)],
};
const editor = (_item: unknown, onDecide: (decision: { map: string }) => void) => <button onClick={() => onDecide({ map: "community:kashmiri" })} type="button">pick Kashmiri</button>;

beforeEach(() => { mocks.load.mockResolvedValue(page); mocks.review.mockResolvedValue({ done: 2, skipped: 0, why_skipped: {} }); });
afterEach(() => { cleanup(); vi.resetAllMocks(); });

it("lists every field's doubts on one page and filters by field", async () => {
  render(<CustomerStdInbox can={can} editor={editor as never} onChanged={() => undefined} />);
  expect(await screen.findByText('"Kashmiri"')).toBeTruthy();
  expect(screen.getByText('"Engg"')).toBeTruthy();
  expect(screen.getByText(/Occupation \(1,203 spellings left\), Gender \(first reading\)/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Occupation (1)" }));
  await waitFor(() => expect(mocks.load).toHaveBeenLastCalledWith("occupation", "all", 0, "", 100));
});

it("approves the chosen rows, and everything shown in small groups", async () => {
  const changed = vi.fn();
  render(<CustomerStdInbox can={can} editor={editor as never} onChanged={changed} />);
  await screen.findByText('"Kashmiri"');
  fireEvent.click(screen.getByRole("checkbox", { name: "Choose kashmiri" }));
  fireEvent.click(screen.getByRole("checkbox", { name: "Choose madal" }));
  fireEvent.click(screen.getByRole("button", { name: /Approve chosen/ }));
  await waitFor(() => expect(mocks.review).toHaveBeenCalledWith(["r1", "r2"], true));
  expect(await screen.findByText(/Approved 2/)).toBeTruthy();
  expect(changed).toHaveBeenCalled();

  mocks.ids.mockResolvedValue(Array.from({ length: 30 }, (_, index) => `x${index}`));
  fireEvent.click(screen.getByRole("button", { name: /Approve all 3 shown/ }));
  await waitFor(() => expect(mocks.review).toHaveBeenCalledTimes(3));
  expect(mocks.review.mock.calls[1]![0]).toHaveLength(25);
  expect(mocks.review.mock.calls[2]![0]).toHaveLength(5);
});

it("chooses a whole page with one tick, and edits one row by hand", async () => {
  mocks.edit.mockResolvedValue({ rule_id: "n", status: "approved" });
  render(<CustomerStdInbox can={can} editor={editor as never} onChanged={() => undefined} />);
  await screen.findByText('"Kashmiri"');
  fireEvent.click(screen.getByRole("checkbox", { name: "Choose every row on this page" }));
  expect(screen.getByText("3 chosen")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Edit: kashmiri" }));
  fireEvent.click(screen.getByRole("button", { name: "pick Kashmiri" }));
  await waitFor(() => expect(mocks.edit).toHaveBeenCalledWith("r1", { map: "community:kashmiri" }));
  fireEvent.click(screen.getByRole("button", { name: "Edit: engg" }));
  fireEvent.click(screen.getByRole("button", { name: "Not a real value" }));
  await waitFor(() => expect(mocks.edit).toHaveBeenLastCalledWith("r3", { status: "invalid" }));
});

it("shows no decisions to people who may not approve", async () => {
  render(<CustomerStdInbox can={{ ...can, approve: false }} editor={editor as never} onChanged={() => undefined} />);
  await screen.findByText('"Kashmiri"');
  expect(screen.queryByRole("button", { name: /Approve/ })).toBeNull();
  expect(screen.queryByRole("checkbox")).toBeNull();
});
