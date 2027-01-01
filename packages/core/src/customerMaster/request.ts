/**
 * A stored list request (an export, a saved search) back into the list's own filters. The opposite of
 * customerListFilterPayload: what cannot be read is left out, and the caller is told so.
 */
import { CUSTOMER_DATA_PROBLEMS, CUSTOMER_SORT_LABELS, EMPTY_CUSTOMER_LIST_FILTERS, type CustomerContactWindow, type CustomerDataProblem, type CustomerListFilters, type CustomerListSort, type CustomerRequestValue } from "./list";
import { CUSTOMER_SEARCH_MATCHES, CUSTOMER_SEARCH_SCOPES, CUSTOMER_SEARCH_STRENGTHS, CUSTOMER_SEARCH_TOPICS, type CustomerDataTerm } from "./search";
import type { CustomerSearchOff } from "./searchPlaces";
import { customerCodeFallbackLabel, type CustomerFilterCondition, type CustomerFilterGroup, type CustomerFilterOperator } from "./table";
import { CUSTOMER_VERIFICATION_FILTER_LABELS, type CustomerVerificationFilter } from "./verification";

type Json = Readonly<Record<string, unknown>>;
const isObject = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown) => typeof value === "string" ? value : "";
const texts = (value: unknown) => Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
const oneOf = <T extends string>(all: readonly T[], value: unknown): T | undefined => all.find((item) => item === value);

function readOff(value: unknown): CustomerSearchOff[] {
  return (Array.isArray(value) ? value : []).filter(isObject).filter((item) => text(item.place)).map((item) => ({
    place: text(item.place), label: text(item.label) || text(item.place).replace(/_/g, " "),
    ...(text(item.source) ? { source: text(item.source) } : {}), ...(text(item.text) ? { text: text(item.text) } : {}), ...(text(item.written) ? { written: text(item.written) } : {}),
  }));
}

function readTerm(value: Json): CustomerDataTerm | null {
  const mode = value.mode === "value" ? "value" : value.mode === "word" ? "word" : "like";
  const label = text(value.label) || (mode === "value" ? customerCodeFallbackLabel(text(value.value)) : "");
  const q = text(value.q) || label;
  if (!q) return null;
  const topic = oneOf(CUSTOMER_SEARCH_TOPICS, value.topic); const match = oneOf(CUSTOMER_SEARCH_MATCHES, value.match);
  const exclude = texts(value.exclude); const include = texts(value.include); const off = readOff(value.off);
  return {
    mode, q, ...(mode === "value" ? { value: text(value.value), label } : {}), ...(exclude.length ? { exclude } : {}), ...(include.length ? { include } : {}),
    ...(value.similar === false ? { similar: false } : {}), ...(topic ? { topic } : {}), ...(match ? { match } : {}), ...(value.left_out === true ? { leftOut: true } : {}), ...(off.length ? { off } : {}),
  };
}

function readFilter(value: unknown, id: string): CustomerFilterGroup | null {
  if (!isObject(value) || !Array.isArray(value.items)) return null;
  const items = value.items.filter(isObject).flatMap((item, index): (CustomerFilterCondition | CustomerFilterGroup)[] => {
    const inner = `${id}-${index}`;
    if ("items" in item) { const group = readFilter(item, inner); return group ? [group] : []; }
    if (!text(item.field) || !text(item.op)) return [];
    // The server checked the operator when it was saved, and checks it again.
    return [{ id: inner, field: text(item.field), op: text(item.op) as CustomerFilterOperator, value: Array.isArray(item.value) ? texts(item.value) : typeof item.value === "string" ? item.value : null }];
  });
  return { id, match: value.match === "any" ? "any" : "all", items };
}

export function customerListFiltersFromRequest(request: Json): CustomerListFilters {
  const terms = (Array.isArray(request.data) ? request.data : []).filter(isObject).map(readTerm).filter((term): term is CustomerDataTerm => term !== null);
  const contact: CustomerContactWindow = request.contacted_within_days ? "within_30" : ({ "30": "not_30", "90": "not_90", "180": "not_180" } as const)[String(request.not_contacted_days)] ?? "any";
  const sorts = Array.isArray(request.sort) ? request.sort.filter(isObject).filter((item) => text(item.field)).map((item) => ({ field: text(item.field), dir: item.dir === "desc" ? "desc" as const : "asc" as const })) : [];
  const filter = readFilter(request.filter, "root");
  const problem = texts(request.data_problems)[0];
  // The request was read from JSON, so what it holds is JSON.
  const inside = (["all", "any", "none"] as const).flatMap((key) => { const list = request[key]; return Array.isArray(list) && list.length ? [[key, list.filter(isObject) as unknown as CustomerRequestValue[]] as const] : []; });
  return {
    ...EMPTY_CUSTOMER_LIST_FILTERS,
    query: text(request.q),
    segment: oneOf(["buyer", "non-buyer", "lead"] as const, request.segment) ?? "",
    ...(request.clients_only === true ? { clientsOnly: true } : {}),
    lifecycleStage: oneOf(["lead", "engaged", "visited"] as const, request.lifecycle_stage) ?? "",
    city: texts(request.cities)[0] ?? "", community: texts(request.communities)[0] ?? "", firstSource: texts(request.first_sources)[0] ?? "",
    ...(texts(request.sources).length ? { sources: texts(request.sources) } : {}), ...(texts(request.any_sources).length ? { anySources: texts(request.any_sources) } : {}),
    ...(texts(request.sheets).length ? { sheets: texts(request.sheets) } : {}),
    contact, followUpDue: request.follow_up_due === true,
    sort: oneOf(Object.keys(CUSTOMER_SORT_LABELS) as CustomerListSort[], request.sort) ?? "recent",
    ...(sorts.length ? { columnSort: sorts } : {}),
    franchise: text(request.franchise) || "all",
    dataProblem: problem === "any" ? "any" : oneOf<CustomerDataProblem>(CUSTOMER_DATA_PROBLEMS, problem) ?? "",
    verification: request.verification && text(request.verification) in CUSTOMER_VERIFICATION_FILTER_LABELS ? text(request.verification) as CustomerVerificationFilter : "",
    ...(request.include_data_problems === true ? { includeDataProblems: true } : {}),
    ...(terms.length ? {
      dataTerms: terms, searchScope: oneOf(CUSTOMER_SEARCH_SCOPES, texts(request.search_scopes)[0]) ?? "", searchStrength: oneOf(CUSTOMER_SEARCH_STRENGTHS, texts(request.search_strengths)[0]) ?? "",
    } : {}),
    ...(filter?.items.length ? { filter } : {}),
    ...(texts(request.saved).length ? { saved: texts(request.saved) } : {}), ...(texts(request.saved_not).length ? { savedNot: texts(request.saved_not) } : {}),
    ...(request.show_kept_out === true ? { showKeptOut: true } : {}), ...(inside.length ? { inside: Object.fromEntries(inside) } : {}),
  };
}
