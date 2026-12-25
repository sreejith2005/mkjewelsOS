// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const api = vi.hoisted(() => ({ loadAttendanceGate: vi.fn(), loadAttendanceAlerts: vi.fn(), checkAttendanceAlert: vi.fn(), loadAttendanceHistory: vi.fn(), loadAttendancePunches: vi.fn(), loadAttendanceFacePhoto: vi.fn() }));
vi.mock("@jewelos/data/attendance/api", () => ({ ...api, ATTENDANCE_PUNCHED: "jewelos-attendance-punched" }));
const photos = vi.hoisted(() => ({ loadProfilePhotos: vi.fn(), saveProfilePhoto: vi.fn() }));
vi.mock("@jewelos/data/profile/photos", () => photos);
import { PersonAvatar } from "@/features/profile/PersonAvatar";
import { clearPhotos } from "@/features/profile/photoStore";
import { ProfilePhotoButtons } from "@/features/profile/ProfilePhotoButtons";
import { Audit } from "./Audit";
import { modelFile } from "./faceEngine";
import { phoneFacts } from "./phoneFacts";
import { openBeforeCheckIn, useCheckInGate } from "./useCheckInGate";

beforeEach(() => { sessionStorage.clear(); localStorage.clear(); clearPhotos(); api.loadAttendanceFacePhoto.mockResolvedValue(null); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); [...Object.values(api), ...Object.values(photos)].forEach((mock) => mock.mockReset()); });

it("waits for the check-in, and opens the moment it is made", async () => {
  api.loadAttendanceGate.mockResolvedValue({ waiting: true, on: true, day: "2026-12-25" });
  const { result } = renderHook(() => useCheckInGate("me", "/tasks"));
  expect(result.current).toEqual({ ready: false, waiting: false });
  await waitFor(() => expect(result.current).toEqual({ ready: true, waiting: true }));
  api.loadAttendanceGate.mockResolvedValue({ waiting: false, on: true, day: "2026-12-25" });
  act(() => { window.dispatchEvent(new Event("jewelos-attendance-punched")); });
  await waitFor(() => expect(result.current.waiting).toBe(false));
  // The next page of the same tab does not wait for the answer again.
  expect(renderHook(() => useCheckInGate("me", "/tasks")).result.current.ready).toBe(true);
});

it("does not close a page someone is working in when a new day begins", async () => {
  api.loadAttendanceGate.mockResolvedValue({ waiting: false, on: true, day: null });
  const { result, rerender } = renderHook(({ path }) => useCheckInGate("me", path), { initialProps: { path: "/tasks" } });
  await waitFor(() => expect(result.current.ready).toBe(true));
  api.loadAttendanceGate.mockResolvedValue({ waiting: true, on: true, day: null });
  await act(async () => { window.dispatchEvent(new Event("jewelos-attendance-punched")); });
  expect(result.current.waiting).toBe(false);
  rerender({ path: "/crm" });
  await waitFor(() => expect(result.current.waiting).toBe(true));
});

it("stays open when the answer cannot be read, and never closes Attendance, Leave or Training Videos", async () => {
  api.loadAttendanceGate.mockRejectedValue(new Error("offline"));
  const { result } = renderHook(() => useCheckInGate("me", "/"));
  await waitFor(() => expect(result.current).toEqual({ ready: true, waiting: false }));
  expect((["attendance", "availability", "training"] as const).every(openBeforeCheckIn)).toBe(true);
  expect((["home", "checklist_tasks", "crm", "calls", "settings", "ask_kiara"] as const).some(openBeforeCheckIn)).toBe(false);
});

it("sends the phone's clock and the same id every time, and says nothing about the position in a browser", async () => {
  const [first, second] = [await phoneFacts(), await phoneFacts()];
  expect(Math.abs(Date.parse(first.clock) - Date.now())).toBeLessThan(2000);
  expect(first.id).toMatch(/^[0-9a-f-]{36}$/);
  expect(second.id).toBe(first.id);
  expect("mock" in first).toBe(false);
});

it("tries a face check file again before giving up", async () => {
  const get = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue(new Response("model"));
  vi.stubGlobal("fetch", get);
  expect(await (await modelFile("/a.json")).text()).toBe("model");
  expect(get).toHaveBeenCalledTimes(2);
});

const alert = { id: "a", user_id: "u", name: "Asha Demo", branch: "Bandra", kind: "clock_changed", severity: "critical", punch: "in", at: "2026-12-25T05:00:00Z", tries: 2, details: { off_seconds: -7200 }, latitude: 19.0596, longitude: 72.8295, accuracy: 10, check: null, accepted: false, mine: false, checked_at: null, checked_by: null, note: null };
it("lists an alert with its place and marks it as checked", async () => {
  api.loadAttendanceAlerts.mockResolvedValue({ open: 1, alerts: [alert] });
  api.checkAttendanceAlert.mockResolvedValue(null);
  render(<Audit />);
  expect(await screen.findByText("Phone time was changed")).toBeTruthy();
  expect(screen.getByText("Phone was 2 hours behind")).toBeTruthy();
  expect(screen.getByRole("link").getAttribute("href")).toContain("query=19.059600%2C72.829500");
  fireEvent.click(screen.getByRole("button", { name: /^Mark as checked/ }));
  fireEvent.change(screen.getByLabelText("Note (optional)"), { target: { value: "Spoke to her" } });
  fireEvent.click(screen.getAllByRole("button", { name: "Mark as checked" }).at(-1) as HTMLElement);
  await waitFor(() => expect(api.checkAttendanceAlert).toHaveBeenCalledWith("a", "Spoke to her"));
});

it("shows who changed what, before and after", async () => {
  api.loadAttendanceAlerts.mockResolvedValue({ open: 0, alerts: [] });
  api.loadAttendanceHistory.mockResolvedValue({ more: false, rows: [{ id: "h", at: "2026-12-25T06:00:00Z", action: "attendance_request_approved", module: "attendance", actor_id: "hr", actor: "Neha HR", person_id: "u", person: "Asha Demo",
    old: { status: "pending", work_date: "2026-12-24", check_in_at: "2026-12-24T05:30:00Z" }, new: { status: "approved", work_date: "2026-12-24", check_in_at: "2026-12-24T04:30:00Z" } }] });
  render(<Audit />);
  fireEvent.click(screen.getByText("Change history"));
  expect(await screen.findByText("Approved a request")).toBeTruthy();
  expect(screen.getByText(/Neha HR/)).toBeTruthy();
  expect(screen.getByText(/11:00 am/).className).toContain("line-through");
  expect(screen.getByText(/10:00 am/)).toBeTruthy();
  expect(screen.getByText("Work date")).toBeTruthy();
});

it("shows a photo instead of initials, asks for people together, and removes it again", async () => {
  photos.loadProfilePhotos.mockResolvedValue({ u: "data:image/jpeg;base64,abc" });
  photos.saveProfilePhoto.mockResolvedValue(undefined);
  const { container } = render(<><PersonAvatar id="u" name="Asha Demo" /><PersonAvatar id="v" name="Ravi Demo" /><ProfilePhotoButtons profileId="u" /></>);
  expect(screen.getByText("AD")).toBeTruthy();
  await waitFor(() => expect(container.querySelector("img")?.getAttribute("src")).toBe("data:image/jpeg;base64,abc"));
  expect(photos.loadProfilePhotos.mock.calls).toEqual([[["u", "v"]]]);
  expect(screen.getByText("RD")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Remove photo" }));
  await waitFor(() => expect(screen.getByText("AD")).toBeTruthy());
  expect(photos.saveProfilePhoto).toHaveBeenCalledWith(null);
});
