import { describe, expect, it } from "vitest";
import { campaignAttention, campaignPhases, closeReview, countedTwice, currentPhase, inCampaignGroup, isDueNow, missingText, myWorkGroup, nextStep, previewPlan, unitsText } from "./guide";
import { MARKETING_MENU_PAGES, marketingMenu, marketingRoute } from "./menu";
import { activityState, campaignState, itemState, percent, periodRange, safeCell, totalOutputs, workGroup, workTitle, type Activity, type Campaign, type Item, type Kind, type Result, type Step } from "./model";

const item = (over: Partial<Item> = {}): Item => ({ id: "i", version: 1, name: "Influencer One", branch_id: null, place: null, link: null, owner_id: null, due_on: "2026-12-20", first_due: null, done_on: null, started: false, is_done: false, is_short: false, is_late: false, on_time: false, has_problem: false, problem: null, done_note: null, note: null, fee: null, visitors_expected: null, can_edit: true, can_do: true, outputs: [], files: [], ...over });
const out = (name: string, qty: number, done = 0) => ({ id: name, name, qty, done });

describe("Marketing in the main menu", () => {
  it("has three everyday pages, and one entry for the rest", () => {
    const menu = (...held: string[]) => marketingMenu((key) => held.includes(key), () => true).map((entry) => `${entry.label} ${entry.path}`);
    expect(menu("marketing.view")).toEqual(["Campaigns /marketing/campaigns", "My work /marketing/todo", "Calendar /marketing/calendar"]);
    expect(menu("marketing.view_all")).toHaveLength(4);
    expect(menu("marketing.finance").at(-1)).toBe("Manage /marketing/agencies");
    expect(menu("marketing.settings").at(-1)).toBe("Manage /marketing/settings");
    expect(marketingMenu(() => true, (id) => id === "calendar").map((entry) => entry.key)).toEqual(["calendar"]);
    for (const page of MARKETING_MENU_PAGES) expect(marketingRoute(page.path)?.page).toBe(page.id);
  });
  it("still opens the addresses of earlier alerts", () => {
    const id = "22222222-2222-4222-8222-222222222222";
    expect(marketingRoute(`/marketing/activities/${id}`)).toEqual({ page: "campaigns", id });
    expect(marketingRoute(`/marketing/campaigns/${id}`)).toEqual({ page: "campaigns", id });
    expect(marketingRoute("/marketing/approvals")).toEqual({ page: "campaigns", id: null });
    expect(marketingRoute("/marketing")?.page).toBe("campaigns");
    expect(marketingRoute("/marketing/influencers")?.page).toBe("agencies");
    expect(marketingRoute("/tasks")).toBeNull();
  });
});

