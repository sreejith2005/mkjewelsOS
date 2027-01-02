// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { letterheadOf } from "@jewelos/core/attendance";

const api = vi.hoisted(() => ({ loadAttendanceSetup: vi.fn(), loadAttendancePeople: vi.fn(), loadAttendanceFaceState: vi.fn(), loadCheckInRule: vi.fn(), loadFranchiseRules: vi.fn(), saveFranchiseRules: vi.fn(), saveAttendanceSettings: vi.fn(), saveAttendanceLock: vi.fn(), saveHoliday: vi.fn() }));
vi.mock("@jewelos/data/attendance/api", () => ({ ...api, ATTENDANCE_PUNCHED: "jewelos-attendance-punched" }));
vi.mock("@jewelos/data/users/franchiseSetup", () => ({ loadFranchiseSetup: () => Promise.resolve({ can_switch: true, separate: ["attendance.rules"], franchises: [{ id: "mum", name: "Mumbai" }, { id: "ahd", name: "Ahmedabad" }] }) }));
import { Setup } from "./Setup";

const settings = { shift_start: "10:00", shift_end: "19:00", grace_minutes: 15, half_day_minutes: 240, full_day_minutes: 480, default_radius_m: 100, max_accuracy_m: 150, auto_absent: false, absent_after: "13:00", month_days: "calendar", paid_leave: true, pay_off_day_work: false, version: 1 };
beforeEach(() => {
  api.loadAttendanceSetup.mockResolvedValue({ branches: [], departments: [], locations: [], holidays: [], approvers: [], started_on: "2026-12-01", franchises: [{ id: "mum", name: "Mumbai" }, { id: "ahd", name: "Ahmedabad" }], settings });
  api.loadAttendancePeople.mockResolvedValue([]);
  api.loadAttendanceFaceState.mockResolvedValue({ mode: "require", mine: "none", reviewer: false, to_review: 0 });
  api.loadCheckInRule.mockResolvedValue({ on: true, covers: 3, all_stores: true, skips: [], designations: [] });
  api.loadFranchiseRules.mockImplementation((id: string) => Promise.resolve({ settings: { ...settings, shift_start: id === "ahd" ? "11:00" : "10:00" }, started_on: "2026-12-01", face_mode: "off", check_in_first: false }));
  api.saveFranchiseRules.mockResolvedValue(null); api.saveHoliday.mockResolvedValue("h");
});
afterEach(() => { cleanup(); Object.values(api).forEach((mock) => mock.mockReset()); });

it("shows and saves the rules of the chosen franchise, never the common ones", async () => {
  render(<Setup payroll={false} />);
  fireEvent.click(await screen.findByRole("button", { name: "Rules" }));
  expect((await screen.findByLabelText<HTMLInputElement>("Shift start")).value).toBe("10:00");
  fireEvent.click(screen.getByRole("button", { name: "Ahmedabad" }));
  await waitFor(() => expect(screen.getByLabelText<HTMLInputElement>("Shift start").value).toBe("11:00"));
  expect((await screen.findByRole("switch", { name: "Check in first" })).getAttribute("aria-checked")).toBe("false");
  expect(screen.getByRole<HTMLInputElement>("radio", { name: /^Off/ }).checked).toBe(true);
  fireEvent.change(screen.getByLabelText("Shift start"), { target: { value: "11:30" } });
  fireEvent.click(screen.getByRole("button", { name: "Save rules" }));
  await waitFor(() => expect(api.saveFranchiseRules).toHaveBeenCalledWith("ahd", expect.objectContaining({ shift_start: "11:30", version: 1 })));
  fireEvent.click(await screen.findByRole("switch", { name: "Check in first" }));
  await waitFor(() => expect(api.saveFranchiseRules).toHaveBeenCalledWith("ahd", { check_in_first: true }));
  expect(api.saveAttendanceSettings).not.toHaveBeenCalled();
  expect(api.saveAttendanceLock).not.toHaveBeenCalled();
});

it("adds a holiday for every store of a franchise", async () => {
  render(<Setup payroll={false} />);
  fireEvent.click(await screen.findByRole("button", { name: "Holidays" }));
  fireEvent.click(await screen.findByRole("button", { name: "Add holiday" }));
  const dialog = within(await screen.findByRole("dialog"));
  fireEvent.change(dialog.getByLabelText("Name"), { target: { value: "Uttarayan" } });
  fireEvent.change(dialog.getByLabelText("For"), { target: { value: "ahd" } });
  fireEvent.click(dialog.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(api.saveHoliday).toHaveBeenCalledWith(expect.objectContaining({ branch_id: null, franchise_id: "ahd", some: false })));
});

it("prints a slip on its franchise's letterhead, the common one otherwise", () => {
  const heads = { common: { company: "MK" }, ahd: { company: "MK Ahmedabad" } };
  expect([{ franchise_id: "ahd" }, { franchise_id: "gone" }, {}].map((slip) => letterheadOf(heads, slip).company)).toEqual(["MK Ahmedabad", "MK", "MK"]);
});
