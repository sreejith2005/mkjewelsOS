/**
 * Universal customer search (migration 0541, owner 2026-12-12).
 *
 * The search box looks up codes and phone numbers exactly; any other words are
 * looked for in every searchable fact of every customer (current values, values
 * recorded earlier, calls and visits, remarks and unread sheet columns). One
 * customer counts once. A scope narrows where the words may appear; close
 * spellings are "possible" matches, added only when asked for.
 */

export const CUSTOMER_SEARCH_SCOPES = ["current", "earlier", "event", "remark", "sheet"] as const;
export type CustomerSearchScope = (typeof CUSTOMER_SEARCH_SCOPES)[number];

export const CUSTOMER_SEARCH_SCOPE_LABELS: Record<CustomerSearchScope, string> = {
  current: "On the profile now",
  earlier: "Recorded earlier",
  event: "Calls and visits",
  remark: "Remarks",
  sheet: "Sheet rows",
};

/** What a matched fact was, for "why it matched". */
export const CUSTOMER_SEARCH_LINE_PREFIX: Record<CustomerSearchScope, string> = {
  current: "",
  earlier: "Earlier ",
  event: "",
  remark: "",
  sheet: "",
};

/** The same test the server applies: codes and phone numbers are lookups, anything else is words. */
export function isCustomerLookup(query: string): boolean {
  const text = query.trim();
  return /^[+0-9 ()-]{6,}$/.test(text) || /^MK(C|F|REF|V)-[0-9A-Z-]+$/i.test(text);
}

/** What the search box offers for typed words (public.customer_search_suggest): exact counts of customers. */
export type CustomerSearchSuggest = Readonly<{
  q: string;
  lookup: boolean;
  total?: number;
  possible?: number;
  by_scope?: Readonly<Record<CustomerSearchScope | "related_only", number>>;
  values?: readonly Readonly<{ code: string; label: string; domain: string; kind: string | null }>[];
  index?: CustomerSearchIndexState | null;
}>;

export type CustomerSearchIndexState = Readonly<{ total: number | null; left: number; done_at: string | null; words_at: string | null }>;

/** Why a customer matched (public.customer_search_why), per customer code. */
export type CustomerSearchWhyLine = Readonly<{
  scope: CustomerSearchScope;
  field: string;
  value: string | null;
  source: string | null;
  at: string | null;
}>;
export type CustomerSearchWhy = Readonly<Record<string, Readonly<{ level: "confirmed" | "related" | "possible"; lines: readonly CustomerSearchWhyLine[] }>>>;

/** One readable line: "Earlier City: ZEDTOWN (Walk-in)". */
export function customerSearchLine(line: CustomerSearchWhyLine): string {
  const prefix = CUSTOMER_SEARCH_LINE_PREFIX[line.scope] ?? "";
  const field = prefix ? `${prefix}${line.field.charAt(0).toLowerCase()}${line.field.slice(1)}` : line.field;
  const value = line.value?.trim();
  const source = line.source?.trim();
  return `${field}${value ? `: ${value}` : ""}${source ? ` (${source})` : ""}`;
}

/** The domain of a cleaned value, as a short word. */
export function customerSearchDomainLabel(domain: string): string {
  const known: Record<string, string> = { place: "place", occupation: "occupation", acquisition_source: "source", store: "store" };
  return known[domain] ?? domain.replace(/_/g, " ");
}

/** True while the first build of the search index is still running. */
export function customerSearchIndexBuilding(state: CustomerSearchIndexState | null | undefined): boolean {
  return Boolean(state && state.left > 0 && !state.done_at);
}
