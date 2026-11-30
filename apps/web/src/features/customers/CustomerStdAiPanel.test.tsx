// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ load: vi.fn(), review: vi.fn(), ask: vi.fn() }));
vi.mock("./api", () => ({ loadCustomerStdAiSuggestions: mocks.load, reviewCustomerStdAi: mocks.review, askCustomerStdAi: mocks.ask }));

import { CleanAllWithAi, CustomerStdAiPanel, stdAiMeaning } from "./CustomerStdAiPanel";

const field = { key: "city", label: "City", policy: "place", domain: "place", observations: 10, customers: 10, statuses: {}, values: 1, meaning: null } as never;
const can = { suggest: true, approve: true, high_impact: true, reference: true, policies: true, reprocess: true, rollback: true };
const mumbai = { code: "place:mumbai", label: "Mumbai", kind: "city", path: "Mumbai, Maharashtra, India" };
const waiting = {
  applied: 40, unread: 5, total: 2, sure: 1, check: 1, shown: 2, sure_ids: ["r1"], by_field: { city: 2 },
  items: [
    { id: "r1", field: "city", input_key: "mumbaii", customers: 12, examples: ["MUMBAII"], sheets: [], confidence: 0.97, reason: "Extra i", outputs: [{ field: "city", value: mumbai }] },
    { id: "r2", field: "city", input_key: "test", customers: 1, examples: ["Test"], sheets: [], confidence: 0.6, reason: null, outputs: [{ field: "city", status: "invalid" }] },
  ],
};

beforeEach(() => { mocks.load.mockResolvedValue(waiting); });
afterEach(() => { cleanup(); vi.resetAllMocks(); });

it("shows the AI button at once, even before the suggestions load", () => {
  mocks.load.mockReturnValue(new Promise(() => undefined));
  render(<CustomerStdAiPanel can={can} field={field} onChanged={() => undefined} />);
  expect(screen.getByRole("button", { name: /Clean up City with AI/ })).toBeTruthy();
});

it("shows what the AI applied and lets a person decide what it was not sure of", async () => {
  const changed = vi.fn();
  mocks.review.mockResolvedValue({ done: 1, skipped: 0, why_skipped: {} });
  render(<CustomerStdAiPanel can={can} field={field} onChanged={changed} />);
  expect(await screen.findByText(/The AI applied 40 spellings/)).toBeTruthy();
  expect(screen.getByText(/Mumbai, Maharashtra, India/)).toBeTruthy();
  expect(screen.getByText(/Not a real value/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Reject: test" }));
  await waitFor(() => expect(mocks.review).toHaveBeenCalledWith(["r2"], false));
  expect(changed).toHaveBeenCalled();
});

it("runs the AI batch by batch until nothing is left and reports what it applied", async () => {
  mocks.ask.mockResolvedValueOnce({ proposed: 30, applied: 25, skipped: 0, left: 10, done: false }).mockResolvedValueOnce({ proposed: 8, applied: 8, skipped: 2, left: 0, done: true });
  render(<CustomerStdAiPanel can={can} field={field} onChanged={() => undefined} />);
  fireEvent.click(screen.getByRole("button", { name: /Clean up City with AI/ }));
  expect(await screen.findByText(/The AI applied 33 and left 5 for you/)).toBeTruthy();
  expect(mocks.ask).toHaveBeenCalledTimes(2);
});

it("cleans every field with one button", async () => {
  mocks.ask.mockResolvedValue({ proposed: 2, applied: 2, skipped: 0, left: 0, done: true });
  const state = { ...(field as object), key: "state", label: "State" } as never;
  render(<CleanAllWithAi can={can} fields={[field, state]} onChanged={() => undefined} />);
  fireEvent.click(screen.getByRole("button", { name: /Clean up all fields with AI/ }));
  expect(await screen.findByText(/The AI applied 4 spellings/)).toBeTruthy();
  expect(mocks.ask.mock.calls.map((call) => call[0])).toEqual(["city", "state"]);
});

it("hides the AI from people who may neither suggest nor approve", () => {
  const none = { ...can, suggest: false, approve: false };
  const { container } = render(<CleanAllWithAi can={none} fields={[field]} onChanged={() => undefined} />);
  expect(container.textContent).toBe("");
});

it("describes a new area and a move to another field", () => {
  expect(stdAiMeaning({ field: "city", create: { label: "Sion", kind: "locality", parent: "place:mumbai" }, parent: mumbai }, "city")).toBe("New area: Sion, in Mumbai, Maharashtra, India");
  expect(stdAiMeaning({ field: "state", value: { code: "place:maharashtra", label: "Maharashtra", kind: "state", path: "Maharashtra, India" } }, "city")).toBe("Maharashtra, India (goes to State)");
});
