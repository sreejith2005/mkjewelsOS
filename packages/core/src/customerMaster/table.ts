/**
 * The customer table (migration 0454): every field as a column, a filter tree
 * of groups and conditions, and a sort. The field catalogue lives in the
 * database (customer.field_catalog); this is the shared model the clients use
 * to build a request public.customer_table checks again.
 */
import { customerDataTermPayload, type CustomerDataTerm, type CustomerSearchScope, type CustomerSearchStrength } from "./search";

export type CustomerFieldType = "text" | "number" | "date" | "datetime" | "boolean" | "list";

export type CustomerTableField = Readonly<{
  key: string; label: string; card: string; type: CustomerFieldType; filterable: boolean; sortable: boolean;
  /** Migration 0455: values are reference values with stable codes ("place:mumbai"). */
  standardized?: boolean; meaning?: string | null;
}>;

export type CustomerFilterOperator =
  | "is_any_of" | "is_none_of" | "contains" | "not_contains" | "is_empty" | "is_not_empty"
  | "eq" | "gt" | "gte" | "lt" | "lte" | "between"
  | "on" | "before" | "after" | "in_last_days" | "more_than_days_ago" | "in_next_days"
  /** The day and month, whatever the year (migration 0653). */
  | "in_this_month" | "in_next_month" | "comes_in_days"
  | "is_true" | "is_false" | "has_any_of" | "has_none_of";

export type CustomerTableFilterValue = string | number | readonly string[] | null;
export type CustomerFilterCondition = Readonly<{ id: string; field: string; op: CustomerFilterOperator; value: CustomerTableFilterValue }>;
export type CustomerFilterGroup = Readonly<{ id: string; match: "all" | "any"; items: readonly (CustomerFilterCondition | CustomerFilterGroup)[] }>;
export type CustomerTableSort = Readonly<{ field: string; dir: "asc" | "desc" }>;

export type CustomerTableState = Readonly<{
  columns: readonly string[];
  filter: CustomerFilterGroup;
  sort: readonly CustomerTableSort[];
  query: string;
  includeDataProblems: boolean;
  franchise: string;
  /** Migration 0543: "Search all data" terms (any of them) and where they may appear ("" = anywhere). */
  dataTerms?: readonly CustomerDataTerm[];
  searchScope?: CustomerSearchScope | "";
  /** Migration 0638: only customers whose best match is this strong ("" = every strength). */
  searchStrength?: CustomerSearchStrength | "";
}>;

export const CUSTOMER_TABLE_PAGE_SIZE = 50;
/** The most columns on screen or in a file: customer.max_columns() on the server (migration 0640). */
export const CUSTOMER_MAX_COLUMNS = 250;

export const DEFAULT_CUSTOMER_TABLE_COLUMNS: readonly string[] = ["name", "phone", "segment", "city", "client_category", "store", "last_attempt_at", "last_purchase_at"];
export const EMPTY_CUSTOMER_TABLE_STATE: CustomerTableState = {
  columns: DEFAULT_CUSTOMER_TABLE_COLUMNS,
  filter: { id: "root", match: "all", items: [] },
  sort: [{ field: "last_attempt_at", dir: "desc" }],
  query: "",
  includeDataProblems: false,
  franchise: "all",
};

export const CUSTOMER_FILTER_OPERATOR_LABELS: Record<CustomerFilterOperator, string> = {
  is_any_of: "is any of", is_none_of: "is none of", contains: "contains", not_contains: "does not contain",
  is_empty: "is empty", is_not_empty: "is not empty",
  eq: "equals", gt: "more than", gte: "at least", lt: "less than", lte: "at most", between: "between",
  on: "on", before: "before", after: "after", in_last_days: "in the last … days", more_than_days_ago: "more than … days ago",
  in_next_days: "in the next … days", in_this_month: "this month, any year", in_next_month: "next month, any year", comes_in_days: "comes in the next … days, any year", is_true: "yes", is_false: "no", has_any_of: "has any of", has_none_of: "has none of",
};

