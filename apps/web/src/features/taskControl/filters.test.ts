import { describe, expect, it } from "vitest";
import {
  applyBranch, applyPreset, defaultFilters, delayedScore, evidenceFilter, initialFiltersFromSearch, needsAttention, pendingScore,
  presetRange, progressContext, rangeIsValid, totals,
} from "./filters";

it("sends an explicit all-time task range without widening the retained dates", () => {
  const base = defaultFilters("2026-12-04");
  const filters = applyPreset(base, "all_time");
  expect(filters.from).toBe(base.from);
  expect(filters.to).toBe(base.to);
  expect(evidenceFilter(filters, "all", 2, 25, "fms")).toEqual({
    range: "all_time", view: "all", page: 2, page_size: 25, kind: "fms",
  });
});

const base = { ...defaultFilters("2026-03-18"), from: "2026-03-01", to: "2026-03-18" };
const person = (employee_name: string, assigned: number, completed: number, remaining: number, overdue: number) =>
  ({ employee_name, assigned, completed, remaining, overdue, on_time_completed: 0 });

describe("task control filters", () => {
  it("derives every preset range from the tenant-local day", () => {
    expect(presetRange("today", "2026-03-18")).toEqual({ from: "2026-03-18", to: "2026-03-18" });
    expect(presetRange("last_7_days", "2026-03-18")).toEqual({ from: "2026-03-12", to: "2026-03-18" });
    expect(presetRange("last_30_days", "2026-03-18")).toEqual({ from: "2026-02-17", to: "2026-03-18" });
    expect(presetRange("this_month", "2026-03-18")).toEqual({ from: "2026-03-01", to: "2026-03-18" });
  });

  it("rewrites dates for a preset but leaves custom dates alone", () => {
    expect(applyPreset(base, "today", "2026-03-18")).toMatchObject({ preset: "today", from: "2026-03-18", to: "2026-03-18" });
    expect(applyPreset(base, "custom", "2026-03-18")).toMatchObject({ preset: "custom", from: "2026-03-01", to: "2026-03-18" });
  });

  it("clears the department when the branch changes", () => {
    expect(applyBranch({ ...base, department_id: "d1" }, "b2")).toMatchObject({ branch_id: "b2", department_id: "" });
  });

  it("projects the same scope into both server contracts", () => {
    const filters = { ...base, branch_id: "b1", user_profile_id: "u1", search: "  audit  " };
    expect(progressContext(filters)).toEqual({ from: "2026-03-01", to: "2026-03-18", branch_id: "b1", user_profile_id: "u1", search: "audit" });
    expect(evidenceFilter(filters, "awaiting_evidence", 2, 25)).toEqual({
      from: "2026-03-01", to: "2026-03-18", branch_id: "b1", user_profile_id: "u1",
      view: "awaiting_evidence", page: 2, page_size: 25, search: "audit",
    });
  });

  it("omits empty scope keys and an empty search rather than sending blanks", () => {
    expect(progressContext(base)).toEqual({ from: "2026-03-01", to: "2026-03-18" });
    expect(evidenceFilter({ ...base, search: "   " }, "all", 1, 10)).not.toHaveProperty("search");
  });

  it("rejects inverted and over-long ranges before the server does", () => {
    expect(rangeIsValid(base)).toBe(true);
    expect(rangeIsValid({ ...base, from: "2026-03-19" })).toBe(false);
    expect(rangeIsValid({ ...base, from: "2024-01-01" })).toBe(false);
  });

  it("summarises progress as negative scores without dividing by zero", () => {
    expect(pendingScore({ assigned: 0, completed: 0, remaining: 0, overdue: 0, on_time_completed: 0 })).toBeNull();
    expect(delayedScore({ assigned: 0, completed: 0, remaining: 0, overdue: 0, on_time_completed: 0 })).toBeNull();
    expect(pendingScore({ assigned: 8, completed: 6, remaining: 2, overdue: 1, on_time_completed: 2 })).toBe(-25);
    expect(delayedScore({ assigned: 8, completed: 6, remaining: 2, overdue: 1, on_time_completed: 2 })).toBe(-66.7);
    expect(delayedScore({ assigned: 33, completed: 0, remaining: 33, overdue: 0, on_time_completed: 0 })).toBe(-100);
    expect(totals([person("A", 3, 1, 2, 1), person("B", 5, 5, 0, 0)])).toEqual({ assigned: 8, completed: 6, remaining: 2, overdue: 1, on_time_completed: 0 });
  });

  it("reports no delayed score when the server sent no on-time counts", () => {
    const legacy = { assigned: 8, completed: 6, remaining: 2, overdue: 1 };
    expect(delayedScore(legacy)).toBeNull();
    expect(delayedScore(totals([legacy]))).toBeNull();
    expect(pendingScore(legacy)).toBe(-25);
  });

  it("ranks the people who are behind, loudest signal first", () => {
    const ranked = needsAttention([
      person("Fully done", 4, 4, 0, 0),
      person("Idle", 0, 0, 0, 0),
      person("Backlog", 9, 3, 6, 0),
      person("Overdue few", 3, 1, 2, 1),
      person("Overdue many", 5, 1, 4, 3),
    ]);
    expect(ranked.map((row) => row.employee_name)).toEqual(["Overdue many", "Overdue few", "Backlog"]);
  });
});

describe("Task Control deep link", () => {
  it("opens one person's work for today from Home", () => {
    const id = "4d130000-0000-0000-0000-000000000006";
    expect(initialFiltersFromSearch(`?tab=tasks&user=${id}`, "2026-03-18")).toEqual({ ...defaultFilters("2026-03-18"), preset: "today", from: "2026-03-18", to: "2026-03-18", user_profile_id: id });
  });
  it("ignores a missing or malformed person", () => {
    expect(initialFiltersFromSearch("?tab=tasks", "2026-03-18")).toEqual(defaultFilters("2026-03-18"));
    expect(initialFiltersFromSearch("?user=not-a-profile", "2026-03-18")).toEqual(defaultFilters("2026-03-18"));
  });
});
