/**
 * Each person's view of the customer page (migration 0548): which sections show, in which order,
 * the tab the page opens on and the timeline order. A preference of the person, not customer data.
 */

export type CustomerTimelineSort = "latest" | "earliest";

export type CustomerViewPrefs = Readonly<{
  hidden?: readonly string[];
  order?: readonly string[];
  timeline_sort?: CustomerTimelineSort;
  default_tab?: "overview" | "activity";
  /** Migration 0645: "My sets", saved on their own (customer_column_sets_save). */
  column_sets?: readonly Readonly<{ name: string; columns: readonly string[] }>[];
}>;

export type CustomerPageSection = Readonly<{ key: string; label: string; column: 1 | 2 | 3 }>;

/** The sections of the Overview, in their default order; column 1 is what needs action, 2 activity, 3 details. */
export const CUSTOMER_PAGE_SECTIONS: readonly CustomerPageSection[] = [
  { key: "verification", label: "Verification", column: 1 },
  { key: "follow_ups", label: "Follow-ups", column: 1 },
  { key: "appointments", label: "Appointments", column: 1 },
  { key: "family", label: "Family and referrals", column: 1 },
  { key: "visits", label: "Visits and purchases", column: 2 },
  { key: "activity", label: "Recent activity", column: 2 },
  { key: "products", label: "Products looked at", column: 2 },
  { key: "contact", label: "Contact", column: 3 },
  { key: "details", label: "Details", column: 3 },
  { key: "sources", label: "Sources and evidence", column: 3 },
  { key: "merges", label: "Merged into this customer", column: 3 },
  { key: "history", label: "Edit history", column: 3 },
];

/**
 * The sections in the person's order, each with whether it is shown. Unknown keys in the saved view are
 * ignored, and sections added later appear in their default place.
 */
export function customerPageLayout(prefs: CustomerViewPrefs | null | undefined): (CustomerPageSection & { shown: boolean })[] {
  const known = new Map(CUSTOMER_PAGE_SECTIONS.map((section) => [section.key, section]));
  const hidden = new Set(prefs?.hidden ?? []);
  const ordered: CustomerPageSection[] = [];
  for (const key of prefs?.order ?? []) {
    const section = known.get(key);
    if (section && !ordered.includes(section)) ordered.push(section);
  }
  for (const section of CUSTOMER_PAGE_SECTIONS) {
    if (!ordered.includes(section)) {
      const index = CUSTOMER_PAGE_SECTIONS.indexOf(section);
      const after = CUSTOMER_PAGE_SECTIONS.slice(0, index).reverse().find((item) => ordered.includes(item));
      ordered.splice(after ? ordered.indexOf(after) + 1 : 0, 0, section);
    }
  }
  return ordered.map((section) => ({ ...section, shown: !hidden.has(section.key) }));
}

/** Moves a section up (-1) or down (+1) in the person's order. */
export function customerPageMove(order: readonly string[], key: string, by: -1 | 1): string[] {
  const next = [...order];
  const index = next.indexOf(key);
  const target = index + by;
  if (index < 0 || target < 0 || target >= next.length) return next;
  [next[index], next[target]] = [next[target] as string, next[index] as string];
  return next;
}

/** One source of a customer's data (migration 0548). */
export type CustomerSourceSummary = Readonly<{
  source: string;
  label: string;
  rank: number | null;
  rows: number;
  first_row_at: string | null;
  last_row_at: string | null;
  values: number;
  shown_values: number;
  fields_shown: readonly string[];
  names: number;
  phones: number;
  identifiers: number;
  contacts: number;
}>;

/** The whole history of a customer in a few facts (migration 0548), whatever the timeline shows. */
export type CustomerJourney = Readonly<{
  first_contact_at: string | null;
  first_source: string | null;
  last_contact_at: string | null;
  last_reached_at: string | null;
  first_visit_at: string | null;
  last_visit_at: string | null;
  first_purchase_at: string | null;
  last_purchase_at: string | null;
  purchases: number;
  visits: number;
  calls: number;
  calls_reached: number;
  messages: number;
  undated: number;
}>;
