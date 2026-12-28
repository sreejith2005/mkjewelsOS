/**
 * "Found in" (migration 0652): every place a "Search all data" search matched, and switching places off. A place is a
 * field in plain words; under it the sheets it came from; under a sheet what is written, when there are few texts.
 * The server applies the switches (customer.search_data_hits); this file only keeps what was chosen, on its own term.
 */
import { customerDataTermLabel, type CustomerDataTerm, type CustomerSearchWhyLine } from "./search";

/** One switched-off place. The label is what the screen called it, so a file or a saved search can name it. */
export type CustomerSearchOff = Readonly<{ place: string; label: string; source?: string; text?: string; written?: string }>;

export type CustomerFoundSource = Readonly<{ source: string; clients: number; only: number; on: boolean }>;
/** `clients`: on screen with a match there (switched off: who has one there). `only`: how many leave when it is switched off. */
export type CustomerFoundLine = Readonly<{ term: number; place: string; label: string; clients: number; only: number; on: boolean; sources: readonly CustomerFoundSource[] | null }>;
export type CustomerFoundPlaces = Readonly<{ total: number; lines: readonly CustomerFoundLine[]; /** The gradual reindex is not done: some sheet rows are not sorted into places. */ sorting?: Readonly<{ left: number; total: number | null }> }>;
export type CustomerFoundText = Readonly<{ text: string; written: string; clients: number }>;
export type CustomerFoundPlace = Readonly<{ term: number; place: string; label: string; source: string | null; examples: readonly CustomerSearchWhyLine[]; texts: readonly CustomerFoundText[] | null }>;

type Terms = readonly CustomerDataTerm[];
type Spot = Readonly<{ place: string; source?: string; text?: string }>;
const same = (off: CustomerSearchOff, spot: Spot) => off.place === spot.place && off.source === spot.source && off.text === spot.text;

/** Whether a place, a sheet of it or a text of that sheet is on, as chosen here (before the server has answered). */
export function customerPlaceOn(term: CustomerDataTerm | undefined, spot: Spot): boolean {
  return !(term?.off ?? []).some((off) => off.place === spot.place && (off.source === undefined || off.source === spot.source) && (off.text === undefined || off.text === spot.text));
}

/** Some of it is off, though not all. */
export function customerPlacePartlyOff(term: CustomerDataTerm | undefined, spot: Readonly<{ place: string; source?: string }>): boolean {
  return customerPlaceOn(term, spot) && (term?.off ?? []).some((off) => off.place === spot.place && (spot.source === undefined ? off.source !== undefined : off.source === spot.source && off.text !== undefined));
}

function withOff(term: CustomerDataTerm, off: readonly CustomerSearchOff[]): CustomerDataTerm {
  const { off: _off, ...rest } = term;
  return off.length ? { ...rest, off } : rest;
}
const replaceTerm = (terms: Terms, at: number, off: readonly CustomerSearchOff[]) => terms.map((term, index) => index === at ? withOff(term, off) : term);

/** Switches one place on or off. Switching it on also takes back what was off inside it. */
export function withCustomerPlace(terms: Terms, line: Pick<CustomerFoundLine, "term" | "place" | "label">, on: boolean): CustomerDataTerm[] {
  const rest = (terms[line.term]?.off ?? []).filter((off) => off.place !== line.place);
  return replaceTerm(terms, line.term, on ? rest : [...rest, { place: line.place, label: line.label }]);
}

/** Switches one sheet of a place. When the whole place was off, its other sheets stay off. */
export function withCustomerPlaceSource(terms: Terms, line: Pick<CustomerFoundLine, "term" | "place" | "label" | "sources">, source: string, on: boolean): CustomerDataTerm[] {
  const now = terms[line.term]?.off ?? [];
  const elsewhere = now.filter((off) => off.place !== line.place);
  const whole = now.some((off) => same(off, { place: line.place }));
  const here = whole ? (line.sources ?? []).map((item): CustomerSearchOff => ({ place: line.place, label: line.label, source: item.source })) : now.filter((off) => off.place === line.place);
  const others = here.filter((off) => off.source !== source);
  return replaceTerm(terms, line.term, [...elsewhere, ...others, ...(on ? [] : [{ place: line.place, label: line.label, source }])]);
}

/** Switches one written text of a sheet. When the sheet was off, its other texts stay off. */
export function withCustomerPlaceText(terms: Terms, line: Pick<CustomerFoundLine, "term" | "place" | "label" | "sources">, source: string, texts: readonly CustomerFoundText[], text: string, on: boolean): CustomerDataTerm[] {
  const entry = (item: CustomerFoundText): CustomerSearchOff => ({ place: line.place, label: line.label, source, text: item.text, written: item.written });
  const off = !customerPlaceOn(terms[line.term], { place: line.place, source });
  const open = off ? withCustomerPlaceSource(terms, line, source, true) : [...terms];
  const now = open[line.term]?.off ?? [];
  const kept = now.filter((item) => !(item.place === line.place && item.source === source));
  const here = off ? texts.map(entry) : now.filter((item) => item.place === line.place && item.source === source);
  const next = [...here.filter((item) => item.text !== text), ...(on ? [] : texts.filter((item) => item.text === text).map(entry))];
  // Every text off is the sheet off, which is what the person means.
  return replaceTerm(open, line.term, [...kept, ...(next.length && next.length >= texts.length ? [{ place: line.place, label: line.label, source }] : next)]);
}

/** Everything on, or everything the panel lists off. */
export function withAllCustomerPlaces(terms: Terms, lines: readonly CustomerFoundLine[], on: boolean): CustomerDataTerm[] {
  return terms.map((term, index) => withOff(term, on ? [] : lines.filter((line) => line.term === index).map((line) => ({ place: line.place, label: line.label }))));
}

/** "Only this": everything else the panel lists is off. */
export function withOnlyCustomerPlace(terms: Terms, lines: readonly CustomerFoundLine[], line: CustomerFoundLine, source?: string): CustomerDataTerm[] {
  const rest = withAllCustomerPlaces(terms, lines.filter((item) => item !== line), false);
  if (source === undefined) return rest;
  const others = (line.sources ?? []).filter((item) => item.source !== source).map((item): CustomerSearchOff => ({ place: line.place, label: line.label, source: item.source }));
  return replaceTerm(rest, line.term, [...(rest[line.term]?.off ?? []), ...others]);
}

/** One switched-off place in words: "Email", "Email (Runo calling)", "Remark (Runo calling: "not now")". */
export function customerSearchOffText(off: CustomerSearchOff): string {
  if (!off.source) return off.label;
  return `${off.label} (${off.source}${off.text ? `: "${off.written ?? off.text}"` : ""})`;
}

export function customerSearchOffCount(terms: Terms | undefined): number {
  return (terms ?? []).reduce((total, term) => total + (term.off?.length ?? 0), 0);
}

/** What was off, for a file's "About this export"; null when nothing was. */
export function customerSearchOffSummary(terms: Terms | undefined): string | null {
  const parts = (terms ?? []).filter((term) => term.off?.length).map((term) => {
    const names = term.off!.map(customerSearchOffText).join(", ");
    return (terms?.length ?? 0) > 1 ? `${customerDataTermLabel(term)}: ${names}` : names;
  });
  return parts.length ? parts.join("; ") : null;
}