const OPERATORS: Record<CustomerFieldType, readonly CustomerFilterOperator[]> = {
  text: ["is_any_of", "is_none_of", "contains", "not_contains", "is_empty", "is_not_empty"],
  list: ["has_any_of", "has_none_of", "contains", "is_empty", "is_not_empty"],
  number: ["eq", "gt", "gte", "lt", "lte", "between", "is_empty", "is_not_empty"],
  date: ["in_last_days", "more_than_days_ago", "in_next_days", "in_this_month", "in_next_month", "comes_in_days", "on", "before", "after", "between", "is_empty", "is_not_empty"],
  datetime: ["in_last_days", "more_than_days_ago", "in_next_days", "on", "before", "after", "between", "is_empty", "is_not_empty"],
  boolean: ["is_true", "is_false"],
};

/** The operators that fit a field type, the first being the default. */
export function customerFilterOperators(type: CustomerFieldType): readonly CustomerFilterOperator[] {
  return OPERATORS[type];
}

/** What kind of value an operator takes. */
export function customerFilterValueKind(op: CustomerFilterOperator): "none" | "values" | "text" | "number" | "range" | "days" | "date" {
  if (op === "is_empty" || op === "is_not_empty" || op === "is_true" || op === "is_false" || op === "in_this_month" || op === "in_next_month") return "none";
  if (op === "is_any_of" || op === "is_none_of" || op === "has_any_of" || op === "has_none_of") return "values";
  if (op === "contains" || op === "not_contains") return "text";
  if (op === "in_last_days" || op === "more_than_days_ago" || op === "in_next_days" || op === "comes_in_days") return "days";
  if (op === "between") return "range";
  if (op === "on" || op === "before" || op === "after") return "date";
  return "number";
}

function isGroup(item: CustomerFilterCondition | CustomerFilterGroup): item is CustomerFilterGroup {
  return "items" in item;
}

/** Whether a condition has what its operator needs; incomplete ones are not sent. */
export function customerConditionComplete(condition: CustomerFilterCondition): boolean {
  const kind = customerFilterValueKind(condition.op);
  const value = condition.value;
  if (kind === "none") return true;
  if (kind === "values") return Array.isArray(value) && value.length > 0;
  if (kind === "range") return Array.isArray(value) && value.length === 2 && value.every((part) => String(part).trim() !== "");
  if (kind === "days") return /^\d{1,5}$/.test(String(value ?? "").trim());
  if (kind === "date") return /^\d{4}-\d{2}-\d{2}$/.test(String(value ?? ""));
  if (kind === "number") return String(value ?? "").trim() !== "" && Number.isFinite(Number(value));
  return String(value ?? "").trim() !== "";
}

export type CustomerFilterWire = { match: "all" | "any"; items: CustomerFilterWire[] } | { field: string; op: CustomerFilterOperator; value?: string | string[] | null };

/** The filter as the server reads it; conditions still missing a value are left out. */
export function customerFilterWire(group: CustomerFilterGroup): { match: "all" | "any"; items: CustomerFilterWire[] } {
  const items: CustomerFilterWire[] = [];
  for (const item of group.items) {
    if (isGroup(item)) {
      const inner = customerFilterWire(item);
      if (inner.items.length) items.push(inner);
    } else if (customerConditionComplete(item)) {
      const kind = customerFilterValueKind(item.op);
      const raw = item.value;
      const value = Array.isArray(raw) ? raw.map((part) => String(part)) : kind === "days" || kind === "number" ? String(raw).trim() : raw === null ? null : String(raw);
      items.push(kind === "none" ? { field: item.field, op: item.op } : { field: item.field, op: item.op, value });
    }
  }
  return { match: group.match, items };
}

/** Complete conditions anywhere in the tree. */
export function customerFilterCount(group: CustomerFilterGroup): number {
  return group.items.reduce((total, item) => total + (isGroup(item) ? customerFilterCount(item) : customerConditionComplete(item) ? 1 : 0), 0);
}

