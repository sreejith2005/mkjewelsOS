import { describe, expect, it } from "vitest";
import { DEFAULT_TASK_PENALTY_SETTINGS, hasDelayedWork, parseDelegatedWork, taskPenaltyPoints, teamDelaySummary, validateTaskPenaltySettings } from "./taskPenalty";

describe("taskPenaltyPoints", () => {
  it("multiplies late and overdue work by their points", () => {
    expect(taskPenaltyPoints({ late: 2, overdue: 3 }, { pointsPerLateTask: 2, pointsPerOverdueTask: 5 })).toBe(19);
    expect(taskPenaltyPoints({ late: 0, overdue: 0 }, DEFAULT_TASK_PENALTY_SETTINGS)).toBe(0);
    expect(taskPenaltyPoints({ late: -1, overdue: Number.NaN }, DEFAULT_TASK_PENALTY_SETTINGS)).toBe(0);
  });
  it("flags delayed work", () => {
    expect(hasDelayedWork({ late: 0, overdue: 1 })).toBe(true);
    expect(hasDelayedWork({ late: 0, overdue: 0 })).toBe(false);
  });
});

describe("validateTaskPenaltySettings", () => {
  it("accepts whole numbers from 0 to 100 only", () => {
    expect(validateTaskPenaltySettings({ pointsPerLateTask: 0, pointsPerOverdueTask: 100 })).toEqual({ pointsPerLateTask: 0, pointsPerOverdueTask: 100 });
    expect(validateTaskPenaltySettings({ pointsPerLateTask: 1.5, pointsPerOverdueTask: 1 })).toMatch(/whole numbers/);
    expect(validateTaskPenaltySettings({ pointsPerLateTask: 101, pointsPerOverdueTask: 1 })).toMatch(/whole numbers/);
  });
});

describe("teamDelaySummary", () => {
  it("counts people on track and with delays, ignoring people with no work", () => {
    const summary = teamDelaySummary([
      { assigned: 4, on_time: 4, late: 0, overdue: 0 },
      { assigned: 3, on_time: 1, late: 1, overdue: 1 },
      { assigned: 0, on_time: 0, late: 0, overdue: 0 },
      { assigned: 0, on_time: 0, late: 0, overdue: 2 },
    ], { pointsPerLateTask: 1, pointsPerOverdueTask: 2 });
    expect(summary).toEqual({ withWork: 3, onTrack: 1, withDelays: 2, onTime: 5, late: 1, overdue: 3, penaltyPoints: 7 });
  });
});

describe("parseDelegatedWork", () => {
  const row = { task_id: "t", title: "Call", status: "pending", priority: "high", due: null, completed_at: null, overdue: false, late: false, assignees: "Neha" };
  it("accepts the server shape", () => {
    expect(parseDelegatedWork({ open: 1, overdue: 0, completed_recent: 0, completed_late: 0, completed_days: 7, rows: [row] }).rows).toHaveLength(1);
  });
  it("rejects a malformed row", () => {
    expect(() => parseDelegatedWork({ open: 1, overdue: 0, completed_recent: 0, completed_late: 0, completed_days: 7, rows: [{ ...row, overdue: "no" }] })).toThrow();
  });
});
