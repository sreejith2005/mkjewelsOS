/**
 * Customer search (migrations 0541-0543, owner 2026-12-12). Two searches:
 *
 * - "Search customers" finds people: a customer, family or referral code, a phone
 *   number (or 5+ digits of one), or any word of any name as typed so far.
 * - "Search all data" finds every customer tied to what is typed, anywhere in the
 *   data (current and earlier values, calls and visits, remarks, every sheet column),
 *   from two letters. Each term says what it is about ("Looking for") and how strict it
 *   is ("Match"), and every customer found carries its proof: where the match is and what
 *   is written there (migrations 0637-0639, owner 2026-12-26). Several terms: a customer
 *   matching any of them, counted once with its strongest match.
 */
import type { CustomerSearchOff } from "./searchPlaces";

export const CUSTOMER_SEARCH_SCOPES = ["current", "earlier", "event", "remark", "sheet"] as const;
export type CustomerSearchScope = (typeof CUSTOMER_SEARCH_SCOPES)[number];

export const CUSTOMER_SEARCH_SCOPE_LABELS: Record<CustomerSearchScope, string> = {
  current: "On the profile now",
  earlier: "Recorded earlier",
  event: "Calls and visits",
  remark: "Remarks",
  sheet: "Sheet rows",
};

/** "Looking for": what a term is about. The fields and sheet columns behind each are data (customer.search_topics, 0637). */
export const CUSTOMER_SEARCH_TOPICS = ["place", "occupation", "name", "event", "source", "product", "remark"] as const;
export type CustomerSearchTopic = (typeof CUSTOMER_SEARCH_TOPICS)[number];
export const CUSTOMER_SEARCH_TOPIC_LABELS: Record<CustomerSearchTopic | "", string> = {
  "": "Anything", place: "Place", occupation: "Occupation or business", name: "Person's name", event: "Event or exhibition",
  source: "How they came", product: "Product", remark: "Remark",
};
const TOPIC_CHIP: Record<CustomerSearchTopic, string> = {
  place: "Place", occupation: "Occupation", name: "Name", event: "Event", source: "How they came", product: "Product", remark: "Remark",
};

/** "Match": how strict a term is. */
export const CUSTOMER_SEARCH_MATCHES = ["broad", "close", "exact"] as const;
export type CustomerSearchMatch = (typeof CUSTOMER_SEARCH_MATCHES)[number];
export const CUSTOMER_SEARCH_MATCH_LABELS: Record<CustomerSearchMatch, string> = { broad: "Broad", close: "Close", exact: "Exact" };

/** How strong a match is, strongest first; "Best match" sorts by this. */
export const CUSTOMER_SEARCH_STRENGTHS = ["exact", "starts", "spelling", "other_name", "within", "worked_out", "possible"] as const;
export type CustomerSearchStrength = (typeof CUSTOMER_SEARCH_STRENGTHS)[number];
export const CUSTOMER_SEARCH_STRENGTH_LABELS: Record<CustomerSearchStrength, string> = {
  exact: "Exact", starts: "Starts with", spelling: "Spelling", other_name: "Another name", within: "Within", worked_out: "Worked out", possible: "Possible",
};

/** The same test the server applies: codes and phone numbers are lookups, anything else is words. */
export function isCustomerLookup(query: string): boolean {
  const text = query.trim();
  return (!/\p{L}/u.test(text) && text.replace(/\D/g, "").length >= 5) || /^MK(C|F|REF|V)-[0-9A-Z-]+$/i.test(text);
}

/**
 * One "Search all data" term.
 * like: the text, every word starting with it, similar spellings (unless similar is false), cleaned values starting with it;
 * word: exactly one word; value: one cleaned value (code) with the values under it.
 */
export type CustomerDataTerm = Readonly<{
  mode: "like" | "word" | "value";
  /** The text typed; for a value also when it was found by another name ("CA"). */
  q: string;
  value?: string;
  label?: string;
  exclude?: readonly string[];
  /** Spellings of a short word the person ticked (they are offered, never taken by themselves). */
  include?: readonly string[];
  similar?: boolean;
  /** Absent: Anything. */
  topic?: CustomerSearchTopic;
  /** Absent: Broad (a "word" term: Exact). */
  match?: CustomerSearchMatch;
  /** Show those with the word only outside the fields looked in, as Possible. */
  leftOut?: boolean;
  /** Places of "Found in" switched off for this term (0652). */
  off?: readonly CustomerSearchOff[];
}>;
export type CustomerDataTermWire = {
  q?: string; mode?: "like" | "word" | "value"; value?: string; exclude?: string[]; include?: string[]; similar?: boolean;
  topic?: CustomerSearchTopic; match?: CustomerSearchMatch; left_out?: boolean; label?: string; off?: { place: string; label: string; source?: string; text?: string; written?: string }[];
};

