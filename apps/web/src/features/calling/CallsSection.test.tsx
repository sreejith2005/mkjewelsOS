// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CallHome, CallOptions } from "@jewelos/core";

const mocks = vi.hoisted(() => ({
  loadCallOptions: vi.fn(), loadCallHome: vi.fn(), loadCallAllocations: vi.fn(), loadCallLog: vi.fn(), loadCallFollowUps: vi.fn(),
  skipCallListItem: vi.fn(), callRecordingPlayUrl: vi.fn(), dialNumber: vi.fn(), makeCallClient: vi.fn(), whatsAppNumber: vi.fn(), logWhatsAppMessage: vi.fn(),
  loadCall: vi.fn(() => new Promise(() => {})), startCall: vi.fn(), reportCalls: vi.fn(), linkInteractionForm: vi.fn(), deleteCalls: vi.fn(), finishCallRecording: vi.fn(), callRecordingUploadUrl: vi.fn(), lookUpCaller: vi.fn(), reportWhatsAppCalls: vi.fn(),
  loadMyCallPhone: vi.fn(), loadDiagnosedPhones: vi.fn(), loadCallLogRule: vi.fn().mockResolvedValue(null), saveCallLogRule: vi.fn(), saveCallLogNumber: vi.fn(),
}));
vi.mock("@jewelos/data/customers/calling", () => mocks);
const auth = vi.hoisted(() => ({ access: null as null | Record<string, unknown> }));
vi.mock("@/auth/AuthContext", () => ({ useOptionalAuth: () => auth.access ? { access: auth.access } : null }));
import { CallsSection } from "./CallsSection";
import { FeatureProvider } from "@/lib/features";
import { SectionChromeProvider } from "@/components/shell/sectionChrome";
import { callSessionState, resetCallSessionForTests } from "./callSession";

const caller: CallOptions = { can_make: true, can_manage: false, can_review: false, can_upload: false, can_insights: false, can_export: false, can_open_clients: false,
  me: "p1", staff: [], forms: [], offers: [{ id: "o1", name: "Diwali offer" }] };
const home: CallHome = {
  period: { from: "2026-12-21", to: "2026-12-21" }, can_review: false, team: false, staff: "p1",
  totals: { calls: 5, outbound: 4, inbound: 1, whatsapp: 1, connected: 3, not_connected: 2, missed: 1, talk_seconds: 91, avg_talk_seconds: 30, saved: 4, unsaved: 1 },
  customers: { total: 4, interested: 1, in_progress: 1, won: 0, lost: 1, not_reached: 1, unsaved: 0 },
  open: { allocations: 7, follow_ups: 2, missed: 1, unsaved: 1 },
  offers: [{ offer_id: "o1", name: "Diwali offer", calls: 3, connected: 2, interested: 1, pending: 7 }], days: [],
};
const allocation = {
  id: "i1", list_id: "l1", status: "pending", position: 1, attempts: 0, last_outcome: null, last_outcome_label: null, next_attempt_at: null, skip_reason: null,
  assigned_to: "p1", assigned_to_name: "Zzq Asha", list_name: "Diwali calls", added_at: "2026-12-21T05:00:00Z", added_by_name: "Zzq Manager",
  offer: { id: "o1", name: "Diwali offer" }, open_follow_up: null, recent: [],
  client: { code: "MKC-101", name: "Zzq Ravi", city: "Mumbai", do_not_call: false, last_contacted_at: null, segment: null, phone: "••••••8701" },
};

afterEach(() => { cleanup(); vi.clearAllMocks(); resetCallSessionForTests(); auth.access = null; });

