// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  loadPhoneHistoryStatus: vi.fn(),
  startCallSync: vi.fn(() => () => {}),
  inApp: true,
}));
vi.mock("@jewelos/data/customers/calling", () => ({ loadPhoneHistoryStatus: api.loadPhoneHistoryStatus }));
vi.mock("./nativeCalls", () => ({ nativeCallsAvailable: () => api.inApp }));
vi.mock("./callSession", () => ({
  startCallSync: api.startCallSync, answerWhatsAppCheck: vi.fn(), cancelCountdown: vi.fn(), dismissRinging: vi.fn(), placeCall: vi.fn(),
  useCallSession: () => ({ sheet: null, whatsapp: null, dialing: null, countdown: null, ringing: null, syncError: null, round: 0, inline: false }),
}));
vi.mock("./phoneStatus", () => ({ reportThisPhone: vi.fn() }));
vi.mock("./CallSetup", () => ({ CallSetupPrompt: ({ officeNumber }: { officeNumber: string | null }) => <div data-testid="setup">{officeNumber}</div> }));
vi.mock("./AfterCallSheet", () => ({ AfterCallSheet: () => null }));
import { CallingHost } from "./CallingHost";
import { resetNoOfficePhoneNoticeForTests } from "./phoneHistory";

const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });

beforeEach(() => { api.inApp = true; resetNoOfficePhoneNoticeForTests(); window.localStorage.clear(); });
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("phones read only from office numbers (migration 0616)", () => {
  it("a chosen person with an office phone is read and asked to allow call logging for it", async () => {
    api.loadPhoneHistoryStatus.mockResolvedValue({ status: "on", officeNumber: "••••••1690" });
    render(<CallingHost canV2={false} navigate={() => undefined} phoneHistory />);
    // Nothing syncs before the answer: syncing as "not read" would drop the phone's history.
    expect(api.startCallSync).not.toHaveBeenCalled();
    await settle();
    expect(api.startCallSync).toHaveBeenLastCalledWith({ canV2: false, phoneHistory: true });
    expect(screen.getByTestId("setup").textContent).toBe("••••••1690");
  });

  it("starts at once for the person whose phone was read last time, and stops when the server says otherwise (0633)", async () => {
    api.loadPhoneHistoryStatus.mockResolvedValue({ status: "on", officeNumber: "••••••1690" });
    render(<CallingHost canV2={false} navigate={() => undefined} person="p1" phoneHistory />);
    await settle(); cleanup(); api.startCallSync.mockClear();
    let answer: (value: unknown) => void = () => undefined;
    api.loadPhoneHistoryStatus.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    render(<CallingHost canV2={false} navigate={() => undefined} person="p1" phoneHistory />);
    expect(api.startCallSync).toHaveBeenLastCalledWith({ canV2: false, phoneHistory: true });
    await act(async () => { answer({ status: "no_office_number", officeNumber: null }); });
    expect(api.startCallSync).toHaveBeenLastCalledWith({ canV2: false, phoneHistory: false });
    // Somebody else on the same phone waits for their own answer.
    cleanup(); api.startCallSync.mockClear(); window.localStorage.setItem("jewelos.calls.phone-history-on", "p1");
    render(<CallingHost canV2={false} navigate={() => undefined} person="p2" phoneHistory />);
    expect(api.startCallSync).not.toHaveBeenCalled();
  });

  it("a chosen person without an office phone is not connected and is told why, without an error", async () => {
    api.loadPhoneHistoryStatus.mockResolvedValue({ status: "no_office_number", officeNumber: null });
    render(<CallingHost canV2={false} navigate={() => undefined} phoneHistory />);
    await settle();
    expect(api.startCallSync).toHaveBeenLastCalledWith({ canV2: false, phoneHistory: false });
    expect(screen.queryByTestId("setup")).toBeNull();
    expect(screen.getByTestId("calls-no-office-phone").textContent).toContain("You don't have an office phone number in Users");
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "OK" }));
    expect(screen.queryByTestId("calls-no-office-phone")).toBeNull();
  });

  it("an office number that is the personal number says so", async () => {
    api.loadPhoneHistoryStatus.mockResolvedValue({ status: "same_as_personal", officeNumber: null });
    render(<CallingHost canV2={false} navigate={() => undefined} phoneHistory />);
    await settle();
    expect(screen.getByTestId("calls-no-office-phone").textContent).toContain("same as your personal number");
  });

  it("someone not chosen is neither asked nor told anything, and nothing is looked up", async () => {
    render(<CallingHost canV2 navigate={() => undefined} phoneHistory={false} />);
    await settle();
    expect(api.loadPhoneHistoryStatus).not.toHaveBeenCalled();
    expect(api.startCallSync).toHaveBeenLastCalledWith({ canV2: true, phoneHistory: false });
    expect(screen.queryByTestId("setup")).toBeNull();
    expect(screen.queryByTestId("calls-no-office-phone")).toBeNull();
  });
});
