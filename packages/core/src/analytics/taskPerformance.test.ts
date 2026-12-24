import { describe, expect, it } from "vitest";
import { formatTaskPerformanceScore } from "../taskControlView.ts";
import {
  personReportFilter,
  completionSegments,
  decodePerformanceSearch,
  encodePerformanceSearch,
  parsePerformanceFilter,
  parsePerformancePayload,
  performanceAttentionOrder,
  performanceContext,
  performancePeriodRange,
  performancePeriodText,
  previousPerformanceFilter,
  emKindRows,
  performanceReconciles,
  performanceScores,
  timingSegments,
  weekStart,
  type PerformanceCounts,
} from "./taskPerformance.ts";

const counts = (over: Partial<PerformanceCounts>): PerformanceCounts => ({
  assigned: 0, on_time: 0, late: 0, completed_untimed: 0, pending: 0, in_progress: 0, overdue: 0, ...over,
});

describe("performance scores use Task Control's formulas", () => {
  it("100 assigned, 75 completed -> Work Not Done -25.0%", () => {
    const row = counts({ assigned: 100, on_time: 75, pending: 25 });
    expect(performanceScores(row).pendingScore).toBe(-25);
    expect(formatTaskPerformanceScore(performanceScores(row).pendingScore)).toBe("−25.0%");
  });

  it("50 completed, 40 on time -> Work Not Done On Time -20.0%", () => {
    const row = counts({ assigned: 50, on_time: 40, late: 10 });
    expect(performanceScores(row).delayedScore).toBe(-20);
  });

  it("zero assigned is No data for both scores", () => {
    const scores = performanceScores(counts({}));
    expect(scores.pendingScore).toBeNull();
    expect(scores.delayedScore).toBeNull();
    expect(formatTaskPerformanceScore(scores.pendingScore)).toBe("No data");
  });

  it("assigned but nothing completed keeps Task Control's -100 delayed score", () => {
    const scores = performanceScores(counts({ assigned: 33, overdue: 33 }));
    expect(scores.pendingScore).toBe(-100);
    expect(scores.delayedScore).toBe(-100);
  });

  it("a completion with no recorded time is completed but never on time", () => {
    const scores = performanceScores(counts({ assigned: 4, on_time: 1, completed_untimed: 1, overdue: 2 }));
    expect(scores.completed).toBe(2);
    expect(scores.pendingScore).toBe(-50);
    expect(scores.delayedScore).toBe(-50);
  });

  it("does not use the screenshot's pending / total x -100 formula", () => {
    // 10 assigned, 4 completed, 2 pending, 4 overdue: pending/total*-100 would read -20%.
    expect(performanceScores(counts({ assigned: 10, on_time: 4, pending: 2, overdue: 4 })).pendingScore).toBe(-60);
  });
});

describe("reconciliation", () => {
  it("every assignment is in exactly one bucket", () => {
    expect(performanceReconciles(counts({ assigned: 7, on_time: 1, late: 1, completed_untimed: 1, pending: 1, in_progress: 1, overdue: 2 }))).toBe(true);
    expect(performanceReconciles(counts({ assigned: 8, on_time: 1 }))).toBe(false);
  });

  it("donut segments add up to the centre total", () => {
    const row = counts({ assigned: 9, on_time: 2, late: 1, completed_untimed: 1, pending: 2, in_progress: 1, overdue: 2 });
    expect(completionSegments(row).reduce((sum, s) => sum + s.value, 0)).toBe(row.assigned);
    expect(timingSegments(row).reduce((sum, s) => sum + s.value, 0)).toBe(4);
    expect(timingSegments(counts({ assigned: 1, on_time: 1 })).map((s) => s.key)).toEqual(["on_time", "late"]);
  });

  it("orders people by overdue, then backlog, then the worse score", () => {
    const ordered = performanceAttentionOrder([
      { employee_name: "Clear", ...counts({ assigned: 2, on_time: 2 }) },
      { employee_name: "Overdue", ...counts({ assigned: 2, overdue: 1, on_time: 1 }) },
      { employee_name: "Backlog", ...counts({ assigned: 3, pending: 3 }) },
    ]);
    expect(ordered.map((r) => r.employee_name)).toEqual(["Overdue", "Backlog", "Clear"]);
  });
});

describe("periods in India time", () => {
  it("this week starts on Monday and ends today", () => {
    expect(performancePeriodRange("this_week", undefined, "2026-11-05")).toEqual({ from: "2026-11-02", to: "2026-11-05" });
    expect(weekStart("2026-11-01")).toBe("2026-10-26");
  });

  it("a chosen week, month or year covers all of it", () => {
    expect(performancePeriodRange("week", "2026-11-05", "2026-11-05")).toEqual({ from: "2026-11-02", to: "2026-11-08" });
    expect(performancePeriodRange("month", "2024-02", "2026-11-05")).toEqual({ from: "2024-02-01", to: "2024-02-29" });
    expect(performancePeriodRange("year", "2025", "2026-11-05")).toEqual({ from: "2025-01-01", to: "2025-12-31" });
  });

  it("rejects periods longer than 366 days", () => {
    expect(() => parsePerformanceFilter({ period: "custom", from: "2025-01-01", to: "2026-06-01" }, "2026-11-05")).toThrow("366");
  });
});

