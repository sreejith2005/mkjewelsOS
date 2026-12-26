import { scoreBand, istDateKey, type ChatOutcome, type NamedRef, type ScoreBand } from "./workspace";

/**
 * Store Intelligence analytics (migrations 0389, 0649): the period and store filter, the server contract, and every rule
 * that turns counts into a figure (rates, minimum samples, ranks, tiers, estimates, next steps). Screens only format
 * what is decided here; docs/REPORTS.md "Store Intelligence analytics" describes it.
 */

export const SI_TIMEZONE = "Asia/Kolkata";
/** Smallest sample for a rate, average or rank to be shown as comparable. */
export const SI_MIN_SAMPLE = 5;

export const SI_PERIODS = ["today", "week", "month", "last_28", "last_90", "custom"] as const;
export type SiPeriod = (typeof SI_PERIODS)[number];
export const SI_PERIOD_LABEL: Readonly<Record<SiPeriod, string>> = { today: "Today", week: "This week", month: "This month", last_28: "Last 4 weeks", last_90: "Last 90 days", custom: "Other dates" };

const CATEGORY_LABEL: Readonly<Record<string, string>> = {
  ring: "Rings", necklace: "Necklaces", chain: "Chains", earrings: "Earrings", bangle: "Bangles & kadas", bracelet: "Bracelets", pendant: "Pendants",
  mangalsutra: "Mangalsutras", nose_pin: "Nose pins", anklet: "Anklets", coin_bar: "Coins & bars",
};
const ELEMENT_LABEL: Readonly<Record<string, string>> = {
  gold: "Gold", diamond: "Diamond", silver: "Silver", platinum: "Platinum", polki_kundan: "Polki / Kundan", gemstone: "Gemstones & pearls",
  temple_antique: "Temple / antique", bridal: "Bridal / wedding", lightweight_daily: "Lightweight / daily wear",
};
const PRICE_BAND_LABEL: Readonly<Record<string, string>> = {
  under_25k: "Under ₹25k", "25k_50k": "₹25k–50k", "50k_1l": "₹50k–1L", "1l_2l": "₹1L–2L", "2l_5l": "₹2L–5L", "5l_plus": "₹5L and above",
};
export const siCategoryLabel = (key: string) => CATEGORY_LABEL[key] ?? key;
export const siElementLabel = (key: string) => ELEMENT_LABEL[key] ?? key;
export const siPriceBandLabel = (key: string) => PRICE_BAND_LABEL[key] ?? key;
export const SI_PRICE_BANDS = Object.keys(PRICE_BAND_LABEL);
/** Budgets of ₹1 lakh and more. */
export const siIsHighValue = (band: string) => ["1l_2l", "2l_5l", "5l_plus"].includes(band);
export const SI_DOW_LABEL = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;

