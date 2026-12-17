import { describe, expect, it } from "vitest";
import { MARKETING_MENU_PAGES, marketingRoute } from "./menu";
import { activityState, itemState, percent, periodRange, safeCell, totalOutputs, workGroup, workTitle, type Item } from "./model";

const item = (over: Partial<Item> = {}): Item => ({ id: "i", version: 1, name: "Influencer One", branch_id: null, place: null, link: null, owner_id: null, due_on: "2026-12-20", first_due: null, done_on: null, is_done: false, is_short: false, is_late: false, on_time: false, has_problem: false, problem: null, done_note: null, note: null, fee: null, visitors_expected: null, can_edit: true, can_do: true, outputs: [], files: [], ...over });
const out = (name: string, qty: number, done = 0) => ({ id: name, name, qty, done });

describe("Marketing in the main menu", () => {
  it("lists few pages with plain names", () => {
    expect(MARKETING_MENU_PAGES.map((page) => page.label)).toEqual(["Overview", "Campaigns", "To Do", "Calendar", "Agencies", "Results", "Spend", "Settings"]);
    for (const page of MARKETING_MENU_PAGES) expect(marketingRoute(page.path)?.page).toBe(page.id);
  });
  it("still opens the addresses of earlier alerts", () => {
    const id = "22222222-2222-4222-8222-222222222222";
    expect(marketingRoute(`/marketing/activities/${id}`)).toEqual({ page: "campaigns", id });
    expect(marketingRoute(`/marketing/campaigns/${id}`)).toEqual({ page: "campaigns", id });
    expect(marketingRoute("/marketing/approvals")).toEqual({ page: "overview", id: null });
    expect(marketingRoute("/marketing/anything")?.page).toBe("overview");
    expect(marketingRoute("/tasks")).toBeNull();
  });
});

describe("where the work stands", () => {
  it("says plainly when less came than was promised, or it came late", () => {
    expect(itemState(item({ is_done: true, on_time: true })).text).toBe("Done");
    expect(itemState(item({ is_done: true, on_time: true, is_short: true })).text).toBe("Done, less than promised");
    expect(itemState(item({ is_done: true })).text).toBe("Done late");
    expect(itemState(item({ is_late: true, has_problem: true })).text).toBe("Problem");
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
