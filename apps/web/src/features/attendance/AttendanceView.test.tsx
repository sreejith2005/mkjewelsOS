// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AttendanceHome } from "@jewelos/core/attendance";
const api = vi.hoisted(() => ({ loadAttendancePunches: vi.fn(), loadAttendanceDays: vi.fn(), attendancePunch: vi.fn(), loadAttendanceFaceState: vi.fn(), registerAttendanceFace: vi.fn(), loadAttendanceFaceReview: vi.fn(), loadAttendanceFacePhoto: vi.fn(), decideAttendanceFace: vi.fn(), markAttendanceFaceCheckSeen: vi.fn(), loadAttendanceRegister: vi.fn(), loadAttendanceRequests: vi.fn(), decideAttendanceRequest: vi.fn(), saveAttendanceRequest: vi.fn(), cancelAttendanceRequest: vi.fn() }));
vi.mock("@jewelos/data/attendance/api", () => ({ ...api, ATTENDANCE_PUNCHED: "jewelos-attendance-punched" }));
vi.mock("@jewelos/data/profile/photos", () => ({ loadProfilePhotos: vi.fn().mockResolvedValue({}), saveProfilePhoto: vi.fn() }));
const engine = vi.hoisted(() => ({ loadFaceEngine: vi.fn(), readFace: vi.fn(), takeFrame: vi.fn() }));
vi.mock("./faceEngine", async (original) => ({ ...await original<typeof import("./faceEngine")>(), ...engine }));
import { within as inTime } from "./faceEngine";
import { fittingZoom, metresPerPixel } from "./StreetMap";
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
const PHONE = expect.objectContaining({ clock: expect.any(String) as string, phone: false });
const NO_FACE = { mode: "off", mine: "none", reviewer: false, to_review: 0 };
const confirmIn = async () => fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: /^(Check in|Take selfie and check in)$/ }));
beforeEach(() => { api.loadAttendanceFaceState.mockResolvedValue(NO_FACE); api.loadAttendanceFacePhoto.mockResolvedValue(null); api.loadAttendanceDays.mockResolvedValue({ user: { id: "me", name: "Riya" }, days: [] }); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); Object.values(api).forEach((mock) => mock.mockReset()); });

