// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
const api = vi.hoisted(() => ({ loadAttendanceSetup: vi.fn(), loadAttendancePeople: vi.fn(), saveAttendancePerson: vi.fn() }));
vi.mock("@jewelos/data/attendance/api", () => ({ ...api, ATTENDANCE_PUNCHED: "jewelos-attendance-punched" }));
vi.mock("@jewelos/data/profile/photos", () => ({ loadProfilePhotos: vi.fn().mockResolvedValue({}) }));
import { Setup } from "./Setup";

const place = (id: string, name: string, branch_id: string) => ({ id, name, branch_id, branch: name.toUpperCase(), latitude: 19, longitude: 72, radius_m: 100, people: 1 });
const open = async (over: Record<string, unknown> = {}) => {
  api.loadAttendanceSetup.mockResolvedValue({ branches: [{ id: "b", name: "BANDRA" }, { id: "a", name: "ANDHERI" }], departments: [], holidays: [], approvers: [], started_on: "2026-12-01", settings: {}, locations: [place("lb", "Bandra", "b"), place("la", "Andheri", "a")] });
  api.loadAttendancePeople.mockResolvedValue([{ id: "u", name: "Asha Demo", code: null, branch_id: "b", branch: "BANDRA", set_up: false, check_mode: "assigned", allow_outside: false, must_check_in: false, shift_start: null, shift_end: null, week_off: [], branch_ids: [], location_ids: [], places: ["Bandra"], pay_basis: null, pay_rate: null, ...over }]);
  api.saveAttendancePerson.mockResolvedValue(null);
  render(<Setup payroll={false} />);
  fireEvent.click(await screen.findByText("Asha Demo"));
  await screen.findByRole("button", { name: "Save" });
};
const store = (name: string) => screen.getByRole("button", { name });
const location = (name: RegExp) => screen.getByRole("checkbox", { name }) as HTMLInputElement;
const saved = async () => { fireEvent.click(screen.getByRole("button", { name: "Save" })); await waitFor(() => expect(api.saveAttendancePerson).toHaveBeenCalled()); return api.saveAttendancePerson.mock.calls[0]?.[1] as Record<string, unknown>; };
afterEach(() => { cleanup(); Object.values(api).forEach((mock) => mock.mockReset()); });

it("shows the branch of Users and its location as chosen, and keeps following Users when saved as it is", async () => {
  await open();
  expect(store("BANDRA").getAttribute("aria-pressed")).toBe("true");
  expect(store("ANDHERI").getAttribute("aria-pressed")).toBe("false");
  expect([location(/^Bandra/).checked, location(/^Andheri/).checked]).toEqual([true, false]);
  expect(await saved()).toMatchObject({ branch_ids: [], location_ids: [] });
});

it("saves a second store together with the first", async () => {
  await open();
  fireEvent.click(store("ANDHERI"));
  expect(location(/^Andheri/).checked).toBe(true);
  expect(await saved()).toMatchObject({ branch_ids: ["b", "a"], location_ids: [] });
});

it("moves someone to one location of another store", async () => {
  await open();
  fireEvent.click(location(/^Bandra/));
  expect(store("BANDRA").getAttribute("aria-pressed")).toBe("false");
  fireEvent.click(location(/^Andheri/));
  expect(await saved()).toMatchObject({ branch_ids: [], location_ids: ["la"] });
});

it("shows own settings as they are", async () => {
  await open({ set_up: true, location_ids: ["la"] });
  expect(store("BANDRA").getAttribute("aria-pressed")).toBe("false");
  expect(location(/^Andheri/).checked).toBe(true);
});
