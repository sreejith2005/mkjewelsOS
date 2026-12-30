// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  loadPhoneHistoryStatus: vi.fn(),
  startCallSync: vi.fn(() => () => {}),
  officeSims: vi.fn(), native: vi.fn(), version: 7,
  inApp: true,
}));
vi.mock("@jewelos/data/customers/calling", () => ({ loadPhoneHistoryStatus: api.loadPhoneHistoryStatus, officeSims: api.officeSims }));
vi.mock("./nativeCalls", () => ({ nativeCallsAvailable: () => api.inApp, nativeCallsVersion: () => api.version, sendNativeCalls: api.native }));
vi.mock("./callSession", () => ({
  startCallSync: api.startCallSync, answerWhatsAppCheck: vi.fn(), cancelCountdown: vi.fn(), dismissRinging: vi.fn(), placeCall: vi.fn(),
  useCallSession: () => ({ sheet: null, whatsapp: null, dialing: null, countdown: null, ringing: null, syncError: null, round: 0, inline: false }),
}));
vi.mock("./CallSetup", () => ({ CallSetupPrompt: ({ officeNumber }: { officeNumber: string | null }) => <div data-testid="setup">{officeNumber}</div> }));
vi.mock("./AfterCallSheet", () => ({ AfterCallSheet: () => null }));
import { CallingHost } from "./CallingHost";
import { resetOfficeSimSheetForTests } from "./OfficeSimSheet";
import { resetNoOfficePhoneNoticeForTests } from "./phoneHistory";

const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });

beforeEach(() => { api.inApp = true; api.version = 7; resetOfficeSimSheetForTests(); resetNoOfficePhoneNoticeForTests(); window.localStorage.clear(); });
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

describe("calls by official number (migration 0665)", () => {
  const A = "a".repeat(24), B = "b".repeat(24);
  const phone = { sims: [{ key: A, label: "SIM 1 · Airtel" }, { key: B, label: "SIM 2 · Jio" }] };
  const numbers = [{ id: "n1", number: "••••••6503" }];
  const host = () => render(<CallingHost canV2={false} navigate={() => undefined} person="p1" phoneHistory />);
  beforeEach(() => { api.loadPhoneHistoryStatus.mockResolvedValue({ status: "on", officeNumber: "••••••6503", byNumber: true }); api.native.mockImplementation(async (kind: string) => kind === "calls.sims" ? phone : {}); });

  it("asks once which SIM is official when the SIMs do not say, and reads nothing before", async () => {
    api.officeSims.mockResolvedValueOnce({ sims: { [A]: null, [B]: null }, numbers }).mockResolvedValueOnce({ sims: { [A]: true, [B]: false }, numbers });
    host(); await settle(); await settle();
    expect(api.startCallSync).toHaveBeenLastCalledWith({ canV2: false, phoneHistory: true, sims: { [A]: null, [B]: null } });
    expect(screen.queryByTestId("setup")).toBeNull();
    expect(screen.getByRole("dialog", { name: "Which SIM is your office number?" })).toBeTruthy();
    expect(screen.getAllByRole("radio").map((radio) => radio.closest("label")?.textContent)).toEqual(["SIM 1 · Airtel", "SIM 2 · Jio", "Not in this phone"]);
    expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("radio", { name: "SIM 1 · Airtel" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await settle(); await settle();
    expect(api.officeSims).toHaveBeenLastCalledWith(phone.sims, { [A]: "n1", [B]: null });
    expect(api.native).toHaveBeenLastCalledWith("calls.sims_changed");
    expect(api.startCallSync).toHaveBeenLastCalledWith({ canV2: false, phoneHistory: true, sims: { [A]: true, [B]: false } });
    expect(screen.getByTestId("setup").textContent).toBe("••••••6503");
  });

  it("leaves a personal phone alone: no question, nothing to allow", async () => {
    api.officeSims.mockResolvedValue({ sims: { [A]: false }, numbers });
    host(); await settle(); await settle();
    expect(api.startCallSync).toHaveBeenLastCalledWith({ canV2: false, phoneHistory: true, sims: { [A]: false } });
    expect(screen.queryByRole("dialog")).toBeNull(); expect(screen.queryByTestId("setup")).toBeNull();
  });

  it("goes straight on where the SIM tells its number, and does not ask about the other one", async () => {
    api.officeSims.mockResolvedValue({ sims: { [A]: true, [B]: null }, numbers });
    host(); await settle(); await settle();
    expect(screen.queryByTestId("office-sim")).toBeNull(); expect(screen.getByTestId("setup")).toBeTruthy();
  });

  it("keeps an old app's calls on the phone until it is updated", async () => {
    api.version = 6; host(); await settle();
    expect(api.native).not.toHaveBeenCalled(); expect(api.startCallSync).toHaveBeenLastCalledWith({ canV2: false, phoneHistory: true, sims: {} });
    expect(screen.queryByTestId("setup")).toBeNull();
  });

  it("says what to do when Android refuses to name the SIMs", async () => {
    api.native.mockRejectedValueOnce(new Error("Allow JewelOS to use the phone"));
    api.officeSims.mockResolvedValue({ sims: { [A]: true }, numbers });
    host(); await settle(); await settle();
    expect(api.startCallSync).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Allow" }));
    await settle(); await settle();
    expect(screen.getByTestId("setup")).toBeTruthy();
  });
});
