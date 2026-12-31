// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  loadPhoneHistoryStatus: vi.fn(),
  startCallSync: vi.fn(() => () => {}),
  officeSims: vi.fn(), native: vi.fn(), version: 7, leave: vi.fn(), open: vi.fn(), log: vi.fn(), makeClient: vi.fn(), back: new Set<() => void>(),
  inApp: true,
}));
vi.mock("@jewelos/data/customers/calling", () => ({ loadPhoneHistoryStatus: api.loadPhoneHistoryStatus, officeSims: api.officeSims, loadCallLog: api.log, makeCallClient: api.makeClient }));
vi.mock("./nativeCalls", () => ({ nativeCallsAvailable: () => api.inApp, nativeCallsVersion: () => api.version, sendNativeCalls: api.native,
  onPhoneReturn: (look: () => void) => { api.back.add(look); return () => { api.back.delete(look); }; } }));
vi.mock("./callSession", () => ({
  startCallSync: api.startCallSync, answerWhatsAppCheck: vi.fn(), cancelCountdown: vi.fn(), openCallSheet: api.open, syncCalls: vi.fn(async () => undefined), callSessionState: () => ({ sheet: null }), dismissRinging: vi.fn(), leaveFormsToCard: api.leave, placeCall: vi.fn(),
  useCallSession: () => ({ sheet: null, whatsapp: null, dialing: null, countdown: null, ringing: null, syncError: null, round: 0, inline: false }),
}));
vi.mock("./CallSetup", () => ({ CallSetupPrompt: ({ officeNumber }: { officeNumber: string | null }) => <div data-testid="setup">{officeNumber}</div> }));
vi.mock("./AfterCallSheet", () => ({ AfterCallSheet: () => null }));
import { CallingHost } from "./CallingHost";
import { resetNoOfficePhoneNoticeForTests } from "./phoneHistory";

const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });

beforeEach(() => { api.inApp = true; api.version = 7; resetNoOfficePhoneNoticeForTests(); window.localStorage.clear(); });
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
    // It must be answered: no way past it.
    for (const name of ["Later", "Close"]) expect(screen.queryByRole("button", { name })).toBeNull();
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

  it("does not put Android's question again by itself: only after its settings were opened", async () => {
    api.native.mockImplementation(async (kind: string) => { if (kind === "calls.sims") throw new Error("refused"); return {}; });
    host(); await settle(); await settle();
    const asked = () => api.native.mock.calls.filter(([kind]) => kind === "calls.sims").length;
    expect(asked()).toBe(1);
    await act(async () => { api.back.forEach((look) => look()); }); await settle();
    expect(asked()).toBe(1);
    fireEvent.click(screen.getByRole("button", { name: "Open Android settings" })); await settle();
    await act(async () => { api.back.forEach((look) => look()); }); await settle();
    expect(asked()).toBe(2);
  });

  it("app 9 opens the form over any screen for every call on the office SIM, only for people who fill it in", async () => {
    api.version = 9;
    api.officeSims.mockResolvedValue({ sims: { [A]: true, [B]: false }, numbers });
    api.native.mockImplementation(async (kind: string, body?: { on?: boolean }) => kind === "calls.sims" ? phone : kind === "calls.form" ? { on: body?.on, shows: true } : {});
    host(); await settle(); await settle();
    expect(api.native).toHaveBeenLastCalledWith("calls.form", { on: true });
    expect(api.leave).toHaveBeenLastCalledWith(true);
    cleanup(); api.leave.mockClear();
    render(<CallingHost canCall={false} canV2={false} navigate={() => undefined} person="p1" phoneHistory />); await settle(); await settle();
    expect(api.native).toHaveBeenLastCalledWith("calls.form", { on: false });
    expect(api.leave).not.toHaveBeenCalledWith(true);
    // A personal phone: its calls ask for nothing.
    cleanup(); api.officeSims.mockResolvedValue({ sims: { [A]: false }, numbers }); window.localStorage.clear();
    host(); await settle(); await settle();
    expect(api.native).toHaveBeenLastCalledWith("calls.form", { on: false });
  });

  describe("opened from Add interaction (app 9)", () => {
    const now = () => new Date().toISOString();
    const row = (change: object = {}) => ({ id: "c7", direction: "outbound", answered: true, saved_at: null, client: { code: "MKC-000007", name: "Zzq Asha", do_not_call: false }, contact: null, phone: "919800004321", device_outcome: "Answered", duration_seconds: 30, dialed_at: now(), ended_at: now(), ...change });
    const pressed = (number: string | null) => {
      api.version = 9; let asked: object | null = { at: Date.now(), number };
      api.officeSims.mockResolvedValue({ sims: { [A]: true, [B]: false }, numbers });
      api.native.mockImplementation(async (kind: string) => { if (kind === "calls.sims") return phone; if (kind !== "calls.form") return {}; const open = asked; asked = null; return { on: true, shows: true, open }; });
    };

    it("opens that call's form, not another one's", async () => {
      pressed("+91 98000 04321");
      api.log.mockResolvedValue({ rows: [row({ id: "c8", phone: "919800009999" }), row()] });
      host(); await settle(); await settle(); await settle();
      expect(api.open).toHaveBeenCalledWith({ callId: "c7", store: "v1", clientCode: "MKC-000007", clientName: "Zzq Asha", fromQueue: false });
      expect(api.open).toHaveBeenCalledTimes(1);
    });

    it("asks for the name of a number that is no client, then opens its form", async () => {
      pressed("9800004321");
      api.log.mockResolvedValue({ rows: [row({ client: null })] });
      api.makeClient.mockResolvedValue(row());
      host(); await settle(); await settle(); await settle();
      expect(screen.getByRole("dialog", { name: "New number" })).toBeTruthy();
      fireEvent.change(screen.getByLabelText("Client name"), { target: { value: "Zzq Asha" } });
      fireEvent.click(screen.getByRole("button", { name: "Save as client" })); await settle();
      expect(api.open).toHaveBeenCalledWith(expect.objectContaining({ callId: "c7" }));
    });

    it("says so when the call was filled in already, and then goes on as usual", async () => {
      pressed(null);
      api.log.mockResolvedValue({ rows: [row({ saved_at: now() })] });
      host(); await settle(); await settle(); await settle();
      expect(screen.getByText("This call is already filled in.")).toBeTruthy();
      fireEvent.click(screen.getAllByRole("button", { name: "Close" }).at(-1)!);
      expect(screen.queryByText("This call is already filled in.")).toBeNull();
      expect(api.open).not.toHaveBeenCalled();
      expect(screen.getByTestId("setup")).toBeTruthy();
    });
  });
});
