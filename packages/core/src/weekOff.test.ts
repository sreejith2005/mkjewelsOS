import { describe, expect, it } from "vitest";
import { isWeekOff, parseWeekOff, weekOffText, writeWeekOff } from "./weekOff";

describe("week off", () => {
  it("reads and writes several days and chosen weeks", () => {
    expect(parseWeekOff(["Sunday", "saturday:3,1", "nonsense"])).toEqual([{ day: "saturday", weeks: [1, 3] }, { day: "sunday", weeks: [] }]);
    expect(writeWeekOff(parseWeekOff(["Sunday", "saturday:3,1"]))).toEqual(["saturday:1,3", "sunday"]);
    expect(writeWeekOff([{ day: "monday", weeks: [1, 2, 3, 4, 5] }])).toEqual(["monday"]);
  });
  it("says it in words", () => {
    expect(weekOffText(["Sunday", "saturday:1,3"])).toBe("1st and 3rd Saturday, Sunday");
    expect(weekOffText(["monday:2"])).toBe("2nd Monday");
    expect(weekOffText([])).toBe("");
  });
  it("counts the weeks of the month as the database does", () => {
    const august = Array.from({ length: 31 }, (_, index) => `2026-08-${String(index + 1).padStart(2, "0")}`);
    expect(august.filter((day) => isWeekOff(["saturday:1,3"], day))).toEqual(["2026-08-01", "2026-08-15"]);
    expect(august.filter((day) => isWeekOff(["saturday", "Sunday"], day))).toHaveLength(10);
    expect(august.filter((day) => isWeekOff(["monday:5"], day))).toEqual(["2026-08-31"]);
  });
});
