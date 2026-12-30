// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ reportCallPhone: vi.fn(), reportCallPhoneFacts: vi.fn(), version: 0, status: vi.fn(), start: vi.fn(), problem: null as unknown }));
vi.mock("@jewelos/data/customers/calling", () => ({ reportCallPhone: api.reportCallPhone, reportCallPhoneFacts: api.reportCallPhoneFacts }));
vi.mock("@/features/notifications/phoneAlerts", () => ({ startPhoneAlerts: api.start }));
vi.mock("./nativeCalls", () => ({ nativeCallsVersion: () => api.version, sendNativeCalls: api.status, nativeCallsHealth: () => ({ answeredAt: null, problem: api.problem }) }));
import { readPhoneFacts, reportThisPhone, retryCallConnection } from "./phoneStatus";

const agent = (value: string) => vi.spyOn(navigator, "userAgent", "get").mockReturnValue(value);
const allowed = { incoming: true, pending: 0, whatsapp: true, popup: true, recorder: "ok",
  permissions: { call: true, phone_state: true, call_log: true, recordings: false }, access: { notifications: true, overlay: true } };

beforeEach(() => { window.localStorage.clear(); api.version = 0; api.problem = null; api.reportCallPhone.mockResolvedValue(undefined); api.reportCallPhoneFacts.mockResolvedValue(undefined); });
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

describe("what the phone says about itself, for Call Diagnostics (migration 0668)", () => {
  const own = { model: "SM-A356E", permissions: { call_log: "granted" }, sync: { ok_at: 1, waiting: 0, error: null } };
  const answers = (more: Record<string, unknown> = {}) => (kind: string) => Promise.resolve(({ "calls.status": allowed, "calls.diagnostics": own, "alerts.status": { device_id: "push-1", notifications: true, battery: false }, "calls.restart": { registered: true }, ...more } as Record<string, unknown>)[kind]);

  it("goes up when something changed, not each time a call or a minute passed", async () => {
    agent("Mozilla/5.0 (Linux; Android 15; SM-A356E Build/AP3A) JewelOSApp/1"); api.version = 8; api.status.mockImplementation(answers());
    await reportThisPhone("p1");
    expect(api.reportCallPhoneFacts).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ model: "SM-A356E", answered_ms: expect.any(Number) }), "push-1");
    api.status.mockImplementation(answers({ "calls.diagnostics": { ...own, sync: { ok_at: 2, waiting: 5, error: null } } }));
    await reportThisPhone("p1");
    expect(api.reportCallPhoneFacts).toHaveBeenCalledTimes(1);
    api.status.mockImplementation(answers({ "calls.diagnostics": { ...own, permissions: { call_log: "blocked" } } }));
    await reportThisPhone("p1");
    expect(api.reportCallPhoneFacts).toHaveBeenCalledTimes(2);
    await reportThisPhone("p1", true);
    expect(api.reportCallPhoneFacts).toHaveBeenCalledTimes(3);
  });
  it("an app before 8 is read through what it does say, and the rest stays open", async () => {
    agent("Mozilla/5.0 (Linux; Android 14; SM-A145F Build/UP1A; wv) AppleWebKit/537.36 JewelOSApp/1"); api.version = 6; api.status.mockImplementation(answers());
    const told = await readPhoneFacts();
    expect(told).toMatchObject({ pushDevice: "push-1", facts: { android: "14", model: "SM-A145F", bridge: 6, permissions: { call_log: "granted", recordings: "denied" }, background: { unrestricted: false }, service: { registered: true } } });
    expect(told!.facts.sim).toBeUndefined();
    expect(api.status).not.toHaveBeenCalledWith("calls.diagnostics");
  });
  it("adds what the page itself saw fail, when it is newer than what the app knows", async () => {
    agent("Mozilla/5.0 (Linux; Android 15) JewelOSApp/1"); api.version = 8; api.problem = { kind: "calls.status", code: "no_answer", at: 200 };
    api.status.mockImplementation(answers({ "calls.diagnostics": { ...own, error: { code: "no_dialer", kind: "calls.dial", at: 100 } } }));
    expect((await readPhoneFacts())!.facts.error).toMatchObject({ code: "no_answer" });
    api.status.mockImplementation(answers({ "calls.diagnostics": { ...own, error: { code: "no_dialer", kind: "calls.dial", at: 300 } } }));
    expect((await readPhoneFacts())!.facts.error).toMatchObject({ code: "no_dialer" });
  });
  it("Retry connection starts app 8's service, and registers an older or signed-out phone again", async () => {
    api.version = 8; api.status.mockImplementation(answers()); await retryCallConnection("p1");
    expect(api.status).toHaveBeenCalledWith("calls.restart"); expect(api.start).not.toHaveBeenCalled();
    api.status.mockImplementation(answers({ "calls.restart": { registered: false } })); await retryCallConnection("p1");
    expect(api.start).toHaveBeenCalledWith("p1", { force: true });
    api.start.mockClear(); api.version = 6; api.status.mockImplementation(answers()); await retryCallConnection("p1");
    expect(api.start).toHaveBeenCalledWith("p1", { force: true });
    api.status.mockRejectedValue(new Error("silent"));
    await expect(retryCallConnection("p1")).rejects.toThrow("silent");
  });
});
