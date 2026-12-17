// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => Object.fromEntries(["readMarketingStart", "readMarketingHome", "readCampaigns", "readCampaign", "readWork", "readAgencies", "readResults", "readSpend", "saveMarketing", "moveItem", "tickStep", "removeMarketing", "setUpMarketing", "recordMarketingExport", "addProofLink", "addProofFile", "removeProof", "marketingFileUrl"].map((name) => [name, vi.fn()])) as Record<string, ReturnType<typeof vi.fn>>);
vi.mock("@jewelos/data/marketing/api", () => api);
vi.mock("@/auth/AuthContext", () => ({ useAuth: () => ({ profile: { id: "me", tenant_id: "t" } }) }));
import { MarketingWorkspace } from "./MarketingWorkspace";

const kind = { id: "k1", version: 1, side: "online", name: "Influencer collaboration", item_word: "Influencer", per_store: false, asks_place: false, asks_visitors: true, outputs: ["Videos", "Reels"], steps: [], sort_order: 10, is_active: true };
const can = { manage: true, finance: true, export: true, settings: true };
const start = (over: object = {}) => ({ me: "me", today: "2026-12-17", sees_all: true, sees_money: true, can, reminders: false, kinds: [kind], agencies: [{ id: "ag", name: "Barcode", active: true }], branches: [{ id: "b1", name: "Bandra", active: true }], people: [{ id: "me", name: "Asha", active: true }], ...over });
const CAMPAIGN = "11111111-1111-4111-8111-111111111111"; const ITEM = "22222222-2222-4222-8222-222222222222";
const row = (over: object = {}) => ({ id: CAMPAIGN, name: "Akshaya Tritiya", start: "2026-12-10", end: "2026-12-30", key_date: null, branch_ids: ["b1"], owner_id: "me", state: "running", items: 1, done: 0, late: 1, problems: 0, short: 0, on_time: 0, waiting: 0, online: 1, online_done: 0, offline: 0, offline_done: 0, views: 0, enquiries: 0, visitors: 0, customers: 0, sales: 0, budget: 500000, spent: 0, ...over });
const item = (over: object = {}) => ({ id: ITEM, version: 4, name: "Riya Style", branch_id: null, place: null, link: null, owner_id: "me", due_on: "2026-12-15", first_due: "2026-12-15", done_on: null, is_done: false, is_short: false, is_late: true, on_time: false, has_problem: false, problem: null, done_note: null, note: null, fee: null, visitors_expected: null, can_edit: true, can_do: true, outputs: [{ id: "o1", name: "Videos", qty: 3, done: 1 }, { id: "o2", name: "Reels", qty: 2, done: 0 }], files: [], ...over });
const campaign = (items: readonly object[] = [item()], over: object = {}) => ({ ...row(), version: 2, offer: null, can_plan: true, found: CAMPAIGN, results: [], activities: [{ id: "a1", version: 1, name: "Influencer collaboration", kind_id: "k1", side: "online", agency_id: "ag", owner_id: "me", due_on: "2026-12-20", note: null, budget: null, spent: 0, can_edit: true, items, steps: [{ id: "s1", version: 1, title: "Agree on price", owner_id: "me", due_on: "2026-12-12", done: false, late: true, can_do: true }] }], ...over });
const show = (path: string, search = "") => { const go = vi.fn(); return { go, ...render(<MarketingWorkspace navigate={go} path={path} search={search} />) }; };

beforeEach(() => { Object.values(api).forEach((mock) => mock.mockReset()); api.readMarketingStart!.mockResolvedValue(start()); api.saveMarketing!.mockResolvedValue("new"); api.moveItem!.mockResolvedValue(5); api.tickStep!.mockResolvedValue(undefined); });
afterEach(cleanup);

