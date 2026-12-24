// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => Object.fromEntries(["readMarketingStart", "readMarketingHome", "readCampaigns", "readCampaign", "readWork", "readAgencies", "readResults", "readSpend", "saveMarketing", "moveItem", "moveStep", "recordWork", "closeCampaign", "shortenChecklist", "proofFileProblem", "removeMarketing", "setUpMarketing", "recordMarketingExport", "addProofLink", "addProofFile", "removeProof", "marketingFileUrl"].map((name) => [name, vi.fn()])) as Record<string, ReturnType<typeof vi.fn>>);
vi.mock("@jewelos/data/marketing/api", () => ({ ...api, CAMPAIGN_LIMIT: 300 }));
vi.mock("@/auth/AuthContext", () => ({ useAuth: () => ({ access: { permissions: { "marketing.view_all": true, "marketing.finance": true } }, profile: { id: "me", tenant_id: "t" } }) }));
import { MarketingWorkspace } from "./MarketingWorkspace";

const kind = { id: "k1", version: 1, side: "online", name: "Influencer collaboration", item_word: "Influencer", per_store: false, asks_place: false, asks_visitors: true, outputs: ["Videos", "Reels"], steps: [], sort_order: 10, is_active: true };
const can = { manage: true, finance: true, export: true, settings: true };
const start = (over: object = {}) => ({ me: "me", today: "2026-12-17", sees_all: true, sees_money: true, can, reminders: false, kinds: [kind], agencies: [{ id: "ag", name: "Barcode", active: true }], branches: [{ id: "b1", name: "Bandra", active: true }], people: [{ id: "me", name: "Asha", active: true }], ...over });
const CAMPAIGN = "11111111-1111-4111-8111-111111111111"; const ITEM = "22222222-2222-4222-8222-222222222222";
const row = (over: object = {}) => ({ id: CAMPAIGN, name: "Akshaya Tritiya", start: "2026-12-10", end: "2026-12-30", key_date: null, branch_ids: ["b1"], owner_id: "me", state: "running", items: 1, done: 0, late: 1, problems: 0, short: 0, on_time: 0, waiting: 0, online: 1, online_done: 0, offline: 0, offline_done: 0, views: 0, enquiries: 0, visitors: 0, customers: 0, sales: 0, budget: 500000, spent: 0, closed: false, whole: true, defined: true, activities_n: 1, started: 1, ready: 1, ready_done: 0, run_steps: 0, run_steps_done: 0, close_steps: 0, close_steps_done: 0, must_open: 0, steps_late: 1, recorded: [], targets: {}, no_results_reason: null, ...over });
const item = (over: object = {}) => ({ id: ITEM, version: 4, name: "Riya Style", branch_id: null, place: null, link: null, owner_id: "me", due_on: "2026-12-15", first_due: "2026-12-15", done_on: null, started: false, is_done: false, is_short: false, is_late: true, on_time: false, has_problem: false, problem: null, done_note: null, note: null, fee: null, visitors_expected: null, can_edit: true, can_do: true, outputs: [{ id: "o1", name: "Videos", qty: 3, done: 1 }, { id: "o2", name: "Reels", qty: 2, done: 0 }], files: [], ...over });
const step = (over: object = {}) => ({ id: "s1", version: 1, title: "Agree on price", owner_id: "me", due_on: "2026-12-12", done: false, late: true, can_do: true, stage: "ready", level: "task", skipped: false, auto: false, auto_done: false, outcome_note: null, done_on: null, ...over });
const campaign = (items: readonly object[] = [item()], over: object = {}) => ({ ...row(), version: 2, offer: "20% off", objective: null, wanted_action: null, close_note: null, closed_on: null, can_shorten: false, can_plan: true, found: CAMPAIGN, results: [], activities: [{ id: "a1", version: 1, name: "Influencer collaboration", kind_id: "k1", side: "online", agency_id: "ag", owner_id: "me", due_on: "2026-12-20", note: null, budget: null, spent: 0, can_edit: true, items, steps: [step()] }], ...over });
const stepWork = (over: object = {}) => ({ what: "step", id: "s1", version: 1, title: "Agree on price", campaign_id: CAMPAIGN, campaign: "Akshaya Tritiya", activity_id: "a1", activity: "Influencer collaboration", side: "online", agency_id: "ag", owner_id: "me", branch_id: null, due_on: "2026-12-12", done_on: null, is_done: false, is_late: true, has_problem: false, problem: null, promised: 0, delivered: 0, can_open: true, can_do: true, stage: "ready", level: "task", skipped: false, started: false, is_short: false, on_time: false, first_due: null, place: null, held: null, held_by: null, units: [], ...over });
const show = (path: string, search = "") => { const go = vi.fn(); return { go, ...render(<MarketingWorkspace navigate={go} path={path} search={search} />) }; };