/** The p_request for public.customer_table. */
export function customerTableRequest(state: CustomerTableState, page: number, pageSize: number = CUSTOMER_TABLE_PAGE_SIZE) {
  const filter = customerFilterWire(state.filter);
  return {
    columns: state.columns.slice(0, CUSTOMER_MAX_COLUMNS),
    ...(filter.items.length ? { filter } : {}),
    sort: state.sort.map((item) => ({ field: item.field, dir: item.dir })),
    ...(state.query.trim() ? { q: state.query.trim() } : {}),
    ...(state.dataTerms?.length ? { data: state.dataTerms.map(customerDataTermPayload) } : {}),
    ...(state.dataTerms?.length && state.searchScope ? { search_scopes: [state.searchScope] } : {}),
    ...(state.dataTerms?.length && state.searchStrength ? { search_strengths: [state.searchStrength] } : {}),
    ...(state.includeDataProblems ? { include_data_problems: true } : {}),
    ...(state.franchise ? { franchise: state.franchise } : {}),
    limit: pageSize,
    offset: Math.max(0, page) * pageSize,
  };
}

/** A reference code's readable tail, for a selection whose label is not loaded ("place:navi-mumbai" -> "navi mumbai"). */
export function customerCodeFallbackLabel(code: string): string {
  // "@<spelling>": an answer as written (migration 0466).
  if (code.startsWith("@")) return `${code.slice(1)} (as written)`;
  const tail = code.includes(":") ? code.slice(code.indexOf(":") + 1) : code;
  return tail.replace(/-/g, " ");
}

/** A table cell as text: lists joined, dates in Indian format, yes/no. */
export function customerCellText(type: CustomerFieldType | undefined, value: unknown): string {
  if (value === null || value === undefined || value === "") return "";
  if (Array.isArray(value)) return value.map((part) => String(part)).join(", ");
  if (type === "boolean") return value === true ? "Yes" : value === false ? "No" : String(value);
  if ((type === "date" || type === "datetime") && typeof value === "string") {
    const date = new Date(type === "date" && /^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00` : value);
    if (Number.isNaN(date.getTime())) return value;
    return date.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
  }
  return String(value);
}

export const EMPTY_CUSTOMER_FILTER: CustomerFilterGroup = { id: "root", match: "all", items: [] };

/** Takes one condition or group out of the tree. */
export function withoutCustomerFilterItem(group: CustomerFilterGroup, id: string): CustomerFilterGroup {
  return { ...group, items: group.items.filter((item) => item.id !== id).map((item) => isGroup(item) ? withoutCustomerFilterItem(item, id) : item) };
}

/** A condition in words, for its chip: "City is any of Mumbai, Pune", "Any of: … or …". */
export function customerFilterText(item: CustomerFilterCondition | CustomerFilterGroup, fieldLabel: (key: string) => string, valueLabel: (code: string) => string = customerCodeFallbackLabel): string {
  if (isGroup(item)) {
    const parts = item.items.filter((inner) => isGroup(inner) ? customerFilterCount(inner) > 0 : customerConditionComplete(inner)).map((inner) => customerFilterText(inner, fieldLabel, valueLabel));
    return parts.join(item.match === "any" ? " or " : " and ");
  }
  const label = CUSTOMER_FILTER_OPERATOR_LABELS[item.op];
  const kind = customerFilterValueKind(item.op);
  const name = fieldLabel(item.field);
  if (kind === "none") return `${name}: ${label}`;
  if (kind === "days") return `${name} ${label.replace("…", String(item.value))}`;
  if (Array.isArray(item.value)) {
    if (kind === "range") return `${name} ${label} ${item.value.join(" and ")}`;
    const shown = item.value.slice(0, 2).map((code) => code.includes(":") || code.startsWith("@") ? valueLabel(code) : code).join(", ");
    return `${name} ${label} ${shown}${item.value.length > 2 ? ` +${item.value.length - 2}` : ""}`;
  }
  return `${name} ${label} ${String(item.value)}`;
}
