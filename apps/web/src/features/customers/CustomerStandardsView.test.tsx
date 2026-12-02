// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ overview: vi.fn(), queue: vi.fn(), decide: vi.fn(), rules: vi.fn(), values: vi.fn() }));
vi.mock("./api", () => ({
  loadCustomerStdOverview: mocks.overview, loadCustomerStdQueue: mocks.queue, decideCustomerStd: mocks.decide, loadCustomerStdRules: mocks.rules,
  loadCustomerRefValues: mocks.values, endCustomerStdRule: vi.fn(), reviewCustomerStdDraft: vi.fn(), saveCustomerRefValue: vi.fn(),
  setCustomerStdPolicy: vi.fn(), reprocessCustomerStd: vi.fn(),
  loadCustomerStdAiSuggestions: () => Promise.resolve({ applied: 0, unread: 0, total: 0, sure: 0, check: 0, shown: 0, sure_ids: [], by_field: {}, items: [] }),
  loadCustomerStdRulesOverview: () => Promise.resolve({ rules_auto: false, rules_auto_at: null, version: 1, waiting: 0, fields: [] }), setCustomerStdRulesAuto: vi.fn(),
  loadCustomerStdBoard: () => Promise.resolve({ counts: { ai: 3, check: 1 }, customers: {}, done_by: {}, fields: [], total: 0, items: [] }), applyCustomerStdRuleFix: vi.fn(),
  reviewCustomerStdAi: vi.fn(), askCustomerStdAi: vi.fn(), setCustomerStdAi: vi.fn(), editCustomerStdAi: vi.fn(), loadCustomerStdAiSuggestionIds: vi.fn(),
  loadCustomerStdAiProgress: () => Promise.resolve({ enabled: false, waiting: 0, answers: 0, answers_clean: 0, review: 0, failed: 0, rechecks: 0, auto_applied: 0,
    moved: 0, enriched: 0, customers: 0, customers_waiting: 0, calls_today: 0, daily_calls: 600, last_run_at: null, started_at: null, paused_at: null, last_error: null }),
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
  // One page first (owner 2026-12-02): steps over one table; manual lists under "Lists and settings".
  expect(await screen.findByRole("button", { name: /Ask the AI for these 3/ })).toBeTruthy();
  expect(screen.getByRole("tab", { name: "Clean up" }).getAttribute("aria-selected")).toBe("true");
  fireEvent.click(screen.getByRole("tab", { name: "Lists and settings" }));
  fireEvent.click(await screen.findByRole("button", { name: /Decide yourself/ }));
  const item = await screen.findByRole("article", { name: "BOMBAY CENTRAL" });
  expect(within(item).getByText("12 customers · written in Centralized database")).toBeTruthy();
  fireEvent.click(within(item).getByRole("button", { name: "It's Mumbai Central (area of Mumbai)" }));
  expect(await screen.findByText('Done: "BOMBAY CENTRAL" means Mumbai Central (area of Mumbai). 12 customers update in a minute or two.')).toBeTruthy();
  expect(mocks.decide).toHaveBeenCalledWith("city", "bombay central", { map: "place:mumbai-mumbai-central" }, null);
});

it("marks a value as blank", async () => {
  render(<CustomerStandardsView onBack={vi.fn()} />);
  // One page first (owner 2026-12-02): steps over one table; manual lists under "Lists and settings".
  expect(await screen.findByRole("button", { name: /Ask the AI for these 3/ })).toBeTruthy();
  expect(screen.getByRole("tab", { name: "Clean up" }).getAttribute("aria-selected")).toBe("true");
  fireEvent.click(screen.getByRole("tab", { name: "Lists and settings" }));
  fireEvent.click(await screen.findByRole("button", { name: /Decide yourself/ }));
  const item = await screen.findByRole("article", { name: "BOMBAY CENTRAL" });
  fireEvent.click(within(item).getByRole("button", { name: "Not a real place…" }));
  fireEvent.click(within(item).getByRole("button", { name: "Blank: nothing was given" }));
  expect(mocks.decide).toHaveBeenCalledWith("city", "bombay central", { status: "missing" }, null);
});
