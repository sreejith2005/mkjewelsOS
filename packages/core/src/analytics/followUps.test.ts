import { describe, expect, it } from "vitest";
import { followedUpText, followUpInTime, parseFollowUpReport } from "./followUps";

const counts = { total: 10, three: 5, two: 2, one: 1, none: 2, follow_ups: 20, delayed: 3, delayed_followed_up: 2, delayed_not_followed_up: 1 };

describe("follow-ups on each task", () => {
  it("reads the EM report's counts, which name no coordinators", () => {
    expect(parseFollowUpReport({ summary: counts, employees: [{ id: "u1", name: "Asha", ...counts }] }).coordinators).toEqual([]);
  });
  it("refuses a malformed answer instead of showing zeros", () => {
    expect(() => parseFollowUpReport({ summary: { total: 1 }, employees: [] })).toThrow();
    expect(() => parseFollowUpReport({ summary: counts, employees: [{ id: "u1", name: "Asha" }] })).toThrow();
  });
  it("says how often and whether it was in time", () => {
    expect([0, 1, 3].map(followedUpText)).toEqual(["No follow-up", "Followed up 1 time", "Followed up 3 times"]);
    const due = "2026-12-24T18:00:00+05:30";
    expect(followUpInTime({ at: "2026-12-24T15:00:00+05:30" }, due)).toBe(true);
    expect(followUpInTime({ at: "2026-12-25T10:00:00+05:30" }, due)).toBe(false);
    expect(followUpInTime({ at: due }, null)).toBeNull();
  });
});
