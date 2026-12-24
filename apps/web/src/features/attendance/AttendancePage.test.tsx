// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { AttendanceHome } from "@jewelos/core/attendance";

const api = vi.hoisted(() => ({ loadAttendanceHome: vi.fn(), loadAttendanceRegister: vi.fn(), loadAttendanceFaceState: vi.fn(), loadAttendanceRequests: vi.fn() }));
vi.mock("@jewelos/data/attendance/api", () => api);
vi.mock("./WorkingStatus", () => ({ WorkingStatus: () => <p>Working status board</p> }));
vi.mock("@/features/availability/LeaveApplications", () => ({ LeaveApplications: () => <p>Leave workspace</p> }));
vi.mock("./Today", () => ({ Today: () => <p>Check-in home</p> }));
import { AttendancePage } from "./AttendancePage";
import { Team } from "./Team";

const home = (over: Partial<AttendanceHome["can"]> = {}): AttendanceHome => ({
  me: { id: "me", name: "Riya Sample", code: null, branch: "Bandra Store", designation: null, week_off: [] },
  can: { check_in: true, view_team: false, review: false, manage: false, payroll: false, ...over },
  settings: { shift_start: "10:00", shift_end: "19:00", grace_minutes: 15, max_accuracy_m: 150, auto_absent: false, absent_after: "13:00" },
  rule: { check_mode: "assigned", allow_outside: false, must_check_in: true }, locations: [], today: null, punches: [], holidays: [], pending_mine: 0, pending_review: 0,
});
afterEach(() => { cleanup(); Object.values(api).forEach((mock) => mock.mockReset()); });

it("shows only Working status and Leave to people with Availability but not Attendance, without loading Attendance", async () => {
  render(<AttendancePage company="MK" mode="status" navigate={vi.fn()} search="?tab=team&view=status" />);
  expect(await screen.findByText("Working status board")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Leave" })).toBeTruthy();
  expect(screen.queryByText("Check-in home")).toBeNull();
  expect(api.loadAttendanceHome).not.toHaveBeenCalled();
  expect(api.loadAttendanceRegister).not.toHaveBeenCalled();
});

it("opens Team > Working status for someone who records availability but does not see the register", async () => {
  api.loadAttendanceHome.mockResolvedValue(home());
  render(<AttendancePage company="MK" navigate={vi.fn()} search="?tab=team&view=status" workingStatus />);
  expect(await screen.findByText("Working status board")).toBeTruthy();
  expect(screen.queryByRole("radiogroup", { name: "Team view" })).toBeNull();
  expect(api.loadAttendanceRegister).not.toHaveBeenCalled();
});

it("has no Team tab without the register or the board", async () => {
  api.loadAttendanceHome.mockResolvedValue(home());
  render(<AttendancePage company="MK" navigate={vi.fn()} search="?tab=team" />);
  expect(await screen.findByText("Check-in home")).toBeTruthy();
  expect(screen.queryByText("Working status board")).toBeNull();
});

it("counts someone back in after an earlier check-out as in now", async () => {
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  const day = { day: today, status: "working" as const, off: null, in: `${today}T04:00:00Z`, out: `${today}T07:00:00Z`, minutes: 180, late: false, place: "office" as const, regularized: false, open: true };
  const totals = { present: 0, half_day: 0, short: 0, missing_out: 0, absent: 0, no_record: 0, leave: 0, half_leave: 0, week_off: 0, holiday: 0, late: 0, off_day_worked: 0, outside: 0, minutes: 180 };
  api.loadAttendanceRegister.mockResolvedValue({ from: today, to: today, people: [{ id: "a", name: "Asha", code: null, branch: "Bandra Store", days: [day], totals }] });
  api.loadAttendanceFaceState.mockResolvedValue({ mode: "off", mine: "none", reviewer: false, to_review: 0 });
  render(<Team home={home({ view_team: true })} onChanged={vi.fn()} />);
  const sub = await screen.findByText("of 1 expected");
  let card: HTMLElement = sub;
  while (!card.textContent?.includes("In now") && card.parentElement) card = card.parentElement;
  expect(card.textContent?.replace(/\s+/g, "")).toMatch(/InnowNo?1of1expected|1Innow|Innow1/);
});