describe("filters and links", () => {
  it("personal scope never sends another person, branch or department", () => {
    const filter = parsePerformanceFilter({ scope: "me", period: "today", from: "2026-11-05", to: "2026-11-05", user_profile_id: "43820000-0000-0000-0000-000000000004", branch_id: "23820000-0000-0000-0000-000000000001" });
    expect(performanceContext(filter)).toEqual({ scope: "me", from: "2026-11-05", to: "2026-11-05" });
  });

  it("round-trips a team link and keeps only valid identifiers", () => {
    const filter = parsePerformanceFilter({ scope: "team", period: "month", from: "2026-10-01", to: "2026-10-31", flow_id: "63820000-0000-0000-0000-0000000000ff", kind: "fms" });
    expect(decodePerformanceSearch(encodePerformanceSearch(filter), true, "2026-11-05")).toEqual(filter);
    expect(() => parsePerformanceFilter({ scope: "team", branch_id: "not-a-uuid" })).toThrow();
  });

  it("a team link opened without the permission falls back to personal", () => {
    expect(decodePerformanceSearch("scope=team&period=today", false, "2026-11-05").scope).toBe("me");
    expect(decodePerformanceSearch("", true, "2026-11-05").scope).toBe("team");
  });
});

describe("response validation", () => {
  it("rejects a response with missing counts instead of drawing zeros", () => {
    expect(() => parsePerformancePayload({ version: 1, generatedAt: "x", timezone: "Asia/Kolkata", from: "a", to: "b", granularity: "day", summary: { assigned: 1 } })).toThrow();
  });
});

describe("EM report rates", () => {
  // The reference EM sheet: 3,916 completed = 691 on time + 2,785 late + 440 without timing.
  const reference = { assigned: 5000, on_time: 691, late: 2785, completed_untimed: 440, pending: 600, in_progress: 200, overdue: 284 };

  it("splits completed work into on time, delayed and unknown timing over one denominator", async () => {
    const { emRates } = await import("./taskPerformance");
    const rates = emRates(reference);
    expect(rates.onTimePct).toBeCloseTo(17.645, 2);
    expect(rates.delayedRatePct).toBeCloseTo(71.118, 2);
    expect(rates.unknownTimingPct).toBeCloseTo(11.236, 2);
    expect((rates.onTimePct ?? 0) + (rates.delayedRatePct ?? 0) + (rates.unknownTimingPct ?? 0)).toBeCloseTo(100, 10);
    expect(rates.delayedRateDisplay).toBeCloseTo(-71.118, 2);
  });

  it("uses total work for completion and Task Not Done %", async () => {
    const { emRates } = await import("./taskPerformance");
    const rates = emRates(reference);
    expect(rates.completionPct).toBeCloseTo(78.32, 10);
    expect(rates.pendingPct).toBeCloseTo(21.68, 10);
    expect(rates.taskNotDonePct).toBeCloseTo(-21.68, 10);
  });

  it("keeps the Task Control score contract separate when timing is unknown", async () => {
    const { emRates, performanceScores } = await import("./taskPerformance");
    const row = { assigned: 10, on_time: 5, late: 2, completed_untimed: 3, pending: 0, in_progress: 0, overdue: 0 };
    expect(performanceScores(row).delayedScore).toBe(-50); // on time ÷ completed × 100 − 100
    expect(emRates(row).delayedRateDisplay).toBe(-20); // −(late ÷ completed × 100)
  });

  it("reports no data instead of 0 % or NaN for empty denominators", async () => {
    const { emRates, formatEmRate } = await import("./taskPerformance");
    const rates = emRates({ assigned: 0, on_time: 0, late: 0, completed_untimed: 0, pending: 0, in_progress: 0, overdue: 0 });
    expect(Object.values(rates).every((v) => v === null)).toBe(true);
    expect(formatEmRate(rates.onTimePct)).toBe("No data");
    const onlyOpen = emRates({ assigned: 3, on_time: 0, late: 0, completed_untimed: 0, pending: 3, in_progress: 0, overdue: 0 });
    expect(onlyOpen.taskNotDonePct).toBe(-100);
    expect(onlyOpen.onTimePct).toBeNull();
    expect(emRates({ assigned: 2, on_time: 2, late: 0, completed_untimed: 0, pending: 0, in_progress: 0, overdue: 0 }).taskNotDonePct).toBe(0);
  });

  it("computes company rates from summed counts, not averaged percentages", async () => {
    const { emRates, sumPerformance } = await import("./taskPerformance");
    const a = { assigned: 1, on_time: 1, late: 0, completed_untimed: 0, pending: 0, in_progress: 0, overdue: 0 };
    const b = { assigned: 9, on_time: 0, late: 9, completed_untimed: 0, pending: 0, in_progress: 0, overdue: 0 };
    expect(emRates(sumPerformance([a, b])).onTimePct).toBe(10); // not (100 + 0) / 2
  });
});

