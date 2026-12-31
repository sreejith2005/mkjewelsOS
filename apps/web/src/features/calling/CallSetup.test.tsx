// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CallSetupPrompt } from "./CallSetup";
import { phoneSetupSteps } from "./callSetupSteps";

const NONCE = "b".repeat(64);
type Sent = Record<string, unknown> & { kind: string; requestId: string };
let sent: Sent[] = [];

const allowed = { incoming: true, pending: 0, whatsapp: true, popup: true, recorder: "ok",
  permissions: { call: true, phone_state: true, call_log: true, recordings: true, contacts: true }, access: { notifications: true, overlay: true } };
const fresh = { incoming: false, pending: 0, whatsapp: false, popup: false,
  permissions: { call: false, phone_state: false, call_log: false, recordings: false, contacts: false }, access: { notifications: false, overlay: false } };

function inApp(version: number, status: () => unknown) {
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 JewelOSApp/1");
  Object.defineProperty(window, "__jewelosCallsVersion", { configurable: true, value: version });
  Object.defineProperty(window, "__jewelosCallsBridgeNonce", { configurable: true, value: NONCE });
  Object.defineProperty(window, "ReactNativeWebView", { configurable: true, value: { postMessage: (raw: string) => {
    const message = JSON.parse(raw) as Sent;
    sent.push(message);
    queueMicrotask(() => window.dispatchEvent(new CustomEvent("jewelos-calls", { detail: { kind: "calls.reply", requestId: message.requestId, ok: true, data: status() } })));
  } } });
}

afterEach(() => {
  cleanup(); vi.restoreAllMocks(); sent = [];
  for (const key of ["ReactNativeWebView", "__jewelosCallsBridgeNonce", "__jewelosCallsVersion"]) Reflect.deleteProperty(window, key);
});