describe("where the work stands", () => {
  it("says plainly when less came than was promised, or it came late", () => {
    expect(itemState(item({ is_done: true, on_time: true })).text).toBe("Done");
    expect(itemState(item({ is_done: true, on_time: true, is_short: true })).text).toBe("Done, less than promised");
    expect(itemState(item({ is_done: true })).text).toBe("Done late");
    expect(itemState(item({ is_late: true, has_problem: true })).text).toBe("Blocked");
    expect(itemState(item({ started: true })).text).toBe("In progress");
    expect(itemState(item({ is_late: true, outputs: [out("Banners", 30, 20)] })).text).toBe("Late, partly done");
    expect(itemState(item({ outputs: [out("Reels", 2, 1)] })).text).toBe("In progress");
  });
  it("shows an activity without a plan as waiting, and late when one part is late", () => {
    expect(activityState({ items: [] }).text).toBe("Plan not added yet");
    expect(activityState({ items: [item({ is_done: true, on_time: true }), item({ is_late: true })] }).text).toBe("Late");
    expect(activityState({ items: [item({ is_done: true, on_time: true })] }).text).toBe("Done");
  });
  it("adds the same promise of several influencers, and extra work does not hide missing work", () => {
    expect(totalOutputs([item({ outputs: [out("Reels", 2, 5)] }), item({ outputs: [out("reels", 2), out("Videos", 3, 1)] })])).toEqual([{ name: "Reels", qty: 4, done: 2 }, { name: "Videos", qty: 3, done: 1 }]);
  });
  it("names the work so that a store or a road alone is never the whole line", () => {
    expect(workTitle({ what: "item", activity: "Pole banners", title: "SV Road" })).toBe("Pole banners: SV Road");
    expect(workTitle({ what: "plan", activity: "Pole banners", title: "Pole banners" })).toBe("Add the plan: Pole banners");
    expect(workTitle({ what: "step", activity: "Pole banners", title: "Price agreed" })).toBe("Price agreed");
  });
  it("never rounds up to everything", () => {
    expect(percent(199, 200)).toBe(99);
    expect(percent(0, 0)).toBeNull();
  });
  it("sorts To Do by day", () => {
    const at = (due_on: string | null, is_done = false) => workGroup({ due_on, is_done }, "2026-12-30");
    expect([at("2026-12-29"), at("2026-12-30"), at("2027-01-06"), at("2027-01-07"), at(null), at("2026-12-01", true)]).toEqual(["late", "today", "week", "later", "later", "done"]);
  });
  it("uses the Indian financial year", () => {
    expect(periodRange("year", "2027-02-10")).toEqual({ from: "2026-04-01", to: "2027-03-31" });
    expect(periodRange("last_year", "2026-12-17")).toEqual({ from: "2025-04-01", to: "2026-03-31" });
    expect(periodRange("quarter", "2027-01-15")).toEqual({ from: "2026-11-01", to: "2027-01-31" });
    expect(periodRange("month", "2028-02-15")).toEqual({ from: "2028-02-01", to: "2028-02-29" });
  });
  it("keeps names from becoming formulas in Excel", () => { expect(safeCell("=HYPERLINK()")).toBe("'=HYPERLINK()"); });
});

const T = "2026-12-24";
const step = (over: Partial<Step> = {}): Step => ({ id: "s", version: 1, title: "Design ready", owner_id: "me", due_on: "2026-12-26", done: false, late: false, can_do: true, stage: "ready", level: "task", skipped: false, auto: false, auto_done: false, outcome_note: null, done_on: null, ...over });
const activity = (over: Partial<Activity> = {}): Activity => ({ id: "a", version: 1, name: "Pole banners", kind_id: "k", side: "offline", agency_id: null, owner_id: "me", due_on: "2026-12-28", note: null, budget: null, spent: null, can_edit: true, items: [], steps: [], ...over });
/** A campaign whose totals are counted from its activities, as the database does. */
const campaign = (activities: readonly Activity[], over: Partial<Campaign> = {}): Campaign => {
  const items = activities.flatMap((row) => row.items); const steps = activities.flatMap((row) => row.steps).filter((row) => row.level !== "tip");
  const at = (...stages: string[]) => steps.filter((row) => stages.includes(row.stage)); const settled = (rows: readonly Step[]) => rows.filter((row) => row.done || row.skipped).length;
  return {
    id: "c", name: "Bridal offer", start: "2026-12-20", end: "2026-12-31", key_date: null, branch_ids: [], owner_id: "me", state: "running", items: items.length, done: items.filter((row) => row.is_done).length, late: items.filter((row) => row.is_late).length, problems: items.filter((row) => row.has_problem).length, short: 0, on_time: 0, waiting: activities.filter((row) => !row.items.length).length,
    online: 0, online_done: 0, offline: 0, offline_done: 0, views: 0, enquiries: 0, visitors: 0, customers: 0, sales: 0, budget: null, spent: null, closed: false, whole: true, defined: true, activities_n: activities.length, started: items.filter((row) => row.started).length,
    ready: at("plan", "ready").length, ready_done: settled(at("plan", "ready")), run_steps: at("run").length, run_steps_done: settled(at("run")), close_steps: at("close").length, close_steps_done: settled(at("close")), must_open: steps.filter((row) => row.level === "must" && !row.done && !row.skipped).length, steps_late: steps.filter((row) => row.late).length,
    recorded: [], targets: {}, no_results_reason: null, version: 1, offer: "20% off", objective: null, wanted_action: null, close_note: null, closed_on: null, can_shorten: false, can_plan: true, found: "c", activities, results: [], ...over,
  };
};
const statuses = (row: Campaign) => campaignPhases(row).map((phase) => phase.status).join(" ");
const done = { is_done: true, on_time: true, done_on: T };

