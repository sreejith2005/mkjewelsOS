// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ load: vi.fn(), review: vi.fn(), ask: vi.fn() }));
vi.mock("./api", () => ({ loadCustomerStdAiSuggestions: mocks.load, reviewCustomerStdAi: mocks.review, askCustomerStdAi: mocks.ask }));

import { CustomerStdAiPanel, stdAiMeaning } from "./CustomerStdAiPanel";

const field = { key: "city", label: "City", policy: "place", domain: "place", observations: 10, customers: 10, statuses: {}, values: 1, meaning: null } as never;
const can = { suggest: true, approve: true, high_impact: true, reference: true, policies: true, reprocess: true, rollback: true };
const mumbai = { code: "place:mumbai", label: "Mumbai", kind: "city", path: "Mumbai, Maharashtra, India" };
const waiting = {
  total: 2, sure: 1, check: 1, shown: 2, sure_ids: ["r1"], by_field: { city: 2 },
  items: [
    { id: "r1", field: "city", input_key: "mumbaii", customers: 12, examples: ["MUMBAII"], sheets: [], confidence: 0.97, reason: "Extra i", outputs: [{ field: "city", value: mumbai }] },
    { id: "r2", field: "city", input_key: "test", customers: 1, examples: ["Test"], sheets: [], confidence: 0.6, reason: null, outputs: [{ field: "city", status: "invalid" }] },
  ],
};

beforeEach(() => { mocks.load.mockResolvedValue(waiting); });
afterEach(() => { cleanup(); vi.resetAllMocks(); });

it("shows what each suggestion means and approves all sure ones at once", async () => {
  const changed = vi.fn();
  mocks.review.mockResolvedValue({ done: 1, skipped: 0, why_skipped: {} });
  render(<CustomerStdAiPanel can={can} field={field} onChanged={changed} />);
  expect(await screen.findByText(/"MUMBAII"/)).toBeTruthy();
  expect(screen.getByText(/Mumbai, Maharashtra, India/)).toBeTruthy();
  expect(screen.getByText(/Not a real value/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: /Approve all 1 sure ones/ }));
  await waitFor(() => expect(mocks.review).toHaveBeenCalledWith(["r1"], true));
  expect(await screen.findByText(/Approved 1/)).toBeTruthy();
  expect(changed).toHaveBeenCalled();
});

it("asks the AI batch by batch until nothing is left", async () => {
  mocks.ask.mockResolvedValueOnce({ proposed: 30, skipped: 0, left: 10, done: false }).mockResolvedValueOnce({ proposed: 8, skipped: 2, left: 0, done: true });
  render(<CustomerStdAiPanel can={can} field={field} onChanged={() => undefined} />);
  fireEvent.click(await screen.findByRole("button", { name: /Ask AI to suggest/ }));
  expect(await screen.findByText(/The AI made 38 suggestions/)).toBeTruthy();
  expect(mocks.ask).toHaveBeenCalledTimes(2);
});

it("hides approval from people who may only suggest", async () => {
  render(<CustomerStdAiPanel can={{ ...can, approve: false }} field={field} onChanged={() => undefined} />);
  await screen.findByText(/"MUMBAII"/);
  expect(screen.queryByRole("button", { name: /Approve/ })).toBeNull();
});

it("describes a new area and a move to another field", () => {
  expect(stdAiMeaning({ field: "city", create: { label: "Sion", kind: "locality", parent: "place:mumbai" }, parent: mumbai }, "city")).toBe("New area: Sion, in Mumbai, Maharashtra, India");
  expect(stdAiMeaning({ field: "state", value: { code: "place:maharashtra", label: "Maharashtra", kind: "state", path: "Maharashtra, India" } }, "city")).toBe("Maharashtra, India (goes to State)");
});
