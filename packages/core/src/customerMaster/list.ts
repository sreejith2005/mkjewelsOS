/**
 * Customer master list: the filter model shared by every client, and how it is
 * sent to public.customer_list (migration 0408).
 */
import { customerDataTermPayload, type CustomerDataTerm, type CustomerDataTermWire, type CustomerSearchScope, type CustomerSearchStrength } from "./search";
import { customerFilterCount, customerFilterWire, type CustomerFilterGroup, type CustomerFilterWire, type CustomerTableSort, type CustomerTableState } from "./table";
import type { CustomerVerificationFilter, CustomerVerifyStatus } from "./verification";

export type CustomerSegment = "buyer" | "non-buyer" | "lead";
export type CustomerLifecycleStage = "lead" | "engaged" | "visited";
export type CustomerListSort = "recent" | "least_recent" | "name" | "newest" | "best";

/** "Last contacted" choices offered on the list. */
export type CustomerContactWindow = "any" | "not_30" | "not_90" | "not_180" | "within_30";

export type CustomerListFilters = Readonly<{
  query: string;
  segment: CustomerSegment | "";
  /** Migration 0554: with Clients, only clients in the billing data (probable buyers left out). */
  clientsOnly?: boolean;
  lifecycleStage: CustomerLifecycleStage | "";
  city: string;
  community: string;
  firstSource: string;
  /** Migration 0682: standard sources (customer.standard_sources keys), the first one, and any of them. Two lists, so a saved filter and a filter on top of it are never read as one wider question. */
  sources?: readonly string[];
  anySources?: readonly string[];
  /** Migration 0682: the sheets or JewelOS screens that hold the client, by source key. */
  sheets?: readonly string[];
  contact: CustomerContactWindow;
  followUpDue: boolean;
  sort: CustomerListSort;
  /** Which franchise to show: "all" (the default, owner 2026-11-28), "" (the person's own), or a franchise id (migration 0433). */
  franchise: string;
  /** Bad-data customers (migration 0451): "" leaves them out, "any" shows all of them, a key shows one kind. */
  dataProblem: CustomerDataProblem | "any" | "";
  /** Migration 0527: what checks found ("" = everyone). */
  verification: CustomerVerificationFilter;
  /** Migration 0543: "Search all data" terms (any of them) and where they may appear ("" = anywhere). */
  dataTerms?: readonly CustomerDataTerm[];
  searchScope?: CustomerSearchScope | "";
  /** Migration 0638: only customers whose best match is this strong ("" = every strength). */
  searchStrength?: CustomerSearchStrength | "";
  /** Migration 0544: show customers with data problems too (never turned on by a search). */
  includeDataProblems?: boolean;
  /** Migration 0643: conditions built field by field, on top of the filters above. */
  filter?: CustomerFilterGroup;
  /** Migration 0653: saved filters used (clients in any of them) and left out, by id. */
  saved?: readonly string[];
  savedNot?: readonly string[];
  /** Migration 0653: also the clients a saved filter keeps out of All clients. */
  showKeptOut?: boolean;
  /** Migration 0653: whole searches inside this one (all of them, any, none), as a saved filter holds them. */
  inside?: Readonly<{ all?: readonly CustomerRequestValue[]; any?: readonly CustomerRequestValue[]; none?: readonly CustomerRequestValue[] }>;
  /** Migration 0643: sorted by up to three columns instead of `sort`. */
  columnSort?: readonly CustomerTableSort[] | null;
}>;

/**
 * Kinds of bad data (migration 0451), in the order the filter offers them.
 * Customers with any of these are left out of the main list (owner, 2026-11-28).
 */
// "employee" (migration 0479): one of their numbers is an employee's in Users and they have not bought (owner, 2026-12-01).
export const CUSTOMER_DATA_PROBLEMS = ["wrong_number", "number_not_exist", "invalid_number", "wrong_data", "not_customer", "staff", "employee"] as const;
export type CustomerDataProblem = (typeof CUSTOMER_DATA_PROBLEMS)[number];
export const CUSTOMER_DATA_PROBLEM_LABELS: Record<CustomerDataProblem, string> = {
  wrong_number: "Wrong number (wrong person)",
  number_not_exist: "Number does not exist",
  invalid_number: "Not a valid number",
  wrong_data: "Wrong data",
  not_customer: "Not a customer",
  staff: "Staff",
  // Owner 2026-12-01: "they should be shown as staff". The sheet's own STAFF mark stays "Staff".
  employee: "Staff (in Users)",
};

