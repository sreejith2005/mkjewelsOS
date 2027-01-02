// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const api = vi.hoisted(() => ({ loadAttendanceSetup: vi.fn(), loadAttendancePeople: vi.fn(), loadAttendanceFaceState: vi.fn(), loadCheckInRule: vi.fn(), saveAttendanceLock: vi.fn(), saveCheckInSkip: vi.fn(), removeCheckInSkip: vi.fn(), saveCoordinatorRule: vi.fn() }));
vi.mock("@jewelos/data/attendance/api", () => ({ ...api, ATTENDANCE_PUNCHED: "jewelos-attendance-punched" }));
vi.mock("@jewelos/data/users/franchiseSetup", () => ({ loadFranchiseSetup: () => Promise.resolve({ can_switch: false, separate: [], franchises: [] }) }));
import { Setup } from "./Setup";

const setup = { branches: [], departments: [], locations: [], holidays: [], approvers: [], started_on: "2026-12-01", settings: { shift_start: "10:00", shift_end: "19:00", grace_minutes: 15, half_day_minutes: 240, full_day_minutes: 480, max_accuracy_m: 150, auto_absent: false, absent_after: "13:00", month_days: "calendar", paid_leave: true, pay_off_day_work: false } };
const rule = { on: false, covers: 0, all_stores: true, skips: [{ id: "k", kind: "person", name: "Meera Demo", branch: "Bandra", people: null, from: "2026-12-25" }], designations: [{ id: "d", name: "Director" }] };
beforeEach(() => {
  api.loadAttendanceSetup.mockResolvedValue(setup);
  api.loadAttendancePeople.mockResolvedValue([{ id: "u", name: "Asha Demo", code: null, branch: "Bandra", set_up: true, check_mode: "assigned", allow_outside: false, must_check_in: true, week_off: [], branch_ids: [], location_ids: [] }]);
  api.loadAttendanceFaceState.mockResolvedValue({ mode: "off", mine: "none", reviewer: false, to_review: 0 });
  api.loadCheckInRule.mockResolvedValue(rule);
  for (const save of [api.saveAttendanceLock, api.saveCheckInSkip, api.removeCheckInSkip, api.saveCoordinatorRule]) save.mockResolvedValue(null);
});
afterEach(() => { cleanup(); Object.values(api).forEach((mock) => mock.mockReset()); });
const open = async () => { render(<Setup payroll={false} />); fireEvent.click(await screen.findByRole("button", { name: "Rules" })); };

it("starts off and is switched on and off", async () => {
  await open();
  const toggle = await screen.findByRole("switch", { name: "Check in first" });
  expect(toggle.getAttribute("aria-checked")).toBe("false");
  api.loadCheckInRule.mockResolvedValue({ ...rule, on: true, covers: 12 });
  const heard = vi.fn(); window.addEventListener("jewelos-attendance-punched", heard, { once: true });
  fireEvent.click(toggle);
  await waitFor(() => expect(toggle.getAttribute("aria-checked")).toBe("true"));
  expect(api.saveAttendanceLock).toHaveBeenCalledWith(true);
  expect(heard).toHaveBeenCalled();
  expect(screen.getByText("On: 12 people have to check in first today")).toBeTruthy();
});

it("leaves out a person or a designation, and takes them off again", async () => {
  await open();
  const choice = await screen.findByLabelText("Person or designation");
  await within(choice).findByText("Asha Demo · Bandra");
  fireEvent.change(choice, { target: { value: "designation:d" } });
  fireEvent.click(screen.getByRole("button", { name: "Add" }));
  await waitFor(() => expect(api.saveCheckInSkip).toHaveBeenCalledWith({ kind: "designation", id: "d" }));
  fireEvent.click(await screen.findByRole("button", { name: "Remove Meera Demo" }));
  await waitFor(() => expect(api.removeCheckInSkip).toHaveBeenCalledWith("k"));
});

it("is not there before the database has it", async () => {
  api.loadCheckInRule.mockResolvedValue(null);
  await open();
  await screen.findByText("Face check");
  await waitFor(() => expect(screen.queryByRole("switch", { name: "Check in first" })).toBeNull());
});

it("lets HR decide whether Process Coordinators see who has checked in", async () => {
  api.loadAttendanceSetup.mockResolvedValue({ ...setup, coordinators: { on: true, names: ["Janvi Demo", "Suman Demo"] } });
  await open();
  const toggle = await screen.findByRole("switch", { name: "Process Coordinators see who has checked in" });
  expect(toggle.getAttribute("aria-checked")).toBe("true");
  expect(screen.getByText("On: Janvi Demo, Suman Demo")).toBeTruthy();
  api.loadAttendanceSetup.mockResolvedValue({ ...setup, coordinators: { on: false, names: ["Janvi Demo", "Suman Demo"] } });
  fireEvent.click(toggle);
  await waitFor(() => expect(api.saveCoordinatorRule).toHaveBeenCalledWith(false));
  expect(await screen.findByText("Off: they see only their own attendance")).toBeTruthy();
});

it("leaves the coordinators' rule out before the database has it", async () => {
  await open();
  await screen.findByText("Face check");
  expect(screen.queryByText("Process Coordinators")).toBeNull();
});

it("leaves the Rules tab out for someone who sets up attendance without the rules", async () => {
  render(<Setup payroll={false} rules={false} />);
  await screen.findByRole("button", { name: "Holidays" });
  expect(screen.queryByRole("button", { name: "Rules" })).toBeNull();
  expect(api.loadCheckInRule).not.toHaveBeenCalled();
});
