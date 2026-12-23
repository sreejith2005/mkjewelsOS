// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { closeOverlay, nativeCallsVersion, overlayBridge, sendNativeCalls } from "./nativeCalls";

const ua = Object.getOwnPropertyDescriptor(window.navigator, "userAgent");
afterEach(() => {
  delete (window as unknown as { JewelOSOverlay?: unknown }).JewelOSOverlay;
  if (ua) Object.defineProperty(window.navigator, "userAgent", ua); else Object.defineProperty(window.navigator, "userAgent", { value: "jsdom", configurable: true });
});

describe("the floating after-call card's bridge", () => {
  it("is used inside the card, with the card's nonce", async () => {
    Object.defineProperty(window.navigator, "userAgent", { value: "Mozilla/5.0 JewelOSApp/1 JewelOSOverlay/1", configurable: true });
    const postMessage = vi.fn();
    const close = vi.fn();
    (window as unknown as { JewelOSOverlay: unknown }).JewelOSOverlay = { postMessage, nonce: () => "b".repeat(64), version: () => 4, close };
    expect(overlayBridge()).not.toBeNull();
    expect(nativeCallsVersion()).toBe(4);
    const reply = sendNativeCalls<{ pending: number }>("calls.status");
    const sent = JSON.parse(postMessage.mock.calls[0]?.[0] as string) as Record<string, unknown>;
    expect(sent).toMatchObject({ ns: "jewelos-shell/1", bridgeNonce: "b".repeat(64), kind: "calls.status" });
    window.dispatchEvent(new CustomEvent("jewelos-calls", { detail: { kind: "calls.reply", requestId: sent.requestId, ok: true, data: { pending: 2 } } }));
    await expect(reply).resolves.toEqual({ pending: 2 });
    closeOverlay();
    expect(close).toHaveBeenCalled();
  });

  it("is ignored outside the app", () => {
    (window as unknown as { JewelOSOverlay: unknown }).JewelOSOverlay = { postMessage: vi.fn(), nonce: () => "b".repeat(64), version: () => 4, close: vi.fn() };
    expect(overlayBridge()).toBeNull();
    expect(nativeCallsVersion()).toBe(0);
  });
});
