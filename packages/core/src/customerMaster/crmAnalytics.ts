/**
 * CRM V2's marketing analytics and CRM performance (owner brief 2026-12-16, migration 0565): the dashboard's
 * filters, its rates, and the plain-word findings. The database counts everything; this file only names, divides
 * and compares what it returned. No AI writes any of it.
 *
 * Free of top-level work, like crmWorkspace.ts, so it stays out of the startup bundle.
 */
import type { CrmDashboardPeriod } from "./crmWorkspace.ts";

/** Filters that take several values. */
export const CRM_FILTER_LISTS = ["branches", "crms", "salespeople", "states", "cities", "sources", "communities", "categories", "products", "reasons"] as const;
export type CrmFilterList = (typeof CRM_FILTER_LISTS)[number];
export const CRM_FILTER_CHOICES = {
  client_type: { label: "Client type", options: { new: "New clients (NBD)", existing: "Existing clients (NCRR)" } },
  buyer: { label: "Buyer / non-buyer", options: { buyer: "Buyers", non_buyer: "Non-buyers" } },
  buyer_type: { label: "New / repeat buyer", options: { new: "New buyers", repeat: "Repeat buyers" } },
  referred: { label: "Referral", options: { yes: "Came by referral", no: "Not by referral" } },
} as const;
export type CrmFilterChoice = keyof typeof CRM_FILTER_CHOICES;
export const CRM_FILTER_LIST_LABELS: Readonly<Record<CrmFilterList, string>> = {
  branches: "Store / Branch", crms: "CRM", salespeople: "Salesperson", states: "State", cities: "City", sources: "Marketing source",
  communities: "Religion / community", categories: "Product category", products: "Product (tag)", reasons: "Non-buyer reason",
};

export type CrmFilterState = Readonly<{
  period: CrmDashboardPeriod; from: string; to: string;
  lists: Readonly<Partial<Record<CrmFilterList, readonly string[]>>>;
  choices: Readonly<Partial<Record<CrmFilterChoice, string>>>;
}>;

export type CrmServerFilters = Readonly<{
  period: CrmDashboardPeriod; from?: string; to?: string; crm?: string; salesperson?: string;
} & Partial<Record<CrmFilterList, readonly string[]>> & Partial<Record<CrmFilterChoice, string>>>;

/**
 * What the dashboard functions are sent. One CRM or salesperson goes in the filter the dashboard always had, so
 * that choice works on a database without migration 0565 too; several need it.
 */
export function crmServerFilters(state: CrmFilterState): CrmServerFilters {
  const out: Record<string, unknown> = { period: state.period };
  if (state.period === "custom") { out.from = state.from; out.to = state.to; }
  for (const list of CRM_FILTER_LISTS) {
    const values = state.lists[list] ?? [];
    if (!values.length) continue;
    if (values.length === 1 && list === "crms") out.crm = values[0];
    else if (values.length === 1 && list === "salespeople") out.salesperson = values[0];
    else out[list] = values;
  }
  for (const key of Object.keys(CRM_FILTER_CHOICES) as CrmFilterChoice[]) if (state.choices[key]) out[key] = state.choices[key];
  return out as CrmServerFilters;
}

/** The first and last day of "2026-11" or "2026". */
export function crmMonthRange(value: string): Readonly<{ from: string; to: string }> | null {
  if (/^\d{4}$/.test(value)) return { from: `${value}-01-01`, to: `${value}-12-31` };
  const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(value);
  if (!match) return null;
  const last = new Date(Date.UTC(Number(match[1]), Number(match[2]), 0)).getUTCDate();
  return { from: `${value}-01`, to: `${value}-${String(last).padStart(2, "0")}` };
}
/** The months (and their years) up to today, newest first. */
export function crmMonthChoices(today: string, count = 24): string[] {
  const year = Number(today.slice(0, 4)), month = Number(today.slice(5, 7));
  return Array.from({ length: count }, (_, back) => {
    const at = year * 12 + (month - 1) - back;
    return `${Math.floor(at / 12)}-${String((at % 12) + 1).padStart(2, "0")}`;
  });
}

/** A part of a whole as a percentage with at most one decimal; null when there is nothing to divide by. */
export function crmRate(part: number, whole: number): number | null {
  return whole > 0 ? Math.round((part / whole) * 1000) / 10 : null;
}
export const crmRateText = (part: number, whole: number): string => { const rate = crmRate(part, whole); return rate === null ? "–" : `${rate}%`; };

type DimRow = Readonly<{ key: string; label: string; clients: number; buyers: number; leads: number }>;
type CategoryRow = Readonly<{ label: string; viewed: number; bought: number }>;

/** Fewer people than this is too few to call a rate high or low. */
export const CRM_RATE_MIN = 5;

