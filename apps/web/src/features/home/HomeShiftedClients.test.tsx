// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ shifted: vi.fn(), createFollowUp: vi.fn(), workspace: vi.fn() }));
vi.mock("@jewelos/data/customers/crmWorkspace", async (importOriginal) => ({ ...await importOriginal<object>(), loadCrmPurchaseShifted: mocks.shifted, loadCrmWorkspace: mocks.workspace }));
vi.mock("@jewelos/data/customers/crmV2", async (importOriginal) => ({ ...await importOriginal<object>(), createCrmV2FollowUp: mocks.createFollowUp }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { HomeShiftedClients, daysBefore, shiftedToCall } from "./HomeShiftedClients";
import type { CrmShiftRow } from "@jewelos/data/customers/crmWorkspace";

const row = (n: number, extra: Partial<CrmShiftRow> = {}): CrmShiftRow => ({
  interaction_id: `i${n}`, interaction_code: `MKI-${n}`, client_code: `MKV-${n}`, client_name: `Zzq Client ${n}`, phone: `91982005630${n}`,
  occurred_at: "2026-12-14T06:00:00Z", visit_day: "2026-12-14", source_branch: "Bandra", destination_branch_id: "b1", destination_branch: "Andheri", wanted: "Andheri",
  crm: "Riya", salesperson: "Neha", requirement: "Gold chain", visited_code: null, visited_at: null, queue_id: null, queue_status: null, ...extra,
});
const answer = (rows: CrmShiftRow[], total = rows.length) => ({ total, rows, destinations: [], from: "2026-10-16", to: null });
const navigate = vi.fn();
const show = () => render(<HomeShiftedClients branchId="b1" branchName="Andheri" onNavigate={navigate} refreshSignal={0} />);

beforeEach(() => { mocks.workspace.mockResolvedValue({ staff: [] }); mocks.createFollowUp.mockResolvedValue({ code: "MKFU-1" }); });
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("clients shifted to the person's store, on Home", () => {
  it("asks for the person's own store, 60 days back, and offers Call, Follow-up and Walk-in", async () => {
    mocks.shifted.mockResolvedValue(answer([row(1)]));
    show();
    const list = await screen.findByRole("list", { name: "Clients shifted to Andheri" });
    const [filters, page] = mocks.shifted.mock.calls[0]!;
    expect(filters).toMatchObject({ destination: "b1", from: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) });
    expect(page).toBe(0);
    expect(within(list).getByRole("link", { name: "Call Zzq Client 1" }).getAttribute("href")).toBe("tel:+919820056301");
    expect(list.textContent).toContain("From Bandra");
    fireEvent.click(within(list).getByRole("button", { name: "Add walk-in for Zzq Client 1" }));
    expect(navigate).toHaveBeenCalledWith("/crm/v2?q=919820056301&branch=b1&origin=i1");
    fireEvent.click(screen.getByRole("button", { name: "View all" }));
    expect(navigate).toHaveBeenCalledWith("/crm/v2/purchase-shifted/b1");
  });

  it("saves a follow-up for the client and reads the list again", async () => {
    mocks.shifted.mockResolvedValue(answer([row(1)]));
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Create follow-up for Zzq Client 1" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("What is it for"), { target: { value: "Show the chain" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save follow-up" }));
    await waitFor(() => expect(mocks.createFollowUp).toHaveBeenCalledWith(expect.objectContaining({ clientCode: "MKV-1", reason: "Show the chain", assignedTo: null })));
    await waitFor(() => expect(mocks.shifted).toHaveBeenCalledTimes(2));
  });

  it("never dials a hidden number, and adds the walk-in by Client ID instead", async () => {
    mocks.shifted.mockResolvedValue(answer([row(1, { phone: "••••••6301" })]));
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Add walk-in for Zzq Client 1" }));
    expect(screen.queryByRole("link", { name: /^Call/ })).toBeNull();
    expect(navigate).toHaveBeenCalledWith("/crm/v2?q=MKV-1&branch=b1&origin=i1");
  });

  it("shows nothing when nobody is waiting or the read fails", async () => {
    mocks.shifted.mockResolvedValue(answer([row(1, { visited_at: "2026-12-15T06:00:00Z", visited_code: "MKI-9" })]));
    const { container } = show();
    await waitFor(() => expect(mocks.shifted).toHaveBeenCalled());
    expect(container.textContent).toBe("");
    cleanup();
    mocks.shifted.mockRejectedValue(new Error("offline"));
    const failed = show();
    await waitFor(() => expect(mocks.shifted).toHaveBeenCalledTimes(2));
    expect(failed.container.textContent).toBe("");
  });

  it("leaves out who came or is in the queue, keeps a client once, and puts people without a follow-up first", () => {
    const follow = { due_at: "2026-12-16T05:30:00Z", kind: "hot", assigned_to: "Riya" };
    const rows = [row(1, { follow_up: follow }), row(2), row(2, { interaction_id: "older" }), row(3, { queue_status: "pending" }), row(4, { visited_at: "2026-12-15T06:00:00Z" })];
    expect(shiftedToCall(rows).map((item) => item.interaction_id)).toEqual(["i2", "i1"]);
    expect(daysBefore("2026-03-01", 60)).toBe("2025-12-31");
  });
});