it("checks in with the phone's place when the person is inside the radius", async () => {
  at(19.0597, 72.8296);
  api.attendancePunch.mockResolvedValue({ kind: "in", at: new Date().toISOString(), place: "office", distance_m: 12, late: false, location: "Bandra Store" });
  render(<Today home={home()} onChanged={vi.fn()} onGo={vi.fn()} />);
  expect(await screen.findByText("You are at Bandra Store")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Check in" }));
  await confirmIn();
  await waitFor(() => expect(api.attendancePunch).toHaveBeenCalledWith("in", 19.0597, 72.8296, 10, undefined, undefined, PHONE));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});

it("keeps Check in off outside the radius unless visits are allowed, and then asks why", async () => {
  at(19.2, 72.9);
  const view = render(<Today home={home()} onChanged={vi.fn()} onGo={vi.fn()} />);
  expect(await screen.findByText(/Move closer to check in/)).toBeTruthy();
  expect((screen.getByRole("button", { name: "Check in" }) as HTMLButtonElement).disabled).toBe(true);
  view.rerender(<Today home={home({ rule: { check_mode: "assigned", allow_outside: true, must_check_in: true } })} onChanged={vi.fn()} onGo={vi.fn()} />);
  fireEvent.click(screen.getByRole("button", { name: "Check in" }));
  const sheet = within(await screen.findByRole("dialog"));
  expect((sheet.getByRole("button", { name: "Check in" }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(sheet.getByLabelText(/^Reason/), { target: { value: "Client visit" } });
  fireEvent.change(sheet.getByLabelText("Remarks"), { target: { value: "Andheri" } });
  api.attendancePunch.mockResolvedValue({ kind: "in", at: new Date().toISOString(), place: "outside", distance_m: null, late: false, location: null });
  await confirmIn();
  await waitFor(() => expect(api.attendancePunch).toHaveBeenCalledWith("in", 19.2, 72.9, 10, "Client visit: Andheri", undefined, PHONE));
});

it("shows no check-in to someone left out of it", async () => {
  render(<Today home={home({ can: { check_in: false, view_team: true, review: false, manage: false, payroll: false }, rule: { check_mode: "assigned", allow_outside: false, must_check_in: false, skipped: true } })} onChanged={vi.fn()} onGo={vi.fn()} />);
  expect(await screen.findByRole("button", { name: "Apply leave" })).toBeTruthy();
  for (const text of [/check/i, "Regularize", "Today's punches", "My days"]) expect(screen.queryAllByText(text).filter((node) => text !== "My days" || node.tagName !== "SPAN")).toEqual([]);
});

describe("face check", () => {
  const shot = { descriptor: Array.from({ length: 128 }, () => 0.1), photo: "photo" };
  const camera = (allowed = true) => {
    const stop = vi.fn();
    vi.stubGlobal("navigator", { ...window.navigator, geolocation: { getCurrentPosition: (done: (position: unknown) => void) => done({ coords: { latitude: 19.0597, longitude: 72.8296, accuracy: 10 } }) },
      mediaDevices: { getUserMedia: allowed ? vi.fn().mockResolvedValue({ getTracks: () => [{ stop }] }) : vi.fn().mockRejectedValue(new DOMException("no", "NotAllowedError")) } });
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
    vi.spyOn(HTMLVideoElement.prototype, "videoWidth", "get").mockReturnValue(640);
    return stop;
  };
  beforeEach(() => { engine.loadFaceEngine.mockResolvedValue({}); engine.readFace.mockResolvedValue(shot); engine.takeFrame.mockReturnValue({}); });
  afterEach(() => vi.restoreAllMocks());

  it("asks for agreement, registers the face once and checks in with the same picture", async () => {
    const stop = camera();
    api.loadAttendanceFaceState.mockResolvedValue({ ...NO_FACE, mode: "require" });
    api.attendancePunch.mockResolvedValue({ kind: "in", at: new Date().toISOString(), place: "office", distance_m: 1, late: false, location: "Bandra Store", face: "waiting" });
    render(<Today home={home()} onChanged={vi.fn()} onGo={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Check in" }));
    const agree = await screen.findByRole("button", { name: "I agree, open the camera" });
    expect(navigator.mediaDevices.getUserMedia).not.toHaveBeenCalled();
    fireEvent.click(agree);
    await waitFor(() => expect((screen.getByRole("button", { name: "Take selfie and check in" }) as HTMLButtonElement).disabled).toBe(false));
    await confirmIn();
    await waitFor(() => expect(api.attendancePunch).toHaveBeenCalledWith("in", 19.0597, 72.8296, 10, undefined, shot, PHONE), { timeout: 3000 });
    expect(api.registerAttendanceFace).toHaveBeenCalledWith([shot, shot, shot]);
    await waitFor(() => expect(stop).toHaveBeenCalled());
  });

  it("saves the face from the first picture even when the extra pictures fail or show someone else", async () => {
    camera();
    engine.readFace.mockReset();
    engine.readFace.mockResolvedValueOnce(shot).mockRejectedValueOnce(new Error("No face found.")).mockResolvedValueOnce({ ...shot, descriptor: shot.descriptor.map(() => 0.9) });
    api.loadAttendanceFaceState.mockResolvedValue({ ...NO_FACE, mode: "require" });
    api.attendancePunch.mockResolvedValue({ kind: "in", at: new Date().toISOString(), place: "office", distance_m: 1, late: false, location: "Bandra Store", face: "waiting" });
    render(<Today home={home()} onChanged={vi.fn()} onGo={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Check in" }));
    fireEvent.click(await screen.findByRole("button", { name: "I agree, open the camera" }));
    await waitFor(() => expect((screen.getByRole("button", { name: "Take selfie and check in" }) as HTMLButtonElement).disabled).toBe(false));
    await confirmIn();
    await waitFor(() => expect(api.registerAttendanceFace).toHaveBeenCalledWith([shot]), { timeout: 3000 });
  });

  it("does not ask the phone for its place again after the selfie", async () => {
    camera();
    api.loadAttendanceFaceState.mockResolvedValue({ ...NO_FACE, mode: "require", mine: "approved" });
    api.attendancePunch.mockResolvedValue({ kind: "in", at: new Date().toISOString(), place: "office", distance_m: 1, late: false, location: "Bandra Store", face: "matched" });
    render(<Today home={home()} onChanged={vi.fn()} onGo={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Check in" }));
    await waitFor(() => expect((screen.getByRole("button", { name: "Take selfie and check in" }) as HTMLButtonElement).disabled).toBe(false));
    const never = vi.fn(); // GPS that never answers
    (navigator.geolocation as unknown as { getCurrentPosition: unknown }).getCurrentPosition = never;
    await confirmIn();
    await waitFor(() => expect(api.attendancePunch).toHaveBeenCalled());
    expect(never).not.toHaveBeenCalled();
  });

  it("gives up on work that never ends", async () => {
    await expect(inTime(new Promise(() => undefined), 0.01, "too long")).rejects.toThrow("too long");
    await expect(inTime(Promise.resolve(3), 1, "too long")).resolves.toBe(3);
  });

  it("keeps the screen open with the reason when the face does not match", async () => {
    camera();
    api.loadAttendanceFaceState.mockResolvedValue({ ...NO_FACE, mode: "require", mine: "approved" });
    api.attendancePunch.mockRejectedValue(new Error("This does not look like your registered face."));
    render(<Today home={home()} onChanged={vi.fn()} onGo={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Check in" }));
    await waitFor(() => expect((screen.getByRole("button", { name: "Take selfie and check in" }) as HTMLButtonElement).disabled).toBe(false));
    await confirmIn();
    expect(await screen.findByText(/does not look like your registered face/)).toBeTruthy();
    expect(api.registerAttendanceFace).not.toHaveBeenCalled();
  });

  it("does not check in without the camera, and needs none from an excused person", async () => {
    camera(false);
    api.loadAttendanceFaceState.mockResolvedValue({ ...NO_FACE, mode: "record", mine: "approved" });
    const view = render(<Today home={home()} onChanged={vi.fn()} onGo={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Check in" }));
    expect(await screen.findByText(/The camera is blocked/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Take selfie and check in" })).toBeNull();
    view.unmount();
    api.loadAttendanceFaceState.mockResolvedValue({ ...NO_FACE, mode: "record", mine: "excused" });
    render(<Today home={home()} onChanged={vi.fn()} onGo={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Check in" }));
    expect(within(await screen.findByRole("dialog")).queryByLabelText("Camera")).toBeNull();
  });

  it("shows faces to review only to reviewers while the check is on", async () => {
    api.loadAttendanceRegister.mockResolvedValue({ from: "", to: "", people: [] });
    api.loadAttendanceFaceReview.mockResolvedValue({ status: null, checks: [], waiting: [{ user_id: "u", name: "Asha Demo", branch: "Bandra Store", at: new Date().toISOString() }] });
    api.loadAttendanceFacePhoto.mockResolvedValue("abcd");
    const view = render(<Team home={home()} onChanged={vi.fn()} />);
    await screen.findByText("Nobody to show");
    expect(api.loadAttendanceFaceReview).not.toHaveBeenCalled();
    view.unmount();
    api.loadAttendanceFaceState.mockResolvedValue({ mode: "require", mine: "approved", reviewer: true, to_review: 1 });
    render(<Team home={home()} onChanged={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Approve Asha Demo's face" }));
    await waitFor(() => expect(api.decideAttendanceFace).toHaveBeenCalledWith("u", "approve"));
  });
});

it("zooms the map to show the whole circle, and does not chase someone kilometres away", () => {
  const zoom = fittingZoom(place, place, 360, 250);
  expect(place.radius_m / metresPerPixel(place.latitude, zoom)).toBeLessThan(125);
  expect(fittingZoom({ ...place, radius_m: 1000 }, null, 360, 250)).toBeLessThan(zoom);
  expect(fittingZoom(place, { latitude: 19.3, longitude: 72.9 }, 360, 250)).toBe(zoom);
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

it("starts a Process Coordinator on today and their own departments, with everyone one press away", async () => {
  const totals = { present: 0, half_day: 0, short: 0, missing_out: 0, absent: 0, no_record: 0, leave: 0, half_leave: 0, week_off: 0, holiday: 0, late: 0, off_day_worked: 0, outside: 0, minutes: 0 };
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
  const person = (name: string, mine: boolean) => ({ id: name, name, code: null, branch: "Bandra Store", department: "Sales", mine, totals, days: [{ day: today, status: "not_yet", off: null, in: null, out: null, minutes: null, late: false, place: null, regularized: false }] });
  api.loadAttendanceRegister.mockResolvedValue({ from: today, to: today, people: [person("Asha Demo", true), person("Bina Demo", false)] });
  const me = home();
  const view = render(<Team home={{ ...me, can: { ...me.can, coordinates: true } }} onChanged={vi.fn()} />);
  expect(await screen.findByText("Asha Demo")).toBeTruthy();
  expect(api.loadAttendanceRegister).toHaveBeenCalledWith(today, today, null);
  expect(screen.queryByText("Bina Demo")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Everyone" }));
  expect(screen.getByText("Bina Demo")).toBeTruthy();
  view.unmount();
  render(<Team home={me} onChanged={vi.fn()} />);
  expect(await screen.findByText("Bina Demo")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "My departments" })).toBeNull();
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
