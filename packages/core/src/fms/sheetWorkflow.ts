import type { FormFieldDefinition, FormFieldType, FormTemplateDefinition } from "../forms/types.ts";
import { FORM_LIBRARY_ROLES } from "../forms/types.ts";
import type { FmsStatusMove, FmsUploadField, FmsUploadFieldType, FmsUploadSchema } from "./dataUpload.ts";
import { normalizeFmsStatus } from "./dataUpload.ts";
import { fmsStageTemplate } from "./stageTemplate.ts";
import type { FmsStageDefinition } from "./types.ts";

/**
 * Reads an FMS kept in a Google Sheet (the What / Who / How / When layout with PLANNED, ACTUAL, DOER and TAT
 * columns per step) and rebuilds it as a workflow draft. The steps, people, TATs, questions and routes come from the
 * layout and from how past rows actually moved. No row becomes a record and nothing leaves the browser: the plan
 * holds only headings, answer choices, step names and the names in the DOER columns.
 */
export type SheetPerson = Readonly<{ kind: "name"; name: string } | { kind: "upload"; fieldId: string } | { kind: "previous" }>;
export type SheetRoute = Readonly<{
  to: string;
  /** Where the deciding answer is: a question of this step's form, or a column of the uploaded file. */
  source: "question" | "upload"; field: string; operator: "in" | "contains"; values: readonly string[]; label: string;
}>;
export type SheetStep = Readonly<{
  key: string; number: string; name: string; who: string; tatDays: number | null; person: SheetPerson;
  opened: number; done: number; requiresUpload: boolean; questions: readonly FormFieldDefinition[];
  /** Checked in order; `next` is taken when none matches. */
  routes: readonly SheetRoute[]; next: string | null;
  /** Steps that open together with `next` when their route matches. */
  together: readonly string[];
}>;
export type SheetWorkflowPlan = Readonly<{ steps: readonly SheetStep[]; uploadSchema: FmsUploadSchema; rows: number; notes: readonly string[] }>;

export class SheetWorkflowError extends Error { constructor(message: string) { super(message); this.name = "SheetWorkflowError"; } }

export const SHEET_END_KEY = "closed";
const PART = new Set(["combo", "tat", "doer", "planned", "actual", "upload", "remark", "remarks", "work completion form", "status", "delay", "time delay"]);
const ACRONYMS = new Set(["QC", "CAD", "CAM", "HUID", "IGI", "CRM", "FMS", "TAT", "PC", "MK", "SMS", "CZ", "ID"]);
const clean = (value: string | undefined) => (value ?? "").replace(/^\uFEFF/, "").replace(/\s+/g, " ").trim();
const head = (value: string | undefined) => clean(value).toLowerCase();
/** A cell showing a formula's own text (sheets show a switched-off formula this way) holds no value. */
const cellValue = (value: string | undefined) => /^.?=\s*[A-Za-z]/.test(value ?? "") ? "" : (value ?? "").trim();
const plural = (count: number, word: string) => `${count.toLocaleString("en-IN")} ${word}${count === 1 ? "" : "s"}`;

/** "ORDER ISSUE TO KARIGAR" → "Order issue to karigar"; mixed-case text is kept as written. */
export function sheetText(value: string): string {
  const text = clean(value);
  if (text !== text.toUpperCase()) return text;
  const words = text.toLowerCase().replace(/[a-z]+/g, (word) => ACRONYMS.has(word.toUpperCase()) ? word.toUpperCase() : word);
  return words.replace(/\bMK jewels\b/g, "MK Jewels").replace(/^[^a-zA-Z]*[a-z]/, (start) => start.toUpperCase());
}
function slug(value: string, used: Set<string>, fallback: string): string {
  const base = clean(value).toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^[^a-z]+|_+$/g, "").slice(0, 48).replace(/_+$/, "") || fallback;
  let key = base; for (let suffix = 2; used.has(key); suffix += 1) key = `${base}_${suffix}`;
  used.add(key);
  return key;
}
function tally(values: Iterable<string>): Map<string, number> {
  const counts = new Map<string, number>();
  for (const value of values) if (value) counts.set(value, (counts.get(value) ?? 0) + 1);
  return new Map([...counts].sort((a, b) => b[1] - a[1]));
}
/** Days from a TAT cell. A sheet may format a number as a date: 11/01/1900 is day 12. */
function days(value: string): number | null {
  if (/^\d+(\.\d+)?$/.test(value)) return Number(value);
  const date = /^(\d{1,2})\/(\d{1,2})\/(1899|1900)\b/.exec(value) ?? null;
  if (date) return Math.round((Date.UTC(Number(date[3]), Number(date[2]) - 1, Number(date[1])) - Date.UTC(1899, 11, 30)) / 86_400_000);
  const iso = /^(1899|1900)-(\d{2})-(\d{2})/.exec(value);
  return iso ? Math.round((Date.UTC(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3])) - Date.UTC(1899, 11, 30)) / 86_400_000) : null;
}
const isDate = (value: string) => /^\d{1,2}[/-]\d{1,2}[/-]\d{4}\b/.test(value) || /^\d{4}-\d{2}-\d{2}/.test(value);

