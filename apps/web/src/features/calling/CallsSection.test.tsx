// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CallHome, CallOptions } from "@jewelos/core";

const mocks = vi.hoisted(() => ({
  loadCallOptions: vi.fn(), loadCallHome: vi.fn(), loadCallAllocations: vi.fn(), loadCallLog: vi.fn(), loadCallFollowUps: vi.fn(),
  skipCallListItem: vi.fn(), callRecordingPlayUrl: vi.fn(), dialNumber: vi.fn(),
  startCall: vi.fn(), reportCalls: vi.fn(), finishCallRecording: vi.fn(), callRecordingUploadUrl: vi.fn(), lookUpCaller: vi.fn(), reportWhatsAppCalls: vi.fn(),
}));
vi.mock("@jewelos/data/customers/calling", () => mocks);
import { CallsSection } from "./CallsSection";
import { resetCallSessionForTests } from "./callSession";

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

afterEach(() => { cleanup(); vi.clearAllMocks(); resetCallSessionForTests(); });

describe("the Calls section", () => {
  it("shows a caller Home, Allocations, Call log and Follow-ups only, with Runo's numbers", async () => {
    mocks.loadCallOptions.mockResolvedValue(caller);
    mocks.loadCallHome.mockResolvedValue(home);
    render(<CallsSection navigate={() => {}} search="" />);
    await waitFor(() => expect(screen.getByTestId("calls-directions").textContent).toContain("5Overall4Outgoing1Incoming1WhatsApp"));
    expect(screen.getAllByRole("group", { name: "Calls pages" })[0]!.textContent).toBe("HomeAllocationsCall logFollow-ups");
    expect(screen.getByTestId("calls-open").textContent).toContain("7Allocations");
    expect(screen.getByTestId("calls-offers").textContent).toContain("Diwali offer");
    expect(mocks.loadCallHome).toHaveBeenCalledWith({ period: "today", team: false, staff: undefined });
    expect(screen.queryByRole("button", { name: "Me" })).toBeNull();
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
    expect(screen.getByTestId("allocation").textContent).toContain("Not contacted");
    expect(screen.getByTestId("allocation").textContent).toContain("Given by Zzq Manager");
    expect(screen.queryByRole("button", { name: "Open 360" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Call Zzq Ravi" }));
    await waitFor(() => expect(mocks.startCall).toHaveBeenCalledWith("MKC-101", { listItemId: "i1", channel: "phone" }));
  });

  it("shows Team and Lists to a manager", async () => {
    mocks.loadCallOptions.mockResolvedValue({ ...caller, can_review: true, can_manage: true, can_export: true });
    mocks.loadCallHome.mockResolvedValue({ ...home, can_review: true });
    render(<CallsSection navigate={() => {}} search="" />);
    await waitFor(() => expect(screen.getAllByRole("group", { name: "Calls pages" })[0]!.textContent).toBe("HomeAllocationsCall logFollow-upsTeamLists"));
    expect(screen.getAllByRole("button", { name: "Team" })).toHaveLength(2);
  });

  it("finds who a dialled number is, and makes a new number a client before calling it", async () => {
    mocks.loadCallOptions.mockResolvedValue(caller);
    mocks.loadCallHome.mockResolvedValue(home);
    mocks.dialNumber.mockResolvedValueOnce({ found: false }).mockResolvedValueOnce({ found: true, created: true, dial: "+919820058799",
      call: { id: "c2", client: { code: "MKC-102", name: "Zzq New", do_not_call: false } } });
    render(<CallsSection navigate={() => {}} search="" />);
    fireEvent.click(await screen.findByTestId("calls-dial"));
    fireEvent.change(await screen.findByRole("textbox", { name: "Number" }), { target: { value: "9820058799" } });
    fireEvent.click(await screen.findByRole("button", { name: "Create new customer" }, { timeout: 2000 }));
    fireEvent.change(screen.getByPlaceholderText("Name as the client gives it"), { target: { value: "Zzq New" } });
    fireEvent.click(screen.getByRole("button", { name: "Create and call" }));
    await waitFor(() => expect(mocks.dialNumber).toHaveBeenLastCalledWith("+919820058799", "call", { name: "Zzq New", channel: "phone" }));
  });
});
