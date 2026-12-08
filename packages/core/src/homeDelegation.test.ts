import { describe, expect, it } from "vitest";
import {
  HOME_PIN_LIMIT,
  homeDelegationRangeContext,
  homeDelegationStats,
  matchesPersonSearch,
  movePinnedPerson,
  pinPerson,
  unpinPerson,
} from "./homeDelegation";

describe("homeDelegationRangeContext", () => {
  // 2026-12-09 is a Wednesday; 20:00 UTC on the 8th is already the 9th in Kolkata.
  const now = new Date("2026-12-08T20:00:00Z");

  it("uses the company calendar day", () => {
    expect(homeDelegationRangeContext("today", now)).toEqual({ from: "2026-12-09", to: "2026-12-09" });
  });

  it("starts a week on Monday", () => {
    expect(homeDelegationRangeContext("week", now)).toEqual({ from: "2026-12-07", to: "2026-12-09" });
    expect(homeDelegationRangeContext("week", new Date("2026-12-13T06:00:00Z"))).toEqual({ from: "2026-12-07", to: "2026-12-13" });
    expect(homeDelegationRangeContext("week", new Date("2026-12-07T06:00:00Z"))).toEqual({ from: "2026-12-07", to: "2026-12-07" });
  });

  it("starts a month on the first", () => {
    expect(homeDelegationRangeContext("month", now)).toEqual({ from: "2026-12-01", to: "2026-12-09" });
  });
});

describe("pinned list edits", () => {
  it("adds once and respects the limit", () => {
    expect(pinPerson(["a"], "b")).toEqual(["a", "b"]);
    expect(pinPerson(["a", "b"], "a")).toEqual(["a", "b"]);
    const full = Array.from({ length: HOME_PIN_LIMIT }, (_, index) => `p${index}`);
    expect(pinPerson(full, "extra")).toBe(full);
  });

  it("removes", () => {
    expect(unpinPerson(["a", "b", "c"], "b")).toEqual(["a", "c"]);
  });

  it("moves one place and ignores moves off either end", () => {
    expect(movePinnedPerson(["a", "b", "c"], "b", -1)).toEqual(["b", "a", "c"]);
    expect(movePinnedPerson(["a", "b", "c"], "b", 1)).toEqual(["a", "c", "b"]);
    const list = ["a", "b"];
    expect(movePinnedPerson(list, "a", -1)).toBe(list);
    expect(movePinnedPerson(list, "b", 1)).toBe(list);
    expect(movePinnedPerson(list, "missing", 1)).toBe(list);
  });
});

describe("homeDelegationStats", () => {
  it("reuses the Task Control score formula", () => {
    const stats = homeDelegationStats({ assigned: 8, completed: 5, remaining: 3, overdue: 1, on_time_completed: 4 });
    expect(stats).toEqual({ assigned: 8, pending: 3, completed: 5, overdue: 1, completionPercent: 63, pendingScore: -37.5, delayedScore: -20 });
  });

  it("gives no score, not a failing one, when nothing was assigned", () => {
    expect(homeDelegationStats(undefined)).toEqual({ assigned: 0, pending: 0, completed: 0, overdue: 0, completionPercent: null, pendingScore: null, delayedScore: null });
  });

  it("leaves the delayed score empty when on-time counts are missing", () => {
    expect(homeDelegationStats({ assigned: 2, completed: 1, remaining: 1, overdue: 0 }).delayedScore).toBeNull();
  });

  it("treats a non-numeric overdue count as zero", () => {
    expect(homeDelegationStats({ assigned: 1, completed: 0, remaining: 1, overdue: Number.NaN, on_time_completed: 0 }).overdue).toBe(0);
  });
});

describe("matchesPersonSearch", () => {
  it("matches every term across fields, ignoring case", () => {
    expect(matchesPersonSearch("neha sales", ["Neha Shah", "Sales", null])).toBe(true);
    expect(matchesPersonSearch("neha accounts", ["Neha Shah", "Sales"])).toBe(false);
    expect(matchesPersonSearch("  ", ["Anyone"])).toBe(true);
  });
});