describe("Marketing section", () => {
  it("says what to do when the database update is not applied yet", async () => {
    api.readMarketingStart!.mockRejectedValue(new Error("Could not find the function public.marketing_simple_start without parameters in the schema cache"));
    show("/marketing");
    expect(await screen.findByText(/Marketing needs the latest database update \(0578\)/)).toBeTruthy();
  });

  it("has no menu of its own: the pages are in the main menu", async () => {
    api.readMarketingHome!.mockResolvedValue({ campaigns: [row()], late: 1, today: 0, week: 0, problems: 0, attention: [] });
    show("/marketing");
    expect(await screen.findByText("Akshaya Tritiya")).toBeTruthy();
    expect(screen.queryByRole("navigation")).toBeNull();
    expect(api.readCampaign).not.toHaveBeenCalled(); expect(api.readWork).not.toHaveBeenCalled(); expect(api.readAgencies).not.toHaveBeenCalled();
  });

  it("creates a campaign with the chosen activities and their agency", async () => {
    api.readCampaigns!.mockResolvedValue([]);
    const { go } = show("/marketing/campaigns", "?new=1");
    fireEvent.change(await screen.findByLabelText("Campaign name"), { target: { value: "Diwali" } });
    fireEvent.change(screen.getByLabelText("First day"), { target: { value: "2027-01-05" } }); fireEvent.change(screen.getByLabelText("Last day"), { target: { value: "2027-01-20" } });
    fireEvent.click(screen.getByRole("button", { name: "Bandra" })); fireEvent.click(screen.getByRole("button", { name: "Next: choose activities" }));
    fireEvent.click(await screen.findByRole("button", { name: "Influencer collaboration" }));
    fireEvent.change(screen.getByLabelText("Agency"), { target: { value: "ag" } });
    fireEvent.click(screen.getByRole("button", { name: "Create campaign" })); fireEvent.click(screen.getByRole("button", { name: /Create campaign|Saving/ }));
    await waitFor(() => expect(go).toHaveBeenCalledWith("/marketing/campaigns/new"));
    expect(api.saveMarketing).toHaveBeenCalledTimes(1);
    expect(api.saveMarketing).toHaveBeenCalledWith("campaign", null, { name: "Diwali", offer: "", branch_ids: ["b1"], start: "2027-01-05", end: "2027-01-20", key_date: null, owner_id: "me", budget: null, activities: [{ kind_id: "k1", agency_id: "ag", owner_id: null }] });
  });

  it("opens the work a notification names, and sends what was received with the version that was read", async () => {
    api.readCampaign!.mockResolvedValue(campaign([item()], { found: ITEM }));
    show(`/marketing/activities/${ITEM}`);
    const panel = await screen.findByRole("dialog", { name: "Riya Style" });
    expect(api.readCampaign).toHaveBeenCalledWith(ITEM);
    fireEvent.click(within(panel).getByRole("button", { name: "All received" }));
    fireEvent.click(within(panel).getByRole("button", { name: "Mark as done" }));
    await waitFor(() => expect(api.moveItem).toHaveBeenCalledTimes(1));
    expect(api.moveItem!.mock.calls[0]![0]).toMatchObject({ id: ITEM, version: 4 });
    expect(api.moveItem!.mock.calls[0]!.slice(1)).toEqual(["done", { outputs: [{ id: "o1", done: 3 }, { id: "o2", done: 2 }], note: "", on: "2026-12-17" }]);
  });

  it("keeps what was typed when the database refuses", async () => {
    api.readCampaign!.mockResolvedValue(campaign([item()], { found: ITEM })); api.moveItem!.mockRejectedValue(new Error("Add a photo, a link or a note as proof"));
    show(`/marketing/campaigns/${ITEM}`);
    const panel = await screen.findByRole("dialog", { name: "Riya Style" });
    fireEvent.click(within(panel).getByRole("button", { name: "One more Reels" })); fireEvent.click(within(panel).getByRole("button", { name: "Mark as done" }));
    await waitFor(() => expect(api.moveItem).toHaveBeenCalled());
    expect((within(panel).getByLabelText("Reels received") as HTMLInputElement).value).toBe("1");
  });

  it("offers no change to someone who may only look, and no amounts", async () => {
    api.readMarketingStart!.mockResolvedValue(start({ sees_all: false, sees_money: false, can: { manage: false, finance: false, export: false, settings: false } }));
    const own = campaign([item({ can_edit: false, can_do: false })], { found: ITEM, can_plan: false, budget: null, spent: null });
    api.readCampaign!.mockResolvedValue({ ...own, activities: own.activities.map((activity) => ({ ...activity, can_edit: false })) });
    show(`/marketing/campaigns/${ITEM}`);
    const panel = await screen.findByRole("dialog", { name: "Riya Style" });
    for (const name of ["Mark as done", "Change details", "Add photo or file", "Report a problem", "Add result"]) expect(within(panel).queryByRole("button", { name })).toBeNull();
    fireEvent.click(within(panel).getByRole("button", { name: "Close" }));
    for (const name of ["Change", "Add influencer", "Change activity", "Cancel campaign"]) expect(screen.queryByRole("button", { name })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Report" }));
    expect(screen.queryByText("Budget")).toBeNull(); expect(screen.queryByRole("button", { name: "Excel" })).toBeNull();
  });

  it("does not load amounts or settings for people without them", async () => {
    api.readMarketingStart!.mockResolvedValue(start({ sees_money: false, can: { ...can, settings: false } }));
    const view = show("/marketing/spend");
    expect(await screen.findByText("You cannot see amounts")).toBeTruthy();
    expect(api.readSpend).not.toHaveBeenCalled();
    view.rerender(<MarketingWorkspace navigate={view.go} path="/marketing/settings" search="" />);
    expect(await screen.findByText("You cannot open Settings")).toBeTruthy();
  });

  it("ticks a task once, even when pressed twice", async () => {
    let finish = () => {}; api.tickStep!.mockReturnValue(new Promise<void>((resolve) => { finish = resolve; }));
    api.readWork!.mockResolvedValue({ total: 1, rows: [{ what: "step", id: "s1", version: 1, title: "Agree on price", campaign_id: CAMPAIGN, campaign: "Akshaya Tritiya", activity_id: "a1", activity: "Influencer collaboration", side: "online", agency_id: "ag", owner_id: "me", branch_id: null, due_on: "2026-12-12", done_on: null, is_done: false, is_late: true, has_problem: false, problem: null, promised: 0, delivered: 0, can_open: true, can_do: true }] });
    show("/marketing/todo");
    const tick = await screen.findByRole("checkbox", { name: "Agree on price" });
    fireEvent.click(tick); fireEvent.click(tick); finish();
    await waitFor(() => expect(api.readWork).toHaveBeenCalledTimes(2));
    expect(api.tickStep).toHaveBeenCalledTimes(1); expect(api.tickStep).toHaveBeenCalledWith("s1", true);
  });

  it("keeps the newest period's results when an older answer arrives late", async () => {
    const waiting: ((value: unknown) => void)[] = [];
    api.readResults!.mockImplementation(() => new Promise((resolve) => { waiting.push(resolve); }));
    show("/marketing/results");
    fireEvent.change(await screen.findByLabelText("Period"), { target: { value: "all" } });
    await waitFor(() => expect(waiting).toHaveLength(2));
    waiting[1]!({ campaigns: [row({ name: "Newest" })], kinds: [] });
    expect((await screen.findAllByText("Newest")).length).toBeGreaterThan(0);
    waiting[0]!({ campaigns: [row({ name: "Old answer" })], kinds: [] });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByText("Old answer")).toBeNull();
  });

  it("adds several locations at once from one form", async () => {
    api.readCampaign!.mockResolvedValue(campaign([]));
    show(`/marketing/campaigns/${CAMPAIGN}`);
    fireEvent.click(await screen.findByRole("button", { name: /Influencer collaboration/ })); fireEvent.click(screen.getByRole("button", { name: "Add influencer" }));
    fireEvent.change(screen.getByLabelText(/Name of the influencer/), { target: { value: "One\n\n Two " } }); fireEvent.change(screen.getByLabelText("How many Reels"), { target: { value: "2" } });
    fireEvent.click(screen.getByRole("button", { name: "Add 2" }));
    await waitFor(() => expect(api.saveMarketing).toHaveBeenCalled());
    expect(api.saveMarketing!.mock.calls[0]![2]).toMatchObject({ activity_id: "a1", names: ["One", "Two"], outputs: [{ name: "Videos", qty: 0 }, { name: "Reels", qty: 2 }] });
  });
});
