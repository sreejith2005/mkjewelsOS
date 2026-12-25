import { describe, expect, it } from "vitest";
import { alertDetail, changedFields, changeTitle, distanceMeters, formatWorked, isInNow, monthRange, nearestLocation, rupeesInWords, salaryRates, shiftDays, shiftMonths, weekRange, workingStatusOf, type AttendancePresence } from "./index";

describe("attendance helpers", () => {
  it("measures distance like the server", () => {
    expect(distanceMeters(19.0596, 72.8295, 19.06, 72.8297)).toBeGreaterThan(40);
    expect(distanceMeters(19.0596, 72.8295, 19.06, 72.8297)).toBeLessThan(60);
    expect(distanceMeters(19.0596, 72.8295, 19.1197, 72.8468)).toBeGreaterThan(6500);
  });
  it("finds the nearest location and whether the person is inside", () => {
    const near = nearestLocation([
      { id: "a", name: "Andheri", latitude: 19.1197, longitude: 72.8468, radius_m: 150 },
      { id: "b", name: "Bandra", latitude: 19.0596, longitude: 72.8295, radius_m: 150 },
    ], 19.06, 72.8297);
    expect(near?.location.name).toBe("Bandra");
    expect(near?.inside).toBe(true);
    expect(nearestLocation([], 1, 1)).toBeNull();
  });
  it("formats hours and dates", () => {
    expect(formatWorked(545)).toBe("9h 05m");
    expect(formatWorked(null)).toBe("");
    expect(monthRange("2026-02-14")).toEqual({ from: "2026-02-01", to: "2026-02-28" });
    expect(weekRange("2026-12-19")).toEqual({ from: "2026-12-14", to: "2026-12-20" });
    expect(shiftDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(shiftMonths("2026-01-31", -1)).toBe("2025-12-01");
  });
});

describe("Working status precedence (0609)", () => {
  const presence = (over: Partial<AttendancePresence>): AttendancePresence => ({ id: "p", tracked: true, status: "not_yet", in: null, out: null, open: false, ...over });
  // [what is recorded, check-in facts, shown]
  const table: [Parameters<typeof workingStatusOf>[0], AttendancePresence | undefined, string][] = [
    [undefined, undefined, "Present"],
    [undefined, presence({ tracked: false, status: "no_record" }), "Present"],
    [undefined, presence({ status: "not_yet" }), "Not checked in yet"],
    [undefined, presence({ status: "absent" }), "No check-in"],
    [undefined, presence({ status: "week_off" }), "Week off"],
    [undefined, presence({ status: "holiday" }), "Holiday"],
    [undefined, presence({ status: "on_duty" }), "On duty"],
    [undefined, presence({ status: "leave" }), "On leave"],
    [undefined, presence({ status: "working", in: "2026-12-24T03:30:00Z", open: true }), "In now"],
    [undefined, presence({ status: "present", in: "2026-12-24T03:30:00Z", out: "2026-12-24T12:00:00Z" }), "Checked out"],
    [{ status: "present" }, presence({ status: "working", in: "2026-12-24T03:30:00Z", open: true }), "In now"],
    [{ status: "present" }, presence({ status: "present", in: "2026-12-24T03:30:00Z", out: "2026-12-24T12:00:00Z" }), "Present"],
    [{ status: "half_day" }, undefined, "Half day"],
    [{ status: "remote" }, undefined, "Remote"],
    [{ status: "absent", reason: "Sick" }, undefined, "Absent"],
    [{ status: "absent", reason: "Approved leave 1d2c" }, presence({ in: "2026-12-24T03:30:00Z", open: true }), "On leave"],
  ];
  it.each(table)("%j with %j shows %s", (entry, facts, label) => expect(workingStatusOf(entry, facts).label).toBe(label));

  it("never shows someone who must check in as Present before they do", () => {
    for (const status of ["not_yet", "absent"] as const) expect(workingStatusOf(undefined, presence({ status })).away).toBe(true);
  });

  it("flags a check-in on a day recorded as leave", () => {
    expect(workingStatusOf({ status: "absent", reason: "Approved leave 1d2c" }, presence({ in: "2026-12-24T03:30:00Z" })).checkedInAnyway).toBe(true);
  });

  it("keeps in now after an earlier check-out", () => {
    expect(isInNow({ in: "a", out: "b", open: true })).toBe(true);
    expect(isInNow({ in: "a", out: "b" })).toBe(false);
    expect(isInNow({ in: "a", out: null })).toBe(true);
  });
});

describe("audit (0620)", () => {
  it("says an alert in words", () => {
    expect(alertDetail({ kind: "clock_changed", details: { off_seconds: 600 } })).toBe("Phone was 10 minutes ahead");
    expect(alertDetail({ kind: "clock_changed", details: { off_seconds: -259200 } })).toBe("Phone was 3 days behind");
    expect(alertDetail({ kind: "too_far_apart", details: { metres: 122400, minutes: 6 } })).toBe("122 km in 6 min");
    expect(alertDetail({ kind: "away", details: { message: "You are 7234 m from Bandra store. Check in there." } })).toBe("You are 7234 m from Bandra store");
  });
  it("keeps the day of a change and drops what did not change", () => {
    expect(changedFields({ old: { work_date: "2026-12-24", note: "x", radius_m: 100, reviewed_by: "a" }, new: { work_date: "2026-12-24", note: "x", radius_m: 150, reviewed_by: "b" } }))
      .toEqual([{ field: "work_date", before: null, after: "2026-12-24" }, { field: "radius_m", before: 100, after: 150 }]);
    expect(changeTitle("attendance_something_new")).toBe("Something new");
  });
});

describe("the salary sheet", () => {
  it("works the day and hour rate out of the monthly gross", () => {
    expect(salaryRates(24_000, 30, 8)).toEqual({ day: 800, hour: 100 });
    expect(salaryRates(24_000, 0, 0)).toEqual({ day: 0, hour: 0 });
  });
  it.each([
    [0, "Zero Rupees Only"], [1, "One Rupee Only"], [100_000, "One Lakh Rupees Only"], [-250, "Minus Two Hundred and Fifty Rupees Only"],
    [41_466.67, "Forty-one Thousand Four Hundred and Sixty-six Rupees and Sixty-seven Paise Only"],
    [1_23_45_678, "One Crore Twenty-three Lakh Forty-five Thousand Six Hundred and Seventy-eight Rupees Only"],
  ])("writes %s in words", (amount, words) => expect(rupeesInWords(amount)).toBe(words));
});