describe("the five parts of a campaign", () => {
  it("follow from what is recorded, from an empty campaign to a closed one", () => {
    expect(statuses(campaign([], { defined: false }))).toBe("active todo todo todo todo");
    expect(statuses(campaign([activity()]))).toBe("done active todo todo todo");
    expect(statuses(campaign([activity({ items: [item()], steps: [step()] })], { state: "upcoming" }))).toBe("done done active todo todo");
    expect(statuses(campaign([activity({ items: [item()], steps: [step({ done: true })] })]))).toBe("done done done ready todo");
    expect(statuses(campaign([activity({ items: [item({ started: true })] })]))).toBe("done done done active todo");
    expect(statuses(campaign([activity({ items: [item(done)] })], { state: "finished" }))).toBe("done done done done ready");
    expect(statuses(campaign([activity({ items: [item(done)] })], { state: "finished", closed: true }))).toBe("done done done done done");
  });
  it("never call a campaign finished because its last day passed", () => {
    const ended = campaign([activity({ items: [item({ is_late: true })] })], { state: "finished", end: "2026-12-22" });
    expect(currentPhase(ended)?.id).toBe("run");
    expect(campaignState(ended).text).toBe("Ended, not closed");
    expect(campaignAttention(ended)).toEqual(["1 late", "ended, not closed"]);
    expect([inCampaignGroup(ended, "active"), inCampaignGroup(ended, "attention"), inCampaignGroup(ended, "closed")]).toEqual([true, true, false]);
  });
  it("are not a chain: work goes on beside what is still being prepared", () => {
    expect(statuses(campaign([activity(), activity({ id: "b", items: [item({ started: true })] })]))).toBe("done active todo active todo");
    expect(statuses(campaign([activity({ items: [item()], steps: [step({ level: "must" })] })]))).toBe("done done blocked todo todo");
  });
  it("do not count nothing as everything", () => {
    expect(campaignPhases(campaign([activity()]))[3]!.note).toBe("Nothing agreed yet");
    expect(campaignPhases(campaign([activity({ items: [item(done)] })]))[4]!.note).toBe("Results not recorded yet");
  });
  it("stop at cancelled", () => { expect(currentPhase(campaign([], { state: "cancelled" }))).toBeNull(); });
});

describe("the next action", () => {
  const permission = step({ id: "p", title: "Permission received", level: "must", owner_id: "asha", can_do: false });
  it("is the missing plan first, then what must be confirmed, then the nearest day", () => {
    expect(nextStep(campaign([]), T)).toEqual({ kind: "activities" });
    expect(nextStep(campaign([], { defined: false }), T)).toEqual({ kind: "define" });
    expect(nextStep(campaign([activity(), activity({ id: "b", steps: [step({ level: "must" })], items: [item()] })]), T)).toMatchObject({ kind: "work", now: true, work: { what: "plan" } });
    expect(nextStep(campaign([activity({ steps: [step(), step({ id: "m", level: "must", due_on: "2026-12-30" })], items: [item({ due_on: "2026-12-29" })] })]), T)).toMatchObject({ kind: "work", work: { id: "m" } });
  });
  it("tells a person who may not act whom it waits for, and leaves other activities free", () => {
    const held = activity({ items: [item({ id: "banner", due_on: "2026-12-28" })], steps: [permission] });
    expect(nextStep(campaign([held], { can_plan: false }), T)).toMatchObject({ kind: "wait", for: "asha", work: { held: "Permission received" } });
    expect(nextStep(campaign([held, activity({ id: "ads", items: [item({ id: "ad", due_on: "2026-12-25" })] })], { can_plan: false }), T)).toMatchObject({ kind: "work", work: { id: "ad" } });
  });
  it("offers a line only to who can do it, and says when it is not due yet", () => {
    expect(nextStep(campaign([activity({ items: [item({ can_do: false, owner_id: "asha" })] })], { can_plan: false }), T)).toMatchObject({ kind: "wait", for: "asha" });
    expect(nextStep(campaign([activity({ items: [item({ due_on: "2027-02-01" })] })]), T)).toMatchObject({ kind: "work", now: false });
    expect(nextStep(campaign([activity({ items: [item({ has_problem: true })] })]), T)).toMatchObject({ kind: "wait" });
  });
  it("ends with the results and a person closing it", () => {
    const rows = [activity({ items: [item(done)] })];
    expect(nextStep(campaign(rows), T)).toEqual({ kind: "results" });
    expect(nextStep(campaign(rows, { recorded: ["visitors"], end: T }), T)).toEqual({ kind: "close" });
    expect(nextStep(campaign(rows, { no_results_reason: "Only a wish", end: "2026-12-30" }), T)).toEqual({ kind: "none" });
    expect(nextStep(campaign(rows, { closed: true }), T)).toEqual({ kind: "none" });
  });
  it("reviews what is open before closing, thing by thing", () => {
    const review = closeReview(campaign([activity(), activity({ id: "b", items: [item({ is_done: true, is_short: true }), item({ id: "open" })], steps: [permission, step(), step({ id: "t", level: "tip" }), step({ id: "x", skipped: true })] })]), T);
    expect([review.running, review.plans.length, review.deliveries.length, review.confirm.length, review.tasks.length, review.short.length, review.measured]).toEqual([true, 1, 1, 1, 1, 1, false]);
  });
});

