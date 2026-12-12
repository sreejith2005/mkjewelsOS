/**
 * Customer search (migrations 0541-0543, owner 2026-12-12). Two searches:
 *
 * - "Search customers" finds people: a customer, family or referral code, a phone
 *   number (or 5+ digits of one), or any word of any name as typed so far.
 * - "Search all data" finds every customer tied to what is typed, anywhere in the
 *   data (current and earlier values, calls and visits, remarks, every sheet column),
 *   from two letters: every word that starts with the text, every similar spelling of
 *   it, and every cleaned value whose name starts with it (with the values under it and
 *   its PIN codes). Each spelling can be left out. Several terms: a customer matching
 *   any of them, counted once.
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

const LINE_PREFIX: Record<CustomerSearchScope, string> = { current: "", earlier: "Earlier ", event: "", remark: "", sheet: "" };

/** The same test the server applies: codes and phone numbers are lookups, anything else is words. */
export function isCustomerLookup(query: string): boolean {
  const text = query.trim();
  return /^[+0-9 ()-]{6,}$/.test(text) || /^MK(C|F|REF|V)-[0-9A-Z-]+$/i.test(text);
}

/**
 * One "Search all data" term.
 * like: the text, every word starting with it, similar spellings (unless similar is false), cleaned values starting with it;
 * word: exactly one word; value: one cleaned value (code) with the values under it.
 */
export type CustomerDataTerm = Readonly<{
  mode: "like" | "word" | "value";
  q: string;
  value?: string;
  label?: string;
  exclude?: readonly string[];
  similar?: boolean;
}>;
export type CustomerDataTermWire = { q?: string; mode?: "like" | "word" | "value"; value?: string; exclude?: string[]; similar?: boolean };

export function customerDataTermPayload(term: CustomerDataTerm): CustomerDataTermWire {
  if (term.mode === "value") return { mode: "value", value: term.value ?? "" };
  const wire: CustomerDataTermWire = { q: term.q.trim() };
  if (term.mode === "word") wire.mode = "word";
  if (term.exclude?.length) wire.exclude = [...term.exclude];
  if (term.similar === false) wire.similar = false;
  return wire;
}

/** What a chip says. */
export function customerDataTermLabel(term: CustomerDataTerm): string {
  if (term.mode === "value") return term.label ?? term.value ?? "";
  if (term.mode === "word") return `"${term.q}"`;
  const left = term.exclude?.length ? ` (${term.exclude.length} left out)` : "";
  return `Like "${term.q}"${term.similar === false ? ", exact spellings" : ""}${left}`;
}

/** The same term twice is one term. */
export function customerDataTermKey(term: CustomerDataTerm): string {
  return term.mode === "value" ? `value:${term.value ?? ""}` : `${term.mode}:${term.q.trim().toLowerCase()}`;
}

export type CustomerDataWord = Readonly<{ word: string; how: "exact" | "starts" | "similar"; customers: number | null }>;
export type CustomerDataValue = Readonly<{ code: string; label: string; domain: string; kind: string | null }>;
export type CustomerSearchIndexState = Readonly<{ total: number | null; left: number; done_at: string | null; words_at: string | null }>;

/** As you type in "Search all data" (public.customer_search_data_suggest). */
export type CustomerDataSuggest = Readonly<{
  text: string;
  words: readonly CustomerDataWord[];
  values: readonly CustomerDataValue[];
  index: CustomerSearchIndexState | null;
}>;

/** Exact counts for the chosen terms (public.customer_search_data_counts). */
export type CustomerDataCounts = Readonly<{
  total: number;
  by_scope: Readonly<Record<CustomerSearchScope, number>>;
  by_level: Readonly<{ confirmed: number; related: number; similar: number }>;
  data_problems: number;
}>;

/** Why a customer matched (public.customer_search_data_why), per customer code. */
export type CustomerSearchWhyLine = Readonly<{
  scope: CustomerSearchScope;
  field: string;
  value: string | null;
  source: string | null;
  at: string | null;
}>;
export type CustomerSearchWhy = Readonly<Record<string, Readonly<{ level: "confirmed" | "related" | "similar"; lines: readonly CustomerSearchWhyLine[] }>>>;

/** One readable line: "Earlier city: ZEDTOWN (Walk-in)". */
export function customerSearchLine(line: CustomerSearchWhyLine): string {
  const prefix = LINE_PREFIX[line.scope] ?? "";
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