/** A table request (Query Studio) as list filters, so an export has one way in. */
export function customerTableListFilters(state: CustomerTableState): CustomerListFilters {
  return { ...EMPTY_CUSTOMER_LIST_FILTERS, query: state.query, filter: state.filter, columnSort: state.sort, includeDataProblems: state.includeDataProblems, franchise: state.franchise };
}

export const EMPTY_CUSTOMER_LIST_FILTERS: CustomerListFilters = {
  query: "", segment: "", lifecycleStage: "", city: "", community: "", firstSource: "",
  contact: "any", followUpDue: false, sort: "recent", franchise: "all", dataProblem: "", verification: "",
};

// Owner, 2026-11-18: a client has bought from us; everyone else is a lead.
export const CUSTOMER_SEGMENT_LABELS: Record<CustomerSegment, string> = { buyer: "Client", "non-buyer": "Lead", lead: "Lead" };
// "New lead" is now a tag for a lead contacted once (owner, 2026-11-28; migration 0455), so the first stage says what it means.
export const CUSTOMER_STAGE_LABELS: Record<CustomerLifecycleStage, string> = { lead: "Not spoken to yet", engaged: "Spoken to", visited: "Visited" };
export const CUSTOMER_CONTACT_LABELS: Record<CustomerContactWindow, string> = {
  any: "Any time",
  not_30: "No contact in 30 days",
  not_90: "No contact in 90 days",
  not_180: "No contact in 180 days",
  within_30: "Contacted in the last 30 days",
};
export const CUSTOMER_SORT_LABELS: Record<CustomerListSort, string> = {
  recent: "Last contact, newest",
  least_recent: "Last contact, oldest",
  name: "Name",
  newest: "Newest added",
  best: "Best match",
};

/**
 * New "Search all data" terms: the first one sorts by best match, and the last one removed goes back to the order before.
 * The scope and the strength belong to a search, so they go with it.
 */
export function customerDataTermsPatch(filters: CustomerListFilters, terms: readonly CustomerDataTerm[]): Partial<CustomerListFilters> {
  const had = (filters.dataTerms?.length ?? 0) > 0;
  if (!terms.length) return { dataTerms: terms, searchScope: "", searchStrength: "", ...(filters.sort === "best" ? { sort: "recent" as const } : {}) };
  return { dataTerms: terms, searchScope: filters.searchScope ?? "", searchStrength: "", ...(had ? {} : { sort: "best" as const, ...(filters.columnSort ? { columnSort: null } : {}) }) };
}

export type CustomerListRow = Readonly<{
  client_id: string;
  client_code: string;
  household_code: string | null;
  primary_name: string | null;
  primary_phone: string | null;
  /** The number that starts with the digits asked for by the New Walk-in dialer (migration 0579). */
  matched_phone?: string | null;
  segment: CustomerSegment;
  lifecycle_stage: CustomerLifecycleStage;
  city: string | null;
  community: string | null;
  first_source: string | null;
  first_seen_at: string | null;
  /** The real first source, as the sheet names it (migration 0434). */
  first_origin?: string | null;
  /** Migration 0682: the standard first source, how it is known, how many sheets hold the client and the first of them; null until it is worked out. */
  source?: Readonly<{ key: string; label: string; basis: CustomerSourceBasis; sheets: number; sheet: string | null }> | null;
  /** City, else the place named last in the address, else state or country (migration 0428). */
  place?: string | null;
  /** Category keys from customer.client_tags (migration 0428); see customerTag. */
  tags?: readonly string[];
  last_contacted_at: string | null;
  last_attempt_at: string | null;
  interaction_count: number;
  successful_interaction_count: number;
  next_follow_up_at: string | null;
  /** The franchise the customer belongs to (migration 0433). */
  franchise?: string | null;
  /** Bad-data kinds (migration 0451); empty for a normal customer. */
  data_problems?: readonly string[];
  /** "main" when a reviewer moved the customer to the main list despite a data problem (0452). */
  data_review?: string | null;
  /** Migration 0527: null when nobody has checked the customer. */
  verify_status?: CustomerVerifyStatus | null;
  /** Migration 0638: the strongest match of a data search. */
  match_strength?: CustomerSearchStrength | null;
  /** Migration 0643: the chosen columns asked for beyond the ones above. */
  values?: Readonly<Record<string, unknown>>;
}>;

