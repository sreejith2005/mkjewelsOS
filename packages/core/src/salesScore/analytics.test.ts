import { describe, expect, it } from "vitest";
import {
  parseSiAnalytics, parseSiSessionPage, siCategoryAdvice, siChange, siCorrelationWord, siFilterKey, siFiltersFromQuery, siFiltersToQuery, siFreshnessText, siFunnel, siHighlights, siHourLabel, siMoney,
  siPeak, siPeriodRange, siRank, siRate, siRateText, siRevenue, siServerFilters, siStoreGaps, siTier, type SiBranchRow, type SiCategoryRow,
} from "./analytics";

const B1 = "11111111-1111-4111-8111-111111111111";
const B2 = "22222222-2222-4222-8222-222222222222";
const E1 = "33333333-3333-4333-8333-333333333333";

describe("periods in India time", () => {
  // 18:40 UTC on Mon 5 Oct is 00:10 IST on Tue 6 Oct.
  const lateNight = new Date("2026-10-05T18:40:00Z");
  it("today follows the India date, not UTC", () => {
    expect(siPeriodRange("today", lateNight)).toEqual({ from: "2026-10-06", to: "2026-10-06" });
    expect(siPeriodRange("today", new Date("2026-10-05T18:20:00Z"))).toEqual({ from: "2026-10-05", to: "2026-10-05" });
  });
  it("week starts on Monday, month on the 1st, and the last 4 weeks are 28 days", () => {
    expect(siPeriodRange("week", lateNight)).toEqual({ from: "2026-10-05", to: "2026-10-06" });
    expect(siPeriodRange("week", new Date("2026-10-04T06:00:00Z"))).toEqual({ from: "2026-09-28", to: "2026-10-04" });
    expect(siPeriodRange("month", lateNight)).toEqual({ from: "2026-10-01", to: "2026-10-06" });
    expect(siPeriodRange("last_28", lateNight)).toEqual({ from: "2026-09-09", to: "2026-10-06" });
  });
  it("custom ranges are validated and bounded to 366 days", () => {
    expect(siPeriodRange("custom", lateNight, { from: "2026-09-01", to: "2026-09-30" })).toEqual({ from: "2026-09-01", to: "2026-09-30" });
    expect(siPeriodRange("custom", lateNight, { from: "2026-09-30", to: "2026-09-01" })).toEqual(siPeriodRange("last_28", lateNight));
    expect(siPeriodRange("custom", lateNight, { from: "2024-01-01", to: "2026-09-01" })).toEqual(siPeriodRange("last_28", lateNight));
  });
});

describe("filters", () => {
  const now = new Date("2026-10-05T06:00:00Z");
  it("round-trip through the URL and drop junk", () => {
    const filters = siFiltersFromQuery(`period=custom&from=2026-09-01&to=2026-09-30&branch=${B2},${B1},bad&emp=${E1}&crm=lost`, now);
    expect(filters).toEqual({ period: "custom", from: "2026-09-01", to: "2026-09-30", branch_ids: [B2, B1], employee_ids: [E1] });
    expect(siFiltersFromQuery(siFiltersToQuery(filters), now)).toEqual(filters);
  });
  it("an invalid custom range falls back to the last 4 weeks and says so", () => {
    expect(siFiltersFromQuery("period=custom&from=2026-09-30&to=2026-09-01", now)).toMatchObject({ period: "last_28", to: "2026-10-05" });
    expect(siFiltersToQuery(siFiltersFromQuery("", now)).toString()).toBe("");
  });
  it("send only the keys the server accepts, in a stable order", () => {
    const a = siFiltersFromQuery(`period=month&branch=${B2},${B1}`, now); const b = siFiltersFromQuery(`branch=${B1},${B2}&period=month`, now);
    expect(siServerFilters(a)).toEqual({ from: "2026-10-01", to: "2026-10-05", branch_ids: [B1, B2] });
    expect(siFilterKey(a)).toBe(siFilterKey(b));
    expect(Object.keys(siServerFilters(siFiltersFromQuery("", now)))).toEqual(["from", "to"]);
  });
});