describe("call logging setup (migration 0594)", () => {
  it("asks Android's own questions by itself, then shows what to press before each settings page, and only ever switches logging on", async () => {
    // Every call answers what Android allows after the step just asked.
    const replies = [
      fresh,
      { ...fresh, incoming: true, whatsapp: true, popup: true, permissions: { ...allowed.permissions } },
      { ...allowed, access: { notifications: false, overlay: true }, recorder: "unknown" },
      { ...allowed, recorder: "unknown" },
      { ...allowed, recorder: "unknown", recorder_confirmed: true },
    ];
    let step = 0;
    inApp(3, () => replies[Math.min(step, replies.length - 1)]);
    const original = (window as unknown as { ReactNativeWebView: { postMessage: (raw: string) => void } }).ReactNativeWebView.postMessage;
    Object.defineProperty(window, "ReactNativeWebView", { configurable: true, value: { postMessage: (raw: string) => {
      const kind = (JSON.parse(raw) as Sent).kind;
      if (kind === "calls.settings" || kind === "calls.access") step += 1;
      original(raw);
    } } });
    render(<CallSetupPrompt />);
    expect(await screen.findByTestId("calls-setup")).toBeTruthy();
    expect(screen.queryByRole("checkbox")).toBeNull();
    await waitFor(() => expect(sent.find((message) => message.kind === "calls.settings")).toMatchObject({ incoming: true, whatsapp: true, popup: true }));
    for (const [label, press] of [["Call form over any screen", /Allow display over other apps/], ["WhatsApp calls", /Switch it on, then press Allow/], ["Phone app recording", /automatic recording/]] as const) {
      await screen.findByText(new RegExp(`Next: ${label}`));
      // Nobody is thrown into Android's settings before reading what to press there.
      expect(screen.getByText(press)).toBeTruthy();
      await waitFor(() => expect((screen.getByRole("button", { name: "Open settings" }) as HTMLButtonElement).disabled).toBe(false));
      fireEvent.click(screen.getByRole("button", { name: "Open settings" }));
    }
    await waitFor(() => expect(sent.filter((message) => message.kind === "calls.access").map((message) => message.what)).toEqual(["overlay", "notifications", "recorder"]));
    expect(sent.some((message) => message.kind === "calls.settings" && (message.incoming === false || message.whatsapp === false))).toBe(false);
    await screen.findByRole("button", { name: "Done" });
  });

  it("cannot be closed while something is missing, but leaves signing out, and opens again when a permission is taken away", async () => {
    let status: unknown = { ...allowed, access: { notifications: true, overlay: false } };
    const signOut = vi.fn();
    inApp(9, () => status);
    render(<CallSetupPrompt onSignOut={signOut} />);
    const sheet = await screen.findByRole("dialog", { name: "Allow call logging" });
    expect(screen.queryByRole("button", { name: "Close" })).toBeNull();
    fireEvent.keyDown(document, { key: "Escape" });
    fireEvent.mouseDown(sheet.parentElement!);
    expect(screen.getByTestId("calls-setup")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect(signOut).toHaveBeenCalledTimes(1);
    status = allowed; window.dispatchEvent(new Event("focus"));
    fireEvent.click(await screen.findByRole("button", { name: "Done" }));
    expect(screen.queryByTestId("calls-setup")).toBeNull();
    status = { ...allowed, permissions: { ...allowed.permissions, recordings: false } }; window.dispatchEvent(new Event("focus"));
    expect(await screen.findByText(/Next: Call recordings/)).toBeTruthy();
  });

  it("says how to free a grey switch once the settings page did not help", async () => {
    inApp(9, () => ({ ...allowed, access: { notifications: true, overlay: false } }));
    render(<CallSetupPrompt />);
    const open = await screen.findByRole("button", { name: "Open settings" });
    expect(screen.queryByText(/Allow restricted settings/)).toBeNull();
    fireEvent.click(open);
    expect(await screen.findByText(/Allow restricted settings/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "App info" }));
    await waitFor(() => expect(sent.some((message) => message.kind === "calls.access" && message.what === "app")).toBe(true));
  });

  it("asks for the phone maker's own switches where there are any, and never waits for one the phone cannot tell", () => {
    const keys = (status: object, alerts: object | null = null) => phoneSetupSteps(status as never, alerts, false).filter((step) => !step.done).map((step) => step.key);
    expect(keys({ ...allowed, access: { ...allowed.access, popup_background: "ask" } }, { notifications: false, battery: false, autostart: "ask" })).toEqual(["popup_background", "alerts", "battery", "autostart"]);
    expect(keys({ ...allowed, access: { ...allowed.access, popup_background: "opened" } }, { notifications: true, battery: true, autostart: "opened" })).toEqual([]);
    expect(keys({ ...allowed, access: { ...allowed.access, popup_background: "not_needed" } }, { notifications: true, battery: true, autostart: "not_needed" })).toEqual([]);
  });

  it("offers Android's settings for a permission refused for good", async () => {
    inApp(3, () => fresh);
    render(<CallSetupPrompt />);
    await screen.findByRole("button", { name: "Open Android settings" });
    fireEvent.click(screen.getByRole("button", { name: "Open Android settings" }));
    await waitFor(() => expect(sent.some((message) => message.kind === "calls.access" && message.what === "app")).toBe(true));
  });

  it("skips the recorder on Google's Phone app, which keeps its recordings", async () => {
    inApp(3, () => ({ ...allowed, recorder: "unknown", google_dialer: true }));
    render(<CallSetupPrompt />);
    await waitFor(() => expect(sent.some((message) => message.kind === "calls.status")).toBe(true));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(screen.queryByTestId("calls-setup")).toBeNull();
  });

  it("shows nothing once the phone logs every call", async () => {
    inApp(3, () => allowed);
    render(<CallSetupPrompt />);
    await waitFor(() => expect(sent.some((message) => message.kind === "calls.status")).toBe(true));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(screen.queryByTestId("calls-setup")).toBeNull();
  });

  it("is left to an older app's own update prompt", async () => {
    inApp(2, () => fresh);
    render(<CallSetupPrompt />);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(screen.queryByTestId("calls-setup")).toBeNull();
    expect(sent).toHaveLength(0);
  });

  it("is not shown in a browser", () => {
    render(<CallSetupPrompt />);
    expect(screen.queryByTestId("calls-setup")).toBeNull();
  });
});