/** Categories many people look at and few buy: at least as many viewers as the middle category, and a rate below the overall one. */
export function crmLowConversionCategories<T extends CategoryRow>(rows: readonly T[]): T[] {
  const seen = rows.filter((row) => row.viewed > 0);
  if (seen.length < 2) return [];
  const middle = [...seen].sort((a, b) => a.viewed - b.viewed)[Math.floor(seen.length / 2)]!.viewed;
  const overall = seen.reduce((sum, row) => sum + row.bought, 0) / seen.reduce((sum, row) => sum + row.viewed, 0);
  return seen.filter((row) => row.viewed >= Math.max(CRM_RATE_MIN, middle) && row.bought / row.viewed < overall)
    .sort((a, b) => (b.viewed - b.bought) - (a.viewed - a.bought));
}

export type CrmFinding = Readonly<{ title: string; text: string }>;

/** The answers the owner asked the dashboard for, each from its own counts; a question without enough people is left out. */
export function crmFindings(data: Readonly<{
  totals: Readonly<Record<string, number>>; dims: Readonly<Record<string, readonly DimRow[]>>;
  reasons: readonly Readonly<{ label: string; clients: number }>[]; categories: readonly CategoryRow[];
  referrals: Readonly<{ sales: number }>;
}>): CrmFinding[] {
  const out: CrmFinding[] = [];
  const t = (key: string) => data.totals[key] ?? 0;
  const named = (dim: string) => (data.dims[dim] ?? []).filter((row) => row.key !== "NONE");
  const bestRate = (rows: readonly DimRow[]) => [...rows].filter((row) => row.clients >= CRM_RATE_MIN && row.buyers > 0)
    .sort((a, b) => b.buyers / b.clients - a.buyers / a.clients || b.buyers - a.buyers)[0];
  const most = (rows: readonly DimRow[]) => [...rows].filter((row) => row.buyers > 0).sort((a, b) => b.buyers - a.buyers || b.clients - a.clients)[0];

  // An existing customer is not brought by a campaign.
  const sources = named("source").filter((row) => row.key !== "EXISTING CUSTOMER");
  const source = bestRate(sources);
  if (source) out.push({ title: "Best converting source", text: `${source.label}: ${source.buyers} of ${source.clients} clients bought (${crmRateText(source.buyers, source.clients)}).` });
  const volume = most(sources);
  if (volume && volume.key !== source?.key) out.push({ title: "Source with the most buyers", text: `${volume.label}: ${volume.buyers} buyers from ${volume.clients} clients.` });
  const city = most(named("city"));
  if (city) out.push({ title: "City with the most buyers", text: `${city.label}: ${city.buyers} buyers from ${city.clients} clients (${crmRateText(city.buyers, city.clients)}).` });
  if (t("new_clients") + t("existing_clients") > 0) out.push({ title: "New and existing clients", text: `${crmRateText(t("new_clients"), t("clients"))} new, ${crmRateText(t("existing_clients"), t("clients"))} existing. New clients bought ${crmRateText(t("nbd_buyers"), t("new_clients"))} of the time, existing clients ${crmRateText(t("ncrr_buyers"), t("existing_clients"))}.` });
  const reason = data.reasons[0];
  if (reason) out.push({ title: "Main reason for not buying", text: `${reason.label}: ${reason.clients} of ${t("non_buyers")} non-buyers (${crmRateText(reason.clients, t("non_buyers"))}).` });
  const seen = data.categories[0];
  if (seen) out.push({ title: "Highest demand", text: `${seen.label}: ${seen.viewed} clients saw it, ${seen.bought || "none"} bought.` });
  const low = crmLowConversionCategories(data.categories)[0];
  if (low) out.push({ title: "High interest, low conversion", text: `${low.label}: ${low.viewed} clients saw it and ${low.bought ? `only ${low.bought} bought (${crmRateText(low.bought, low.viewed)})` : "none bought"}.` });
  if (t("sales") > 0 && data.referrals.sales > 0) out.push({ title: "Business from referrals", text: `${data.referrals.sales} of ${t("sales")} purchases (${crmRateText(data.referrals.sales, t("sales"))}) were by referred clients.` });
  return out;
}

/** What a CRM collects at a visit; each is a column of CRM Performance and opens the visits it counts. */
export const CRM_PERFORMANCE_FIGURES = [
  { key: "birthday", label: "Birthdays", short: "Birthdays" },
  { key: "anniversary", label: "Anniversaries", short: "Anniversaries" },
  { key: "testimonial", label: "Testimonials", short: "Testimonials" },
  { key: "feedback_form", label: "Feedback forms", short: "Feedback" },
  { key: "google_review", label: "Google reviews", short: "Google" },
  { key: "instagram", label: "Instagram follows", short: "Instagram" },
] as const;
export type CrmPerformanceFigure = (typeof CRM_PERFORMANCE_FIGURES)[number]["key"];
