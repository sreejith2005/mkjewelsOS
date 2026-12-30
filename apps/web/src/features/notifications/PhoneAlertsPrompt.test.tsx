// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ app: vi.fn(() => false), start: vi.fn(), status: vi.fn(), state: vi.fn(), started: vi.fn(), turnOn: vi.fn(), send: vi.fn() }));
vi.mock("./phoneAlerts", () => ({ phoneAlertsAvailable: api.app, startPhoneAlerts: api.start, phoneAlertsStatus: api.status }));
vi.mock("./browserAlerts", () => ({ browserAlertState: api.state, browserAlertsStarted: api.started, turnOnBrowserAlerts: api.turnOn }));
vi.mock("@/features/calling/nativeCalls", () => ({ sendNativeCalls: api.send, onPhoneReturn: (look: () => void) => {
  const back = () => { window.setTimeout(look, 0); };
  document.addEventListener("visibilitychange", back); window.addEventListener("focus", back);
  return () => { document.removeEventListener("visibilitychange", back); window.removeEventListener("focus", back); };
} }));
import { PhoneAlertsPrompt } from "./PhoneAlertsPrompt";

const open = async () => { render(<PhoneAlertsPrompt profileId="me" />); await act(async () => { await vi.advanceTimersByTimeAsync(1_600); }); };
beforeEach(() => { vi.useFakeTimers(); window.localStorage.clear(); api.app.mockReturnValue(false); api.start.mockResolvedValue(null); api.started.mockResolvedValue(true); });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.clearAllMocks(); });

it("says nothing when alerts are on, or before the administrator started them", async () => {
  api.state.mockResolvedValue("on"); await open(); expect(screen.queryByRole("heading")).toBeNull(); cleanup();
  api.state.mockResolvedValue("off"); api.started.mockResolvedValue(false); await open(); expect(screen.queryByRole("heading")).toBeNull();
});

it("asks a browser for its permission with one press, then goes away", async () => {
  api.state.mockResolvedValue("off"); api.turnOn.mockResolvedValue("on");
  await open();
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Allow" })); });
  expect(api.turnOn).toHaveBeenCalledWith("me"); expect(screen.queryByRole("heading")).toBeNull();
});

it("shows advice without a button at most once a week", async () => {
  api.state.mockResolvedValue("blocked"); await open();
  expect(screen.getByRole("heading", { name: "Notifications are blocked" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Not now" })); cleanup();
  await open(); expect(screen.queryByRole("heading")).toBeNull();
});

it("in the Android app registers by itself and takes the person straight to the setting that is missing", async () => {
  api.app.mockReturnValue(true); api.start.mockResolvedValue({ notifications: false, battery: true }); api.send.mockResolvedValue({});
  await open();
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Open settings" })); });
  expect(api.send).toHaveBeenCalledWith("calls.access", { what: "app" });
});

it("asks to run in the background, then for the phone maker's own list where there is one (app 6)", async () => {
  api.app.mockReturnValue(true); api.send.mockResolvedValue({});
  api.start.mockResolvedValue({ notifications: true, battery: false, autostart: "ask" });
  await open();
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Allow" })); });
  expect(api.send).toHaveBeenLastCalledWith("calls.access", { what: "battery" });
  api.start.mockResolvedValue({ notifications: true, battery: true, autostart: "ask" });
  await act(async () => { document.dispatchEvent(new Event("visibilitychange")); await vi.advanceTimersByTimeAsync(1); });
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Open the list" })); });
  expect(api.send).toHaveBeenLastCalledWith("calls.access", { what: "autostart" });
  api.start.mockResolvedValue({ notifications: true, battery: true, autostart: "opened" });
  await act(async () => { document.dispatchEvent(new Event("visibilitychange")); await vi.advanceTimersByTimeAsync(1); });
  expect(screen.queryByRole("heading")).toBeNull();
});

it("goes away when Android's own question over the app is answered: the page was never hidden", async () => {
  api.app.mockReturnValue(true); api.send.mockResolvedValue({}); api.start.mockResolvedValue({ notifications: true, battery: false, autostart: "not_needed" });
  await open();
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Allow" })); });
  expect(screen.getByRole("heading", { name: "Keep JewelOS running" })).toBeTruthy();
  api.start.mockResolvedValue({ notifications: true, battery: true, autostart: "not_needed" });
  await act(async () => { window.dispatchEvent(new Event("focus")); await vi.advanceTimersByTimeAsync(1); });
  expect(screen.queryByRole("heading")).toBeNull();
});

it("... also on a phone that gives no sign when the question closes", async () => {
  api.app.mockReturnValue(true); api.send.mockResolvedValue({}); api.start.mockResolvedValue({ notifications: true, battery: false, autostart: "not_needed" });
  await open();
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Allow" })); });
  api.start.mockResolvedValue({ notifications: true, battery: true, autostart: "not_needed" });
  await act(async () => { await vi.advanceTimersByTimeAsync(3_100); });
  expect(screen.queryByRole("heading")).toBeNull();
  const asked = api.start.mock.calls.length;
  await act(async () => { await vi.advanceTimersByTimeAsync(120_000); });
  expect(api.start.mock.calls.length).toBe(asked);
});

it("does not ask again the same day after Not now, and never once the phone allows it", async () => {
  api.app.mockReturnValue(true); api.start.mockResolvedValue({ notifications: true, battery: false, autostart: "not_needed" });
  await open(); fireEvent.click(screen.getByRole("button", { name: "Not now" })); cleanup();
  await open(); expect(screen.queryByRole("heading")).toBeNull(); cleanup();
  vi.setSystemTime(Date.now() + 86_400_001);
  await open(); expect(screen.getByRole("heading", { name: "Keep JewelOS running" })).toBeTruthy(); cleanup();
  api.start.mockResolvedValue({ notifications: true, battery: true, autostart: "not_needed" });
  await open(); expect(screen.queryByRole("heading")).toBeNull();
});
