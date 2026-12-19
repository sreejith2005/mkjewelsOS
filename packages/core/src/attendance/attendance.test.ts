import { describe, expect, it } from "vitest";
import { distanceMeters, formatWorked, monthRange, nearestLocation, shiftDays, shiftMonths, weekRange } from "./index";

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
