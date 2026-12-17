// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ read: vi.fn(), write: vi.fn(), list: vi.fn(), save: vi.fn() }));
vi.mock("@jewelos/data/marketing/api", () => ({ marketingRead: mocks.read, marketingWrite: mocks.write, listMarketing: mocks.list, saveMarketing: mocks.save, addMarketingFile: vi.fn(), marketingFileUrl: vi.fn(), MARKETING_FILE_TYPES: {} }));
vi.mock("@/auth/AuthContext", () => ({ useAuth: () => ({ profile: { id: "me", tenant_id: "t" } }) }));

import { MarketingWorkspace } from "./MarketingWorkspace";
import { saveThen } from "./kit";

const all = { manage: true, approve: true, verify: true, finance: true, meetings: true, export: true, settings: true };
const boot = (over: object = {}) => ({ me: "me", today: "2026-12-17", sees_all: true, sees_money: true, can: all, settings: null, waiting: { approvals: 2 }, lookups: [{ id: "on", kind: "channel", code: "online", name: "Online", active: true }], workstreams: [{ id: "ws", code: "influencer", name: "Influencer Marketing", active: true }],
  types: [], agencies: [{ id: "ag", name: "Barcode", active: true }], kpis: [], branches: [], people: [{ id: "doer", name: "Doer", active: true }], campaigns: [{ id: "c1", name: "Women's Day", active: true }], ...over });
const activity = (over: object = {}) => ({ id: "a1", version: 1, ref: "ACT-0001", name: "Influencer 1", campaign: "Women's Day", is_leaf: true, execution_status: "completed", approval_status: "approved", approved_qty: 5, delivered_qty: 4, planned_end: "2026-12-14", owner_id: "doer", agency_id: "ag", budget: 50000, actual: 0, ...over });
const server = (handlers: Record<string, unknown>) => mocks.read.mockImplementation(async (name: string, args: unknown) => { const reply = handlers[name]; if (reply === undefined) throw new Error(`Unexpected read ${name}`); return typeof reply === "function" ? (reply as (args: unknown) => unknown)(args) : reply; });
const show = (path: string, search = "") => { const go = vi.fn(); return { go, ...render(<MarketingWorkspace navigate={go} path={path} search={search} />) }; };

beforeEach(() => { Object.values(mocks).forEach((mock) => mock.mockReset()); mocks.list.mockResolvedValue({ rows: [], total: 0 }); });
afterEach(cleanup);

describe("Marketing section", () => {
  it("says what to do when the database update is not applied yet", async () => {
    mocks.read.mockRejectedValue(new Error("Could not find the function public.marketing_bootstrap without parameters in the schema cache"));
    show("/marketing");
    expect(await screen.findByText(/Marketing needs the latest database update/)).toBeTruthy();
  });

  it("lists only the pages a person may open", async () => {
    server({ marketing_bootstrap: boot({ sees_all: false, sees_money: false, can: { ...all, manage: false, approve: false, finance: false, export: false, settings: false } }), marketing_activities: { rows: [activity()], total: 1 } });
    show("/marketing/activities");
    const nav = await screen.findByRole("navigation", { name: "Marketing" });
    expect(within(nav).queryByText("Marketing Settings")).toBeNull();
    expect(within(nav).queryByText("Budget & Payments")).toBeNull();
    expect(within(nav).getByText("Activity Tracker")).toBeTruthy();
    expect(screen.queryByText("Budget")).toBeNull();
    expect(screen.queryByRole("button", { name: "Excel" })).toBeNull();
  });

  it("shows what was really delivered, also when the work was closed short", async () => {
    server({ marketing_bootstrap: boot(), marketing_activities: { rows: [activity()], total: 1 } });
    show("/marketing/activities");
    expect((await screen.findAllByText("80%")).length).toBeGreaterThan(0);
    expect(screen.queryByText("100%")).toBeNull();
  });

  it("keeps the newest filter's rows when an older answer arrives late", async () => {
    const waiting: ((value: unknown) => void)[] = [];
    server({ marketing_bootstrap: boot(), marketing_activities: () => new Promise((resolve) => { waiting.push(resolve); }) });
    const view = show("/marketing/activities", "?state=overdue");
    await waitFor(() => expect(waiting).toHaveLength(1));
    view.rerender(<MarketingWorkspace navigate={view.go} path="/marketing/activities" search="?state=blocked" />);
    await waitFor(() => expect(waiting).toHaveLength(2));
    waiting[1]!({ rows: [activity({ name: "Newest" })], total: 1 });
    expect((await screen.findAllByText("Newest")).length).toBeGreaterThan(0);
    waiting[0]!({ rows: [activity({ name: "Old answer" })], total: 1 });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByText("Old answer")).toBeNull();
  });

  it("opens nothing but the page asked for", async () => {
    server({ marketing_bootstrap: boot(), marketing_activities: { rows: [], total: 0 } });
    show("/marketing/activities");
    await screen.findByText("No activities found");
    expect([...new Set(mocks.read.mock.calls.map(([name]) => name))].sort()).toEqual(["marketing_activities", "marketing_bootstrap"]);
  });

  it("shows an approver what is asked, and sends the decision once", async () => {
    server({ marketing_bootstrap: boot() });
    const row = { id: "ap", version: 1, ref: "APR-1", title: "Akshaya Tritiya", category: "campaign_plan", status: "pending", level: 1, levels: 1, entity: "campaign", entity_id: "c1", requested_by: "doer", requested_at: "2026-12-17T06:00:00Z", can_decide: true, payload: { end: "2027-01-10", start: "2026-12-10", budget: 300000, main_activities: ["Outdoor"] } };
    mocks.list.mockResolvedValue({ rows: [row], total: 1 }); mocks.write.mockResolvedValue({ status: "approved" });
    show("/marketing/approvals", "?approval=ap");
    const panel = await screen.findByRole("dialog");
    expect(within(panel).getByText("₹3,00,000")).toBeTruthy();
    const words = panel.textContent!; expect(words.indexOf("10 Dec 2026")).toBeLessThan(words.indexOf("10 Jan 2027"));
    fireEvent.click(within(panel).getByRole("button", { name: "Approve" }));
    const confirm = (await screen.findAllByRole("button", { name: "Approve" })).find((button) => button.getAttribute("type") === "submit")!;
    fireEvent.click(confirm); fireEvent.click(confirm);
    await waitFor(() => expect(mocks.write).toHaveBeenCalledTimes(1));
    expect(mocks.write).toHaveBeenCalledWith("marketing_decide", { p_id: "ap", p_decision: "approved", p_note: null });
  });
});

describe("saving and then sending", () => {
  it("sends the version that was just saved", async () => {
    const next = vi.fn().mockResolvedValue(null); const refresh = vi.fn();
    await saveThen(async () => ({ id: "r", version: 8 }), 7, refresh, next);
    expect(next).toHaveBeenCalledWith(8); expect(refresh).not.toHaveBeenCalled();
  });
  it("reads the saved version again when sending is refused", async () => {
    const refresh = vi.fn();
    await expect(saveThen(async () => ({ id: "r", version: 8 }), 7, refresh, async () => { throw new Error("Still needed: Locations"); })).rejects.toThrow("Still needed: Locations");
    expect(refresh).toHaveBeenCalledTimes(1);
  });
});
