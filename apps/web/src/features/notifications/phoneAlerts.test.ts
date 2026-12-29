// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ signOut: vi.fn(), revokeOther: vi.fn(), registerPushDevice: vi.fn(), unregisterPushDevice: vi.fn(), sendNativeCalls: vi.fn(), version: vi.fn(() => 4), overlay: vi.fn(() => null) }));
vi.mock("@jewelos/api-client", () => ({ supabase: { auth: { signOut: api.signOut } }, supabasePublicConfig: { url: "https://abc.supabase.co", anonKey: "public-anon-key-0123456789" } }));
vi.mock("@jewelos/data/notifications/phoneAlerts", () => ({ registerPushDevice: api.registerPushDevice, revokeOtherAlertRegistrations: api.revokeOther, unregisterPushDevice: api.unregisterPushDevice }));
vi.mock("@/features/calling/nativeCalls", () => ({ sendNativeCalls: api.sendNativeCalls, nativeCallsVersion: api.version, overlayBridge: api.overlay }));

import { phoneAlertsAvailable, signOutOtherDevices, startPhoneAlerts, stopPhoneAlerts } from "./phoneAlerts";

const status = (deviceId: string | null) => ({ installation_id: "11111111-1111-4111-8111-111111111111", device_id: deviceId, notifications: true, battery: true });

beforeEach(() => { window.localStorage.clear(); });
afterEach(() => { vi.clearAllMocks(); api.version.mockReturnValue(4); });

describe("phone alerts", () => {
  it("needs the Android app 4, outside the floating call card", () => {
    expect(phoneAlertsAvailable()).toBe(true);
    api.version.mockReturnValue(3);
    expect(phoneAlertsAvailable()).toBe(false);
  });

  it("registers the phone once per person and hands the device secret to the app", async () => {
    api.sendNativeCalls.mockImplementation(async (kind: string) => kind === "alerts.status" ? status(null) : status("d1"));
    api.registerPushDevice.mockResolvedValue({ deviceId: "d1", secret: "a".repeat(64) });
    await startPhoneAlerts("me");
    expect(api.registerPushDevice).toHaveBeenCalledWith("11111111-1111-4111-8111-111111111111");
    expect(api.sendNativeCalls).toHaveBeenCalledWith("alerts.register", { url: "https://abc.supabase.co", anonKey: "public-anon-key-0123456789", deviceId: "d1", secret: "a".repeat(64) });
    api.sendNativeCalls.mockImplementation(async () => status("d1"));
    await startPhoneAlerts("me");
    expect(api.registerPushDevice).toHaveBeenCalledTimes(1);
    await startPhoneAlerts("someone-else");
    expect(api.registerPushDevice).toHaveBeenCalledTimes(2);
  });

  it("ends other sessions before revoking their alert registrations", async () => {
    api.sendNativeCalls.mockResolvedValue(status("current-device"));
    api.signOut.mockResolvedValue({ error: null });
    api.revokeOther.mockResolvedValue(undefined);
    await signOutOtherDevices();
    expect(api.signOut).toHaveBeenCalledWith({ scope: "others" });
    expect(api.revokeOther).toHaveBeenCalledWith({ deviceId: "current-device", endpoint: null });
    expect(api.revokeOther.mock.invocationCallOrder[0]).toBeGreaterThan(api.signOut.mock.invocationCallOrder[0]!);
  });

  it("unregisters on sign-out", async () => {
    api.sendNativeCalls.mockResolvedValue(status("d1"));
    api.unregisterPushDevice.mockResolvedValue(undefined);
    await stopPhoneAlerts();
    expect(api.unregisterPushDevice).toHaveBeenCalledWith("11111111-1111-4111-8111-111111111111");
    expect(api.sendNativeCalls).toHaveBeenCalledWith("alerts.unregister");
  });
});
