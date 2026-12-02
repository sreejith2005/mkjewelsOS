// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ load: vi.fn(), review: vi.fn(), progress: vi.fn(), toggle: vi.fn(), edit: vi.fn() }));
vi.mock("./api", () => ({
  loadCustomerStdAiSuggestions: mocks.load, reviewCustomerStdAi: mocks.review, loadCustomerStdAiProgress: mocks.progress,
  setCustomerStdAi: mocks.toggle, editCustomerStdAi: mocks.edit,
}));

import { CustomerStdAiPanel, providerAdvice, stdAiMeaning, workerNotice } from "./CustomerStdAiPanel";

const field = { key: "beverage", label: "Beverage", policy: "reference", domain: "beverage", observations: 10, customers: 10, statuses: {}, values: 1, meaning: null } as never;
const can = { suggest: true, approve: true, high_impact: true, reference: true, policies: true, reprocess: true, rollback: true };
const coffee = { code: "beverage:coffee", label: "Coffee", kind: null, path: "Coffee" };
const progress = {
  enabled: true, started_at: new Date().toISOString(), paused_at: null, started_by: "Owner", last_run_at: new Date().toISOString(), last_error: null,
  calls_today: 4, daily_calls: 600, spellings: 100, spellings_clean: 60, answers: 1000, answers_clean: 999,
  waiting: 30, asking: 0, review: 2, failed: 1, rechecks: 3, auto_applied: 57, moved: 12, enriched: 400, customers: 5000, customers_waiting: 0,
  usage: { today_batches: 4, today_tokens: 12000, month_batches: 30, month_tokens: 90000 },
};
const waiting = {
  applied: 57, unread: 30, total: 2, sure: 0, check: 2, shown: 2, sure_ids: [], by_field: { beverage: 2 },
  items: [
    { id: "r1", field: "beverage", input_key: "tea", customers: 12, examples: ["Tea"], sheets: [], confidence: 0.95, reason: "Tea", why_review: "The two AIs disagree",
      outputs: [{ field: "beverage", create: { label: "Chai", kind: null, parent: null } }] },
    { id: "r2", field: "beverage", input_key: "3 cold coffee", customers: 1, examples: ["3 Cold Coffee"], sheets: [], confidence: 0.7, reason: null, why_review: "The AI was not sure",
      outputs: [{ field: "beverage", value: coffee }, { field: "std_details", text: "Quantity 3" }], replaces: [{ field: "beverage", value: coffee }] },
  ],
};

beforeEach(() => { mocks.load.mockResolvedValue(waiting); mocks.progress.mockResolvedValue(progress); });
afterEach(() => { cleanup(); vi.resetAllMocks(); });

it("shows only the doubts, with Approve, Reject and Edit", async () => {
  mocks.review.mockResolvedValue({ done: 1, skipped: 0, why_skipped: {} });
  mocks.edit.mockResolvedValue({ rule_id: "x", status: "approved" });
  render(<CustomerStdAiPanel can={can} editor={(onPick) => <button onClick={() => onPick({ code: "beverage:tea", label: "Tea" } as never)} type="button">pick Tea</button>}
    field={field} onChanged={() => undefined} />);
  expect(await screen.findByText(/57 decisions applied by the AI/)).toBeTruthy();
  expect(screen.getByText(/Not applied: The two AIs disagree/)).toBeTruthy();
  expect(screen.getByText(/Coffee \+ Kept as a detail: Quantity 3/)).toBeTruthy();
  expect(screen.getByText(/Today it means: Coffee/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Reject: 3 cold coffee" }));
  await waitFor(() => expect(mocks.review).toHaveBeenCalledWith(["r2"], false));
  fireEvent.click(screen.getByRole("button", { name: "Edit: tea" }));
  fireEvent.click(screen.getByRole("button", { name: "pick Tea" }));
  await waitFor(() => expect(mocks.edit).toHaveBeenCalledWith("r1", { map: "beverage:tea" }));
});

it("describes new values under a parent, moves and details", () => {
  expect(stdAiMeaning({ field: "beverage", create: { label: "Cold Coffee", kind: null, parent: "beverage:coffee" }, parent: coffee }, "beverage")).toBe("New value: Cold Coffee, under Coffee");
  expect(stdAiMeaning({ field: "sugar", value: { code: "sugar:no-sugar", label: "No Sugar", kind: null, path: "No Sugar" } }, "beverage")).toBe("No Sugar (goes to Sugar)");
  expect(stdAiMeaning({ field: "std_details", text: "Quantity 3" }, "beverage")).toBe("Kept as a detail: Quantity 3");
});

it("describes every kind of provider problem", () => {
  expect(providerAdvice("anthropic", { kind: "key" }).text).toContain("ANTHROPIC_API_KEY");
  expect(providerAdvice("openai", { kind: "model" }).text).toContain("STD_AI_OPENAI_MODEL");
  expect(providerAdvice("anthropic", { kind: "busy", until: "2026-11-30T12:30:00Z" }).needsYou).toBe(false);
  expect(providerAdvice("setup", { kind: "key" }).text).toContain("No AI key is set");
});

it("warns when the server worker has not picked up work", () => {
  const old = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  expect(workerNotice({ ...progress, started_at: old, last_run_at: null })).toMatch(/may not be scheduled yet/);
  expect(workerNotice({ ...progress, enabled: false })).toBeNull();
});
