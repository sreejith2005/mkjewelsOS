/**
 * Saved filters of the Client database (migration 0653): a question kept under a name and asked again each time it is
 * used. The server owns the rule (customer.matching_sql); this file joins, reads and describes requests.
 */
import { CUSTOMER_CONTACT_LABELS, CUSTOMER_DATA_PROBLEM_LABELS, CUSTOMER_SEGMENT_LABELS, CUSTOMER_STAGE_LABELS, customerSourceLabel, type CustomerListFilters } from "./list";
import { customerListFiltersFromRequest } from "./request";
import { customerDataTermLabel, CUSTOMER_SEARCH_STRENGTH_LABELS } from "./search";
import { customerSearchOffSummary } from "./searchPlaces";
import { customerFilterCount, customerFilterText } from "./table";
import { CUSTOMER_VERIFICATION_FILTER_LABELS } from "./verification";

export type CustomerRequest = Readonly<Record<string, unknown>>;
export type CustomerSavedFilter = Readonly<{
  id: string; name: string; shared: boolean; mine: boolean; owner: string | null; keep_out: boolean; version: number;
  /** Uses a field this person may not see: neither opened nor counted. */
  locked: boolean;
  rule?: CustomerRequest; keep_buyers?: boolean; dated?: boolean;
  /** Why it is switched off. */
  problem?: string | null; can_change?: boolean;
  counting?: Readonly<{ done: number; total: number | null; first: boolean }> | null;
  /** Clients who joined through a place or spelling that is new since it was counted. */
  fresh?: number;
}>;
export type CustomerSavedFilters = Readonly<{ can_manage: boolean; filters: readonly CustomerSavedFilter[]; deleted: readonly Readonly<{ id: string; name: string; version: number; at: string }>[] }>;
export type CustomerSavedPreview = Readonly<{ problem?: string; clients: number; bought: number; all_clients: number; after: number; after_keeping_buyers: number; sensitive: boolean; dated: boolean }>;
export type CustomerSavedChange = Readonly<{ version: number; at: string; by: string | null; change: string; name: string; shared: boolean; keep_out: boolean; keep_buyers: boolean; deleted: boolean; rule: CustomerRequest }>;
export type CustomerSavedPage = CustomerSavedFilter & Readonly<{
  history: readonly CustomerSavedChange[];
  by_hand: readonly Readonly<{ client_code: string; name: string | null; added: boolean; at: string; by: string | null }>[];
  joined: readonly Readonly<{ kind: "place" | "word"; what: string; source: string | null; clients: number }>[];
}>;
/** The clients All clients leaves out: how many, from which saved filters, and how many filters this person may not see. */
export type CustomerKeptOut = Readonly<{ clients: number; filters: readonly Readonly<{ id: string; name: string; clients: number }>[]; hidden: number }>;
export type CustomerKeptOutMatch = Readonly<{ id: string; name: string; clients: number }>;

const n = (value: number) => value.toLocaleString("en-IN");
const clients = (value: number) => `${n(value)} ${value === 1 ? "client" : "clients"}`;
const NOT_THE_QUESTION = ["sort", "saved", "saved_not", "show_kept_out", "franchise", "columns", "limit", "offset"];
const SEARCH = ["data", "search_scopes", "search_strengths"];

/** What is asked on top of a saved filter, without how it is shown. */
export function customerRequestQuestion(request: CustomerRequest): CustomerRequest {
  return Object.fromEntries(Object.entries(request).filter(([key]) => !NOT_THE_QUESTION.includes(key)));
}
/** Something is searched or filtered, so there is something to save. */
export function customerCanSave(request: CustomerRequest): boolean {
  const { include_data_problems: _problems, ...rest } = customerRequestQuestion(request);
  return Object.keys(rest).length > 0 || Boolean(request.saved || request.saved_not) || (typeof request.franchise === "string" && !["", "all"].includes(request.franchise));
}

const withoutOff = (data: unknown) => JSON.stringify(Array.isArray(data) ? data.map((term: Record<string, unknown>) => { const { off: _off, ...rest } = term; return rest; }) : data);

/**
 * One rule for "the saved filter, and this on top": exactly the clients on screen. Joined flat where that is the same
 * question, so it can still be opened and changed; otherwise the saved rule stays whole inside the new one.
 */
export function mergeCustomerRule(rule: CustomerRequest, onTop: CustomerRequest): CustomerRequest {
  const extra = customerRequestQuestion(onTop);
  // The same search with places switched off is that search, narrower.
  const narrower = rule.data !== undefined && extra.data !== undefined && withoutOff(rule.data) === withoutOff(extra.data) && !extra.search_scopes && !extra.search_strengths && !SEARCH.slice(1).some((key) => key in rule);
  const joined: Record<string, unknown> = { ...rule };
  const franchise = typeof onTop.franchise === "string" && !["", "all"].includes(onTop.franchise) ? onTop.franchise : null;
  let whole = franchise !== null && rule.franchise !== "all" && rule.franchise !== franchise;
  if (franchise !== null && !whole) joined.franchise = franchise;
  for (const [key, value] of Object.entries(extra)) {
    if (key === "filter" && joined.filter) joined.filter = { match: "all", items: [joined.filter, value] };
    else if ((key === "all" || key === "none") && Array.isArray(joined[key]) && Array.isArray(value)) joined[key] = [...joined[key] as unknown[], ...value];
    else if (key === "data" && narrower) joined.data = value;
    else if (!(key in joined) && !(SEARCH.includes(key) && "data" in rule)) joined[key] = value;
    else if (JSON.stringify(joined[key]) !== JSON.stringify(value)) whole = true;
  }
  if (!whole) return joined;
  return { ...extra, franchise: franchise ?? "all", all: [...(Array.isArray(extra.all) ? extra.all as unknown[] : []), rule] };
}

