// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ load: vi.fn(), review: vi.fn(), progress: vi.fn(), toggle: vi.fn(), edit: vi.fn() }));
vi.mock("./api", () => ({
  loadCustomerStdAiSuggestions: mocks.load, reviewCustomerStdAi: mocks.review, loadCustomerStdAiProgress: mocks.progress,
  setCustomerStdAi: mocks.toggle, editCustomerStdAi: mocks.edit,
}));

import { CleanAllWithAi, CustomerStdAiPanel, providerAdvice, stdAiMeaning } from "./CustomerStdAiPanel";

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

it("starts the server clean-up and shows honest progress", async () => {
  mocks.progress.mockResolvedValueOnce({ ...progress, enabled: false, paused_at: null }).mockResolvedValue(progress);
  mocks.toggle.mockResolvedValue({ enabled: true, queued: 120, rechecks: 8 });
  const changed = vi.fn();
  render(<CleanAllWithAi can={can} onChanged={changed} />);
  fireEvent.click(await screen.findByRole("button", { name: /Finish the rest with AI/ }));
  expect(await screen.findByText(/The AI gets only what rules could not do/)).toBeTruthy();
  expect(mocks.toggle).toHaveBeenCalledWith(true);
  expect(await screen.findByText(/30 spellings left/)).toBeTruthy();
  expect(screen.getByText(/Running\. It stops by itself when done/)).toBeTruthy();
  // 999 of 1,000 clean shows 99%, never 100%.
  expect(screen.getByText("99% clean")).toBeTruthy();
  expect(screen.getByText("57 decisions applied by the AI")).toBeTruthy();
  expect(screen.getByText(/AI used today: 4 batches · 12,000 tokens; this month: 30 batches · 90,000 tokens/)).toBeTruthy();
  expect(changed).toHaveBeenCalled();
});

it("says when the AI stopped by itself", async () => {
  mocks.progress.mockResolvedValue({ ...progress, enabled: false, finished_at: new Date().toISOString(), waiting: 0 });
  render(<CleanAllWithAi can={can} onChanged={() => undefined} />);
  expect(await screen.findByText(/Finished: nothing was left for the AI/)).toBeTruthy();
  expect(screen.getByRole("button", { name: /Finish the rest with AI/ })).toBeTruthy();
});

it("warns when the server worker is not running", async () => {
  const old = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  mocks.progress.mockResolvedValue({ ...progress, started_at: old, last_run_at: null });
  render(<CleanAllWithAi can={can} onChanged={() => undefined} />);
  expect(await screen.findByText(/may not be scheduled yet/)).toBeTruthy();
  expect(screen.getByRole("button", { name: /Pause/ })).toBeTruthy();
});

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

it("hides decisions from people who may not approve", async () => {
  render(<CustomerStdAiPanel can={{ ...can, approve: false }} field={field} onChanged={() => undefined} />);
  await screen.findByText(/"Tea"/);
  expect(screen.queryByRole("button", { name: /Approve/ })).toBeNull();
  const { container } = render(<CleanAllWithAi can={{ ...can, approve: false }} onChanged={() => undefined} />);
  expect(container.querySelector("button")).toBeNull();
});

it("describes new values under a parent, moves and details", () => {
  expect(stdAiMeaning({ field: "beverage", create: { label: "Cold Coffee", kind: null, parent: "beverage:coffee" }, parent: coffee }, "beverage")).toBe("New value: Cold Coffee, under Coffee");
  expect(stdAiMeaning({ field: "sugar", value: { code: "sugar:no-sugar", label: "No Sugar", kind: null, path: "No Sugar" } }, "beverage")).toBe("No Sugar (goes to Sugar)");
  expect(stdAiMeaning({ field: "std_details", text: "Quantity 3" }, "beverage")).toBe("Kept as a detail: Quantity 3");
});

it("explains provider problems in plain words, and offers Resume when one needs you", async () => {
  mocks.progress.mockResolvedValue({
    ...progress,
    providers: {
      anthropic: { kind: "credit", message: "Your credit balance is too low", until: null },
      openai: { kind: "rate", message: "Rate limit reached", until: "2026-11-30T12:30:00Z", wait_minutes: 4 },
    },
    problems: [
      { at: "2026-11-30T12:26:00Z", provider: "anthropic", kind: "credit", status: 400, message: "Your credit balance is too low to access the Anthropic API." },
      { at: "2026-11-30T12:20:00Z", provider: "database", kind: "busy", status: null, message: "saving the answers failed (55P03)" },
      { at: "2026-11-30T12:21:00Z", provider: "database", kind: "busy", status: null, message: "saving the answers failed (55P03)" },
    ],
  });
  mocks.toggle.mockResolvedValue({ enabled: true, preparing: true });
  render(<CleanAllWithAi can={can} onChanged={() => undefined} />);
  expect(await screen.findByText(/Claude has no credit left\. Add credit \(console\.anthropic\.com → Billing\), then press Resume/)).toBeTruthy();
  expect(screen.getByText(/OpenAI says too many requests\. Waiting until/)).toBeTruthy();
  expect(screen.getByText("Recent problems (handled by themselves)")).toBeTruthy();
  expect(screen.getByText(/The database: busy or timed out · 2 times · last/)).toBeTruthy();
  expect(screen.queryByText(/may not be scheduled yet/)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Resume" }));
  await waitFor(() => expect(mocks.toggle).toHaveBeenCalledWith(true));
});

it("describes every kind of provider problem", () => {
  expect(providerAdvice("anthropic", { kind: "key" }).text).toContain("ANTHROPIC_API_KEY");
  expect(providerAdvice("openai", { kind: "model" }).text).toContain("STD_AI_OPENAI_MODEL");
  expect(providerAdvice("anthropic", { kind: "busy", until: "2026-11-30T12:30:00Z" }).needsYou).toBe(false);
  expect(providerAdvice("setup", { kind: "key" }).text).toContain("No AI key is set");
});
