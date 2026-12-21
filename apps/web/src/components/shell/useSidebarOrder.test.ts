// @vitest-environment jsdom
import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { loadSidebarOrder, saveSidebarOrder } from "@jewelos/data/settings/sidebarOrder";
import { useSidebarOrder } from "./useSidebarOrder";

const realtime = vi.hoisted(() => ({ refresh: () => {} }));
vi.mock("@/features/realtime/useTenantRealtimeRefresh", () => ({
  useTenantRealtimeRefresh: ({ refresh }: typeof realtime) => { realtime.refresh = refresh; },
}));
vi.mock("@jewelos/data/settings/sidebarOrder", () => ({
  loadSidebarOrder: vi.fn(),
  saveSidebarOrder: vi.fn(),
}));

describe("useSidebarOrder", () => {
  it("defers the read until the sidebar opens and ignores results from a previous account", async () => {
    let finishOldRead = (_order: string[]) => {};
    vi.mocked(loadSidebarOrder)
      .mockImplementationOnce(() => new Promise((resolve) => { finishOldRead = resolve; }))
      .mockResolvedValueOnce(["calls"]);
    const { result, rerender } = renderHook(
      ({ id, open }) => useSidebarOrder(id, "company", open, id === "new"),
      { initialProps: { id: "old", open: false } },
    );

    expect(loadSidebarOrder).not.toHaveBeenCalled();
    rerender({ id: "old", open: true });
    const oldSignal = vi.mocked(loadSidebarOrder).mock.calls[0]?.[0];
    rerender({ id: "new", open: true });
    expect(oldSignal?.aborted).toBe(true);
    await waitFor(() => expect(result.current.order).toEqual(["calls"]));
    await act(async () => { finishOldRead(["reports"]); });
    expect(result.current.order).toEqual(["calls"]);

    vi.mocked(loadSidebarOrder).mockResolvedValueOnce(["home", "calls"]);
    await act(async () => { await result.current.save?.(["home", "calls"], ["calls"]); });
    expect(saveSidebarOrder).toHaveBeenCalledWith(["home", "calls"], ["calls"]);
    expect(result.current.order).toEqual(["home", "calls"]);

    vi.mocked(loadSidebarOrder).mockResolvedValueOnce(["reports"]);
    await act(async () => { realtime.refresh(); });
    expect(result.current.order).toEqual(["reports"]);
  });
});
