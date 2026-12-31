// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { shiftDays, type AttendanceDay, type AttendanceHome } from "@jewelos/core/attendance";
const api = vi.hoisted(() => ({ loadAttendanceRegister: vi.fn(), loadAttendanceFaceState: vi.fn(), loadAttendanceRequests: vi.fn(), loadAttendanceDays: vi.fn(), loadAttendancePunches: vi.fn(), loadAttendanceWorked: vi.fn(), saveAttendanceRequest: vi.fn() }));
vi.mock("@jewelos/data/attendance/api", () => api);
vi.mock("@jewelos/data/profile/photos", () => ({ loadProfilePhotos: vi.fn().mockResolvedValue({}), saveProfilePhoto: vi.fn() }));
import { MyDays, myDayGroup } from "./MyDays";
import { Team } from "./Team";
import { indiaToday } from "./parts";

const today = indiaToday();
const came = `${today}T05:00:00Z`;
const day = (over: Partial<AttendanceDay> = {}): AttendanceDay => ({ day: today, status: "not_yet", off: null, in: null, out: null, minutes: null, late: false, place: null, regularized: false, ...over });
const totals = { present: 0, half_day: 0, short: 0, missing_out: 0, absent: 0, no_record: 0, leave: 0, half_leave: 0, week_off: 0, holiday: 0, late: 0, off_day_worked: 0, outside: 0, minutes: 0 };
const person = (name: string, days: readonly AttendanceDay[], branch = "Bandra", over: Partial<typeof totals> = {}) => ({ id: name, name, code: null, branch, department: "Sales", days, totals: { ...totals, ...over } });
const home = { me: { id: "me" }, can: { view_team: true, review: false, coordinates: true } } as unknown as AttendanceHome;
beforeEach(() => {
  api.loadAttendanceFaceState.mockResolvedValue({ mode: "off", mine: "none", reviewer: false, to_review: 0 });
  api.loadAttendanceDays.mockResolvedValue({ user: { id: "x", name: "x" }, days: [] });
  api.loadAttendancePunches.mockResolvedValue([]); api.loadAttendanceWorked.mockResolvedValue(null);
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

it("opens the people behind a figure of today, and a person on that day", async () => {
  api.loadAttendanceRegister.mockResolvedValue({ from: today, to: today, people: [
    person("Asha Demo", [day({ status: "working", in: came, open: true, late: true })]), person("Bina Demo", [day()]), person("Chitra Demo", [day({ status: "absent" })], "Andheri"),
    person("Deepa Demo", [day({ status: "week_off", off: "week_off" })], "Andheri"), person("Esha Demo", [day({ status: "present", in: came, out: came, open: false })]),
  ] });
  render(<Team home={home} onChanged={vi.fn()} />);
  // Past the time in Setup > Rules: the card says Absent, and who can still come on a later shift.
  expect(screen.queryByRole("button", { name: /^Not in yet/ })).toBeNull();
  fireEvent.click(await screen.findByRole("button", { name: /^Absent today\s*1\s*1 more not in yet/ }));
  const list = within(await screen.findByRole("dialog", { name: "Absent today" }));
  expect(list.queryByText("Bina Demo")).toBeNull();
  expect(within(list.getByRole("region", { name: "Andheri" })).getByText("Chitra Demo")).toBeTruthy();
  expect(list.queryByText("Asha Demo")).toBeNull();
  // Nobody on leave: no empty choice. The rest of the team is one press away.
  expect(list.queryByRole("button", { name: /^On leave/ })).toBeNull();
  fireEvent.click(list.getByRole("button", { name: /^Not in yet\s*1/ }));
  expect(list.getByText("Bina Demo")).toBeTruthy();
  fireEvent.click(list.getByRole("button", { name: /^Off today\s*1/ }));
  expect(list.getByText("Deepa Demo")).toBeTruthy();
  fireEvent.click(list.getByRole("button", { name: /^Checked out\s*1/ }));
  fireEvent.change(list.getByLabelText("Find in this list"), { target: { value: "nobody" } });
  expect(list.getByText("Nobody matches")).toBeTruthy();
  fireEvent.change(list.getByLabelText("Find in this list"), { target: { value: "sales" } });
  fireEvent.click(list.getByRole("button", { name: /Esha Demo/ }));
  expect(await screen.findByRole("dialog", { name: "Esha Demo" })).toBeTruthy();
  await waitFor(() => expect(api.loadAttendanceDays).toHaveBeenCalledWith("Esha Demo", expect.any(String), expect.any(String)));
  // Stores now counts the people expected: Deepa is off.
  expect(screen.getByText("0 of 1")).toBeTruthy();
});

it("says Not in yet until somebody is absent", async () => {
  api.loadAttendanceRegister.mockResolvedValue({ from: today, to: today, people: [person("Bina Demo", [day()])] });
  render(<Team home={home} onChanged={vi.fn()} />);
  expect(await screen.findByRole("button", { name: /^Not in yet\s*1/ })).toBeTruthy();
  expect(screen.queryByRole("button", { name: /^Absent today/ })).toBeNull();
});

it("lists who and which days behind a total of the week", async () => {
  const late = shiftDays(today, -2);
  api.loadAttendanceRegister.mockResolvedValue({ from: shiftDays(today, -6), to: today, people: [
    person("Asha Demo", [day({ day: late, status: "present", in: `${late}T06:00:00Z`, out: `${late}T13:00:00Z`, late: true }), day()], "Bandra", { present: 1, late: 1 }), person("Bina Demo", [day({ day: late, status: "absent" }), day()], "Bandra", { absent: 1 }),
  ] });
  render(<Team home={home} onChanged={vi.fn()} />);
  fireEvent.click(await screen.findByRole("button", { name: "Week" }));
  fireEvent.click(await screen.findByRole("button", { name: /^Late\s*1$/ }));
  const list = within(await screen.findByRole("dialog", { name: "Late" }));
  expect(list.queryByText("Bina Demo")).toBeNull();
  fireEvent.click(list.getByRole("button", { name: /^Asha Demo, .*Present, 11:30/i }));
  await waitFor(() => expect(api.loadAttendanceDays).toHaveBeenCalledWith("Asha Demo", `${late.slice(0, 8)}01`, expect.any(String)));
});

it("shows only the days behind a figure of My days, and all of them again", async () => {
  const first = `${today.slice(0, 8)}01`;
  api.loadAttendanceDays.mockResolvedValue({ user: { id: "me", name: "Riya" }, days: [day({ day: first, status: "present", in: `${first}T05:00:00Z`, out: `${first}T13:00:00Z` }), day({ day: `${today.slice(0, 8)}02`, status: "leave" })] });
  render(<MyDays startShow={myDayGroup("?tab=days&show=leave")} userId={null} />);
  expect(await screen.findByRole("heading", { name: "Leave: 1 day" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: /^1\s*Present$/ }));
  expect(screen.getByRole("heading", { name: "Present: 1 day" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "All days" }));
  expect(screen.queryByRole("heading", { name: /1 day/ })).toBeNull();
  expect([myDayGroup("?show=toString"), myDayGroup("?tab=days")]).toEqual([null, null]);
});