type Row = readonly string[];
type Column = Readonly<{ index: number; label: string; filled: number }>;
type Block = { index: number; name: string; number: string; who: string; when: number | null; columns: Partial<Record<string, number>> };
type Answer = { label: string; byRow: Map<Row, string> };

/** The row that names every column: the one with the most PLANNED / ACTUAL headings. */
function headerRow(rows: readonly Row[]): number {
  let best = -1; let most = 0;
  rows.slice(0, 40).forEach((row, index) => {
    const planned = row.filter((cell) => head(cell) === "planned").length;
    if (planned > most && row.some((cell) => head(cell) === "actual")) { most = planned; best = index; }
  });
  return best;
}

function readBlocks(rows: readonly Row[], header: number): { blocks: Block[]; first: number; intake: string } {
  const labels = rows[header]!;
  const above = rows.slice(0, header);
  const titled = (name: string) => above.findIndex((row) => row.slice(0, 3).some((cell) => head(cell) === name));
  const numbered = above.map((row) => row.filter((cell) => /^\d+\s*[.)]/.test(clean(cell))).length);
  const what = titled("what") >= 0 ? titled("what") : numbered.indexOf(Math.max(...numbered));
  if (what < 0) throw new SheetWorkflowError("The row with the step names (What) was not found above the PLANNED and ACTUAL headings.");
  const who = titled("who"); const when = titled("when");
  const blocks: Block[] = [];
  let first = labels.length;
  for (let column = 0; column < labels.length; column += 1) {
    if (head(labels[column]) !== "planned") continue;
    let from = column; while (from > 0 && PART.has(head(labels[from - 1])) && !["actual", "upload", "remark", "remarks", "work completion form"].includes(head(labels[from - 1]))) from -= 1;
    let to = column; while (to + 1 < labels.length && PART.has(head(labels[to + 1])) && !["combo", "tat", "doer", "planned"].includes(head(labels[to + 1]))) to += 1;
    const inside = (row: number) => row < 0 ? [] : rows[row]!.slice(from, to + 1).map(clean);
    const title = inside(what).find(Boolean) ?? "";
    const match = /^(\d+(?:\.\d+)?)\s*[.)]\s*(.*)$/.exec(title);
    const columns: Partial<Record<string, number>> = {};
    for (let index = from; index <= to; index += 1) columns[head(labels[index]).replace("remarks", "remark")] ??= index;
    blocks.push({ index: blocks.length, name: sheetText(match?.[2] || title || `Step ${blocks.length + 1}`), number: match?.[1] ?? String(blocks.length + 1), who: inside(who).find(Boolean) ?? "", when: inside(when).map(days).find((value) => value !== null) ?? null, columns });
    first = Math.min(first, from);
  }
  return { blocks, first, intake: rows[what]!.slice(0, first).map(clean).find((cell) => /^\d+\s*[.)]/.test(cell)) ?? "" };
}