beforeEach(() => { Object.values(api).forEach((mock) => mock.mockReset()); api.readMarketingStart!.mockResolvedValue(start()); api.saveMarketing!.mockResolvedValue("new"); api.moveItem!.mockResolvedValue(5); api.moveStep!.mockResolvedValue(undefined); api.recordWork!.mockResolvedValue(6); api.closeCampaign!.mockResolvedValue(undefined); api.proofFileProblem!.mockReturnValue(null); api.readSpend!.mockResolvedValue([]); api.readCampaigns!.mockResolvedValue([]); api.readMarketingHome!.mockResolvedValue({ campaigns: [], late: 0, today: 0, week: 0, problems: 0, attention: [] }); });
afterEach(cleanup);

describe("Marketing section", () => {
  it("says what to do when the database update is not applied yet", async () => {
    api.readMarketingStart!.mockRejectedValue(new Error("Could not find the function public.marketing_simple_start without parameters in the schema cache"));
    show("/marketing");
    expect(await screen.findByText(/Marketing needs the latest database update \(0611\)/)).toBeTruthy();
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
    expect(api.saveMarketing).toHaveBeenCalledWith("campaign", null, { name: "Diwali", offer: "", branch_ids: ["b1"], start: "2027-01-05", end: "2027-01-20", key_date: null, owner_id: "me", budget: null, objective: "", wanted_action: "", targets: { enquiries: null, visitors: null, customers: null, sales: null }, activities: [{ kind_id: "k1", agency_id: "ag", owner_id: null }] });
  });

  it("opens the work a notification names, and confirms it with its proof in one save", async () => {
    api.readCampaign!.mockResolvedValue(campaign([item()], { found: ITEM }));
    show(`/marketing/activities/${ITEM}`);
    const panel = await screen.findByRole("dialog", { name: "Riya Style" });
    expect(api.readCampaign).toHaveBeenCalledWith(ITEM);
    // Nothing is entered yet, and one video of three is no delivery.
    expect((within(panel).getByRole("button", { name: "Save progress" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(within(panel).getByRole("button", { name: "All received" }));
    expect(within(panel).getByRole("button", { name: "Save progress" })).toBeTruthy();
    fireEvent.change(within(panel).getByLabelText("Link"), { target: { value: "instagram.com/reel/1" } });
    fireEvent.click(within(panel).getByRole("button", { name: "Confirm delivery" })); fireEvent.click(within(panel).getByRole("button", { name: /Confirm delivery|Saving/ }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Riya Style" })).toBeNull());
    expect(api.recordWork).toHaveBeenCalledTimes(1);
    expect(api.recordWork!.mock.calls[0]!.slice(0, 3)).toMatchObject(["t", { id: ITEM, version: 4 }, { outputs: [{ id: "o1", done: 3 }, { id: "o2", done: 2 }], links: ["instagram.com/reel/1"], finish: true, short: false, result: null, on: "2026-12-17" }]);
    expect(api.moveItem).not.toHaveBeenCalled(); expect(api.moveStep).not.toHaveBeenCalled();
  });

  it("saves part of it as progress, and closes with less only with a reason", async () => {
    api.readCampaign!.mockResolvedValue(campaign([item()], { found: ITEM }));
    show(`/marketing/campaigns/${ITEM}`);
    const panel = await screen.findByRole("dialog", { name: "Riya Style" });
    fireEvent.change(within(panel).getByLabelText("Videos received"), { target: { value: "2" } });
    // More of one thing does not make up for the other.
    fireEvent.change(within(panel).getByLabelText("Reels received"), { target: { value: "9" } });
    expect(within(panel).queryByRole("button", { name: "Confirm delivery" })).toBeNull();
    fireEvent.click(within(panel).getByRole("button", { name: "Close with less" }));
    fireEvent.change(await screen.findByLabelText(/Still missing: Videos \(1\)/), { target: { value: "She was travelling" } });
    fireEvent.click(screen.getAllByRole("button", { name: "Close with less" }).at(-1)!);
    await waitFor(() => expect(api.recordWork).toHaveBeenCalledTimes(1));
    expect(api.recordWork!.mock.calls[0]![2]).toMatchObject({ finish: true, short: true, note: "She was travelling" });
  });

  it("keeps what was typed when the save or a file is refused", async () => {
    api.readCampaign!.mockResolvedValue(campaign([item()], { found: ITEM })); api.recordWork!.mockRejectedValue(new Error("shop.jpg: network"));
    show(`/marketing/campaigns/${ITEM}`);
    const panel = await screen.findByRole("dialog", { name: "Riya Style" });
    fireEvent.click(within(panel).getByRole("button", { name: "One more Reels" }));
    fireEvent.change(within(panel).getByLabelText("Choose photos or files"), { target: { files: [new File(["x"], "shop.jpg")] } });
    fireEvent.click(within(panel).getByRole("button", { name: "Save progress" }));
    await waitFor(() => expect(api.recordWork).toHaveBeenCalled());
    expect((within(panel).getByLabelText("Reels received") as HTMLInputElement).value).toBe("1");
    expect(within(panel).getByText("shop.jpg")).toBeTruthy();
  });

  it("names the next action, and asks a person to confirm what a photo cannot show", async () => {
    const base = campaign([item({ is_late: false, due_on: "2026-12-20" })]);
    api.readCampaign!.mockResolvedValue({ ...base, activities: [{ ...base.activities[0]!, steps: [step({ level: "must", title: "Permission received" }), step({ id: "t", level: "tip", title: "Read this first" })] }] });
    show(`/marketing/campaigns/${CAMPAIGN}`);
    const next = await screen.findByRole("region", { name: "Next action" });
    expect(next.textContent).toContain("Permission received");
    expect(screen.queryByRole("checkbox", { name: "Permission received" })).toBeNull(); expect(screen.queryByText("Read this first")).toBeNull();
    fireEvent.click(within(next).getByRole("button", { name: "Confirm" }));
    fireEvent.click(await screen.findByRole("button", { name: "I confirm this" }));
    await waitFor(() => expect(api.moveStep).toHaveBeenCalledWith(expect.objectContaining({ id: "s1", version: 1 }), "done", null));
  });

  it("does not close a campaign with work open, and asks for results or the reason", async () => {
    api.readCampaign!.mockResolvedValue(campaign([item()], { end: "2026-12-16", state: "finished" }));
    const view = show(`/marketing/campaigns/${CAMPAIGN}`);
    fireEvent.click(await screen.findByRole("button", { name: /Results and close/ }));
    expect((await screen.findByRole("button", { name: "Close the campaign" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("Finish first")).toBeTruthy(); expect(screen.getAllByText("Not recorded").length).toBeGreaterThan(2);
    view.unmount();
    const done = campaign([item({ is_done: true, is_late: false, on_time: true, done_on: "2026-12-14" })], { end: "2026-12-16", state: "finished", done: 1, late: 0 });
    api.readCampaign!.mockResolvedValue({ ...done, activities: [{ ...done.activities[0]!, steps: [] }] });
    show(`/marketing/campaigns/${CAMPAIGN}`);
    fireEvent.click(await screen.findByRole("button", { name: /Results and close/ }));
    fireEvent.click(await screen.findByLabelText("There are no results to enter")); fireEvent.change(screen.getByLabelText("Why not?"), { target: { value: "Only a wish" } });
    fireEvent.click(screen.getByRole("button", { name: "Close the campaign" }));
    await waitFor(() => expect(api.closeCampaign).toHaveBeenCalledWith(expect.objectContaining({ id: CAMPAIGN, version: 2 }), true, null, "Only a wish"));
  });

  it("shows the shorter checklist before it is used", async () => {
    api.readCampaign!.mockResolvedValue(campaign([item()], { can_shorten: true })); api.shortenChecklist!.mockResolvedValue([{ what: "drop", activity: "Influencer collaboration", title: "Collect the links", level: "task", due_on: null }]);
    show(`/marketing/campaigns/${CAMPAIGN}`);
    fireEvent.click(await screen.findByRole("button", { name: "See the shorter one" }));
    expect(await screen.findByText("Collect the links")).toBeTruthy();
    expect(api.shortenChecklist!.mock.calls.every((call) => call[1] === false)).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Use the shorter one" }));
    await waitFor(() => expect(api.shortenChecklist!.mock.calls.at(-1)![1]).toBe(true));
  });

  it("shows partly done work in the calendar, filters it, and updates it there", async () => {
    window.history.replaceState({}, "", "/marketing/calendar");
    api.readWork!.mockResolvedValue({ total: 2, rows: [stepWork({ due_on: "2026-12-18", is_late: false }), stepWork({ what: "item", id: ITEM, title: "Riya Style", stage: "run", due_on: "2026-12-18", is_late: false, started: true, units: [{ name: "Videos", qty: 3, done: 1 }] })] });
    api.readCampaign!.mockResolvedValue(campaign());
    show("/marketing/calendar", "?month=2026-12&what=item");
    const line = await screen.findByRole("button", { name: /Influencer collaboration: Riya Style. In progress, 1 of 3 Videos/ });
    expect(api.readWork).toHaveBeenCalledWith({ from: "2026-11-30", to: "2027-01-03", done: true });
    expect(screen.queryByText("Agree on price")).toBeNull();
    fireEvent.click(line);
    expect(await screen.findByRole("dialog", { name: "Riya Style" })).toBeTruthy();
    fireEvent.click(within(screen.getByRole("dialog", { name: "Riya Style" })).getByRole("button", { name: "Close" }));
    fireEvent.click(screen.getByRole("button", { name: "Next month" }));
    expect(window.location.search).toContain("month=2027-01"); expect(window.location.search).toContain("what=item");
  });

  it("keeps work that waits for somebody else apart in My work", async () => {
    api.readWork!.mockResolvedValue({ total: 2, rows: [stepWork(), stepWork({ what: "item", id: ITEM, title: "SV Road", is_late: false, due_on: "2026-12-20", held: "Permission received", held_by: "me" })] });
    show("/marketing/todo");
    expect(await screen.findByText("Agree on price")).toBeTruthy();
    expect(screen.queryByText(/SV Road/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show: Blocked or waiting" }));
    expect(await screen.findByText(/SV Road/)).toBeTruthy(); expect(screen.getByText(/Waiting for: Permission received/)).toBeTruthy();
  });

  it("puts agencies, results and spend behind Manage", async () => {
    api.readAgencies!.mockResolvedValue([]);
    const { go } = show("/marketing/agencies");
    const manage = await screen.findByRole("group", { name: "Manage" });
    expect(within(manage).getAllByRole("button").map((button) => button.textContent)).toEqual(["Agencies", "Results", "Spend"]);
    fireEvent.click(within(manage).getByRole("button", { name: "Spend" }));
    expect(go).toHaveBeenCalledWith("/marketing/spend");
  });

  it("offers no change to someone who may only look, and no amounts", async () => {
    api.readMarketingStart!.mockResolvedValue(start({ sees_all: false, sees_money: false, can: { manage: false, finance: false, export: false, settings: false } }));
    const own = campaign([item({ can_edit: false, can_do: false })], { found: ITEM, can_plan: false, budget: null, spent: null });
    api.readCampaign!.mockResolvedValue({ ...own, activities: own.activities.map((activity) => ({ ...activity, can_edit: false })) });
    show(`/marketing/campaigns/${ITEM}`);
    const panel = await screen.findByRole("dialog", { name: "Riya Style" });
    for (const name of ["Confirm delivery", "Save progress", "Close with less", "Change details", "Add photo or file", "Report a problem", "Add result"]) expect(within(panel).queryByRole("button", { name })).toBeNull();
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
    let finish = () => {}; api.moveStep!.mockReturnValue(new Promise<void>((resolve) => { finish = resolve; }));
    api.readWork!.mockResolvedValue({ total: 1, rows: [stepWork()] });
    show("/marketing/todo");
    const tick = await screen.findByRole("checkbox", { name: "Agree on price" });
    fireEvent.click(tick); fireEvent.click(tick); finish();
    await waitFor(() => expect(api.readWork).toHaveBeenCalledTimes(2));
    expect(api.moveStep).toHaveBeenCalledTimes(1); expect(api.moveStep).toHaveBeenCalledWith(expect.objectContaining({ id: "s1" }), "done");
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