describe("My work", () => {
  const work = (over: object = {}) => ({ what: "item" as const, is_done: false, due_on: "2026-12-28", has_problem: false, held: null, started: false, ...over });
  it("keeps what waits for somebody else apart, and shows late work whatever it waits for", () => {
    expect(["2026-12-28", "2026-12-20"].map((due_on) => myWorkGroup(work({ held: "Permission received", due_on }), T))).toEqual(["stuck", "late"]);
    expect(myWorkGroup(work({ has_problem: true, due_on: "2026-12-20" }), T)).toBe("stuck");
  });
  it("asks for work a week ahead, and earlier when it has begun", () => {
    expect([work(), work({ due_on: "2027-01-20" }), work({ due_on: "2027-01-20", started: true }), work({ what: "plan" as const, due_on: "2027-01-20" })].map((row) => isDueNow(row, T))).toEqual([true, false, true, true]);
  });
  it("counts each kind of thing by itself", () => {
    const units = [{ name: "Reels", qty: 3, done: 2 }, { name: "Stories", qty: 2, done: 5 }];
    expect(unitsText(units)).toBe("2 of 3 Reels · 5 of 2 Stories");
    expect(missingText(units)).toBe("Reels (1)");
  });
});

describe("results and preview", () => {
  it("warns when the same number is entered for the whole campaign and for one activity", () => {
    const result = (activity_id: string | null, visitors: number): Result => ({ id: "r", version: 1, activity_id, on: T, note: null, can_edit: true, views: 0, enquiries: 0, visitors, customers: 0, sales: 0, recorded: ["visitors"] });
    expect(countedTwice([result(null, 40), result("a", 30)])).toEqual(["visitors"]);
    expect(countedTwice([result(null, 40), result("a", 0)])).toEqual([]);
  });
  it("previews the same days as the database gives, without guidance", () => {
    const kind = (over: Partial<Kind>): Kind => ({ id: "k", version: 1, side: "offline", name: "Store decor", item_word: "Store", per_store: true, asks_place: false, asks_visitors: false, outputs: [], sort_order: 1, is_active: true, steps: [{ title: "Material ready", from: "start", days: -4 }, { title: "Removed", from: "end", days: 2 }, { title: "Advice", from: "start", days: 0, level: "tip" }], ...over });
    const [decor, banners] = previewPlan([kind({}), kind({ name: "Pole banners", per_store: false, steps: [{ title: "Permission received", from: "key", days: 0, level: "must" }] })], { start: "2026-12-26", end: "2027-01-05", key: "2026-12-30" }, 3, T);
    expect(decor).toEqual({ kind: "Store decor", lines: 3, needsPlan: false, tasks: [{ title: "Material ready", due: T, must: false }, { title: "Removed", due: "2027-01-07", must: false }] });
    expect(banners).toEqual({ kind: "Pole banners", lines: 0, needsPlan: true, tasks: [{ title: "Permission received", due: "2026-12-30", must: true }] });
  });
});
