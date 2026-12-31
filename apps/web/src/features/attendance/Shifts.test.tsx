// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
const api = vi.hoisted(() => ({ loadShifts: vi.fn(), loadAttendancePeople: vi.fn(), saveShift: vi.fn(), removeShift: vi.fn() }));
vi.mock("@jewelos/data/attendance/api", () => api);
vi.mock("@jewelos/data/profile/photos", () => ({ loadProfilePhotos: vi.fn().mockResolvedValue({}) }));
import type { AttendanceSettings } from "@jewelos/data/attendance/api";
import { indiaToday } from "./parts";
import { Shifts } from "./Shifts";
import { clockTime, hoursText, shiftText } from "./shift";

// Only what the dialog starts from.
const settings = { shift_start: "10:00", shift_end: "19:00", grace_minutes: 15, full_day_minutes: 480, half_day_minutes: 240 } as AttendanceSettings;
const person = (id: string, name: string, department: string) => ({ id, name, department, branch: "BANDRA" });
const evening = { id: "s1", name: "Evening", kind: "fixed", shift_start: "14:00", shift_end: "22:00", grace_minutes: 10, full_day_minutes: 480, half_day_minutes: 240, version: 3, members: [{ id: "a", name: "Asha Demo", from: "2026-01-01", can_change: true }] };
const hourly = { id: "s2", name: "Nine hours", kind: "hours", shift_start: null, shift_end: null, grace_minutes: 0, full_day_minutes: 540, half_day_minutes: 270, version: 1, members: [{ id: "b", name: "Bina Demo", from: "2026-01-01", can_change: true }] };
const open = async (shifts: readonly unknown[] = [evening, hourly]) => {
  api.loadShifts.mockResolvedValue(shifts); api.saveShift.mockResolvedValue("s9"); api.removeShift.mockResolvedValue(null);
  api.loadAttendancePeople.mockResolvedValue([person("a", "Asha Demo", "SALES"), person("b", "Bina Demo", "SALES"), person("c", "Chetan Demo", "MIS")]);
  render(<Shifts settings={settings} />);
  await screen.findByRole("button", { name: "Add shift" });
};
const box = (name: string) => screen.getByRole("checkbox", { name }) as HTMLInputElement;
const save = async () => { fireEvent.click(screen.getByRole("button", { name: "Save" })); await waitFor(() => expect(api.saveShift).toHaveBeenCalled()); return api.saveShift.mock.calls[0]?.[0] as Record<string, unknown>; };
afterEach(() => { cleanup(); vi.restoreAllMocks(); Object.values(api).forEach((mock) => mock.mockReset()); });

it("lists each shift with its hours and people", async () => {
  await open();
  expect(screen.getByText("2:00 pm to 10:00 pm, full day 8 hours, paid by days")).toBeTruthy();
  expect(screen.getByText("By hours, 9 hours a day")).toBeTruthy();
  expect(screen.getByText("1 person: Asha Demo")).toBeTruthy();
});

it("makes a shift paid by the hour, with people, from the first of the month", async () => {
  await open([]);
  fireEvent.click(screen.getByRole("button", { name: "Add shift" }));
  fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Hours 9" } });
  fireEvent.click(screen.getByRole("radio", { name: /By hours/ }));
  expect(screen.queryByLabelText("Start")).toBeNull();
  expect(screen.queryByLabelText("Hours for a half day")).toBeNull();
  fireEvent.change(screen.getByLabelText("Hours in a day"), { target: { value: "9" } });
  fireEvent.click(box("Chetan Demo"));
  expect(await save()).toEqual({ id: null, version: null, name: "Hours 9", kind: "hours", shift_start: null, shift_end: null, grace_minutes: 0, full_day_minutes: 540, half_day_minutes: 270, from: `${indiaToday().slice(0, 8)}01`, add: ["c"], remove: [] });
});