describe("figures: zero, unknown and too few", () => {
  it("never divides by zero, hides small samples and shows a real zero", () => {
    expect([siRate(0, 0), siRate(2, 4), siRate(0, 10), siRate(1, 3, 1)]).toEqual([null, null, 0, 33.3]);
    expect([siRateText(null, 0), siRateText(null, 4), siRateText(0, 10), siRateText(33.3)]).toEqual(["—", "Too few", "0%", "33%"]);
  });
  it("compares with the prior period honestly", () => {
    expect(siChange(12, 10, "count")).toEqual({ delta: 20, direction: "up", text: "+20%" });
    expect(siChange(62.5, 65.6, "points")?.text).toBe("−3pts");
    expect(siChange(70, 70, "points")?.text).toBe("No change");
    expect([siChange(5, 0, "count"), siChange(70, null, "points")]).toEqual([null, null]);
  });
  it("says money the Indian way", () => {
    expect([950, 45_000, 1_25_000, 3_40_00_000, -2_00_000].map(siMoney)).toEqual(["₹950", "₹45K", "₹1.3L", "₹3.4Cr", "−₹2L"]);
    expect([siRevenue(4, 50_000), siRevenue(4, null)]).toEqual([200_000, null]);
  });
});

const row = (id: string, over: Partial<SiBranchRow> = {}): SiBranchRow => ({
  branch_id: id, branch_name: id, sessions: 10, prior_sessions: 8, scored: 6, average_score: 70, prior_scored: 5, prior_average_score: 65, known: 10, converted: 3,
  prior_known: 4, prior_converted: 1, at_risk: 0, employees: 2, weakest: null, ...over,
});

describe("rankings", () => {
  it("rank only with enough scored or finished conversations", () => {
    expect(siRank([row("a", { average_score: 90, scored: 4 }), row("b"), row("c", { average_score: 80 })], "score").map((r) => r.row.branch_id)).toEqual(["c", "b"]);
    expect(siRank([row("a", { known: 3, converted: 3 }), row("b", { converted: 2 })], "conversion").map((r) => [r.row.branch_id, r.value])).toEqual([["b", 20]]);
  });
  it("ties share a rank", () => {
    expect(siRank([row("a"), row("b", { average_score: 75 }), row("c")], "score").map((r) => r.rank)).toEqual([1, 2, 2]);
  });
  it("tiers need the same minimum", () => {
    expect([siTier({ scored: 5, average_score: 82 }), siTier({ scored: 5, average_score: 49 }), siTier({ scored: 4, average_score: 95 })]).toEqual(["excellent", "below", null]);
  });
});

describe("store gaps", () => {
  it("compares each store with the best and leaves small samples out", () => {
    const gaps = siStoreGaps([row("a", { converted: 5 }), row("b", { converted: 3 }), row("c", { known: 2, converted: 2 })], 50_000);
    expect(gaps.get("a")).toEqual({ rate: 50, behind: 0, gap_inr: 0, priority: "top" });
    expect(gaps.get("b")).toEqual({ rate: 30, behind: 20, gap_inr: 100_000, priority: "act" });
    expect(gaps.get("c")).toEqual({ rate: null, behind: null, gap_inr: null, priority: null });
  });
  it("a single store has nothing to be compared with, and no average sale means no money", () => {
    expect(siStoreGaps([row("a")], 50_000).get("a")?.priority).toBeNull();
    expect(siStoreGaps([row("a", { converted: 5 }), row("b")], null).get("b")).toMatchObject({ behind: 20, gap_inr: null });
  });
});

describe("funnel and busy hours", () => {
  it("names the step that loses the most", () => {
    const { steps, leak } = siFunnel({ engaged: 40, interest: 30, price: 12, converted: 8 });
    expect(steps.map((step) => step.share)).toEqual([100, 75, 30, 20]);
    expect(leak).toMatchObject({ key: "price", dropped: 18 });
    expect(siFunnel({ engaged: 3, interest: 1, price: 0, converted: 0 }).leak).toBeNull();
  });
  it("finds the busiest three hours and who recorded then", () => {
    expect(siPeak([{ hour: 11, sessions: 2, employees: 1 }, { hour: 17, sessions: 4, employees: 2 }, { hour: 18, sessions: 6, employees: 3 }, { hour: 19, sessions: 3, employees: 2 }]))
      .toEqual({ from: 17, to: 20, share: 87, employees: 3 });
    expect(siPeak([{ hour: 11, sessions: 2, employees: 1 }])).toBeNull();
    expect([0, 9, 12, 24].map(siHourLabel)).toEqual(["12am", "9am", "12pm", "12am"]);
  });
});