export function customerDataTermMatch(term: CustomerDataTerm): CustomerSearchMatch {
  return term.match ?? (term.mode === "word" ? "exact" : "broad");
}

/** Choosing what to look for makes a Broad term Close; the person can change it back. */
export function withCustomerSearchTopic<T extends { topic?: CustomerSearchTopic; match?: CustomerSearchMatch }>(term: T, topic: CustomerSearchTopic | ""): T {
  const { topic: _topic, ...rest } = term;
  // Only the topic was taken out, and it is put back when there is one.
  const next = (topic ? { ...rest, topic } : rest) as T;
  return topic && (term.match ?? "broad") === "broad" ? { ...next, match: "close" } : next;
}

export function customerDataTermPayload(term: CustomerDataTerm): CustomerDataTermWire {
  const wire: CustomerDataTermWire = term.mode === "value" ? { mode: "value", value: term.value ?? "", ...(term.label && term.q.trim() && term.q !== term.label ? { q: term.q.trim() } : {}), ...(term.label ? { label: term.label } : {}) } : { q: term.q.trim() };
  if (term.mode === "word") wire.mode = "word";
  if (term.mode !== "value") {
    if (term.exclude?.length) wire.exclude = [...term.exclude];
    if (term.include?.length) wire.include = [...term.include];
    if (term.similar === false) wire.similar = false;
  }
  if (term.topic) wire.topic = term.topic;
  if (term.match) wire.match = term.match;
  if (term.topic && term.leftOut) wire.left_out = true;
  if (term.off?.length) wire.off = term.off.map((off) => ({ ...off }));
  return wire;
}

/** What a chip says: "jewellers · Occupation · Close". */
export function customerDataTermLabel(term: CustomerDataTerm): string {
  const text = term.mode === "value" ? term.label ?? term.value ?? "" : term.q.trim();
  const left = term.exclude?.length ? ` (${term.exclude.length} left out)` : "";
  const spellings = term.mode === "like" && term.similar === false && customerDataTermMatch(term) !== "exact" ? "no similar spellings" : "";
  return [`${text}${left}`, term.topic ? TOPIC_CHIP[term.topic] : "", CUSTOMER_SEARCH_MATCH_LABELS[customerDataTermMatch(term)], spellings].filter(Boolean).join(" · ");
}

/** The same term twice is one term; the same word looked for as something else is another. */
export function customerDataTermKey(term: CustomerDataTerm): string {
  const what = term.mode === "value" ? `value:${term.value ?? ""}` : `${term.mode}:${term.q.trim().toLowerCase()}`;
  return `${what}|${term.topic ?? ""}|${customerDataTermMatch(term)}`;
}

export type CustomerDataWord = Readonly<{ word: string; how: "exact" | "starts" | "similar"; customers: number | null;
  /** false: a short word one letter away; offered, not taken by itself (0638). */
  auto?: boolean }>;
export type CustomerDataValue = Readonly<{ code: string; label: string; domain: string; kind: string | null;
  /** The text is exactly this value's name or other name ("CA"). */
  exact?: boolean; within?: string | null }>;
/** The company's "Not the same" words of a typed word (public.customer_search_rejected_words). */
export type CustomerRejectedWords = Readonly<{ can_save: boolean; words: readonly Readonly<{ word: string; by: string | null; at: string }>[] }>;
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
  /** 0638; absent before it. The strengths add up to the total. */
  by_strength?: Readonly<Partial<Record<CustomerSearchStrength, number>>>;
  strength_by_scope?: Readonly<Partial<Record<CustomerSearchScope, Readonly<Partial<Record<CustomerSearchStrength, number>>>>>>;
  /** With "Looking for": customers with the word only elsewhere, and in what kind of field when it is only one. */
  left_out?: Readonly<{ total: number; only: Readonly<Partial<Record<CustomerSearchTopic | "other", number>>> }>;
  /** Exact found nobody: the spellings the data has. */
  instead?: readonly Readonly<{ term: number; q: string; words: readonly Readonly<{ word: string; customers: number }>[] }>[];
}>;

/** Why a customer matched (public.customer_search_data_why), per customer code. */
export type CustomerSearchHow = "written" | "starts" | "plural" | "spelling" | "apart" | "another_name" | "within" | "pin" | "remark" | "elsewhere" | "refreshing";
export type CustomerSearchWhyLine = Readonly<{
  scope: CustomerSearchScope;
  /** The field, or the column heading as the sheet wrote it. */
  field: string;
  /** Text around the match. */
  value: string | null;
  /** The match in value: [start, length] pairs, in characters. */
  marks?: readonly (readonly [number, number])[];
  source: string | null;
  at: string | null;
  strength?: CustomerSearchStrength;
  how?: CustomerSearchHow;
  /** What it matched: the text typed, or the cleaned value's name. */
  of?: string | null;
  of_kind?: string | null;
  worked_out?: boolean;
  /** The recorded value a worked-out one came from. */
  via?: Readonly<{ field: string; value: string | null }> | null;
}>;
export type CustomerSearchProof = Readonly<{ level: "confirmed" | "related" | "similar" | "possible"; strength?: CustomerSearchStrength; lines: readonly CustomerSearchWhyLine[]; more?: number }>;
export type CustomerSearchWhy = Readonly<Record<string, CustomerSearchProof>>;