/** "- QUESTION : ANSWER" lines, the way the completion form writes its answers into REMARK. */
function readAnswers(rows: readonly Row[], column: number | undefined): Answer[] {
  const answers = new Map<string, Answer>();
  if (column === undefined) return [];
  for (const row of rows) for (const line of cellValue(row[column]).split(/\r?\n/)) {
    const match = /^-\s*(.+?)\s*:\s*(.*)$/.exec(line.trim());
    if (!match) continue;
    const label = clean(match[1]);
    const answer = answers.get(head(label)) ?? { label, byRow: new Map<Row, string>() };
    answer.byRow.set(row, clean(match[2]));
    answers.set(head(label), answer);
  }
  return [...answers.values()];
}

/** The question an answered column or REMARK line stands for. */
function question(answer: Answer, asked: number, used: Set<string>, sortOrder: number, notes: string[], step: string): FormFieldDefinition {
  const values = tally([...answer.byRow.values()].filter((value) => !/^(na|n\/a|-)$/i.test(value)));
  const label = sheetText(answer.label);
  const base = { key: slug(answer.label, used, "question"), label, sortOrder, sectionKey: "section_1", shown: true, editable: true } as const;
  const free = (type: FormFieldType): FormFieldDefinition => ({ ...base, type, required: false });
  if (/remark|reason|comment|note/i.test(label)) return free("textarea");
  if (/\b(name|by)\b\W*$/i.test(label) || !values.size) return { ...free("text"), required: values.size > 0 && answer.byRow.size >= asked * 0.9 };
  const single = [...values.keys()].filter((value) => !value.includes(", "));
  const several = [...values.keys()].some((value) => value.includes(", ") && value.split(", ").some((part) => single.includes(part)));
  const choices = several ? [...tally([...values.keys()].flatMap((value) => value.split(", "))).keys()] : [...values.keys()];
  if (choices.length > 12) return free("text");
  const yesNo = choices.every((choice) => /^(yes|no)$/i.test(choice));
  const listed = yesNo ? ["YES", "NO"] : choices;
  const taken = new Set<string>();
  if (!yesNo && listed.length === 1) notes.push(`${step}: "${label}" was only ever answered "${sheetText(listed[0]!)}". Add its other choices.`);
  return { ...base, type: several ? "multiselect" : "radio", required: answer.byRow.size >= asked * 0.9, options: listed.map((choice) => ({ value: slug(choice, taken, "option"), label: sheetText(choice) })) };
}

const choiceKey = (field: FormFieldDefinition, raw: string) => field.options?.find((option) => option.label === sheetText(raw))?.value;

/** Whether `wanted` rows are exactly the ones a column marks, and with which values. */
function separates(values: (row: Row) => string, wanted: readonly Row[], others: readonly Row[]): readonly string[] | null {
  const yes = new Set(wanted.map(values)); const no = new Set(others.map(values));
  // A few rows left the answer blank; the form will ask for it.
  if (!no.has("") && yes.size > 1 && wanted.filter((row) => !values(row)).length <= wanted.length * 0.05) yes.delete("");
  return yes.has("") || [...yes].some((value) => no.has(value)) ? null : [...yes];
}

const FIELD_TYPE_ORDER = (label: string, values: readonly string[]): FmsUploadFieldType => {
  const share = (test: (value: string) => boolean) => values.filter(test).length / Math.max(1, values.length);
  if (/phone|mobile|contact no/i.test(label) || (share((value) => /^\+?\d{10,12}$/.test(value)) > 0.9)) return "phone";
  if (share(isDate) > 0.9) return "date";
  if (share((value) => /^\d+\.\d+$/.test(value)) > 0.3 && share((value) => /^\d+(\.\d+)?$/.test(value)) > 0.95) return "decimal";
  return "text";
};

/** Words that show a stray answer belongs to another step. */
const words = (value: string) => new Set(value.toLowerCase().split(/[^a-z]+/).filter((word) => word.length > 3));