describe("the Calls section", () => {
  it("shows a caller Home, Allocations, Call log and Follow-ups only, with Runo's numbers", async () => {
    mocks.loadCallOptions.mockResolvedValue(caller);
    mocks.loadCallHome.mockResolvedValue(home);
    render(<CallsSection navigate={() => {}} search="" />);
    await waitFor(() => expect(screen.getByTestId("calls-directions").textContent).toContain("5Calls4 out, 1 in, 1 WhatsApp"));
    expect(screen.getByRole("navigation", { name: "Calls pages" }).textContent).toBe("OverviewCall logTo callFollow-ups");
    // To do: only what is waiting, each opening its page.
    expect(screen.getByTestId("calls-open").textContent).toBe("Clients to call7Follow-ups due2Calls to fill in1Missed calls1");
    expect(screen.queryByText("Customers")).toBeNull();
    expect(screen.getByTestId("calls-offers").textContent).toContain("Diwali offer");
    expect(mocks.loadCallHome).toHaveBeenCalledWith({ period: "today", team: false, staff: undefined });
    expect(screen.queryByRole("combobox", { name: "Whose calls" })).toBeNull();
  });

  it("does not open Lists or Team for a caller, even from the address", async () => {
    mocks.loadCallOptions.mockResolvedValue(caller);
    mocks.loadCallHome.mockResolvedValue(home);
    render(<CallsSection navigate={() => {}} search="?tab=lists" />);
    await waitFor(() => expect(screen.getByTestId("calls-home")).toBeTruthy());
  });

  it("lists the clients given to the person with the call buttons on the right", async () => {
    mocks.loadCallOptions.mockResolvedValue(caller);
    mocks.loadCallAllocations.mockResolvedValue({ total: 1, rows: [allocation], lists: [{ id: "l1", name: "Diwali calls", pending: 1 }], unsaved: [] });
    mocks.startCall.mockResolvedValue({ call: { id: "c1", client: { code: "MKC-101", name: "Zzq Ravi", do_not_call: false } }, dial: "+919820058701" });
    render(<CallsSection navigate={() => {}} search="?tab=allocations" />);
    await waitFor(() => expect(screen.getByTestId("allocation").textContent).toContain("Zzq Ravi"));
    expect(screen.getByTestId("allocation").textContent).toContain("Not called yet · Diwali calls");
    fireEvent.click(screen.getByRole("button", { expanded: false }));
    expect(screen.getByTestId("calls-next-brief").textContent).toContain("Given byZzq Manager");
    expect(screen.queryByRole("button", { name: "Open client" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Call Zzq Ravi" }));
    await waitFor(() => expect(mocks.startCall).toHaveBeenCalledWith("MKC-101", { listItemId: "i1", channel: "phone" }));
  });

  it("leaves no empty middle on a wide screen: the list fills the page until a call is filled in", async () => {
    const unsaved = { id: "c7", client: { code: "MKC-102", name: "Zzq Meera", do_not_call: false }, started_at: "2026-12-30T08:00:00Z", dialed_at: "2026-12-30T08:00:00Z", offer: null, device_outcome: "Called" };
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === "(min-width: 1180px)", media: query, addEventListener: () => {}, removeEventListener: () => {} }));
    mocks.loadCallOptions.mockResolvedValue(caller);
    mocks.loadCallLog.mockResolvedValue({ total: 0, rows: [] });
    mocks.loadCallAllocations.mockResolvedValue({ total: 0, rows: [], lists: [], unsaved: [unsaved] });
    const page = <SectionChromeProvider value={{ title: "Calls", setTabs: () => {} }}><CallsSection navigate={() => {}} search="?tab=allocations" /></SectionChromeProvider>;
    const view = render(page);
    expect(await screen.findByText("Zzq Meera")).toBeTruthy();
    expect(screen.queryByTestId("calls-desk-middle")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Fill in" }));
    expect((await screen.findByTestId("calls-desk-middle")).textContent).toContain("How did the call go?");
    view.unmount();
    // Somebody to call: the middle is theirs from the start.
    resetCallSessionForTests();
    mocks.loadCallAllocations.mockResolvedValue({ total: 1, rows: [allocation], lists: [], unsaved: [] });
    render(page);
    expect((await screen.findByTestId("calls-desk-middle")).textContent).toContain("Zzq Ravi");
    vi.unstubAllGlobals();
  });

  it("tells a person whose phone is logged but who may not call what is on and what is off, instead of refusing every page", async () => {
    auth.access = { permissions: { "calls.view": true, "crm.make_calls": false, "calls.phone_history": true } };
    mocks.loadCallOptions.mockRejectedValue(new Error("You cannot make calls from JewelOS"));
    mocks.loadMyCallPhone.mockResolvedValue({ history: "ok", problem: null, synced_at: "2026-12-30T10:16:00Z" });
    const page = render(<CallsSection navigate={() => {}} search="" />);
    expect(await screen.findByText(/The calls on your office phone are saved. Last checked/)).toBeTruthy();
    expect(screen.getByText("Making calls is not switched on for you")).toBeTruthy();
    expect(mocks.loadCallOptions).not.toHaveBeenCalled();
    page.unmount();
    // Nothing is said about calls that are not taken.
    mocks.loadMyCallPhone.mockResolvedValue({ history: "off", problem: null, synced_at: null });
    render(<CallsSection navigate={() => {}} search="" />);
    expect(await screen.findByText("Making calls is not switched on for you")).toBeTruthy();
    expect(screen.queryByText(/office phone/)).toBeNull();
  });

  it("shows Team and Lists to a manager", async () => {
    mocks.loadCallOptions.mockResolvedValue({ ...caller, can_review: true, can_manage: true, can_export: true });
    mocks.loadCallHome.mockResolvedValue({ ...home, can_review: true });
    render(<CallsSection navigate={() => {}} search="" />);
    await waitFor(() => expect(screen.getByRole("navigation", { name: "Calls pages" }).textContent).toBe("OverviewCall logTo callFollow-upsTeamDiagnosticsLists"));
    expect(screen.getByRole("combobox", { name: "Whose calls" })).toBeTruthy();
  });

  it("leaves out tabs switched off in Developer Mode and opens the first open tab from their address", async () => {
    mocks.loadCallOptions.mockResolvedValue({ ...caller, can_review: true, can_manage: true, can_export: true });
    mocks.loadCallLog.mockResolvedValue({ total: 0, rows: [] });
    const closed = new Set(["calls.home", "calls.lists"]);
    render(<FeatureProvider open={(part) => !closed.has(part)}><CallsSection navigate={() => {}} search="?tab=lists" /></FeatureProvider>);
    await waitFor(() => expect(screen.getByRole("navigation", { name: "Calls pages" }).textContent).toBe("Call logTo callFollow-upsTeamDiagnostics"));
    expect(screen.getByRole("button", { name: "Call log" }).getAttribute("aria-current")).toBe("page");
    expect(mocks.loadCallHome).not.toHaveBeenCalled();
  });

  it("has no dial pad; Log a call saves a new number as a client and opens the call's sheet (migration 0592)", async () => {
    mocks.loadCallOptions.mockResolvedValue(caller);
    mocks.loadCallLog.mockResolvedValue({ total: 0, rows: [] });
    mocks.dialNumber.mockResolvedValueOnce({ found: true, created: true,
      call: { id: "c2", client: { code: "MKC-102", name: "Zzq New", do_not_call: false } } });
    render(<CallsSection navigate={() => {}} search="?tab=log" />);
    fireEvent.click(await screen.findByTestId("calls-log-a-call"));
    expect(screen.queryByTestId("calls-dial")).toBeNull();
    fireEvent.change(screen.getByRole("textbox", { name: "Number" }), { target: { value: "9820058799" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Client name" }), { target: { value: "Zzq New" } });
    fireEvent.click(screen.getByRole("button", { name: "Log and fill in" }));
    await waitFor(() => expect(mocks.dialNumber).toHaveBeenLastCalledWith("+919820058799", "log_out", { name: "Zzq New", channel: "phone" }));
  });

  it("shows every call: a colleague's rejected call by name, and saves another number as a client", async () => {
    mocks.loadCallOptions.mockResolvedValue(caller);
    const base = { status: "ended", channel: "phone", staff: "Zzq Asha", staff_id: "p1", dialed_at: "2026-12-21T05:00:00Z", started_at: null, ended_at: null,
      answered: false, duration_seconds: 0, recording_status: "none", recording_path: null, outcome: null, interest: null, outcome_label: null,
      device_outcome: null, notes: null, saved_at: null, offer: null, interaction_code: null, follow_up: null, list: null, list_item_id: null, form_submission_id: null };
    mocks.loadCallLog.mockResolvedValue({ total: 2, rows: [
      { ...base, id: "c1", code: "CL-1", direction: "inbound", phone: "919820059299", client: null, contact: { staff: "Zzq Sanket" }, rejected: true },
      { ...base, id: "c2", code: "CL-2", direction: "outbound", phone: "919820000000", client: null, contact: { staff: null }, rejected: false, answered: true },
    ] });
    mocks.makeCallClient.mockResolvedValue({});
    render(<CallsSection navigate={() => {}} search="?tab=log" />);
    const rows = await screen.findAllByTestId("call-row");
    expect(rows[0]!.textContent).toContain("JewelOS: Zzq Sanket");
    expect(rows[0]!.textContent).toContain("Rejected");
    expect(rows[0]!.textContent).not.toContain("To fill in");
    fireEvent.click(screen.getByRole("button", { name: "Save +919820000000 as a client" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Client name" }), { target: { value: "Zzq Walk" } });
    fireEvent.click(screen.getByRole("button", { name: "Save as client" }));
    await waitFor(() => expect(mocks.makeCallClient).toHaveBeenCalledWith("c2", "Zzq Walk"));
  });

  it("Refresh hands the phone's calls up, reads again and opens the sheet of the newest call still to fill in", async () => {
    mocks.loadCallOptions.mockResolvedValue(caller);
    mocks.loadCallHome.mockResolvedValue(home);
    mocks.loadCallLog.mockResolvedValue({ total: 1, rows: [{ id: "c9", client: { code: "MKC-101", name: "Zzq Ravi", do_not_call: false },
      dialed_at: new Date(Date.now() - 120_000).toISOString(), ended_at: new Date(Date.now() - 60_000).toISOString() }] });
    render(<CallsSection navigate={() => {}} search="" />);
    fireEvent.click(await screen.findByTestId("calls-refresh"));
    await waitFor(() => expect(mocks.loadCallLog).toHaveBeenCalledWith(expect.objectContaining({ outcome: "unsaved", staff: "p1" }), 0, 1));
    await waitFor(() => expect(callSessionState().sheet).toMatchObject({ callId: "c9", clientCode: "MKC-101" }));
  });

  it("shows Settings with the interaction form only to people who may link it (migration 0595)", async () => {
    mocks.loadCallOptions.mockResolvedValue({ ...caller, can_link_form: true, forms: [{ id: "f1", name: "Zzq Call form" }], interaction_form: null });
    mocks.linkInteractionForm.mockResolvedValue({ id: "f1", name: "Zzq Call form" });
    render(<CallsSection navigate={() => {}} search="?tab=settings" />);
    fireEvent.change(await screen.findByRole("combobox"), { target: { value: "f1" } });
    await waitFor(() => expect(mocks.linkInteractionForm).toHaveBeenCalledWith("f1"));
    expect(await screen.findByText("Saved")).toBeTruthy();
  });

  it("lets people who manage permissions choose whose calls are logged, and switch each official number (0665)", async () => {
    const numbers = [{ phone: "919720066501", owner: "ZZQ RIYA", on: true, users: [{ name: "ZZQ RIYA", state: "chosen" }] }, { phone: "919720066599", owner: "Front desk", on: true, users: [] }];
    mocks.loadCallOptions.mockResolvedValue({ ...caller, can_link_form: true, forms: [], interaction_form: null });
    mocks.loadCallLogRule.mockResolvedValue({ rule: "designation", oldApps: 2, unmatched: 0, numbers });
    mocks.saveCallLogRule.mockResolvedValue(undefined); mocks.saveCallLogNumber.mockResolvedValue(undefined);
    const navigate = vi.fn();
    render(<CallsSection navigate={navigate} search="?tab=settings" />);
    expect((await screen.findByRole("radio", { name: /^By designation/ })).getAttribute("aria-checked")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Choose designations and people" }));
    expect(navigate).toHaveBeenCalledWith("/settings/permissions?tab=access&key=calls.phone_history");
    // Old apps cannot name the SIM: said before it is changed.
    fireEvent.click(screen.getByRole("radio", { name: /^By official number/ }));
    expect(screen.getByRole("alert").textContent).toContain("2 phones have an old app. Calls from there stop until the app is updated.");
    expect(mocks.saveCallLogRule).not.toHaveBeenCalled();
    mocks.loadCallLogRule.mockResolvedValue({ rule: "official_number", oldApps: 0, unmatched: 1, numbers });
    fireEvent.click(screen.getByRole("button", { name: "Change now" }));
    await waitFor(() => expect(mocks.saveCallLogRule).toHaveBeenCalledWith("official_number"));
    const toggle = await screen.findByRole("switch", { name: "Calls and recordings of 9720066501" });
    expect(screen.getByText("ZZQ RIYA: SIM chosen on the phone")).toBeTruthy();
    expect(screen.getByText(/^Nobody uses it/)).toBeTruthy();
    fireEvent.click(toggle);
    await waitFor(() => expect(mocks.saveCallLogNumber).toHaveBeenCalledWith("919720066501", { on: false }));
    await waitFor(() => expect((screen.getByRole("button", { name: "Ask for the SIM again" }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "Ask for the SIM again" }));
    await waitFor(() => expect(mocks.saveCallLogNumber).toHaveBeenLastCalledWith("919720066501", { askAgain: true }));
  });

  it("hides Settings from everyone else, even from the address", async () => {
    mocks.loadCallOptions.mockResolvedValue(caller);
    mocks.loadCallHome.mockResolvedValue(home);
    render(<CallsSection navigate={() => {}} search="?tab=settings" />);
    await waitFor(() => expect(screen.getByTestId("calls-home")).toBeTruthy());
    expect(screen.getByRole("navigation", { name: "Calls pages" }).textContent).not.toContain("Settings");
  });

  it("lets people with Delete calls pick calls and delete them after a confirmation (migration 0596)", async () => {
    mocks.loadCallOptions.mockResolvedValue({ ...caller, can_delete: true });
    const base = { status: "saved", channel: "phone", staff: "Zzq Asha", staff_id: "p1", dialed_at: "2026-12-21T05:00:00Z", started_at: null, ended_at: null,
      answered: true, duration_seconds: 30, recording_status: "none", recording_path: null, outcome: null, interest: null, outcome_label: null, direction: "outbound",
      device_outcome: null, notes: null, saved_at: null, offer: null, interaction_code: null, follow_up: null, list: null, list_item_id: null, form_submission_id: null,
      client: { code: "MKC-101", name: "Zzq Demo", do_not_call: false }, phone: "919820058701", rejected: false };
    mocks.loadCallLog.mockResolvedValue({ total: 2, rows: [{ ...base, id: "c1", code: "CL-1" }, { ...base, id: "c2", code: "CL-2" }] });
    mocks.deleteCalls.mockResolvedValue(1);
    render(<CallsSection navigate={() => {}} search="?tab=log" />);
    fireEvent.click(await screen.findByRole("button", { name: "Select" }));
    fireEvent.click(screen.getAllByRole("checkbox")[0]!);
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(screen.getByTestId("calls-delete-bar").textContent).toContain("Delete 1 call and their Timeline entries?");
    expect(mocks.deleteCalls).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(mocks.deleteCalls).toHaveBeenCalledWith(["c1"]));
  });

  it("does not offer deleting without the right", async () => {
    mocks.loadCallOptions.mockResolvedValue(caller);
    mocks.loadCallLog.mockResolvedValue({ total: 0, rows: [] });
    render(<CallsSection navigate={() => {}} search="?tab=log" />);
    await screen.findByTestId("calls-log-a-call");
    expect(screen.queryByRole("button", { name: "Select" })).toBeNull();
  });
});
