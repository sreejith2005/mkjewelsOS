import { describe, expect, it } from "vitest";
import { alertDetail, changedFields, changeTitle, distanceMeters, formatWorked, isExpectedToday, isInNow, monthRange, nearestLocation, oneSalary, rupeesInWords, salaryRates, shiftDays, shiftMonths, TEAM_TODAY_GROUPS, teamCheckIns, weekRange, workingStatusOf, type AttendanceDay, type AttendancePresence, type AttendanceStatus, type TeamMemberToday } from "./index";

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

describe("a Process Coordinator's team today (0664)", () => {
  const person = (id: string, over: Partial<TeamMemberToday>): TeamMemberToday => ({ id, name: id, branch: null, department: null, mine: false, expected: true, status: "not_yet", in: null, late: false, ...over });
  it("waits only for people who have to check in today and have not", () => {
    const { checkedIn, waiting, off } = teamCheckIns([
      person("early", {}), person("missed", { status: "absent" }), person("in", { status: "working", in: "2026-12-30T04:30:00Z" }), person("in-on-week-off", { status: "present", in: "2026-12-30T04:30:00Z" }),
      person("week-off", { status: "week_off" }), person("leave", { status: "leave" }), person("tour", { status: "on_duty" }), person("director", { expected: false }), person("left-out", { expected: false, status: "no_record" }),
    ]);
    expect(waiting.map((item) => item.id)).toEqual(["early", "missed"]);
    expect(checkedIn.map((item) => item.id)).toEqual(["in", "in-on-week-off"]);
    expect(off.map((item) => item.id)).toEqual(["week-off", "leave", "tour"]);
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
  it("shows a slip published in two parts as one salary", () => {
    const slip = oneSalary({
      sheet: 1, user_id: "u", name: "A", code: null, designation: null, department: null, joined_on: null, month: "2026-11-01", unit: "days", ready: true, complete: true, group: null, full_day_hours: 8, divisor: 30,
      units: { total: 30, present: 30, late: 0, effective: 30, credit: 1, absent: 0, open: 0 }, counts: {}, gross: 40_000, net: 39_133.33, note: null, notes: [], rate: [1000, 333.33, 1333.33], earned: [30_000, 10_000, 40_000],
      deductions: { pt: 200, pf: 1800, esic: 0, other: 0, total: 2000, pf_percent: 12, esic_percent: 0 }, additions: { arrears: [500, 0], voucher: [0, 250], ot: [0, 0], leave: [0, 333.33], total: [500, 583.33] }, balance: [50, 0],
    });
    expect(slip.earnings).toEqual({ basic: 20_000, hra: 10_000, other: 10_000, incentive: 0, ot: 0, leave: 333.33, arrears: 500, voucher: 250, total: 41_083.33 });
    expect(Math.round((slip.earnings.total - slip.deductions.total + slip.balance) * 100) / 100).toBe(39_133.33);
  });
});

describe("the people behind Team's figures", () => {
  const day = (status: AttendanceStatus, over: Partial<AttendanceDay> = {}): AttendanceDay => ({ day: "2026-12-31", status, off: null, in: null, out: null, minutes: null, late: false, place: null, regularized: false, ...over });
  const came = "2026-12-31T05:00:00Z";
  const groupsOf = (value: AttendanceDay) => Object.values(TEAM_TODAY_GROUPS).filter((group) => group.id !== "late" && group.has(value)).map((group) => group.id);

  it("puts everyone in exactly one list, with Late beside it", () => {
    expect(groupsOf(day("working", { in: came, open: true, late: true }))).toEqual(["in_now"]);
    expect(groupsOf(day("present", { in: came, out: came, open: false }))).toEqual(["checked_out"]);
    expect(groupsOf(day("present", { in: came, out: came, open: true }))).toEqual(["in_now"]);
    expect(groupsOf(day("week_off", { in: came, open: true, off: "week_off" }))).toEqual(["in_now"]);
    for (const [status, id] of [["not_yet", "not_in"], ["absent", "absent"], ["leave", "leave"], ["half_leave", "leave"], ["on_duty", "on_duty"], ["week_off", "off"], ["holiday", "off"], ["no_record", "no_check_in"], ["before_start", "no_check_in"], ["not_joined", "no_check_in"]] as const) expect(groupsOf(day(status))).toEqual([id]);
    expect(TEAM_TODAY_GROUPS.late.has(day("present", { in: came, out: came, late: true }))).toBe(true);
  });

  it("expects everyone but those off or not checking in, unless they came", () => {
    expect((["not_yet", "absent", "leave", "on_duty"] as const).map((status) => isExpectedToday(day(status)))).toEqual([true, true, true, true]);
    expect((["week_off", "holiday", "no_record", "before_start"] as const).map((status) => isExpectedToday(day(status)))).toEqual([false, false, false, false]);
    expect(isExpectedToday(day("week_off", { in: came }))).toBe(true);
  });
});