/** data_problem_total (migration 0544): how many shown customers have a data problem (only when they are included). */
export type CustomerListPage = Readonly<{ total: number; rows: readonly CustomerListRow[]; data_problem_total?: number; /** Migration 0661: matches of the first box left out because their data is wrong. */ set_aside?: number; /** 1 since migration 0643: conditions, columns and column sorts are read. */ rules?: number }>;

/** How the standard source is known (migration 0682). */
export type CustomerSourceBasis = "corrected" | "written" | "sheet" | "understood" | "none";
export const CUSTOMER_SOURCE_BASIS: Readonly<Record<CustomerSourceBasis, string>> = {
  corrected: "Corrected in JewelOS", written: "Written in the first record", sheet: "From the first sheet they were in",
  understood: "Understood from another record", none: "No record says it",
};
/** The standard sources (customer.standard_sources), in the order of the filter. */
export const CUSTOMER_SOURCE_LABELS: Readonly<Record<string, string>> = {
  walk_in: "Store walk-in", exhibition: "Exhibition", referral: "Referral", instagram: "Instagram", whatsapp: "WhatsApp", website: "Website",
  online: "Google, Facebook and other online", advertisement: "Advertisement", existing: "Existing customer", billing: "Billing and sales records",
  invite: "Offer or event invite", calling: "Calling", scot: "SCOT list", contact_list: "Contact list", app: "JewelOS form", other: "Other", unknown: "Not known",
};
export const customerSourceLabel = (key: string): string => CUSTOMER_SOURCE_LABELS[key] ?? key.replace(/_/g, " ");
/** The choices of the Source filter: clients whose first source it is, and clients with it anywhere; then every sheet. */
export type CustomerSourceChoices = Readonly<{
  sources: readonly Readonly<{ value: string; label: string; first: number; any: number }>[];
  sheets: readonly Readonly<{ value: string; file: string | null; label: string; count: number }>[];
  /** Clients the first count has not reached yet. */
  waiting: number;
}>;

export type CustomerFilterValue = Readonly<{ value: string; count: number; label?: string }>;
export type CustomerListFilterOptions = Readonly<{
  total: number;
  cities: readonly CustomerFilterValue[];
  communities: readonly CustomerFilterValue[];
  first_sources: readonly CustomerFilterValue[];
  segments: Readonly<Partial<Record<CustomerSegment, number>>>;
  /** Migration 0554: non-clients marked a buyer elsewhere (also in the lead counts of segments). */
  possible_clients?: number;
  import: readonly Readonly<{
    source: string; last_run_at: string | null; rows_received: number; failed: boolean;
    /** 0444; absent before that migration. */
    label?: string; scheduled?: boolean; error?: string | null; error_since?: string | null; last_ok_at?: string | null; last_full_pass_at?: string | null;
  }>[];
  /** Franchises the person may read (migration 0433); more than one only with company-wide authority. */
  franchises?: readonly Readonly<{ id: string; name: string }>[];
  /** The franchises the counts cover; null means all of them. */
  franchise_view?: readonly string[] | null;
  /** Pairs waiting on the "Possibly same person" review; null without the permission (migration 0438). */
  duplicates_to_review?: number | null;
  /** Migration 0653: who All clients leaves out; absent when nobody. */
  kept_out?: Readonly<{ clients: number; filters: readonly Readonly<{ id: string; name: string; clients: number }>[]; hidden: number }>;
  /** Migration 0453: same name with different numbers, and one number with different names, waiting; null without the permission. */
  same_name_to_review?: number | null;
  shared_phone_to_review?: number | null;
  /** Customers per bad-data kind, and with any kind (migration 0451). */
  data_problems?: Readonly<Partial<Record<CustomerDataProblem, number>>>;
  with_data_problems?: number;
  /** Migration 0455: whether this person may open Data standards. */
  can_view_data_quality?: boolean;
  /** Migration 0527: customers by what their checks found (customers not checked are not counted here). */
  verification?: Readonly<Partial<Record<CustomerVerifyStatus, number>>>;
}>;

