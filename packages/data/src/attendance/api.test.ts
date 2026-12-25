import { beforeEach, expect, it, vi } from "vitest";
const rpc = vi.hoisted(() => vi.fn());
vi.mock("@jewelos/api-client/client", () => ({ getSupabase: () => ({ rpc }) }));
import { attendancePunch, loadAttendanceGate, loadCheckInRule, saveCheckInSkip } from "./api";

const phone = { clock: "2026-12-25T05:00:00.000Z", phone: true };
beforeEach(() => rpc.mockReset());

it("sends what the phone says with the check-in", async () => {
  rpc.mockResolvedValue({ data: { kind: "in" }, error: null });
  await attendancePunch("in", 19, 72, 10, undefined, undefined, phone);
  expect(rpc).toHaveBeenCalledWith("attendance_punch", expect.objectContaining({ p_device: phone }));
});
it("still checks in before migration 0620 is applied, and only then leaves the phone out", async () => {
  rpc.mockResolvedValueOnce({ data: null, error: { code: "PGRST202", message: "no function" } }).mockResolvedValueOnce({ data: { kind: "in" }, error: null });
  await expect(attendancePunch("in", 19, 72, 10, undefined, undefined, phone)).resolves.toEqual({ kind: "in" });
  expect(rpc.mock.calls[1]?.[1]).not.toHaveProperty("p_device");
  rpc.mockReset().mockResolvedValue({ data: null, error: { code: "42501", message: "no" } });
  await expect(attendancePunch("in", 19, 72, 10, undefined, undefined, phone)).rejects.toMatchObject({ code: "42501" });
  expect(rpc).toHaveBeenCalledTimes(1);
});
it("gives the reason of a refusal", async () => {
  rpc.mockResolvedValue({ data: { refused: true, reason: "clock", message: "The date or time on this phone is wrong." }, error: null });
  await expect(attendancePunch("in", 19, 72, 10)).rejects.toThrow("The date or time on this phone is wrong.");
  rpc.mockResolvedValue({ data: { refused: true, tries_left: 3, reason: "face" }, error: null });
  await expect(attendancePunch("in", 19, 72, 10)).rejects.toThrow("does not look like your registered face");
});
it("keeps the app open when the rule cannot be read", async () => {
  rpc.mockResolvedValue({ data: null, error: { code: "PGRST202" } });
  await expect(loadAttendanceGate()).resolves.toMatchObject({ waiting: false });
});
it("has no check-in rule before migration 0621, and names who is left out", async () => {
  rpc.mockResolvedValue({ data: null, error: { code: "PGRST202", message: "no function" } });
  await expect(loadCheckInRule()).resolves.toBeNull();
  rpc.mockResolvedValue({ data: null, error: { code: "42501", message: "no" } });
  await expect(loadCheckInRule()).rejects.toMatchObject({ code: "42501" });
  rpc.mockResolvedValue({ data: "id", error: null });
  await saveCheckInSkip({ kind: "designation", id: "d" });
  expect(rpc).toHaveBeenLastCalledWith("attendance_skip_save", { p_designation: "d" });
});
