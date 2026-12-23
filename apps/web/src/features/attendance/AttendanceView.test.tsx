// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AttendanceHome } from "@jewelos/core/attendance";
const api = vi.hoisted(() => ({ loadAttendanceDays: vi.fn(), attendancePunch: vi.fn(), loadAttendanceRegister: vi.fn(), loadAttendanceRequests: vi.fn(), decideAttendanceRequest: vi.fn(), saveAttendanceRequest: vi.fn(), cancelAttendanceRequest: vi.fn() }));
vi.mock("@jewelos/data/attendance/api", () => api);
import { radiusOffset } from "./RadiusMap";
import { shiftMinutes } from "./shift";
import { Team } from "./Team";
import { Today } from "./Today";

const place = { id: "p", name: "Bandra Store", latitude: 19.0596, longitude: 72.8295, radius_m: 150 };
const home = (over: Partial<AttendanceHome> = {}): AttendanceHome => ({
  me: { id: "me", name: "Riya Sample", code: null, branch: "Bandra Store", designation: null, week_off: [] }, can: { check_in: true, view_team: true, review: false, manage: false, payroll: false },
  settings: { shift_start: "10:00", shift_end: "19:00", grace_minutes: 15, max_accuracy_m: 150, auto_absent: false, absent_after: "13:00" }, rule: { check_mode: "assigned", allow_outside: false, must_check_in: true },
  locations: [place], today: null, punches: [], holidays: [], pending_mine: 0, pending_review: 0, ...over,
});
const at = (latitude: number, longitude: number) => vi.stubGlobal("navigator", { ...window.navigator, geolocation: { getCurrentPosition: (done: (position: unknown) => void) => done({ coords: { latitude, longitude, accuracy: 10 } }) } });
beforeEach(() => { api.loadAttendanceDays.mockResolvedValue({ user: { id: "me", name: "Riya" }, days: [] }); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); Object.values(api).forEach((mock) => mock.mockReset()); });

it("checks in with the phone's place when the person is inside the radius", async () => {
  at(19.0597, 72.8296);
  api.attendancePunch.mockResolvedValue({ kind: "in", at: new Date().toISOString(), place: "office", distance_m: 12, late: false, location: "Bandra Store" });
  render(<Today home={home()} onChanged={vi.fn()} onGo={vi.fn()} />);
  expect(await screen.findByText("You are at Bandra Store")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Check in" }));
  await waitFor(() => expect(api.attendancePunch).toHaveBeenCalledWith("in", 19.0597, 72.8296, 10, undefined));
});

it("keeps Check in off outside the radius unless visits are allowed, and then asks why", async () => {
  at(19.2, 72.9);
  const view = render(<Today home={home()} onChanged={vi.fn()} onGo={vi.fn()} />);
  expect(await screen.findByText(/Move closer to check in/)).toBeTruthy();
  expect((screen.getByRole("button", { name: "Check in" }) as HTMLButtonElement).disabled).toBe(true);
  view.rerender(<Today home={home({ rule: { check_mode: "assigned", allow_outside: true, must_check_in: true } })} onChanged={vi.fn()} onGo={vi.fn()} />);
  expect((screen.getByRole("button", { name: "Check in" }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(screen.getByLabelText("Where are you and why?"), { target: { value: "Exhibition" } });
  expect((screen.getByRole("button", { name: "Check in" }) as HTMLButtonElement).disabled).toBe(false);
});

it("offers no check-in to someone it is not turned on for", () => {
  const off = home();
  render(<Today home={{ ...off, can: { ...off.can, check_in: false } }} onChanged={vi.fn()} onGo={vi.fn()} />);
  expect(screen.queryByRole("button", { name: /Check (in|out)$/ })).toBeNull();
  expect(screen.getByText(/not turned on for your account/)).toBeTruthy();
});

it("shows approvals in Team only to people who may decide them", async () => {
  api.loadAttendanceRegister.mockResolvedValue({ from: "", to: "", people: [] });
  api.loadAttendanceRequests.mockResolvedValue([]);
  const view = render(<Team home={home()} onChanged={vi.fn()} />);
  await screen.findByText("Nobody to show");
  expect(screen.queryByText("To approve")).toBeNull();
  expect(api.loadAttendanceRequests).not.toHaveBeenCalled();
  const may = home();
  view.rerender(<Team home={{ ...may, can: { ...may.can, review: true } }} onChanged={vi.fn()} />);
  expect(within((await screen.findByText("To approve")).closest("section") as HTMLElement).getByText).toBeTruthy();
});

it("draws the person to scale near the pin and at the edge when far away", () => {
  expect(radiusOffset(place, place)).toEqual({ x: 0, y: -0, toScale: true });
  const near = radiusOffset(place, { latitude: 19.0596 + 150 / 111320, longitude: 72.8295 });
  expect(near.toScale).toBe(true);
  expect(near.y).toBeCloseTo(-62, 0);
  expect(radiusOffset(place, { latitude: 19.2, longitude: 72.8295 }).toScale).toBe(false);
});

it("counts a shift that ends after midnight", () => {
  expect(shiftMinutes("10:00", "19:00")).toBe(540);
  expect(shiftMinutes("22:00", "06:00")).toBe(480);
  expect(shiftMinutes("", "19:00")).toBe(0);
});