export function planFmsFromSheet(source: readonly (readonly string[])[]): SheetWorkflowPlan {
  const header = headerRow(source);
  if (header < 0) throw new SheetWorkflowError("This sheet has no PLANNED and ACTUAL columns, so its steps could not be found. Choose the sheet that holds the FMS steps.");
  const { blocks, first, intake } = readBlocks(source, header);
  const labels = source[header]!;
  const notes: string[] = [];
  const cell = (row: Row, column: number | undefined) => column === undefined ? "" : cellValue(row[column]);
  const opened = (row: Row, block: Block) => cell(row, block.columns.planned) !== "";
  const done = (row: Row, block: Block) => cell(row, block.columns.actual) !== "";
  const rows = source.slice(header + 1).filter((row) => blocks.some((block) => opened(row, block)));
  const used = blocks.filter((block) => rows.length < 20 || rows.some((row) => opened(row, block)));
  for (const block of blocks) if (!used.includes(block)) notes.push(`Step ${block.number}, ${block.name}, is not used by any row, so it was left out.`);
  if (used.length > 38) throw new SheetWorkflowError("This sheet has more than 38 steps.");
  const stageKeys = new Set<string>(["together", SHEET_END_KEY]);
  const keyOf = new Map(used.map((block) => [block, slug(block.name, stageKeys, `step_${block.index + 1}`)]));
  if (intake) notes.push(`${sheetText(intake.replace(/^\d+\s*[.)]\s*/, ""))} is the start: each new record in the uploaded file starts one workflow.`);

  // ---- Columns before the first step: what the file brings, and what the first step's form answered.
  const columns: Column[] = Array.from({ length: first }, (_, index) => ({ index, label: clean(labels[index]), filled: rows.filter((row) => cell(row, index)).length })).filter((column) => column.label);
  const start = used[0]!;
  const startOpen = rows.filter((row) => opened(row, start) && !done(row, start)); const startDone = rows.filter((row) => done(row, start));
  const isAnswer = (column: Column) => startOpen.length >= 5 && startDone.length >= 20 && startOpen.filter((row) => cell(row, column.index)).length <= startOpen.length * 0.05
    && startDone.filter((row) => cell(row, column.index)).length >= startDone.length * 0.25 && tally(startDone.map((row) => cell(row, column.index))).size <= 12;
  const answered = columns.filter((column) => column.filled && isAnswer(column));
  const uploaded = columns.filter((column) => column.filled && !answered.includes(column));
  const empty = columns.filter((column) => !column.filled);
  if (empty.length && rows.length) notes.push(`Empty columns left out: ${empty.map((column) => sheetText(column.label)).join(", ")}.`);
  const fieldIds = new Set<string>(); const names = new Set<string>();
  const fields = new Map<Column, FmsUploadField>();
  for (const column of rows.length ? uploaded : columns) {
    if (names.has(head(column.label)) || /^[=+\-@]/.test(column.label) || column.label.length > 120) continue;
    names.add(head(column.label));
    const values = rows.map((row) => cell(row, column.index)).filter(Boolean);
    fields.set(column, { id: slug(column.label, fieldIds, `column_${column.index + 1}`), label: column.label, aliases: [], type: FIELD_TYPE_ORDER(column.label, values), required: false, unique: false, visible: true });
  }
  const unique = [...fields].find(([column, field]) => field.type === "text" && rows.length > 1 && column.filled === rows.length && new Set(rows.map((row) => head(cell(row, column.index)))).size === rows.length && !rows.some((row) => /^https?:/i.test(cell(row, column.index))));
  if (unique) fields.set(unique[0], { ...unique[1], type: "identifier", required: true, unique: true });
  else notes.push("No column identifies each record on its own. Choose the Unique Key in the start settings.");

  // ---- Each step's questions.
  const answersOf = new Map(used.map((block) => [block, readAnswers(rows, block.columns.remark)]));
  answersOf.set(start, [...answered.map((column): Answer => ({ label: column.label, byRow: new Map(startDone.flatMap((row) => cell(row, column.index) ? [[row, cell(row, column.index)] as const] : [])) })), ...answersOf.get(start)!]);
  // One or two answers that belong to another step's form (picked by mistake) describe that step, not this one.
  for (const block of used) {
    const total = rows.filter((row) => done(row, block)).length;
    const stray = answersOf.get(block)!.filter((answer) => total >= 20 && answer.byRow.size <= 2);
    if (!stray.length) continue;
    answersOf.set(block, answersOf.get(block)!.filter((answer) => !stray.includes(answer)));
    const terms = words(stray.map((answer) => answer.label).join(" "));
    const score = (target: Block) => [...words(target.name)].filter((word) => terms.has(word)).length;
    // A step nobody has finished yet is the one whose answers are missing.
    const target = used.filter((item) => item !== block && !answersOf.get(item)!.length && !rows.some((row) => done(row, item))).sort((a, b) => score(b) - score(a))[0];
    if (target && score(target) >= 2) { answersOf.set(target, stray); notes.push(`${target.name}: its questions come from ${plural(stray[0]!.byRow.size, "answer")} recorded under ${block.name}. Check them.`); }
  }
  const questionOf = new Map<Answer, FormFieldDefinition>();
  const questionsOf = new Map(used.map((block) => {
    const answers = answersOf.get(block)!; const keys = new Set<string>();
    const asked = Math.max(...answers.map((answer) => answer.byRow.size), 1);
    let list = answers.map((answer, index) => { const field = question(answer, asked, keys, index, notes, block.name); questionOf.set(answer, field); return field; });
    // A question answered only when another has one particular answer is asked only then.
    list = list.map((field, index) => {
      const mine = answers[index]!;
      if (mine.byRow.size >= asked * 0.9 || mine.byRow.size < 20) return field;
      for (const [at, other] of answers.entries()) {
        const parent = list[at]!;
        if (other === mine || parent.type !== "radio" || other.byRow.size < asked * 0.9) continue;
        for (const value of new Set(other.byRow.values())) {
          const those = [...other.byRow].filter(([, item]) => item === value).map(([row]) => row);
          const both = those.filter((row) => mine.byRow.has(row)).length;
          const option = choiceKey(parent, value);
          if (option && both >= those.length * 0.95 && both >= mine.byRow.size * 0.95) return { ...field, required: !/textarea/.test(field.type) && field.type !== "text", condition: { fieldKey: parent.key, operator: "equals" as const, value: option } };
        }
      }
      return field;
    });
    answers.forEach((answer, index) => questionOf.set(answer, list[index]!));
    // A condition may only read an earlier question.
    return [block, [...list.filter((field) => !field.condition), ...list.filter((field) => field.condition)]] as const;
  }));

  // ---- How rows moved: the steps each finished step opened.
  const after = new Map<Block, Map<Row, Block[]>>(used.map((block) => [block, new Map()]));
  if (rows.length) for (const row of rows) {
    const path = used.filter((block) => opened(row, block));
    path.forEach((block, index) => {
      const from = path.slice(0, index).reverse().find((item) => done(row, item));
      if (from) { const list = after.get(from)!; list.set(row, [...(list.get(row) ?? []), block]); }
    });
  }
  const conditionFields = new Set<string>();
  const extra = new Map<Block, FormFieldDefinition[]>();
  const routesOf = new Map(used.map((block, position) => {
    const moves = after.get(block)!;
    const counts = tally([...moves.values()].flat().map((target) => String(used.indexOf(target))));
    if (!counts.size) return [block, { routes: [] as SheetRoute[], next: used[position + 1] ?? null, together: [] as Block[] }] as const;
    const targets = [...counts.keys()].map((index) => used[Number(index)]!);
    const together = targets.filter((target) => target !== targets[0] && [...moves.values()].filter((list) => list.includes(target)).every((list) => list.length > 1));
    const routes: SheetRoute[] = [];
    let remaining = [...moves];
    const candidates: { source: SheetRoute["source"]; field: string; label: string; spread: number; always: boolean; read: (row: Row) => string; option: (raw: string) => string | undefined }[] = [
      ...used.slice(0, position + 1).filter((item) => item === block).flatMap((item) => answersOf.get(item)!.flatMap((answer) => { const field = questionOf.get(answer)!; return field.type !== "radio" ? [] : [{ source: "question" as const, field: field.key, label: field.label, spread: new Set(answer.byRow.values()).size, always: !field.condition, read: (row: Row) => answer.byRow.get(row) ?? "", option: (raw: string) => choiceKey(field, raw) }]; })),
      ...[...fields].flatMap(([column, field]) => { const spread = tally(rows.map((row) => cell(row, column.index))).size; return field.type !== "text" || spread > 40 ? [] : [{ source: "upload" as const, field: field.id, label: sheetText(field.label), spread, always: true, read: (row: Row) => cell(row, column.index), option: (raw: string) => raw }]; }),
    ];
    // Rarest first, so each check is simple and the most common path stays the ordinary next step.
    for (const target of [...targets.slice(1)].reverse()) {
      const wanted = remaining.filter(([, list]) => list.includes(target)).map(([row]) => row);
      const others = remaining.filter(([, list]) => !list.includes(target)).map(([row]) => row);
      const found = (wanted.length < 2 && together.includes(target) ? [] : candidates).flatMap((candidate) => {
        const values = separates(candidate.read, wanted, others);
        const options = values?.map(candidate.option);
        return values && options?.every((option): option is string => !!option) ? [{ candidate, values, options }] : [];
      }).sort((a, b) => Number(a.candidate.source === "upload") - Number(b.candidate.source === "upload") || Number(b.candidate.always) - Number(a.candidate.always) || a.candidate.spread - b.candidate.spread)[0];
      if (found) {
        const { candidate, values, options } = found;
        // DIA RING, DIA EARRING, … share a first word no other value has: the word decides, new kinds included.
        const word = values.map((value) => value.split(" ")[0]!); const same = candidate.source === "upload" && values.length > 1 && new Set(word).size === 1 && !others.some((row) => candidate.read(row).includes(word[0]!));
        if (candidate.source === "upload") conditionFields.add(candidate.field);
        routes.push({ to: keyOf.get(target)!, source: candidate.source, field: candidate.field, operator: same ? "contains" : "in", values: same ? [word[0]!] : options as string[], label: `${candidate.label.replace(/[?:]$/, "")}: ${same ? word[0]! : values.map(sheetText).join(", ")}`.slice(0, 120) });
        if (wanted.length < 3) notes.push(`${target.name} was opened by only ${plural(wanted.length, "row")}. Check when it is needed.`);
      } else {
        const taken = new Set([...questionsOf.get(block)!, ...(extra.get(block) ?? [])].map((field) => field.key));
        const field: FormFieldDefinition = { key: slug(`needs_${target.name}`, taken, "needed"), label: `Is this needed: ${target.name}?`, type: "radio", sortOrder: 100 + routes.length, sectionKey: "section_1", required: true, shown: true, editable: true, options: [{ value: "yes", label: "Yes" }, { value: "no", label: "No" }] };
        extra.set(block, [...(extra.get(block) ?? []), field]);
        routes.push({ to: keyOf.get(target)!, source: "question", field: field.key, operator: "in", values: ["yes"], label: `${target.name}: needed` });
        notes.push(`The sheet does not show what opens ${target.name}, so ${block.name} asks whether it is needed.`);
      }
      if (!together.includes(target)) remaining = remaining.filter(([, list]) => !list.includes(target));
    }
    return [block, { routes, next: targets[0]!, together }] as const;
  }));

  // ---- People and time.
  const steps = used.map((block, position): SheetStep => {
    const mine = rows.filter((row) => opened(row, block)); const finished = mine.filter((row) => done(row, block));
    const doers = tally(mine.map((row) => cell(row, block.columns.doer)));
    const [top, times] = [...doers][0] ?? ["", 0];
    const named = mine.filter((row) => cell(row, block.columns.doer));
    const column = named.length > 5 && doers.size > 1 ? [...fields].find(([item, field]) => field.type === "text" && named.filter((row) => head(cell(row, block.columns.doer)) === head(cell(row, item.index))).length >= named.length * 0.95) : undefined;
    const person: SheetPerson = column ? { kind: "upload", fieldId: column[1].id } : top && times >= named.length * 0.5 ? { kind: "name", name: top } : position ? { kind: "previous" } : { kind: "name", name: "" };
    if (person.kind === "previous") notes.push(`${block.name} has no person in the sheet (Who: ${block.who || "blank"}). It goes to the person of the step before it.`);
    const tats = tally(mine.map((row) => cell(row, block.columns.tat)).map(days).map((value) => value === null ? "" : String(value)));
    const tat = tats.size ? Number([...tats.keys()][0]) : block.when;
    if (tats.size > 1) notes.push(`${block.name} uses ${[...tats].map(([value, count]) => `${value} days (${plural(count, "row")})`).join(" and ")}. The workflow uses ${tat} days.`);
    const files = finished.filter((row) => cell(row, block.columns.upload)).length;
    const requiresUpload = finished.length > 0 && files >= finished.length * 0.9;
    if (files && !requiresUpload) notes.push(`${block.name}: a file was added in ${files} of ${plural(finished.length, "row")}, so it is not required.`);
    const { routes, next, together } = routesOf.get(block)!;
    return { key: keyOf.get(block)!, number: block.number, name: block.name, who: block.who, tatDays: tat, person, opened: mine.length, done: finished.length, requiresUpload,
      questions: [...questionsOf.get(block)!, ...(extra.get(block) ?? [])].map((field, sortOrder) => ({ ...field, sortOrder })), routes, next: next ? keyOf.get(next)! : null, together: together.map((item) => keyOf.get(item)!) };
  });

  // ---- The uploaded columns: the ones that decide a route, prefill a question or carry the status.
  const startQuestions = steps[0]!.questions.filter((field) => field.type === "text");
  const list = [...fields.values()].map((field): FmsUploadField => {
    const prefill = field.type === "phone" ? undefined : startQuestions.find((item) => item.label.toLowerCase() === `${sheetText(field.label).toLowerCase()} name` || item.label.toLowerCase() === sheetText(field.label).toLowerCase());
    return { ...field, ...(conditionFields.has(field.id) ? { condition: true } : {}), ...(prefill ? { prefillKey: prefill.key } : {}) };
  });
  const statusColumn = [...fields].find(([, field]) => head(field.label) === "status" && field.type === "text");
  const statuses = statusColumn ? [...tally(rows.map((row) => cell(row, statusColumn[0].index))).keys()] : [];
  const moves = statusColumn && statuses.length <= 20 ? suggestFmsStatusMoves(steps, statuses) : [];
  if (statusColumn && !moves.length) notes.push("The sheet has a STATUS column. Add status rules in the start settings if it should move the work.");
  return {
    steps, rows: rows.length, notes: [...new Set(notes)],
    uploadSchema: { fields: list, ...(unique ? { titleField: unique[1].id } : {}), ...(moves.length ? { statusField: statusColumn![1].id, statusMoves: moves } : {}) },
  };
}