/** What a rule asks, in a few words each: "zaveri · Broad", "without Email", "City: Pune". */
export function customerRuleParts(rule: CustomerRequest, fieldLabel: (key: string) => string, valueLabel?: Parameters<typeof customerFilterText>[2], franchiseName?: (id: string) => string | null): string[] {
  const filters: CustomerListFilters = customerListFiltersFromRequest(rule);
  const parts: string[] = [];
  if (filters.query) parts.push(`"${filters.query}"`);
  if (filters.dataTerms?.length) parts.push(filters.dataTerms.map(customerDataTermLabel).join(" or "));
  const off = customerSearchOffSummary(filters.dataTerms);
  if (off) parts.push(`without ${off}`);
  if (filters.searchStrength) parts.push(`only ${CUSTOMER_SEARCH_STRENGTH_LABELS[filters.searchStrength]}`);
  if (filters.segment) parts.push(filters.clientsOnly ? "Billing clients" : `${CUSTOMER_SEGMENT_LABELS[filters.segment]}s`);
  if (filters.lifecycleStage) parts.push(CUSTOMER_STAGE_LABELS[filters.lifecycleStage]);
  for (const [label, value] of [["City", filters.city], ["Community", filters.community], ["First source", filters.firstSource]] as const) if (value) parts.push(`${label}: ${value}`);
  for (const [label, keys] of [["Source", filters.sources], ["Any source", filters.anySources]] as const) if (keys?.length) parts.push(`${label}: ${keys.map(customerSourceLabel).join(" or ")}`);
  if (filters.sheets?.length) parts.push(filters.sheets.length === 1 ? "In one sheet" : `In any of ${filters.sheets.length} sheets`);
  if (filters.contact !== "any") parts.push(CUSTOMER_CONTACT_LABELS[filters.contact]);
  else if (rule.not_contacted_days) parts.push(`No contact in ${String(rule.not_contacted_days)} days`);
  if (filters.followUpDue) parts.push("Follow-up due");
  if (filters.verification) parts.push(CUSTOMER_VERIFICATION_FILTER_LABELS[filters.verification]);
  if (filters.dataProblem) parts.push(filters.dataProblem === "any" ? "All data problems" : CUSTOMER_DATA_PROBLEM_LABELS[filters.dataProblem]);
  if (filters.includeDataProblems) parts.push("data problems included");
  if (filters.filter && customerFilterCount(filters.filter)) parts.push(customerFilterText(filters.filter, fieldLabel, valueLabel));
  const nested = (key: string) => (Array.isArray(rule[key]) ? rule[key] as CustomerRequest[] : []).map((item) => customerRuleParts(item, fieldLabel, valueLabel, franchiseName).join(", "));
  for (const text of nested("all")) parts.push(`(${text})`);
  if (nested("any").length) parts.push(`any of (${nested("any").join("; ")})`);
  for (const text of nested("none")) parts.push(`not (${text})`);
  if (typeof rule.franchise === "string" && rule.franchise !== "all") parts.push(franchiseName?.(rule.franchise) ?? "one franchise");
  return parts;
}

/** "163 clients today. New clients that match will be added by themselves." */
export function customerSavedExplain(preview: CustomerSavedPreview): string {
  return `${clients(preview.clients)} today. New clients that match will be added by themselves.`;
}
/** "All clients goes from 1,28,245 to 1,28,082." */
export function customerKeepOutExplain(preview: CustomerSavedPreview, keepBuyers: boolean): string {
  const after = keepBuyers ? preview.after_keeping_buyers : preview.after;
  return after === preview.all_clients ? `All clients stays at ${n(after)}.` : `All clients goes from ${n(preview.all_clients)} to ${n(after)}.`;
}
/** "703 clients from 2 saved filters are kept out of this list." Null when none are. */
export function customerKeptOutText(kept: CustomerKeptOut | null | undefined): string | null {
  if (!kept || (!kept.filters.length && !kept.hidden)) return null;
  return kept.filters.length ? `${kept.clients.toLocaleString("en-IN")} kept out` : "Some kept out";
}
/** The whole sentence, for the tooltip: "1,501 clients from Jewelista are kept out of this list." */
export function customerKeptOutExplain(kept: CustomerKeptOut): string {
  if (!kept.filters.length) return "Some clients are kept out of this list by a saved filter you cannot open.";
  return `${clients(kept.clients)} from ${kept.filters.map((item) => item.name).join(", ")} ${kept.clients === 1 ? "is" : "are"} kept out of this list.`;
}
/** "12 clients joined through a new place: Remark, Zoho CRM (old)." */
export function customerJoinedText(item: CustomerSavedPage["joined"][number]): string {
  return `${clients(item.clients)} joined through a new ${item.kind === "place" ? "place" : "spelling"}: ${item.what}${item.source ? `, ${item.source}` : ""}`;
}

const CHANGES: Readonly<Record<string, string>> = {
  created: "Created", changed: "Search or filters changed", shared: "Shared with everyone", unshared: "No longer shared", kept_out: "Kept out of All clients", let_in: "Back in All clients",
  buyers: "Buyers changed", renamed: "Renamed", restored: "Put back", deleted: "Deleted", saved: "Saved",
};
export function customerSavedChangeText(change: string): string { return CHANGES[change] ?? change.replace(/_/g, " "); }