/** What a stored request can hold: plain JSON. */
export type CustomerRequestValue = string | number | boolean | null | CustomerRequestValue[] | { [key: string]: CustomerRequestValue };
type CustomerListPayload = Record<string, string | number | boolean | string[] | CustomerRequestValue[] | CustomerDataTermWire[] | CustomerFilterWire | { field: string; dir: "asc" | "desc" }[]>;
/** The p_filters object for public.customer_list, and who an export takes. Unset filters are left out. */
export function customerListFilterPayload(filters: CustomerListFilters): CustomerListPayload {
  const payload: CustomerListPayload = {};
  const query = filters.query.trim();
  if (query) payload.q = query;
  if (filters.segment) payload.segment = filters.segment;
  if (filters.segment === "buyer" && filters.clientsOnly) payload.clients_only = true;
  if (filters.lifecycleStage) payload.lifecycle_stage = filters.lifecycleStage;
  if (filters.city) payload.cities = [filters.city];
  if (filters.community) payload.communities = [filters.community];
  if (filters.firstSource) payload.first_sources = [filters.firstSource];
  if (filters.sources?.length) payload.sources = [...filters.sources];
  if (filters.anySources?.length) payload.any_sources = [...filters.anySources];
  if (filters.sheets?.length) payload.sheets = [...filters.sheets];
  if (filters.contact === "not_30") payload.not_contacted_days = 30;
  if (filters.contact === "not_90") payload.not_contacted_days = 90;
  if (filters.contact === "not_180") payload.not_contacted_days = 180;
  if (filters.contact === "within_30") payload.contacted_within_days = 30;
  if (filters.followUpDue) payload.follow_up_due = true;
  if (filters.dataTerms?.length) {
    payload.data = filters.dataTerms.map(customerDataTermPayload);
    if (filters.searchScope) payload.search_scopes = [filters.searchScope];
    if (filters.searchStrength) payload.search_strengths = [filters.searchStrength];
  }
  if (filters.columnSort) payload.sort = filters.columnSort.map((item) => ({ field: item.field, dir: item.dir }));
  else if (filters.sort !== "recent" && (filters.sort !== "best" || filters.dataTerms?.length)) payload.sort = filters.sort;
  if (filters.franchise) payload.franchise = filters.franchise;
  if (filters.dataProblem) payload.data_problems = [filters.dataProblem];
  if (filters.includeDataProblems) payload.include_data_problems = true;
  if (filters.verification) payload.verification = filters.verification;
  if (filters.filter && customerFilterCount(filters.filter)) payload.filter = customerFilterWire(filters.filter);
  if (filters.saved?.length) payload.saved = [...filters.saved];
  if (filters.savedNot?.length) payload.saved_not = [...filters.savedNot];
  if (filters.showKeptOut) payload.show_kept_out = true;
  for (const key of ["all", "any", "none"] as const) { const list = filters.inside?.[key]; if (list?.length) payload[key] = [...list]; }
  return payload;
}

/** A customer's data problems in words, or none when a reviewer moved them to the main list (0544). */
export function customerDataProblemText(problems: readonly string[] | null | undefined, review?: string | null): string | null {
  if (!problems?.length || review === "main") return null;
  return problems.map((key) => CUSTOMER_DATA_PROBLEM_LABELS[key as CustomerDataProblem] ?? key.replace(/_/g, " ")).join(", ");
}

/** How many filters are set, not counting the sort order. */
export function activeCustomerFilterCount(filters: CustomerListFilters): number {
  return [filters.query.trim(), filters.segment, filters.lifecycleStage, filters.city, filters.community, filters.firstSource, filters.sources?.length, filters.anySources?.length, filters.sheets?.length,
    filters.contact !== "any", filters.followUpDue, filters.dataProblem, filters.verification, (filters.dataTerms?.length ?? 0) > 0,
    filters.saved?.length, filters.savedNot?.length, filters.inside?.all?.length || filters.inside?.any?.length || filters.inside?.none?.length].filter(Boolean).length + (filters.filter ? customerFilterCount(filters.filter) : 0);
}

/** "Today", "Yesterday", "12 days ago", then the date. Null when never. */
export function daysAgoLabel(iso: string | null, now: Date = new Date()): string | null {
  if (!iso) return null;
  const then = new Date(iso);
  if (Number.isNaN(then.getTime())) return null;
  const dayMs = 86_400_000;
  const startOf = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const days = Math.round((startOf(now) - startOf(then)) / dayMs);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 60) return `${days} days ago`;
  return then.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}