/**
 * MK Jewels' order software statuses (owner 2026-12-26): Pending = not yet with a karigar; To Karigar = being made;
 * In Stock = back at the store; On Approval = out for HUID or IGI, so the step does not change; Issued and Sold =
 * delivered. Suggested only for a sheet with those steps, and editable like any other rule.
 */
export function suggestFmsStatusMoves(steps: readonly Pick<SheetStep, "key" | "name">[], statuses: readonly string[]): readonly FmsStatusMove[] {
  const at = (pattern: RegExp) => steps.findIndex((step) => pattern.test(step.name));
  const issue = at(/issue.*karigar/i); const making = at(/process.*karigar|karigar.*qc/i); const received = at(/received (to|at|in) store/i); const update = at(/update.*client|client.*update/i);
  if ([issue, making, received, update].some((index) => index < 0) || !statuses.some((status) => normalizeFmsStatus(status) === "to karigar")) return [];
  const key = (index: number) => steps[index]!.key;
  const all = steps.map((step) => step.key);
  const late = all.slice(update);
  return [
    { id: "pending", values: ["Pending"], from: [key(issue)] },
    { id: "to_karigar", values: ["To Karigar"], from: [key(issue)], to: key(making) },
    ...(making - issue > 1 ? [{ id: "to_karigar_stays", values: ["To Karigar"], from: all.slice(issue + 1, making) }] : []),
    { id: "in_stock", values: ["In Stock"], from: [key(making)], to: key(received) },
    { id: "in_stock_stays", values: ["In Stock"], from: [key(issue), ...late] },
    { id: "on_approval", values: ["On Approval"], from: all },
    { id: "delivered", values: ["Issued", "Sold"], from: late, to: SHEET_END_KEY },
  ];
}

