import { CUSTOMER_PLACE_FIELDS, type CustomerEditChange, type CustomerEditField } from "@jewelos/core";
import type { CustomerClientPage } from "@/features/customers/api";
import { formatDate } from "@/features/customers/format";
import { answerValue } from "@/features/customers/profileModel";

/** What a press on the page opens. */
export type EditTarget = Readonly<{ kind: "field"; key: string } | { kind: "name" | "phones" | "segment" | "status" | "stage" } | { kind: "why"; text: string }>;

/** One value a client has for a field, however many sources wrote it and in how many ways. */
export type ValueLine = Readonly<{ id: string; label: string; send: string; raws: readonly string[]; notes: readonly string[]; current: boolean; code?: string | null }>;

const same = (value: string) => value.trim().replace(/\s+/g, " ").toLowerCase();
const parts = (field: Pick<CustomerEditField, "multi">, value: string) => field.multi ? value.split(",").map((part) => part.trim()).filter(Boolean) : [value];

/** Every stored value of a field, the ones shown now first. "CA" and "Chartered Accountant" are one line when the list says so. */
export function valueLines(record: CustomerClientPage, field: CustomerEditField): ValueLine[] {
  type Draft = { label: string; send: string; raws: string[]; notes: string[] };
  const lines = new Map<string, Draft>();
  const current = new Set(field.value ? parts(field, field.value).map(same) : []);
  for (const answer of record.answers) {
    if (answer.field_key !== field.key || !answer.value.trim()) continue;
    for (const part of parts(field, answer.value)) {
      const read = Object.values(record.standards ?? {}).flatMap((standard) => standard.readings).find((reading) => reading.raw === part && reading.value && reading.status === "standardized");
      const send = read?.value ?? part;
      const line = lines.get(same(send)) ?? { label: field.type === "date" ? answerValue({ ...answer, value: part }) : send, send, raws: [], notes: [] };
      if (!line.raws.includes(part)) line.raws.push(part);
      const note = `${answer.source_label}, ${formatDate(answer.observed_at)}${same(part) !== same(send) ? ` (“${part}”)` : ""}`;
      if (!line.notes.includes(note)) line.notes.push(note);
      lines.set(same(send), line);
    }
  }
  if (field.value) for (const part of parts(field, field.value)) if (!lines.has(same(part))) lines.set(same(part), { label: part, send: part, raws: [], notes: ["Worked out from another field"] });
  return [...lines.entries()].map(([id, line]) => ({ ...line, id, current: current.has(id) })).sort((a, b) => Number(b.current) - Number(a.current));
}

export function nameLines(record: CustomerClientPage): ValueLine[] {
  const main = typeof record.client.primary_name === "string" ? record.client.primary_name : null;
  const lines = record.names.map((item) => ({ id: same(item.name), label: item.name, send: item.name, raws: [item.name], current: main !== null && same(item.name) === same(main),
    notes: [[record.answers.find((answer) => answer.source === item.source)?.source_label ?? record.sheet_rows.find((row) => row.source === item.source)?.label ?? null, formatDate(item.last_seen_at)].filter(Boolean).join(", ")] }));
  if (main && !lines.some((line) => line.current)) lines.unshift({ id: same(main), label: main, send: main, raws: [main], current: true, notes: [] });
  return lines.sort((a, b) => Number(b.current) - Number(a.current));
}

/** What the person chose in a panel: a stored value, or one they typed. */
export type Choice = Readonly<{ id: string | null; typed: Readonly<{ value: string; code: string | null }> | null; removed: ReadonlySet<string> }>;

/**
 * The changes one press of Save, or of "Confirm as final", sends. Saving keeps every value that was not removed;
 * confirming keeps the chosen one and hides the rest.
 */
export function fieldChanges(field: Pick<CustomerEditField, "key" | "multi" | "choose" | "type">, lines: readonly ValueLine[], choice: Choice, final: boolean): CustomerEditChange[] {
  const kept = lines.filter((line) => !choice.removed.has(line.id));
  const line = kept.find((item) => item.id === choice.id) ?? null;
  const main = choice.typed ? { ...choice.typed, isNew: true } : line ? { value: line.send, code: line.code ?? null, isNew: !line.current } : null;
  const out: CustomerEditChange[] = lines.filter((item) => choice.removed.has(item.id))
    .map((item) => ({ type: "remove_value", key: field.key, values: [...new Set([item.send, ...item.raws])] }));
  const one = (value: { value: string; code: string | null }) => ({ value: value.value, ...(value.code ? { code: value.code } : {}) });
  if (field.multi) {
    const others = final ? [] : kept.filter((item) => item !== line || choice.typed);
    const values = [...(main ? [one(main)] : []), ...others.map((item) => one({ value: item.send, code: item.code ?? null }))];
    if (values.length && (out.length || final || choice.typed)) out.push({ type: "field", key: field.key, values });
  } else if (main && (main.isNew || (out.length > 0 && field.choose))) {
    if (main.code && CUSTOMER_PLACE_FIELDS.includes(field.key)) out.push({ type: "place", code: main.code });
    else out.push({ type: "field", key: field.key, value: main.value, ...(field.choose ? main.code ? { code: main.code } : { written: true } : {}) });
  }
  if (final) {
    if (!main) out.push({ type: "field", key: field.key, value: null });
    out.push({ type: "final", key: field.key });
  }
  return out;
}

export function nameChanges(lines: readonly ValueLine[], choice: Choice, family: ReadonlySet<string>, final: boolean): CustomerEditChange[] {
  const main = choice.typed?.value ?? lines.find((line) => line.id === choice.id && !line.current)?.send ?? null;
  return [
    ...(main ? [{ type: "name" as const, value: main }] : []),
    ...lines.filter((line) => family.has(line.id)).map((line) => ({ type: "name_family" as const, value: line.send })),
    ...lines.filter((line) => choice.removed.has(line.id) && !family.has(line.id)).map((line) => ({ type: "remove_name" as const, value: line.send })),
    ...(final ? [{ type: "final_name" as const }] : []),
  ];
}

/** "Keeps Chartered Accountant. Removes CFA and B.Com pass." */
export function finalText(keeps: string | null, removes: readonly string[]): string {
  const list = removes.length > 1 ? `${removes.slice(0, -1).join(", ")} and ${removes.at(-1)}` : removes[0];
  return `${keeps ? `Keeps ${keeps}.` : "Keeps this empty."}${list ? ` Removes ${list}.` : ""}`;
}

/** Why a value on the page is not edited: where it comes from. */
const WHY: Readonly<Record<string, string>> = {
  first_purchase_at: "From the billing data: the first sale to this client.", last_purchase_at: "From the billing data: the latest sale to this client.",
  buyer_marks: "The lists that mark this client as a buyer. Correct “Client or lead” under Customer type.", last_contacted_at: "Counted from the calls, visits and messages in the Timeline.",
  last_attempt_at: "Counted from the calls, visits and messages in the Timeline.", interaction_count: "Counted from the calls, visits and messages in the Timeline.",
  needs_review_count: "Counted by the clean-up: values that still need a check.", acquisition_source: "Worked out from “How they came” and “First contact through”. Correct those.",
  first_source: "Worked out from the client's records. Correct “How they came” and it follows.", first_seen: "The day the first source has for this client.", identifier: "Given by the system it comes from, so records stay linked.",
  dob_status: "Set while reading the dates in the sheets.", std_details: "Kept by the clean-up from what the sheets wrote.",
};
export const whyText = (key: string): string => WHY[key] ?? "Worked out by JewelOS from other records, so it is not typed here.";
