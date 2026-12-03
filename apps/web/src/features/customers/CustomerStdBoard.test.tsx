// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  board: vi.fn(), rules: vi.fn(), progress: vi.fn(), rulesAuto: vi.fn(), ai: vi.fn(), applyOne: vi.fn(), decide: vi.fn(), review: vi.fn(),
  reviewDraft: vi.fn(), edit: vi.fn(), end: vi.fn(), keys: vi.fn(), applyMany: vi.fn(),
}));
vi.mock("./api", () => ({
  loadCustomerStdBoard: mocks.board, loadCustomerStdRulesOverview: mocks.rules, loadCustomerStdAiProgress: mocks.progress,
  setCustomerStdRulesAuto: mocks.rulesAuto, setCustomerStdAi: mocks.ai, applyCustomerStdRuleFix: mocks.applyOne, decideCustomerStd: mocks.decide,
  reviewCustomerStdAi: mocks.review, reviewCustomerStdDraft: mocks.reviewDraft, editCustomerStdAi: mocks.edit, endCustomerStdRule: mocks.end,
  loadCustomerStdBoardKeys: mocks.keys, applyCustomerStdRuleFixes: mocks.applyMany,
}));

import { CustomerStdBoard } from "./CustomerStdBoard";

// Synthetic spellings only.
const can = { suggest: true, approve: true, high_impact: true, reference: true, policies: true, reprocess: true, rollback: true };
const row = (over: Record<string, unknown>) => ({
  field: "beverage", field_label: "Beverage", field_policy: "reference", field_domain: "beverage", input_key: "x", written: "X", customers: 1,
  status: "ai", by: null, rule_id: null, draft_id: null, means: null, options: null, note: null, ...over,
});
const board = {
  counts: { rule_ready: 70, ai: 12, check: 5, done: 400, waiting: 0 }, customers: {}, done_by: { rule: 30, ai: 200, person: 20, list: 150 },
  fields: [{ field: "beverage", label: "Beverage", todo: 87 }], total: 4, approvable: 75, rules_auto: false,
  items: [
    row({ input_key: "cofffee", written: "COFFFEE", customers: 40, status: "rule_ready", by: "rule", means: "Coffee" }),
    row({ input_key: "zzq lassi", written: "ZZQ Lassi", customers: 9, status: "check", by: "ai", draft_id: "d1", means: "Lassi (new)", note: "Suggested by the AI" }),
    row({ input_key: "zzq shake", written: "ZZQ Shake", customers: 5, status: "ai" }),
    row({ input_key: "tea", written: "TEA", customers: 3, status: "done", by: "person", rule_id: "r9", means: "Tea" }),
  ],
};
const progress = { enabled: false, finished_at: null, paused_at: null, waiting: 0, providers: {}, usage: { today_batches: 1, today_tokens: 900, month_batches: 4, month_tokens: 5000 },
  started_at: null, last_run_at: null, calls_today: 0, daily_calls: 600 };
beforeEach(() => {
  mocks.board.mockResolvedValue(board);
  mocks.rules.mockResolvedValue({ rules_auto: false, rules_auto_at: null, version: 2, waiting: 0, fields: [] });
  mocks.progress.mockResolvedValue(progress);
  for (const fn of [mocks.rulesAuto, mocks.ai, mocks.applyOne, mocks.decide, mocks.reviewDraft, mocks.edit, mocks.end]) fn.mockResolvedValue({});
  mocks.review.mockResolvedValue({ done: 1, skipped: 0, why_skipped: {} });
  mocks.applyMany.mockResolvedValue({ done: 1, skipped: 0 });
});
afterEach(() => { cleanup(); vi.resetAllMocks(); });

const picker = () => <span>picker</span>;

it("loads only the table and the AI progress (0490)", async () => {
  render(<CustomerStdBoard can={can} onChanged={() => undefined} picker={picker} />);
  await screen.findByText('"COFFFEE"');
  expect(mocks.rules).not.toHaveBeenCalled();
});

it("shows three steps over one table, with who fixed what", async () => {
  render(<CustomerStdBoard can={can} onChanged={() => undefined} picker={picker} />);
  expect(await screen.findByText(/70 rule fixes ready · 30 applied · rules have looked at everything/)).toBeTruthy();
  expect(screen.getByText(/12 left for the AI · Off\./)).toBeTruthy();
  expect(screen.getByText(/200 earlier AI decisions are in force/)).toBeTruthy();
  // Before and after, whoever fixed it.
  expect(screen.getByText("Before (as written)")).toBeTruthy();
  expect(screen.getByText("After (corrected to)")).toBeTruthy();
  expect(screen.getByText(/5 need you · 20 decided by you/)).toBeTruthy();
  expect(screen.getByText(/Used today: 1 batches · 900 tokens/)).toBeTruthy();
  expect(screen.getByText('"COFFFEE"')).toBeTruthy();
  expect(screen.getByText("Rule fix ready")).toBeTruthy();
  expect(screen.getByText("Left for the AI", { selector: "span" })).toBeTruthy();
  expect(mocks.board).toHaveBeenCalledWith("todo", null, "", 0);
});