const category = (over: Partial<SiCategoryRow> = {}): SiCategoryRow => ({ key: "ring", sessions: 10, known: 10, converted: 3, price: 0, stock: 0, questions: [], ...over });
describe("product advice", () => {
  it("puts stock first, then what sells, then price", () => {
    expect(siCategoryAdvice(category({ stock: 4, converted: 9 }), 30).tone).toBe("act");
    expect(siCategoryAdvice(category({ converted: 6 }), 30)).toMatchObject({ tone: "good" });
    expect(siCategoryAdvice(category({ price: 5 }), 30)).toMatchObject({ tone: "watch" });
    expect(siCategoryAdvice(category({ price: 5, converted: 1 }), 30)).toMatchObject({ tone: "act" });
    expect(siCategoryAdvice(category({ converted: 1 }), 30)).toMatchObject({ tone: "act" });
    expect(siCategoryAdvice(category({ sessions: 2, known: 2, stock: 2 }), 30).tone).toBe("none");
  });
  it("highlights the best and weakest product and the question asked most", () => {
    const data = parseSiAnalytics({ meta: { from: "2026-10-01", to: "2026-10-05" }, current: {}, prior: {}, categories: [category({ converted: 6 }), category({ key: "chain", converted: 1 })],
      mentions: { questions: [{ text: "Is it hallmarked?", sessions: 4 }] } });
    expect(siHighlights(data).map((item) => item.title)).toEqual(["Push: Rings", "Fix: Chains", "Prepare one answer"]);
    expect(siHighlights(parseSiAnalytics({ meta: { from: "a", to: "b" }, current: {}, prior: {} }))).toEqual([]);
  });
});

describe("parsing", () => {
  it("fills sparse payloads with zeros and unknowns, never invents values", () => {
    const parsed = parseSiAnalytics({ meta: { from: "2026-10-01", to: "2026-10-05" }, current: { sessions: 3 }, prior: {}, by_week: [{ week: "2026-10-01", branch_id: null, sessions: 3 }] });
    expect(parsed.current).toMatchObject({ sessions: 3, average_score: null, outcome: { converted: 0 }, funnel: { engaged: 0 } });
    expect(parsed.by_week[0]).toMatchObject({ branch_id: null, sessions: 3, average_score: null });
    expect(parsed.correlation).toEqual({ r: null, n: 0 });
    expect(parsed.meta.ticket_inr).toBeNull();
  });
  it("rejects a malformed summary or page", () => {
    expect(() => parseSiAnalytics({})).toThrow();
    expect(() => parseSiSessionPage({ rows: [{}], has_more: false })).toThrow();
  });
  it("reads a drill-down page and ignores an unknown outcome", () => {
    const page = parseSiSessionPage({ has_more: true, total: 7, rows: [{ session_id: "s", created_at: "2026-10-05T05:00:00Z", outcome: "weird", can_open: false }] });
    expect(page).toMatchObject({ total: 7, rows: [{ outcome: null, can_open: false, score: null }] });
  });
});

describe("wording", () => {
  it("calls a correlation by its strength, only with enough chats", () => {
    expect([siCorrelationWord(0.42, 12), siCorrelationWord(-0.6, 12), siCorrelationWord(0.05, 12), siCorrelationWord(0.9, 3), siCorrelationWord(null, 8)]).toEqual(["Moderate", "Strong, reversed", "No link", "Too few chats", "Too few chats"]);
  });
  it("freshness says only what is still on its way", () => {
    const base = { meta: { from: "a", to: "b", retention_days: 30, freshness: { analysis_waiting: 2, transcription_waiting: 1, analysis_enabled: true } }, current: { retention_removed: 4 }, prior: {} };
    expect(siFreshnessText(parseSiAnalytics(base))).toBe("3 still being processed; 4 older than 30 days are without score and topics.");
    expect(siFreshnessText(parseSiAnalytics({ meta: { from: "a", to: "b", freshness: { analysis_enabled: true } }, current: {}, prior: {} }))).toBeNull();
  });
});