/** The form a step asks for, or null when it only needs a photo or a simple Complete. */
export function sheetStepForm(step: SheetStep, workflowName: string): FormTemplateDefinition | null {
  if (!step.questions.length) return null;
  return { name: `${step.name} — ${workflowName}`.slice(0, 150), description: `Questions for the ${step.name} step.`, sections: [{ key: "section_1", title: step.name.slice(0, 120) }], permissions: { roles: [...FORM_LIBRARY_ROLES] }, fields: step.questions };
}

/** People chosen for each name in the sheet, and the published form of each step. */
export function buildSheetStages(plan: SheetWorkflowPlan, people: ReadonlyMap<string, string>, forms: ReadonlyMap<string, string>, newId: () => string): readonly FmsStageDefinition[] {
  const stages: FmsStageDefinition[] = [];
  const assignment = (index: number): Pick<FmsStageDefinition, "assigneeRules"> & { assignment: NonNullable<FmsStageDefinition["sla"]["assignment"]> } => {
    const person = plan.steps[index]!.person;
    if (person.kind === "previous" && index > 0) return assignment(index - 1);
    if (person.kind === "upload") return { assigneeRules: [], assignment: { mode: "configured_fallback", sources: [], allowHandoff: true, fallbackRule: { type: "reporter" }, uploadField: person.fieldId } };
    const id = person.kind === "name" ? people.get(person.name) : undefined;
    return { assigneeRules: id ? [{ type: "specific_user", userProfileId: id }] : [], assignment: { mode: "fixed_employee", sources: [], allowHandoff: false } };
  };
  const add = (stage: FmsStageDefinition) => stages.push({ ...stage, order: stages.length });
  plan.steps.forEach((step, index) => {
    const form = forms.get(step.key); const { assigneeRules, assignment: rule } = assignment(index);
    const base = fmsStageTemplate(form ? "form" : "task", index, newId);
    const together = step.routes.filter((route) => step.together.includes(route.to));
    const splitKey = together.length ? `${step.key.slice(0, 50)}_together` : "";
    const next = step.next ?? SHEET_END_KEY;
    // Work that runs beside the next step ends on its own; the workflow closes with the next step.
    const beside = plan.steps.some((item) => item.together.includes(step.key));
    add({
      ...base, key: step.key, name: step.name, requiresUpload: step.requiresUpload, assigneeRules, ...(form ? { formTemplateId: form } : {}),
      ...(beside ? {} : { defaultNextStageKey: next }),
      branchRules: step.routes.map((route, order) => ({ id: newId(), source: route.source === "upload" ? "context" as const : "form_answer" as const, sourceKey: route.source === "upload" ? `upload.${route.field}` : route.field,
        operator: route.operator === "contains" ? "contains" as const : route.values.length === 1 ? "equals" as const : "in" as const, value: route.operator === "contains" || route.values.length === 1 ? route.values[0] : route.values, nextStageKey: step.together.includes(route.to) ? splitKey : route.to, order, label: route.label })),
      sla: { ...base.sla, assignment: rule, ...(form ? { completionFormRequired: true, questionnaire: { origin: "stage" as const } } : {}),
        ...(step.tatDays ? { deadlineEnabled: true, timingMethod: "tat_hours" as const, tatHours: step.tatDays * 24, tatMinutes: step.tatDays * 1440, tatUnit: "hours" as const } : { deadlineEnabled: false }) },
    });
    if (together.length) add({ ...fmsStageTemplate("parallel_start", index, newId), sla: { timingMethod: "completion_date", deadlineEnabled: false, dueDate: "", decisionMode: "normal" }, key: splitKey, name: `${plan.steps.find((item) => item.key === together[0]!.to)!.name} and ${plan.steps.find((item) => item.key === next)?.name ?? "close"}`.slice(0, 150), parallelTargetStageKeys: [...together.map((route) => route.to), next] });
  });
  add({ ...fmsStageTemplate("end", stages.length, newId), key: SHEET_END_KEY, name: "Closed", sla: { ...fmsStageTemplate("end", 0, newId).sla, terminal: { outcome: "other", reasonCode: "completed" } } });
  return stages;
}