describe("personReportFilter", () => {
  it("asks for all time for Overall, not for a window of days", () => {
    const filter = personReportFilter("p1", false, "overall", "2026-12-09");
    expect(filter).toMatchObject({ scope: "team", range: "all_time", user_profile_id: "p1", kind: "all" });
    expect(performanceContext(filter)).toEqual({ scope: "team", range: "all_time", user_profile_id: "p1" });
    expect(performancePeriodText(filter)).toBe("All time");
  });
  it("starts from the filter of the screen that opened it", () => {
    const cohort = { label: "Last 30 days", from: "2026-11-25", to: "2026-12-24", branch_id: "b1", department_id: "d1", search: " ring " };
    expect(performanceContext(personReportFilter("p1", false, cohort))).toEqual({ scope: "team", from: "2026-11-25", to: "2026-12-24", branch_id: "b1", department_id: "d1", user_profile_id: "p1", search: "ring" });
    // One's own report takes no branch, department or person: the server would refuse them.
    expect(performanceContext(personReportFilter("p1", true, cohort))).toEqual({ scope: "me", from: "2026-11-25", to: "2026-12-24", search: "ring" });
    expect(performancePeriodText(personReportFilter("p1", false, cohort))).toBe("25 Nov 2026 to 24 Dec 2026");
  });
  it("uses the whole week and month, and the caller's own scope for themselves", () => {
    expect(personReportFilter("p1", false, "week", "2026-12-09")).toMatchObject({ from: "2026-12-07", to: "2026-12-13" });
    expect(personReportFilter("p1", false, "month", "2026-12-09")).toMatchObject({ from: "2026-12-01", to: "2026-12-31" });
    const own = personReportFilter("me", true, "today", "2026-12-09");
    expect(own).toMatchObject({ scope: "me", range: "today" });
    expect(performanceContext(own)).toEqual({ scope: "me", range: "today" });
    expect(own.user_profile_id).toBeUndefined();
  });
});

describe("EM report (0607)", () => {
  it("covers whole quarters and compares like with like", () => {
    expect(performancePeriodRange("quarter", "2026-11", "2026-12-23")).toEqual({ from: "2026-10-01", to: "2026-12-31" });
    expect(performancePeriodRange("quarter", undefined, "2026-02-10")).toEqual({ from: "2026-01-01", to: "2026-03-31" });
    const base = { scope: "team" as const, kind: "all" as const };
    expect(previousPerformanceFilter({ ...base, period: "quarter", from: "2026-01-01", to: "2026-03-31" })).toMatchObject({ from: "2025-10-01", to: "2025-12-31" });
    expect(previousPerformanceFilter({ ...base, period: "month", from: "2026-03-01", to: "2026-03-31" })).toMatchObject({ from: "2026-02-01", to: "2026-02-28" });
    expect(previousPerformanceFilter({ ...base, period: "year", from: "2026-01-01", to: "2026-12-31" })).toMatchObject({ from: "2025-01-01", to: "2025-12-31" });
    expect(previousPerformanceFilter({ ...base, period: "week", from: "2026-12-21", to: "2026-12-27" })).toMatchObject({ from: "2026-12-14", to: "2026-12-20" });
  });
  it("sends a designation for everyone's work and drops it from a person's own", () => {
    const designation_id = "b6070000-0000-4000-8000-000000000001";
    expect(performanceContext(parsePerformanceFilter({ scope: "team", designation_id }, "2026-12-23")).designation_id).toBe(designation_id);
    expect(performanceContext(parsePerformanceFilter({ scope: "me", designation_id }, "2026-12-23")).designation_id).toBeUndefined();
  });
  it("lists kinds of work in the meeting's order and leaves out what the server did not count fully", () => {
    const row = { assigned: 2, on_time: 1, late: 0, completed_untimed: 0, pending: 1, in_progress: 0, overdue: 0, completed: 1 };
    expect(emKindRows([{ work_kind: "fms_step", ...row }, { work_kind: "one_time", ...row }, { work_kind: "crm", ...row, assigned: 0 }]).map((kind) => kind.label)).toEqual(["Delegated tasks", "FMS steps"]);
    expect(emKindRows([{ work_kind: "one_time", assigned: 2, completed: 1, on_time: 1, overdue: 0 } as never])).toEqual([]);
  });
});
