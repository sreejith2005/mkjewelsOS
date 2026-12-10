// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useFloatingAutoHide } from "./GlobalVoiceTaskButton";

function setup(matches: boolean) {
  vi.stubGlobal("matchMedia", (query: string) => ({ matches, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  // Runs at once and reports no pending frame, as a frame that has already run.
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => { callback(0); return 0; });
  return renderHook(() => useFloatingAutoHide());
}
function scrollTo(y: number) {
  act(() => {
    Object.defineProperty(window, "scrollY", { configurable: true, value: y });
    window.dispatchEvent(new Event("scroll"));
  });
}

afterEach(() => { vi.unstubAllGlobals(); scrollTo(0); });

describe("floating buttons on phones and touch tablets", () => {
  it("step aside while scrolling down and come back on scrolling up or near the top", () => {
    const { result } = setup(true);
    expect(result.current).toBe(false);
    scrollTo(300);
    expect(result.current).toBe(true);
    scrollTo(305); // a tiny move changes nothing
    expect(result.current).toBe(true);
    scrollTo(200);
    expect(result.current).toBe(false);
    scrollTo(600);
    expect(result.current).toBe(true);
    scrollTo(20);
    expect(result.current).toBe(false);
  });

  it("stay in place on a computer with a mouse", () => {
    const { result } = setup(false);
    scrollTo(800);
    expect(result.current).toBe(false);
  });
});
