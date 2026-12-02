// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ overview: vi.fn(), toggle: vi.fn() }));
vi.mock("./api", () => ({ loadCustomerStdRulesOverview: mocks.overview, setCustomerStdRulesAuto: mocks.toggle }));

import { CleanUpByRules, stdRulesTotals } from "./CustomerStdRulesPanel";

const can = { suggest: true, approve: true, high_impact: true, reference: true, policies: true, reprocess: true, rollback: true };
const preview = {
  rules_auto: false, rules_auto_at: null, version: 1, waiting: 4,
  fields: [
    { field: "beverage", label: "Beverage", resolved: 70, resolved_customers: 900, applied: 0, applied_customers: 0, review: 5, review_customers: 9, ai: 25, ai_customers: 40,
      examples: [{ spelling: "coffee no sugar", customers: 120, method: "several_values", means: "Coffee + No Sugar" }] },
    { field: "community", label: "Community", resolved: 0, resolved_customers: 0, applied: 0, applied_customers: 0, review: 10, review_customers: 30, ai: 0, ai_customers: 0, examples: [] },
  ],
};

beforeEach(() => { mocks.overview.mockResolvedValue(preview); });
afterEach(() => { cleanup(); vi.resetAllMocks(); });

it("counts what rules settle without the AI", () => {
  const totals = stdRulesTotals(preview);
  expect(totals.found).toBe(70);
  expect(totals.review).toBe(15);
  expect(totals.ai).toBe(25);
  // 70 of 110 spellings looked at.
  expect(totals.percent).toBe(63);
});

it("shows a preview first and applies only when a person switches it on", async () => {
  mocks.toggle.mockResolvedValue({ rules_auto: true });
  const changed = vi.fn();
  render(<CleanUpByRules can={can} onChanged={changed} />);
  expect(await screen.findByText(/Preview: rules would fix 70 spellings \(900 customers\)/)).toBeTruthy();
  expect(screen.getByText("63% without AI")).toBeTruthy();
  expect(screen.getByText(/"coffee no sugar" → Coffee \+ No Sugar \(several values\)/)).toBeTruthy();
  mocks.overview.mockResolvedValue({ ...preview, rules_auto: true, fields: [{ ...preview.fields[0], resolved: 0, resolved_customers: 0, applied: 70, applied_customers: 900 }, preview.fields[1]] });
  fireEvent.click(screen.getByRole("button", { name: "Apply rule matches" }));
  expect(await screen.findByText(/70 spellings fixed by rules \(900 customers\)/)).toBeTruthy();
  expect(mocks.toggle).toHaveBeenCalledWith(true);
  expect(changed).toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "Stop applying rule matches" })).toBeTruthy();
});

it("has no switch for someone who may not approve", async () => {
  render(<CleanUpByRules can={{ ...can, approve: false }} onChanged={() => undefined} />);
  expect(await screen.findByText(/Preview: rules would fix/)).toBeTruthy();
  expect(screen.queryByRole("button")).toBeNull();
});
