// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";

const api = vi.hoisted(() => ({ closeOverlay: vi.fn(), syncCalls: vi.fn(), startCallSync: vi.fn(() => () => {}), session: { sheet: null as null | { callId: string } } }));
vi.mock("./nativeCalls", () => ({ closeOverlay: api.closeOverlay, nativeCallsAvailable: () => false }));
vi.mock("./callSession", () => ({ syncCalls: api.syncCalls, startCallSync: api.startCallSync, useCallSession: () => api.session }));
vi.mock("./AfterCallSheet", () => ({ AfterCallSheet: () => <div>After-call form</div> }));

import { CallSheetWindow } from "./CallSheetWindow";

afterEach(() => { cleanup(); vi.clearAllMocks(); vi.useRealTimers(); api.session.sheet = null; });

describe("floating after-call card", () => {
  it("shows the call's form", () => {
    api.syncCalls.mockResolvedValue(undefined);
    api.session.sheet = { callId: "c1" };
    render(<CallSheetWindow allowed canV2={false} phoneHistory />);
    expect(screen.getByText("After-call form")).toBeTruthy();
    expect(api.startCallSync).toHaveBeenCalled();
  });

  it("closes itself when there is nothing to fill in", async () => {
    vi.useFakeTimers();
    api.syncCalls.mockResolvedValue(undefined);
    render(<CallSheetWindow allowed canV2={false} phoneHistory />);
    await act(async () => { await vi.advanceTimersByTimeAsync(3_000); });
    await act(async () => { await vi.advanceTimersByTimeAsync(2_500); });
    expect(screen.getByText("Nothing to fill in for this call.")).toBeTruthy();
    expect(api.closeOverlay).toHaveBeenCalled();
  });

  it("does not start calls for an account without them", () => {
    render(<CallSheetWindow allowed={false} canV2={false} phoneHistory={false} />);
    expect(screen.getByText("Calls are not switched on for your account.")).toBeTruthy();
    expect(api.startCallSync).not.toHaveBeenCalled();
  });
});