/** How the text matched, in plain words; null when it is simply written there. */
export function customerSearchNote(line: CustomerSearchWhyLine): string | null {
  const of = line.of?.trim() ?? "";
  const notes: string[] = [];
  switch (line.how) {
    case "starts": notes.push(`starts with "${of}"`); break;
    case "plural": notes.push(`singular or plural of ${of}`); break;
    case "spelling": notes.push(`spelling of ${of}`); break;
    case "apart": notes.push(`${of}, written apart`); break;
    case "another_name": notes.push(`another name of ${of}`); break;
    case "within": notes.push(line.of_kind === "district" ? `in ${of} district` : line.of_kind ? `in ${of}` : `a kind of ${of}`); break;
    case "pin": notes.push(of); break;
    case "elsewhere": notes.push("not in a field for this"); break;
    case "refreshing": notes.push("this sheet row is being read again"); break;
    default: break;
  }
  if (line.worked_out) notes.push(line.via ? `worked out from ${line.via.field.toLowerCase()} ${line.via.value ?? ""}`.trim() : "worked out by clean-up");
  if (line.strength === "possible" && line.how !== "elsewhere") notes.push("may be about the person");
  return notes.length ? notes.join(" · ") : null;
}

/** The value cut at its marks, for highlighting (never HTML). Counted in characters, as the database counts. */
export function customerSearchParts(line: Pick<CustomerSearchWhyLine, "value" | "marks">): { text: string; hit: boolean }[] {
  const chars = Array.from(line.value ?? "");
  const parts: { text: string; hit: boolean }[] = [];
  let at = 0;
  for (const [start, length] of line.marks ?? []) {
    if (start < at || start >= chars.length || length <= 0) continue;
    if (start > at) parts.push({ text: chars.slice(at, start).join(""), hit: false });
    parts.push({ text: chars.slice(start, start + length).join(""), hit: true });
    at = start + length;
  }
  if (at < chars.length) parts.push({ text: chars.slice(at).join(""), hit: false });
  return parts;
}

/** One readable line: "City: AHILYANAGAR · another name of Ahmednagar (Walk-in form)". */
export function customerSearchLine(line: CustomerSearchWhyLine): string {
  const value = line.value?.trim();
  const source = line.source?.trim();
  const note = customerSearchNote(line);
  return `${customerSearchField(line)}${value ? `: ${value}` : ""}${note ? ` · ${note}` : ""}${source ? ` (${source})` : ""}`;
}

/** The field; a value that is no longer the current one says so. */
export function customerSearchField(line: Pick<CustomerSearchWhyLine, "scope" | "field">): string {
  return line.scope === "earlier" && line.field !== "Other name" ? `Earlier ${line.field.charAt(0).toLowerCase()}${line.field.slice(1)}` : line.field;
}

/** "420 left out: the word is only in an address.", or null when nobody was left out. */
export function customerSearchLeftOutText(leftOut: CustomerDataCounts["left_out"]): string | null {
  if (!leftOut?.total) return null;
  const where: Record<string, string> = {
    place: "in an address or place", product: "about a product", event: "in an event or call", source: "in how they came", remark: "in a remark", name: "in a name", occupation: "in an occupation", other: "in another field",
  };
  const total = leftOut.total.toLocaleString("en-IN");
  const only = Object.entries(leftOut.only).filter(([, count]) => (count ?? 0) > 0).sort((a, b) => (b[1] ?? 0) - (a[1] ?? 0));
  if (only.length === 1 && only[0]![1] === leftOut.total) return `${total} left out: the word is only ${where[only[0]![0]] ?? where.other}.`;
  const parts = only.slice(0, 3).map(([key, count]) => `${(count ?? 0).toLocaleString("en-IN")} only ${where[key] ?? where.other}`);
  return `${total} left out: the word is not in a field for this${parts.length ? ` (${parts.join(", ")})` : ""}.`;
}

/** The domain of a cleaned value, as a short word. */
export function customerSearchDomainLabel(domain: string): string {
  const known: Record<string, string> = { place: "place", occupation: "occupation", acquisition: "source", acquisition_source: "source", store: "store" };
  return known[domain] ?? domain.replace(/_/g, " ");
}

/** True while the search index is being built or refreshed. */
export function customerSearchIndexBuilding(state: CustomerSearchIndexState | null | undefined): boolean {
  return Boolean(state && state.left > 0 && !state.done_at);
}
