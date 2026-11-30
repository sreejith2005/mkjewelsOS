// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ overview: vi.fn(), queue: vi.fn(), decide: vi.fn(), rules: vi.fn(), values: vi.fn() }));
vi.mock("./api", () => ({
  loadCustomerStdOverview: mocks.overview, loadCustomerStdQueue: mocks.queue, decideCustomerStd: mocks.decide, loadCustomerStdRules: mocks.rules,
  loadCustomerRefValues: mocks.values, endCustomerStdRule: vi.fn(), reviewCustomerStdDraft: vi.fn(), saveCustomerRefValue: vi.fn(),
  setCustomerStdPolicy: vi.fn(), reprocessCustomerStd: vi.fn(),
  loadCustomerStdAiSuggestions: () => Promise.resolve({ applied: 0, unread: 0, total: 0, sure: 0, check: 0, shown: 0, sure_ids: [], by_field: {}, items: [] }),
  reviewCustomerStdAi: vi.fn(), askCustomerStdAi: vi.fn(),
}));

import { CustomerStandardsView } from "./CustomerStandardsView";

const can = { suggest: true, approve: true, high_impact: true, reference: true, policies: true, reprocess: true, rollback: true };
beforeEach(() => {
  mocks.overview.mockResolvedValue({
    fields: [{ key: "city", label: "City", policy: "place", domain: "place", multi: false, sensitive: false, output_field: "city", meaning: null,
      observations: 120, customers: 100, statuses: { standardized: 100, unmapped: 20 }, values: 300 }],
    jobs: [], can,
  });
  mocks.queue.mockResolvedValue({ field: "city", label: "City", domain: "place", policy: "place", total: 1, items: [{
    input_key: "bombay central", examples: ["BOMBAY CENTRAL", "Bombay Central"], observations: 14, customers: 12, status: "unmapped", sources: ["Centralized database"],
    rule: null, candidates: [], suggestions: [{ code: "place:mumbai-mumbai-central", label: "Mumbai Central", kind: "locality", parent: "Mumbai" }],
  }] });
  mocks.decide.mockResolvedValue({ rule_id: "r1", status: "approved", customers: 12 });
});
afterEach(() => { cleanup(); vi.resetAllMocks(); });

it("lists values to review and applies a suggestion to every customer with that value", async () => {
  render(<CustomerStandardsView onBack={vi.fn()} />);
  // Manual decisions sit under "Decide yourself"; AI comes first (owner 2026-11-30).
  expect(await screen.findByRole("button", { name: /Clean up all fields with AI/ })).toBeTruthy();
  fireEvent.click(await screen.findByRole("button", { name: /Decide yourself/ }));
  const item = await screen.findByRole("article", { name: "BOMBAY CENTRAL" });
  expect(within(item).getByText("12 customers · written in Centralized database")).toBeTruthy();
  fireEvent.click(within(item).getByRole("button", { name: "It's Mumbai Central (area of Mumbai)" }));
  expect(await screen.findByText('Done: "BOMBAY CENTRAL" means Mumbai Central (area of Mumbai). 12 customers update in a minute or two.')).toBeTruthy();
  expect(mocks.decide).toHaveBeenCalledWith("city", "bombay central", { map: "place:mumbai-mumbai-central" }, null);
});

it("marks a value as blank", async () => {
  render(<CustomerStandardsView onBack={vi.fn()} />);
  // Manual decisions sit under "Decide yourself"; AI comes first (owner 2026-11-30).
  expect(await screen.findByRole("button", { name: /Clean up all fields with AI/ })).toBeTruthy();
  fireEvent.click(await screen.findByRole("button", { name: /Decide yourself/ }));
  const item = await screen.findByRole("article", { name: "BOMBAY CENTRAL" });
  fireEvent.click(within(item).getByRole("button", { name: "Not a real place…" }));
  fireEvent.click(within(item).getByRole("button", { name: "Blank: nothing was given" }));
  expect(mocks.decide).toHaveBeenCalledWith("city", "bombay central", { status: "missing" }, null);
});