// ---------------------------------------------------------------------------------------------
// Filters. They live in the URL so a filtered view can be shared and reopened.
// ---------------------------------------------------------------------------------------------
export type SiFilters = Readonly<{ period: SiPeriod; from: string; to: string; branch_ids: readonly string[]; employee_ids: readonly string[] }>;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY_MS = 86_400_000;
const isDateKey = (value: string | null | undefined): value is string => Boolean(value && DATE.test(value) && Number.isFinite(Date.parse(`${value}T00:00:00Z`)));
export const siAddDays = (key: string, days: number) => new Date(Date.parse(`${key}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
export const siDaysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS) + 1;
const validCustom = (range?: Readonly<{ from?: string | null; to?: string | null }>): range is Readonly<{ from: string; to: string }> =>
  isDateKey(range?.from) && isDateKey(range?.to) && range.from <= range.to && siDaysBetween(range.from, range.to) <= 366;

/** India business days, all ending today: the week starts on Monday, the month on the 1st. */
export function siPeriodRange(period: SiPeriod, now: Date = new Date(), custom?: Readonly<{ from?: string | null; to?: string | null }>): Readonly<{ from: string; to: string }> {
  const today = istDateKey(now);
  if (period === "today") return { from: today, to: today };
  if (period === "week") return { from: siAddDays(today, -((new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7)), to: today };
  if (period === "month") return { from: `${today.slice(0, 8)}01`, to: today };
  if (period === "last_90") return { from: siAddDays(today, -89), to: today };
  if (period === "custom" && validCustom(custom)) return { from: custom.from, to: custom.to };
  return { from: siAddDays(today, -27), to: today };
}
const ids = (value: string | null) => (value ? [...new Set(value.split(",").filter((id) => UUID.test(id)))].slice(0, 50) : []);
export function siFiltersFromQuery(search: string | URLSearchParams, now: Date = new Date()): SiFilters {
  const params = typeof search === "string" ? new URLSearchParams(search) : search;
  const asked = SI_PERIODS.find((value) => value === params.get("period"));
  const custom = { from: params.get("from"), to: params.get("to") };
  // An unusable range falls back to the last 4 weeks, and says so by not calling itself "Other dates".
  const period: SiPeriod = !asked || (asked === "custom" && !validCustom(custom)) ? "last_28" : asked;
  return { period, ...siPeriodRange(period, now, custom), branch_ids: ids(params.get("branch")), employee_ids: ids(params.get("emp")) };
}
export function siFiltersToQuery(filters: SiFilters): URLSearchParams {
  const params = new URLSearchParams();
  if (filters.period !== "last_28") params.set("period", filters.period);
  if (filters.period === "custom") { params.set("from", filters.from); params.set("to", filters.to); }
  if (filters.branch_ids.length) params.set("branch", filters.branch_ids.join(","));
  if (filters.employee_ids.length) params.set("emp", filters.employee_ids.join(","));
  return params;
}
export type SiServerFilters = Readonly<Record<string, string | readonly string[]>>;
/** Exactly the keys recording_analytics_parse accepts, in a stable order. */
export function siServerFilters(filters: SiFilters): SiServerFilters {
  return { from: filters.from, to: filters.to, ...(filters.branch_ids.length ? { branch_ids: [...filters.branch_ids].sort() } : {}), ...(filters.employee_ids.length ? { employee_ids: [...filters.employee_ids].sort() } : {}) };
}
/** One stable key per filter revision: the summary is fetched once for each. */
export const siFilterKey = (filters: SiFilters): string => JSON.stringify(siServerFilters(filters));

// ---------------------------------------------------------------------------------------------
// Figures: 0 vs unknown vs too few.
// ---------------------------------------------------------------------------------------------
/** part ÷ whole as a percentage with one decimal; null when nothing is known or fewer than `min` are. */
export function siRate(part: number, whole: number, min = SI_MIN_SAMPLE): number | null {
  return whole > 0 && whole >= min ? Math.round((part / whole) * 1000) / 10 : null;
}
export const siRateText = (rate: number | null, whole = 0): string => (rate !== null ? `${Math.round(rate)}%` : whole > 0 ? "Too few" : "—");
export type SiChange = Readonly<{ delta: number; direction: "up" | "down" | "flat"; text: string }>;
/** Change against the equal period before: a count in percent, a score or a rate in points. Null when either is unknown. */
export function siChange(current: number | null, prior: number | null, kind: "count" | "points"): SiChange | null {
  if (current === null || prior === null || (kind === "count" && prior === 0)) return null;
  const delta = kind === "count" ? Math.round(((current - prior) / prior) * 100) : Math.round(current - prior);
  return { delta, direction: delta === 0 ? "flat" : delta > 0 ? "up" : "down", text: delta === 0 ? "No change" : `${delta > 0 ? "+" : "−"}${Math.abs(delta)}${kind === "count" ? "%" : Math.abs(delta) === 1 ? "pt" : "pts"}` };
}
/** ₹ in lakh and crore, as they are said. */
export function siMoney(value: number): string {
  const sign = value < 0 ? "−" : ""; const v = Math.abs(value);
  const short = (n: number) => (n >= 100 ? Math.round(n) : Math.round(n * 10) / 10).toLocaleString("en-IN");
  return v >= 1e7 ? `${sign}₹${short(v / 1e7)}Cr` : v >= 1e5 ? `${sign}₹${short(v / 1e5)}L` : v >= 1000 ? `${sign}₹${short(v / 1000)}K` : `${sign}₹${Math.round(v)}`;
}

// ---------------------------------------------------------------------------------------------
// Server contract.
// ---------------------------------------------------------------------------------------------
export type SiOutcomes = Readonly<Record<"known" | "converted" | "follow_up" | "lost" | "unknown" | "staff", number>>;
export type SiPeriodTotals = Readonly<{
  sessions: number; recorded_ms: number; average_duration_ms: number | null; analysed: number; scored: number; average_score: number | null; retention_removed: number;
  processing: number; unreviewed: number; flagged: number; employees: number; at_risk: number; outcome: SiOutcomes;
  funnel: Readonly<Record<"engaged" | "interest" | "price" | "converted", number>>;
}>;
export type SiMeta = Readonly<{
  from: string; to: string; branches: readonly NamedRef[]; min_sample: number; ticket_inr: number | null; retention_days: number;
  waiting: number; analysis_enabled: boolean;
}>;
type Rated = Readonly<{ sessions: number; known: number; converted: number }>;
export type SiDay = Rated & Readonly<{ date: string; average_score: number | null; average_duration_ms: number | null }>;
export type SiWeek = Rated & Readonly<{ week: string; branch_id: string | null; scored: number; average_score: number | null }>;
export type SiHour = Readonly<{ hour: number; sessions: number; employees: number }>;
export type SiPerson = Rated & Readonly<{ prior_sessions: number; prior_known: number; prior_converted: number; scored: number; average_score: number | null; prior_scored: number; prior_average_score: number | null; at_risk: number }>;
export type SiEmployeeRow = SiPerson & Readonly<{ employee_id: string; employee_name: string; branch_id: string | null; focus: string | null }>;
export type SiBranchRow = SiPerson & Readonly<{ branch_id: string; branch_name: string; employees: number; weakest: string | null }>;
export type SiDimension = Readonly<{ key: string; label: string; average: number; assessed: number }>;
export type SiBreakdown = Rated & Readonly<{ key: string }>;
export type SiCategoryRow = SiBreakdown & Readonly<{ price: number; stock: number; questions: readonly string[] }>;
export type SiVisitRow = SiBreakdown & Readonly<{ kind: string }>;
export type SiTextCount = Readonly<{ text: string; sessions: number }>;
export type SiAnalytics = Readonly<{
  meta: SiMeta; current: SiPeriodTotals; prior: SiPeriodTotals; by_day: readonly SiDay[]; by_week: readonly SiWeek[]; by_hour: readonly SiHour[]; by_dow: readonly Readonly<{ dow: number; sessions: number }>[];
  by_employee: readonly SiEmployeeRow[]; by_branch: readonly SiBranchRow[]; dimensions: readonly SiDimension[];
  categories: readonly SiCategoryRow[]; elements: readonly SiBreakdown[]; price_bands: readonly SiBreakdown[]; visits: readonly SiVisitRow[]; products: readonly SiTextCount[]; product_count: number;
  mentions: Readonly<Record<"questions" | "concerns" | "competitors" | "strengths", readonly SiTextCount[]>>; correlation: Readonly<{ r: number | null; n: number }>;
}>;

const isObject = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const isString = (value: unknown): value is string => typeof value === "string";
const num = (value: unknown): number | null => (value === null || value === undefined || value === "" ? null : Number.isFinite(Number(value)) ? Number(value) : null);
const count = (value: unknown): number => num(value) ?? 0;
const list = <T>(raw: unknown, map: (item: Record<string, unknown>) => T | null): T[] => (Array.isArray(raw) ? raw.flatMap((item) => { const v = isObject(item) ? map(item) : null; return v === null ? [] : [v]; }) : []);
const counts = <K extends string>(raw: unknown, keys: readonly K[]) => Object.fromEntries(keys.map((key) => [key, count(isObject(raw) ? raw[key] : null)])) as Record<K, number>; // Every key filled.
const RATED = ["sessions", "known", "converted"] as const;

function parseTotals(raw: unknown): SiPeriodTotals {
  const t = isObject(raw) ? raw : {};
  return {
    ...counts(t, ["sessions", "recorded_ms", "analysed", "scored", "retention_removed", "processing", "unreviewed", "flagged", "employees", "at_risk"] as const),
    average_duration_ms: num(t.average_duration_ms), average_score: num(t.average_score),
    outcome: counts(t.outcome, ["known", "converted", "follow_up", "lost", "unknown", "staff"] as const), funnel: counts(t.funnel, ["engaged", "interest", "price", "converted"] as const),
  };
}
const person = (e: Record<string, unknown>): SiPerson => ({ ...counts(e, [...RATED, "prior_sessions", "prior_known", "prior_converted", "scored", "prior_scored", "at_risk"] as const),
  average_score: num(e.average_score), prior_average_score: num(e.prior_average_score) });
const breakdown = (m: Record<string, unknown>): SiBreakdown | null => (isString(m.key) ? { key: m.key, ...counts(m, RATED) } : null);
const texts = (raw: unknown) => list(raw, (m) => (isString(m.text) ? { text: m.text, sessions: count(m.sessions) } : null));

export function parseSiAnalytics(raw: unknown): SiAnalytics {
  if (!isObject(raw) || !isObject(raw.meta) || !isObject(raw.current) || !isObject(raw.prior)) throw new Error("invalid_si_analytics");
  const m = raw.meta; const f = isObject(m.freshness) ? m.freshness : {};
  if (!isString(m.from) || !isString(m.to)) throw new Error("invalid_si_analytics");
  const mentions = isObject(raw.mentions) ? raw.mentions : {};
  const corr = isObject(raw.correlation) && isObject(raw.correlation.sessions) ? raw.correlation.sessions : {};
  return {
    meta: { from: m.from, to: m.to, branches: list(m.branches, (b) => (isString(b.id) && isString(b.name) ? { id: b.id, name: b.name } : null)), min_sample: num(m.min_sample) ?? SI_MIN_SAMPLE,
      ticket_inr: num(m.ticket_inr), retention_days: num(m.retention_days) ?? 7, waiting: count(f.transcription_waiting) + count(f.analysis_waiting), analysis_enabled: f.analysis_enabled === true },
    current: parseTotals(raw.current), prior: parseTotals(raw.prior),
    by_day: list(raw.by_day, (d) => (isString(d.date) ? { date: d.date, ...counts(d, RATED), average_score: num(d.average_score), average_duration_ms: num(d.average_duration_ms) } : null)),
    by_week: list(raw.by_week, (w) => (isString(w.week) ? { week: w.week, branch_id: isString(w.branch_id) ? w.branch_id : null, ...counts(w, [...RATED, "scored"] as const), average_score: num(w.average_score) } : null)),
    by_hour: list(raw.by_hour, (h) => (num(h.hour) !== null ? counts(h, ["hour", "sessions", "employees"] as const) : null)),
    by_dow: list(raw.by_dow, (d) => (num(d.dow) !== null ? counts(d, ["dow", "sessions"] as const) : null)),
    by_employee: list(raw.by_employee, (e) => (isString(e.employee_id) ? { ...person(e), employee_id: e.employee_id, employee_name: isString(e.employee_name) ? e.employee_name : "Unknown",
      branch_id: isString(e.branch_id) ? e.branch_id : null, focus: isString(e.focus) ? e.focus : null } : null)),
    by_branch: list(raw.by_branch, (b) => (isString(b.branch_id) ? { ...person(b), branch_id: b.branch_id, branch_name: isString(b.branch_name) ? b.branch_name : "Store", employees: count(b.employees),
      weakest: isString(b.weakest_dimension) ? b.weakest_dimension : null } : null)),
    dimensions: list(raw.dimensions, (d) => (isString(d.key) && num(d.average) !== null ? { key: d.key, label: isString(d.label) ? d.label : d.key, average: count(d.average), assessed: count(d.assessed) } : null)),
    categories: list(raw.categories, (c) => { const row = breakdown(c); return row ? { ...row, ...counts(c, ["price", "stock"] as const), questions: Array.isArray(c.questions) ? c.questions.filter(isString) : [] } : null; }),
    elements: list(raw.elements, breakdown), price_bands: list(raw.price_bands, breakdown),
    visits: list(raw.visits, (v) => { const row = breakdown(v); return row && isString(v.kind) ? { ...row, kind: v.kind } : null; }), products: texts(raw.products), product_count: count(raw.product_count),
    mentions: { questions: texts(mentions.questions), concerns: texts(mentions.concerns), competitors: texts(mentions.competitors), strengths: texts(mentions.strengths) },
    correlation: { r: num(corr.r), n: count(corr.n) },
  };
}

export type SiSessionRow = Readonly<{
  session_id: string; created_at: string; branch_name: string; employee_name: string; duration_ms: number; title: string | null; score: number | null; manager_scored: boolean;
  outcome: ChatOutcome | null; retention_removed: boolean; can_open: boolean;
}>;
export type SiSessionPage = Readonly<{ rows: readonly SiSessionRow[]; has_more: boolean; total: number | null }>;
export function parseSiSessionPage(raw: unknown): SiSessionPage {
  if (!isObject(raw) || !Array.isArray(raw.rows) || typeof raw.has_more !== "boolean") throw new Error("invalid_si_sessions");
  return {
    has_more: raw.has_more, total: num(raw.total),
    rows: raw.rows.map((r) => {
      if (!isObject(r) || !isString(r.session_id) || !isString(r.created_at) || !Number.isFinite(Date.parse(r.created_at))) throw new Error("invalid_si_session");
      return { session_id: r.session_id, created_at: r.created_at, branch_name: isString(r.branch_name) ? r.branch_name : "Store", employee_name: isString(r.employee_name) ? r.employee_name : "Unknown",
        duration_ms: count(r.duration_ms), title: isString(r.title) ? r.title : null, score: num(r.score), manager_scored: r.manager_scored === true,
        outcome: (["converted", "follow_up", "lost"] as const).find((value) => value === r.outcome) ?? null, retention_removed: r.retention_removed === true, can_open: r.can_open === true };
    }),
  };
}
export type SiOptions = Readonly<{ branches: readonly NamedRef[]; employees: readonly Readonly<NamedRef & { branch_id: string | null }>[] }>;
export function parseSiOptions(raw: unknown): SiOptions {
  if (!isObject(raw) || !Array.isArray(raw.branches)) throw new Error("invalid_si_options");
  return {
    branches: list(raw.branches, (b) => (isString(b.id) && isString(b.name) ? { id: b.id, name: b.name } : null)),
    employees: list(raw.employees, (e) => (isString(e.id) && isString(e.name) ? { id: e.id, name: e.name, branch_id: isString(e.branch_id) ? e.branch_id : null } : null)),
  };
}

// ---------------------------------------------------------------------------------------------
// Rules: ranks, tiers, estimates and what to do next.
// ---------------------------------------------------------------------------------------------
export type SiRankMetric = "conversion" | "score";
export type SiRanked<T> = Readonly<{ row: T; rank: number; value: number }>;
/** Ranks people or stores; anyone below the minimum sample is left out, never ranked last. Ties share a rank. */
export function siRank<T extends SiPerson>(rows: readonly T[], metric: SiRankMetric, min = SI_MIN_SAMPLE): readonly SiRanked<T>[] {
  const valued = rows.flatMap((row) => {
    const value = metric === "score" ? (row.scored >= min ? row.average_score : null) : siRate(row.converted, row.known, min);
    return value === null ? [] : [{ row, value }];
  }).sort((a, b) => b.value - a.value || b.row.sessions - a.row.sessions);
  return valued.map((item) => ({ ...item, rank: valued.findIndex((other) => other.value === item.value) + 1 }));
}
export function siTier(row: Readonly<{ scored: number; average_score: number | null }>, min = SI_MIN_SAMPLE): ScoreBand | null {
  return row.scored >= min && row.average_score !== null ? scoreBand(row.average_score) : null;
}
export const SI_TIER_ACTION: Readonly<Record<ScoreBand, string>> = { excellent: "Learn from", good: "Reinforce", average: "Monitor", below: "Coach this week" };

/** Converted conversations × the average sale value from Settings. No value set, no estimate. */
export const siRevenue = (converted: number, ticket: number | null): number | null => (ticket === null ? null : converted * ticket);
export type SiStoreGap = Readonly<{ rate: number | null; behind: number | null; gap_inr: number | null; priority: "top" | "act" | "watch" | "keep" | null }>;
export const SI_PRIORITY_LABEL = { top: "Best store", act: "Act now", watch: "Watch closely", keep: "On track" } as const;
/**
 * Each store against the best one: points behind its conversion, and what matching it would be worth at the average sale
 * value. A comparison to aim for, not a forecast. Stores below the minimum sample are not compared.
 */
export function siStoreGaps(rows: readonly SiBranchRow[], ticket: number | null, min = SI_MIN_SAMPLE): ReadonlyMap<string, SiStoreGap> {
  const rates = new Map(rows.map((row) => [row.branch_id, siRate(row.converted, row.known, min)]));
  const known = [...rates.values()].filter((rate): rate is number => rate !== null);
  const top = known.length > 1 ? Math.max(...known) : null;
  return new Map(rows.map((row): [string, SiStoreGap] => {
    const rate = rates.get(row.branch_id) ?? null;
    if (rate === null || top === null) return [row.branch_id, { rate, behind: null, gap_inr: null, priority: null }];
    const behind = Math.round((top - rate) * 10) / 10;
    return [row.branch_id, { rate, behind, gap_inr: ticket === null ? null : Math.round((behind / 100) * row.known * ticket), priority: behind === 0 ? "top" : behind >= 10 ? "act" : behind >= 4 ? "watch" : "keep" }];
  }));
}

export type SiFunnelStep = Readonly<{ key: "engaged" | "interest" | "price" | "converted"; label: string; value: number; share: number | null; dropped: number }>;
export function siFunnel(funnel: SiPeriodTotals["funnel"]): Readonly<{ steps: readonly SiFunnelStep[]; leak: SiFunnelStep | null }> {
  const labels = { engaged: "Engaged", interest: "Showed interest", price: "Price discussed", converted: "Converted" } as const;
  const keys = ["engaged", "interest", "price", "converted"] as const;
  const steps = keys.map((key, index) => ({ key, label: labels[key], value: funnel[key], share: funnel.engaged ? Math.round((funnel[key] / funnel.engaged) * 100) : null,
    dropped: index ? Math.max(0, funnel[keys[index - 1]!] - funnel[key]) : 0 })); // index-1 exists when index>0.
  const leak = steps.reduce<SiFunnelStep | null>((worst, step) => (step.dropped > (worst?.dropped ?? 0) ? step : worst), null);
  return { steps, leak: funnel.engaged >= SI_MIN_SAMPLE ? leak : null };
}
export type SiPeak = Readonly<{ from: number; to: number; share: number; employees: number }>;
/** The busiest three hours in a row, their share of the day, and how many people recorded then. */
export function siPeak(hours: readonly SiHour[]): SiPeak | null {
  const total = hours.reduce((sum, hour) => sum + hour.sessions, 0);
  if (total < SI_MIN_SAMPLE) return null;
  const at = (hour: number) => hours.find((item) => item.hour === hour);
  const windows = hours.map(({ hour }) => ({ from: hour, sessions: [0, 1, 2].reduce((sum, step) => sum + (at(hour + step)?.sessions ?? 0), 0), employees: Math.max(...[0, 1, 2].map((step) => at(hour + step)?.employees ?? 0)) }));
  const best = windows.reduce((a, b) => (b.sessions > a.sessions ? b : a));
  return { from: best.from, to: best.from + 3, share: Math.round((best.sessions / total) * 100), employees: best.employees };
}
export const siHourLabel = (hour: number) => `${hour % 12 || 12}${hour % 24 < 12 ? "am" : "pm"}`;

export type SiAdviceTone = "good" | "watch" | "act" | "none";
/** One next step per product type, from what the conversations show. Rules, not a model. */
export function siCategoryAdvice(row: SiCategoryRow, network: number | null, min = SI_MIN_SAMPLE): Readonly<{ tone: SiAdviceTone; text: string }> {
  const rate = siRate(row.converted, row.known, min);
  const often = (part: number) => row.sessions >= min && part / row.sessions >= 0.3;
  if (often(row.stock)) return { tone: "act", text: "Often out of stock. Order what customers ask for." };
  if (rate !== null && network !== null && rate >= network + 3) return { tone: "good", text: often(row.price) ? "Sells well. Prepare one answer on price." : "Sells well. Show it first." };
  if (often(row.price)) return { tone: rate !== null && network !== null && rate <= network - 5 ? "act" : "watch", text: "Price stops customers. Explain the value before the price." };
  if (rate !== null && network !== null && rate <= network - 5) return { tone: "act", text: "Interest without sales. Listen to a few of these chats." };
  return rate === null ? { tone: "none", text: "Too few chats to say." } : { tone: "watch", text: "Steady." };
}
/** Push the best seller, fix the weakest, and script the question asked most. */
export function siHighlights(data: SiAnalytics): readonly Readonly<{ tone: Exclude<SiAdviceTone, "none">; title: string; text: string }>[] {
  const min = data.meta.min_sample;
  const rated = data.categories.flatMap((row) => { const rate = siRate(row.converted, row.known, min); return rate === null ? [] : [{ row, rate }]; }).sort((a, b) => b.rate - a.rate);
  const best = rated[0]; const worst = rated.at(-1); const question = data.mentions.questions[0];
  return [
    ...(best && best.rate > 0 ? [{ tone: "good" as const, title: `Push: ${siCategoryLabel(best.row.key)}`, text: `Converts best, ${Math.round(best.rate)}% of ${best.row.known} chats.` }] : []),
    ...(worst && best && worst.row.key !== best.row.key && worst.rate < best.rate ? [{ tone: "watch" as const, title: `Fix: ${siCategoryLabel(worst.row.key)}`, text: `Converts least, ${Math.round(worst.rate)}% of ${worst.row.known} chats.` }] : []),
    ...(question && question.sessions >= 2 ? [{ tone: "act" as const, title: "Prepare one answer", text: `“${question.text.charAt(0).toUpperCase()}${question.text.slice(1)}” came up in ${question.sessions} chats.` }] : []),
  ];
}
/** Pearson r in one word, only with enough conversations. */
export function siCorrelationWord(r: number | null, n: number, min = SI_MIN_SAMPLE): string {
  if (n < min || r === null) return "Too few chats";
  const size = Math.abs(r);
  return size < 0.1 ? "No link" : `${size < 0.3 ? "Weak" : size < 0.5 ? "Moderate" : "Strong"}${r < 0 ? ", reversed" : ""}`;
}
/** Only what is still on its way or left out; nothing to say, nothing shown. */
export function siFreshnessText(data: SiAnalytics): string | null {
  const parts = [
    ...(data.meta.waiting ? [`${data.meta.waiting} still being processed`] : []), ...(!data.meta.analysis_enabled ? ["AI review is off, so new chats are not scored"] : []),
    ...(data.current.retention_removed ? [`${data.current.retention_removed} older than ${data.meta.retention_days} days are without score and topics`] : []),
  ];
  return parts.length ? `${parts.join("; ")}.` : null;
}