it("rules first: the AI can be asked only once the rule fixes are applied", async () => {
  render(<CustomerStdBoard can={can} onChanged={() => undefined} picker={picker} />);
  expect((await screen.findByRole("button", { name: "Ask the AI for these 12" }) as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByText("First apply the 70 rule fixes (step 1).")).toBeTruthy();
  mocks.board.mockResolvedValue({ ...board, rules_auto: true, counts: { ...board.counts, rule_ready: 0 } });
  fireEvent.click(screen.getByRole("button", { name: "Apply all 70 rule fixes" }));
  await waitFor(() => expect(mocks.rulesAuto).toHaveBeenCalledWith(true));
  await waitFor(() => expect((screen.getByRole("button", { name: "Ask the AI for these 12" }) as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(screen.getByRole("button", { name: "Ask the AI for these 12" }));
  await waitFor(() => expect(mocks.ai).toHaveBeenCalledWith(true));
});

it("shows an old provider problem only as a note while the AI is off", async () => {
  mocks.progress.mockResolvedValue({ ...progress, providers: { anthropic: { kind: "credit", until: null } } });
  render(<CustomerStdBoard can={can} onChanged={() => undefined} picker={picker} />);
  expect(await screen.findByText(/Last run: Claude has no credit left.*checked again when you ask the AI/)).toBeTruthy();
});

it("approves many at once: chosen rows, or every row shown", async () => {
  mocks.keys.mockResolvedValue([{ field: "beverage", input_key: "cofffee", status: "rule_ready", draft_id: null, by: "rule" },
                                { field: "beverage", input_key: "zzq lassi", status: "check", draft_id: "d1", by: "ai" }]);
  render(<CustomerStdBoard can={can} onChanged={() => undefined} picker={picker} />);
  fireEvent.click(await screen.findByLabelText("Choose cofffee"));
  fireEvent.click(screen.getByLabelText("Choose zzq lassi"));
  fireEvent.click(screen.getByRole("button", { name: "Approve chosen" }));
  await waitFor(() => expect(mocks.applyMany).toHaveBeenCalledWith([expect.objectContaining({ input_key: "cofffee" })]));
  await waitFor(() => expect(mocks.review).toHaveBeenCalledWith(["d1"], true));
  fireEvent.click(await screen.findByRole("button", { name: "Approve all 75 shown" }));
  await waitFor(() => expect(mocks.keys).toHaveBeenCalledWith("todo", null, ""));
  await waitFor(() => expect(mocks.applyMany).toHaveBeenCalledTimes(2));
});

it("decides in the row: apply a rule fix, approve an AI suggestion, undo a decision", async () => {
  render(<CustomerStdBoard can={can} onChanged={() => undefined} picker={picker} />);
  fireEvent.click(await screen.findByRole("button", { name: "Apply: cofffee" }));
  await waitFor(() => expect(mocks.applyOne).toHaveBeenCalledWith("beverage", "cofffee"));
  fireEvent.click(screen.getByRole("button", { name: "Approve: zzq lassi" }));
  await waitFor(() => expect(mocks.review).toHaveBeenCalledWith(["d1"], true));
  fireEvent.click(screen.getByRole("button", { name: "Undo: tea" }));
  await waitFor(() => expect(mocks.end).toHaveBeenCalledWith("r9", "Undone from Clean up data"));
  fireEvent.click(screen.getByRole("button", { name: "Decide: zzq shake" }));
  expect(screen.getByText("picker")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Not a real value" }));
  await waitFor(() => expect(mocks.decide).toHaveBeenCalledWith("beverage", "zzq shake", { status: "invalid" }, null));
});

it("filters by step and field", async () => {
  render(<CustomerStdBoard can={can} onChanged={() => undefined} picker={picker} />);
  fireEvent.click(await screen.findByRole("button", { name: "Needs you (5)" }));
  await waitFor(() => expect(mocks.board).toHaveBeenLastCalledWith("check", null, "", 0));
  fireEvent.change(screen.getByLabelText("Field"), { target: { value: "beverage" } });
  await waitFor(() => expect(mocks.board).toHaveBeenLastCalledWith("check", "beverage", "", 0));
});

it("has no buttons to decide for someone who may only look", async () => {
  render(<CustomerStdBoard can={{ ...can, approve: false, suggest: false, rollback: false }} onChanged={() => undefined} picker={picker} />);
  expect(await screen.findByText('"COFFFEE"')).toBeTruthy();
  expect(screen.queryByRole("button", { name: /Apply/ })).toBeNull();
  expect(screen.queryByRole("button", { name: /Undo/ })).toBeNull();
});
