// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ key: vi.fn(), register: vi.fn(), unregister: vi.fn(), version: vi.fn(() => 0) }));
vi.mock("@jewelos/data/notifications/browserAlerts", () => ({ loadBrowserAlertKey: api.key, registerBrowserAlerts: api.register, unregisterBrowserAlerts: api.unregister }));
vi.mock("@/features/calling/nativeCalls", () => ({ nativeCallsVersion: api.version }));

import { browserAlertState, resumeBrowserAlerts, stopBrowserAlerts, turnOnBrowserAlerts } from "./browserAlerts";

let current: object | null; let permission: string; const unsubscribe = vi.fn(async () => { current = null; return true; });
const sub = { endpoint: "https://web.push.apple.com/a", unsubscribe, toJSON: () => ({ endpoint: "https://web.push.apple.com/a", keys: { p256dh: "p", auth: "a" } }) };
beforeEach(() => {
  window.localStorage.clear(); current = null; permission = "default";
  const registration = { pushManager: { getSubscription: async () => current, subscribe: async () => { current = sub; return sub; } } };
  vi.stubGlobal("PushManager", class {});
  vi.stubGlobal("Notification", { get permission() { return permission; }, requestPermission: async () => { if (permission === "default") permission = "granted"; return permission; } });
  Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: { register: async () => registration, ready: Promise.resolve(registration), getRegistration: async () => registration } });
  api.key.mockResolvedValue("AQID"); api.register.mockResolvedValue(undefined); api.unregister.mockResolvedValue(undefined); api.version.mockReturnValue(0);
});
afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); });

it("turns on after the person allows it, and signs out cleanly", async () => {
  expect(await browserAlertState("me")).toBe("off");
  expect(await turnOnBrowserAlerts("me")).toBe("on");
  expect(api.register).toHaveBeenCalledWith({ endpoint: "https://web.push.apple.com/a", p256dh: "p", auth: "a" });
  expect(await browserAlertState("me")).toBe("on");
  await stopBrowserAlerts();
  expect(api.unregister).toHaveBeenCalledWith("https://web.push.apple.com/a"); expect(unsubscribe).toHaveBeenCalled();
  expect(await browserAlertState("me")).toBe("off");
});

it("follows the person who is signed in now, without asking", async () => {
  await turnOnBrowserAlerts("me");
  await resumeBrowserAlerts("me"); expect(api.register).toHaveBeenCalledTimes(1);
  await resumeBrowserAlerts("other"); expect(api.register).toHaveBeenCalledTimes(2);
  expect(await browserAlertState("me")).toBe("off");
});

it("registers a browser that already allows notifications by itself", async () => {
  permission = "granted"; await resumeBrowserAlerts("me");
  expect(await browserAlertState("me")).toBe("on");
});

it("never registers a browser that was not allowed, or the Android app", async () => {
  await resumeBrowserAlerts("me"); expect(api.register).not.toHaveBeenCalled();
  permission = "denied";
  expect(await browserAlertState("me")).toBe("blocked"); expect(await turnOnBrowserAlerts("me")).toBe("blocked");
  api.version.mockReturnValue(4); expect(await browserAlertState("me")).toBe("unavailable");
  expect(api.register).not.toHaveBeenCalled();
});

it("says so when sending was not started by the administrator", async () => {
  api.key.mockResolvedValue(null);
  await expect(turnOnBrowserAlerts("me")).rejects.toThrow("not started yet");
});
