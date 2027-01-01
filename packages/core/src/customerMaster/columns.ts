/**
 * Choosing client columns, on screen and in a file (migration 0645). Name and phone are always shown and always first,
 * so a choice holds only the other columns, in order.
 */
import { formatPhone } from "../phone";
import { CUSTOMER_DATA_PROBLEM_LABELS, type CustomerDataProblem } from "./list";
import { CUSTOMER_MAX_COLUMNS, customerCellText, type CustomerTableField } from "./table";

export const CUSTOMER_FIXED_COLUMNS = ["name", "phone"] as const;
/** What the Clients list shows until a person chooses otherwise. */
export const DEFAULT_CLIENT_COLUMNS: readonly string[] = ["segment", "lifecycle_stage", "city", "source", "last_contacted_at", "next_follow_up_at", "interaction_count"];
/** The columns a person can choose besides name and phone. */
export const CUSTOMER_MAX_CHOSEN_COLUMNS = CUSTOMER_MAX_COLUMNS - CUSTOMER_FIXED_COLUMNS.length;

/** "My sets" (at most 30), kept with the person's CRM preferences. */
export type CustomerColumnSet = Readonly<{ name: string; columns: readonly string[] }>;
/** Clients of the current result with something in each field; a field nobody has is left out. */
export type CustomerFieldCounts = Readonly<{ total: number; counts: Readonly<Record<string, number>> }>;

const isFixed = (key: string) => (CUSTOMER_FIXED_COLUMNS as readonly string[]).includes(key);

/** A tidy choice: no name or phone, nothing twice, nothing unknown, within the limit. */
export function customerColumns(keys: readonly string[], known?: ReadonlySet<string>): string[] {
  return [...new Set(keys)].filter((key) => !isFixed(key) && (!known || known.has(key))).slice(0, CUSTOMER_MAX_CHOSEN_COLUMNS);
}

/** The columns of a request or a file: name and phone, then the choice. */
export function withFixedCustomerColumns(keys: readonly string[]): string[] {
  return [...CUSTOMER_FIXED_COLUMNS, ...customerColumns(keys)];
}

export function sameCustomerColumns(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((key, index) => key === b[index]);
}

type SetRule = Readonly<{ id: string; label: string; cards?: readonly string[]; keys?: readonly string[] }>;
const SETS: readonly SetRule[] = [
  { id: "basic", label: "Basic", keys: ["segment", "city"] },
  { id: "contact", label: "Contact and calling", keys: ["other_phones", "do_not_call"], cards: ["Contact", "Calling"] },
  { id: "address", label: "Full address", keys: ["flat", "wing", "building", "area", "location"], cards: ["Address"] },
  { id: "personal", label: "Personal and occupation", cards: ["Personal"], keys: ["spouse_name", "religion"] },
  { id: "visits", label: "Visits and purchases", cards: ["Visits and purchases", "Store and sales"] },
  { id: "marketing", label: "Marketing", cards: ["Product interests"], keys: ["segment", "source", "all_sources", "source_sheets", "acquisition_source", "lead_source", "marketing_message", "communication_preference", "do_not_call", "instagram_follow", "exhibitions_attended", "google_review"] },
];

export type CustomerColumnChoice = Readonly<{ id: string; label: string; columns: readonly string[] | null }>;

/** The ready sets for the fields a person may see. "All with data" has no columns until the counts are there. */
export function customerColumnChoices(fields: readonly CustomerTableField[], counts: CustomerFieldCounts | null): CustomerColumnChoice[] {
  const all = customerColumns(fields.map((field) => field.key));
  return [
    ...SETS.map((set) => ({
      id: set.id, label: set.label,
      columns: customerColumns(fields.filter((field) => set.cards?.includes(field.card) || set.keys?.includes(field.key)).map((field) => field.key)),
    })),
    { id: "data", label: "All with data", columns: counts ? all.filter((key) => (counts.counts[key] ?? 0) > 0) : null },
    { id: "all", label: "All fields", columns: all },
  ];
}

export function customerGroupTick(chosen: readonly string[], keys: readonly string[]): "all" | "some" | "none" {
  const on = keys.filter((key) => chosen.includes(key)).length;
  return on === 0 ? "none" : on === keys.length ? "all" : "some";
}

/** Ticks or unticks several columns at once; new ones go to the end, the order of the others is kept. */
export function setCustomerColumns(chosen: readonly string[], keys: readonly string[], on: boolean): string[] {
  return on ? customerColumns([...chosen, ...keys]) : chosen.filter((key) => !keys.includes(key));
}

/** The keys from one to another as they are listed, for Shift-click. */
export function customerColumnRange(listed: readonly string[], from: string, to: string): string[] {
  const a = listed.indexOf(from); const b = listed.indexOf(to);
  return a < 0 || b < 0 ? [to] : listed.slice(Math.min(a, b), Math.max(a, b) + 1);
}

/** Moves a column to a place in the choice (0 is right after the phone). */
export function moveCustomerColumn(chosen: readonly string[], key: string, to: number): string[] {
  if (!chosen.includes(key)) return [...chosen];
  const next = chosen.filter((item) => item !== key);
  next.splice(Math.max(0, Math.min(next.length, to)), 0, key);
  return next;
}

/** Saves, renames or removes one of "My sets"; the name is trimmed and an existing name is replaced. */
export function saveCustomerColumnSet(sets: readonly CustomerColumnSet[], set: CustomerColumnSet): CustomerColumnSet[] {
  const name = set.name.trim();
  const at = sets.findIndex((item) => item.name.toLowerCase() === name.toLowerCase());
  const next = { name, columns: customerColumns(set.columns) };
  return at < 0 ? [...sets, next] : sets.map((item, index) => index === at ? next : item);
}

/** A chosen column as text on screen. */
export function customerColumnText(field: Pick<CustomerTableField, "key" | "type"> | undefined, key: string, value: unknown): string {
  if (key === "data_problems" && Array.isArray(value)) return value.map((item) => CUSTOMER_DATA_PROBLEM_LABELS[String(item) as CustomerDataProblem] ?? String(item)).join(", ");
  if (/(^|_)phones?$/.test(key)) return (Array.isArray(value) ? value : [value]).filter((item) => item !== null && item !== undefined && item !== "").map((item) => formatPhone(String(item))).join(", ");
  return customerCellText(field?.type, value);
}
