// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ reportCallPhone: vi.fn(), version: 0, status: vi.fn() }));
vi.mock("@jewelos/data/customers/calling", () => ({ reportCallPhone: api.reportCallPhone }));
vi.mock("./nativeCalls", () => ({ nativeCallsVersion: () => api.version, sendNativeCalls: api.status }));
import { reportThisPhone } from "./phoneStatus";

const agent = (value: string) => vi.spyOn(navigator, "userAgent", "get").mockReturnValue(value);
const allowed = { incoming: true, pending: 0, whatsapp: true, popup: true, recorder: "ok",
  permissions: { call: true, phone_state: true, call_log: true, recordings: false }, access: { notifications: true, overlay: true } };

beforeEach(() => { window.localStorage.clear(); api.version = 0; api.reportCallPhone.mockResolvedValue(undefined); });
afterEach(() => { vi.restoreAllMocks(); vi.clearAllMocks(); });

describe("what this phone allows, for Team > Phones (migration 0633)", () => {
  it("the Android app says which steps are allowed, once until something changes", async () => {
    agent("Mozilla/5.0 (Linux; Android 14) JewelOSApp/1"); api.version = 5; api.status.mockResolvedValue(allowed);
    await reportThisPhone("p1"); await reportThisPhone("p1");
    expect(api.reportCallPhone).toHaveBeenCalledTimes(1);
    expect(api.reportCallPhone).toHaveBeenCalledWith({ deviceId: expect.any(String), kind: "android_app", appVersion: 5,
      setup: { calls: true, recordings: false, whatsapp: true, popup: true, recorder: true } });
    api.status.mockResolvedValue({ ...allowed, permissions: { ...allowed.permissions, recordings: true } });
    await reportThisPhone("p1");
    expect(api.reportCallPhone).toHaveBeenCalledTimes(2);
    expect(api.reportCallPhone.mock.calls[1]![0].deviceId).toBe(api.reportCallPhone.mock.calls[0]![0].deviceId);
    // Another person signing in on the same phone is told apart.
    await reportThisPhone("p2");
    expect(api.reportCallPhone).toHaveBeenCalledTimes(3);
  });
  it("an old app and phone browsers say only what they are; a computer is a computer", async () => {
    agent("Mozilla/5.0 (Linux; Android 12) JewelOSApp/1"); api.version = 2;
    await reportThisPhone("p1");
    expect(api.status).not.toHaveBeenCalled();
    expect(api.reportCallPhone).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "android_app", appVersion: 2, setup: {} }));
    api.version = 0;
    agent("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/604.1");
    await reportThisPhone("p1");
    expect(api.reportCallPhone).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "iphone", appVersion: null, setup: {} }));
    agent("Mozilla/5.0 (Linux; Android 14) Chrome/130");
    await reportThisPhone("p1");
    expect(api.reportCallPhone).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "android_browser" }));
    agent("Mozilla/5.0 (Windows NT 10.0) Chrome/130");
    await reportThisPhone("p1");
    expect(api.reportCallPhone).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "computer", appVersion: null, setup: {} }));
  });
  it("tries again next time when it could not be sent, and never fails the page", async () => {
    agent("Mozilla/5.0 (iPhone) Safari/604.1");
    api.reportCallPhone.mockRejectedValueOnce(new Error("offline"));
    await expect(reportThisPhone("p1")).resolves.toBeUndefined();
    await reportThisPhone("p1");
    expect(api.reportCallPhone).toHaveBeenCalledTimes(2);
  });
});
