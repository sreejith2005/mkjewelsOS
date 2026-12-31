// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

const api = vi.hoisted(() => ({ closeOverlay: vi.fn(), syncCalls: vi.fn(), startCallSync: vi.fn(() => () => {}), openCallSheet: vi.fn(), log: vi.fn(), makeClient: vi.fn(), finishing: false, session: { sheet: null as null | { callId: string } } }));
vi.mock("./nativeCalls", () => ({ closeOverlay: api.closeOverlay, nativeCallsAvailable: () => false }));
vi.mock("@jewelos/data/customers/calling", () => ({ loadCallLog: api.log, makeCallClient: api.makeClient, loadPhoneHistoryStatus: vi.fn(), officeSims: vi.fn() }));
vi.mock("./callFormData", () => ({ warmCallForm: vi.fn() }));
vi.mock("./callSession", () => ({ callSessionState: () => ({ round: 0, finishing: api.finishing, sheet: api.session.sheet }), openCallSheet: api.openCallSheet, syncCalls: api.syncCalls, startCallSync: api.startCallSync, useCallSession: () => api.session }));
vi.mock("./AfterCallSheet", () => ({ AfterCallSheet: () => <div>After-call form</div> }));

import { CallSheetWindow } from "./CallSheetWindow";

afterEach(() => { cleanup(); vi.clearAllMocks(); vi.useRealTimers(); api.session.sheet = null; api.finishing = false; window.localStorage.clear(); });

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

  it("waits while the phone is still writing the call (0633)", async () => {
    vi.useFakeTimers();
    api.syncCalls.mockResolvedValue(undefined); api.finishing = true;
    render(<CallSheetWindow allowed canV2={false} phoneHistory />);
    await act(async () => { await vi.advanceTimersByTimeAsync(7_000); });
    expect(screen.getByText("Saving the call…")).toBeTruthy();
    expect(api.closeOverlay).not.toHaveBeenCalled();
    api.finishing = false;
    await act(async () => { await vi.advanceTimersByTimeAsync(3_000); });
    expect(screen.getByText("Nothing to fill in for this call.")).toBeTruthy();
  });

  const ended = (change: object = {}) => ({ id: "c9", direction: "outbound", answered: true, saved_at: null, client: null, contact: null, phone: "919800000001", device_outcome: "Connected", duration_seconds: 65,
    dialed_at: new Date().toISOString(), ended_at: new Date().toISOString(), ...change });
  const card = async () => { api.syncCalls.mockResolvedValue(undefined); render(<CallSheetWindow allowed canV2={false} person="p1" phoneHistory />); await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); }); };

  it("opens the form of a client's call that JewelOS had handed over before the card was there", async () => {
    api.log.mockResolvedValue({ rows: [ended({ client: { code: "MKC-000001", name: "Zzq Test", do_not_call: false } })] });
    await card();
    expect(api.openCallSheet).toHaveBeenCalledWith({ callId: "c9", store: "v1", clientCode: "MKC-000001", clientName: "Zzq Test", fromQueue: false });
  });

  it("asks who a new number is, saves it as a client and goes on to its form", async () => {
    api.log.mockResolvedValue({ rows: [ended()] });
    api.makeClient.mockResolvedValue(ended({ client: { code: "MKC-000002", name: "Zzq New", do_not_call: false } }));
    await card();
    expect(screen.getByText("+919800000001")).toBeTruthy();
    expect(api.closeOverlay).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Save as client" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Type the client's name");
    fireEvent.change(screen.getByLabelText("Client name"), { target: { value: " Zzq New " } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Save as client" })); });
    expect(api.makeClient).toHaveBeenCalledWith("c9", "Zzq New");
    expect(api.openCallSheet).toHaveBeenCalledWith(expect.objectContaining({ callId: "c9", clientCode: "MKC-000002" }));
  });

  it("closes on Not a client, and does not come back to that call", async () => {
    api.log.mockResolvedValue({ rows: [ended()] });
    await card();
    fireEvent.click(screen.getByRole("button", { name: "Not a client" }));
    expect(api.closeOverlay).toHaveBeenCalledTimes(1);
    cleanup(); await card();
    expect(screen.queryByRole("button", { name: "Not a client" })).toBeNull();
  });

  it("asks nothing about a missed call, a colleague, a call already filled in or an older one", async () => {
    for (const change of [{ direction: "inbound", answered: false }, { contact: { staff: "Zzq Colleague" } }, { saved_at: new Date().toISOString() }, { ended_at: new Date(Date.now() - 10 * 60_000).toISOString() }]) {
      api.log.mockResolvedValue({ rows: [ended(change)] });
      await card();
      expect(screen.queryByRole("button", { name: "Not a client" })).toBeNull();
      expect(api.openCallSheet).not.toHaveBeenCalled();
      cleanup();
    }
  });

  it("does not start calls for an account without them", () => {
    render(<CallSheetWindow allowed={false} canV2={false} phoneHistory={false} />);
    expect(screen.getByText("Calls are not switched on for your account.")).toBeTruthy();
    expect(api.startCallSync).not.toHaveBeenCalled();
  });
});