it("moves people between shifts and says where they are now", async () => {
  await open();
  fireEvent.click(screen.getByRole("button", { name: /Evening/ }));
  const dialog = within(screen.getByRole("dialog"));
  expect(dialog.getByText("Nine hours")).toBeTruthy();
  expect(screen.queryByRole("group", { name: /From which day/ })).toBeNull();
  expect(dialog.getByText(/^8 hours or more is a full day, from 4 hours it is a half day.* A check-in after 2:10 pm is late\.$/)).toBeTruthy();
  fireEvent.click(box("Asha Demo")); fireEvent.click(box("Bina Demo"));
  const start = within(screen.getByRole("group", { name: "From which day does this change count?" }));
  expect(start.getByText(/Bina Demo\. From .* counted by this shift/)).toBeTruthy(); expect(start.getByText(/Asha Demo\. From .* company times/)).toBeTruthy();
  expect(start.queryByLabelText("Day")).toBeNull();
  fireEvent.click(start.getByRole("radio", { name: "Another day" }));
  fireEvent.change(start.getByLabelText("Day"), { target: { value: "2026-12-15" } });
  expect(await save()).toMatchObject({ id: "s1", version: 3, kind: "fixed", shift_start: "14:00", grace_minutes: 10, from: "2026-12-15", add: ["b"], remove: ["a"] });
});

it("ticks a whole department, warns before a recount and keeps the dialog on a refusal", async () => {
  await open();
  api.saveShift.mockRejectedValue(new Error("Someone else has to change the shift you are in"));
  fireEvent.click(screen.getByRole("button", { name: /Nine hours/ }));
  fireEvent.change(screen.getByLabelText("Department"), { target: { value: "SALES" } });
  fireEvent.click(box("Everyone shown (2)"));
  expect(screen.queryByText(/counted again/)).toBeNull();
  fireEvent.change(screen.getByLabelText("Hours in a day"), { target: { value: "8.5" } });
  expect(screen.getByText(/counted again/)).toBeTruthy();
  expect(await save()).toMatchObject({ full_day_minutes: 510, add: ["a"], remove: [] });
  expect(await screen.findByText("Someone else has to change the shift you are in")).toBeTruthy();
});

it("removes a shift after asking", async () => {
  await open();
  const ask = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
  fireEvent.click(screen.getByRole("button", { name: /Evening/ }));
  fireEvent.click(screen.getByRole("button", { name: "Remove shift" }));
  expect(api.removeShift).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Remove shift" }));
  await waitFor(() => expect(api.removeShift).toHaveBeenCalledWith("s1"));
  expect(ask).toHaveBeenCalledTimes(2);
});

it("writes times and hours plainly", () => {
  expect([clockTime("00:05"), clockTime("12:30"), clockTime(null)]).toEqual(["12:05 am", "12:30 pm", ""]);
  expect([hoursText(60), hoursText(510)]).toEqual(["1 hour", "8.5 hours"]);
  expect(shiftText({ id: "x", name: "Day", kind: "days", shift_start: null, shift_end: null, grace_minutes: 0, full_day_minutes: 480, half_day_minutes: 240 })).toBe("By day, 8 hours a day");
});

it("pays fixed times by the hours worked when chosen", async () => {
  await open(); fireEvent.click(screen.getByRole("button", { name: /^Edit Evening|^Evening/ }));
  const dialog = within(screen.getByRole("dialog"));
  const pay = within(dialog.getByRole("group", { name: "Salary is paid by" }));
  expect(pay.getByRole("button", { name: "Full and half days" }).getAttribute("aria-pressed")).toBe("true");
  fireEvent.click(pay.getByRole("button", { name: "Hours worked" }));
  expect(dialog.getByText(/^Paid for the hours worked: 8 hours is one full day's salary\./)).toBeTruthy();
  fireEvent.click(dialog.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(api.saveShift).toHaveBeenCalledWith(expect.objectContaining({ kind: "fixed", pay_by: "hours" })));
  cleanup(); api.saveShift.mockClear();
  // Unchanged it is not sent, so a save works before migration 0676 too.
  await open(); fireEvent.click(screen.getByRole("button", { name: /^Edit Evening|^Evening/ })); fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Save" }));
  await waitFor(() => expect(api.saveShift).toHaveBeenCalled()); expect(api.saveShift.mock.calls[0]![0]).not.toHaveProperty("pay_by");
});
