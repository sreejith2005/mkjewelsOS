// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CallSetupPrompt } from "./CallSetup";

const NONCE = "b".repeat(64);
type Sent = Record<string, unknown> & { kind: string; requestId: string };
let sent: Sent[] = [];

const allowed = { incoming: true, pending: 0, whatsapp: true, popup: true,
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
  it("asks like an app asks for its permissions, and only ever switches logging on", async () => {
    let status: unknown = fresh;
    inApp(3, () => status);
    render(<CallSetupPrompt />);
    expect(await screen.findByTestId("calls-setup")).toBeTruthy();
    expect(screen.queryByRole("checkbox")).toBeNull();
    status = { ...fresh, incoming: true, whatsapp: true, popup: true, permissions: { ...allowed.permissions } };
    fireEvent.click(screen.getByRole("button", { name: "Allow calls and call history" }));
    await waitFor(() => expect(sent.find((message) => message.kind === "calls.settings")).toMatchObject({ incoming: true, whatsapp: true, popup: true }));
    expect(sent.some((message) => message.kind === "calls.settings" && (message.incoming === false || message.whatsapp === false))).toBe(false);
    await screen.findByRole("button", { name: "Allow whatsapp calls" });
    status = allowed;
    fireEvent.click(screen.getByRole("button", { name: "Allow whatsapp calls" }));
    await waitFor(() => expect(sent.some((message) => message.kind === "calls.access" && message.what === "notifications")).toBe(true));
    await screen.findByRole("button", { name: "Done" });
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
