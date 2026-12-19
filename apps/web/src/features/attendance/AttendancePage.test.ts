import { describe, expect, it } from "vitest";
import { attendanceTab } from "./AttendancePage";

describe("attendance tabs", () => {
  it("reads the tab from the address and falls back to Today", () => {
    expect(attendanceTab("?tab=requests")).toBe("requests");
    expect(attendanceTab("?tab=salary")).toBe("salary");
    expect(attendanceTab("?tab=nope")).toBe("today");
    expect(attendanceTab("")).toBe("today");
  });
});
