import type { FmsTerminalOutcome } from "./types.ts";

/**
 * Data migration: turns the Excel file an FMS was kept in into runs with their whole history. Runs in the browser;
 * the server (migration 0685) checks every record again. Nothing of the file is dropped: each row ends up on a record
 * or in `leftovers` with the reason. See docs/FMS_DATA_MIGRATION.md.
 */
export type MigrationCell = string | Date | null;
export type MigrationSheet = Readonly<{ name: string; rows: readonly (readonly MigrationCell[])[] }>;
export type MigrationField = Readonly<{ key: string; label: string; type: string; options: readonly Readonly<{ value: string; label: string }>[] }>;
export type MigrationStep = Readonly<{
  key: string; name: string; type: string; order: number; formTemplateId: string | null; next: string | null; outcome: FmsTerminalOutcome | null;
  routes: readonly Readonly<{ field: string | null; values: readonly string[]; to: string | null }>[]; fields: readonly MigrationField[];
}>;
export type MigrationPerson = Readonly<{ id: string; name: string; active: boolean }>;
export type MigrationTarget = Readonly<{ startMode: string; steps: readonly MigrationStep[]; people: readonly MigrationPerson[] }>;

export type MigrationLeads = Readonly<{ sheet: string; header: number; reference: number; startedAt: number | null; title: number | null; person: number | null }>;
export type MigrationHistory =
  | Readonly<{ kind: "rows"; sheet: string; header: number; reference: number; at: number; stage: number | null; status: number | null; person: number | null; remark: number | null; nextDate: number | null }>
  /** Each step has its own PLANNED, ACTUAL, STATUS and REMARK columns beside the record. */
  | Readonly<{ kind: "blocks" }>
  | Readonly<{ kind: "none" }>;
/** What one status of one old stage means here. `step` is where the entry is recorded; empty: it only closes the record. */
export type MigrationRule = Readonly<{ step: string; answer: string; then: "stay" | `step:${string}` | `end:${string}`; sure: boolean }>;
export type MigrationMapping = Readonly<{
  leads: MigrationLeads; history: MigrationHistory; rules: Readonly<Record<string, MigrationRule>>;
  /** Old name → employee id, or "" to keep only the name in the history. */
  people: Readonly<Record<string, string>>;
  /** Who takes open records whose employee is not active here. */
  openOwner: string;
  /** Call times from 1:00 to 7:59 were meant as afternoon and evening. */
  afternoon: boolean;
  /** Entries whose record is not in the records sheet: make a record of them, or only keep their rows. */
  orphans: "" | "create" | "keep";
  /** Overdue and undated open records per employee and day. */
  perDay: number;
  endings: Readonly<Record<string, string>>;
}>;

export type MigrationSourceRow = Readonly<{ sheet: string; row: number; cells: readonly Readonly<{ label: string; value: string }>[] }>;
export type MigrationVisit = Readonly<{ step: string; at: string; person: string | null; outcome: string | null; remark: string | null; answers: Readonly<Record<string, unknown>> }>;
export type MigrationState = Readonly<{ kind: "open"; step: string; person: string | null; due: string | null }> | Readonly<{ kind: "ended"; step: string | null; at: string; person: string | null; remark: string | null }>;
export type MigrationRecord = Readonly<{
  key: string; title: string; startedAt: string; person: string | null; start: Readonly<{ answers: Readonly<Record<string, unknown>>; remark: string | null }>;
  visits: readonly MigrationVisit[]; state: MigrationState; rows: readonly MigrationSourceRow[];
}>;
export type MigrationIssue = Readonly<{ kind: "endings" | "orphan" | "owner" | "date" | "rule" | "duplicate"; key: string; text: string; options?: readonly string[] }>;
export type MigrationPlan = Readonly<{
  records: readonly MigrationRecord[]; leftovers: readonly Readonly<{ reason: string; row: MigrationSourceRow }>[]; rowCount: number; entryCount: number;
  counts: Readonly<{ open: number; won: number; lost: number; other: number; openByStep: Readonly<Record<string, number>> }>;
  issues: readonly MigrationIssue[]; blockers: readonly string[];
}>;

const ERROR_CELL = /^#(REF!|VALUE!|N\/A|NAME\?|DIV\/0!|NUM!|NULL!|ERROR!)$/;
export const migrationText = (cell: MigrationCell | undefined): string => cell == null ? "" : cell instanceof Date ? dateText(cell) : ERROR_CELL.test(cell.trim()) ? "" : cell.trim();
const norm = (value: string) => value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const two = (value: number) => String(value).padStart(2, "0");
/** Excel keeps wall-clock time; ExcelJS hands it over as if it were UTC. */
const dateText = (date: Date) => Number.isNaN(date.getTime()) ? "" : date.toISOString().slice(0, 23).replace(/T00:00:00\.000$/, "").replace(/\.000$/, "");

/** A date cell as an India time, or null. Written dates are day first, as in the sheets. */
export function migrationDate(cell: MigrationCell | undefined): string | null {
  if (cell == null) return null;
  if (cell instanceof Date) return Number.isNaN(cell.getTime()) ? null : `${cell.toISOString().slice(0, 23)}+05:30`;
  const value = cell.trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(\.\d{1,3})?)?)?$/.exec(value);
  const written = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})(?:[ T,]+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(am|pm)?)?$/i.exec(value);
  let parts: [number, number, number, number, number, number, string] | null = null;
  if (iso) parts = [Number(iso[1]), Number(iso[2]), Number(iso[3]), Number(iso[4] ?? 0), Number(iso[5] ?? 0), Number(iso[6] ?? 0), (iso[7] ?? ".").padEnd(4, "0")];
  else if (written) {
    const half = written[7]?.toLowerCase(); const hour = Number(written[4] ?? 0);
    parts = [Number(written[3]), Number(written[2]), Number(written[1]), half ? hour % 12 + (half === "pm" ? 12 : 0) : hour, Number(written[5] ?? 0), Number(written[6] ?? 0), ".000"];
  } else if (/^\d{5}(\.\d+)?$/.test(value) && Number(value) > 30_000 && Number(value) < 80_000) {
    return migrationDate(new Date(Math.round((Number(value) - 25_569) * 86_400_000)));
  }
  if (!parts) return null;
  const [year, month, day, hour, minute, second, fraction] = parts;
  const check = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  if (check.getUTCDate() !== day || check.getUTCMonth() !== month - 1 || check.getUTCHours() !== hour) return null;
  return `${year}-${two(month)}-${two(day)}T${two(hour)}:${two(minute)}:${two(second)}${fraction}+05:30`;
}
const shiftHours = (at: string, hours: number) => migrationDate(new Date(Date.parse(at) + (5.5 + hours) * 3_600_000))!;
const hourOf = (at: string) => Number(at.slice(11, 13));

// ---- Reading the file ------------------------------------------------------------------------------------------------

type Block = Readonly<{ stage: string; planned: number; actual: number; doer: number | null; status: number | null; remark: number | null; from: number; to: number }>;

const headerOf = (sheet: MigrationSheet, header: number) => (sheet.rows[header] ?? []).map((cell) => migrationText(cell).replace(/\s+/g, " "));
const HEAD_WORDS = /reference|timestamp|customer|client|name|number|date|status|remark|stage|doer|planned|actual|contact|mobile|phone|assigned|source|order|invoice/i;
/** The row that names the columns. */
export function migrationHeader(sheet: MigrationSheet): number {
  let best = 0; let most = 0;
  for (let index = 0; index < Math.min(20, sheet.rows.length); index += 1) {
    const cells = sheet.rows[index]!.filter((cell): cell is string => typeof cell === "string" && cell.trim().length > 0 && cell.length < 200);
    const score = cells.filter((cell) => HEAD_WORDS.test(cell)).length;
    if (score > most) { most = score; best = index; }
  }
  return best;
}

/** The step columns beside each record: PLANNED, with its ACTUAL, STATUS, REMARK and DOER. */
export function migrationBlocks(sheet: MigrationSheet, header: number): Block[] {
  const labels = headerOf(sheet, header).map(norm);
  const planned = labels.flatMap((label, index) => /^planned\b/.test(label) ? [index] : []);
  const above = sheet.rows.slice(Math.max(0, header - 8), header);
  const what = above.find((row) => /^what$/i.test(migrationText(row[0]))) ?? above.map((row) => ({ row, n: row.filter((cell) => /^\d+\s*[.)]/.test(migrationText(cell))).length })).sort((a, b) => b.n - a.n)[0]?.row;
  return planned.flatMap((column, at) => {
    const limit = planned[at + 1] ?? labels.length; const back = planned[at - 1] ?? -1;
    const find = (test: RegExp) => { for (let index = column + 1; index < limit; index += 1) { if (/^(combo|tat|doer)\b/.test(labels[index]!)) return null; if (test.test(labels[index]!)) return index; } return null; };
    const actual = find(/^actual\b/);
    if (actual === null) return [];
    let doer: number | null = null; for (let index = column - 1; index > back && index >= column - 4; index -= 1) if (/^doer\b/.test(labels[index]!)) { doer = index; break; }
    let from = column; while (from - 1 > back && /^(combo|tat|doer)\b/.test(labels[from - 1]!)) from -= 1;
    let to = actual; while (to + 1 < limit && !/^(combo|tat|doer)\b/.test(labels[to + 1]!)) to += 1;
    const stage = (what ?? []).slice(from, to + 1).map(migrationText).find(Boolean) ?? `Step ${at + 1}`;
    return [{ stage, planned: column, actual, doer, status: find(/^status\b/), remark: find(/^remarks?\b/), from, to }];
  });
}

const LEFT = /-\d+\s*\.\s/;
/** Finds the record an entry names. Sheets add the stage behind the reference: "MK-1-2. INTRODUCTION CALL". */
function recordFinder(keys: Iterable<string>) {
  const known = new Map([...keys].map((key) => [key.toLowerCase(), key]));
  return (text: string): string | null => {
    const value = text.toLowerCase();
    if (known.has(value)) return known.get(value)!;
    for (let index = value.lastIndexOf("-"); index > 0; index = value.lastIndexOf("-", index - 1)) {
      const found = known.get(value.slice(0, index).trim());
      if (found) return found;
    }
    return null;
  };
}
const orphanKey = (text: string) => { const at = text.search(LEFT); return (at > 0 ? text.slice(0, at) : text).trim().slice(0, 120); };

export const migrationRuleKey = (stage: string, status: string) => `${norm(stage)}\u0001${norm(status)}`;
type Entry = Readonly<{ key: string; row: MigrationSourceRow | null; at: string | null; order: number; stage: string; status: string; person: string; remark: string; next: string | null; cells: readonly Readonly<{ label: string; cell: MigrationCell }>[]; open: boolean }>;
type Lead = Readonly<{ key: string; row: MigrationSourceRow; startedAt: string | null; title: string; person: string; cells: readonly Readonly<{ label: string; cell: MigrationCell }>[] }>;
type Read = Readonly<{ leads: readonly Lead[]; entries: readonly Entry[]; leftovers: { reason: string; row: MigrationSourceRow }[]; rowCount: number }>;

const pick = (row: readonly MigrationCell[], column: number | null) => column === null ? undefined : row[column];
function sourceRow(sheet: MigrationSheet, labels: readonly string[], index: number): MigrationSourceRow {
  return { sheet: sheet.name, row: index + 1, cells: sheet.rows[index]!.flatMap((cell, column) => { const value = migrationText(cell); return value ? [{ label: labels[column] || `Column ${column + 1}`, value }] : []; }) };
}

function readFile(sheets: readonly MigrationSheet[], mapping: Pick<MigrationMapping, "leads" | "history" | "afternoon">): Read {
  const leads: Lead[] = []; const entries: Entry[] = []; const leftovers: Read["leftovers"] = []; let rowCount = 0;
  const sheet = sheets.find((item) => item.name === mapping.leads.sheet);
  if (!sheet) return { leads, entries, leftovers, rowCount };
  const labels = headerOf(sheet, mapping.leads.header); const taken = new Map<string, string>();
  const blocks = mapping.history.kind === "blocks" ? migrationBlocks(sheet, mapping.leads.header) : [];
  const inBlock = new Set(blocks.flatMap((block) => Array.from({ length: block.to - block.from + 1 }, (_, index) => block.from + index)));
  for (let index = mapping.leads.header + 1; index < sheet.rows.length; index += 1) {
    const row = sheet.rows[index]!; const source = sourceRow(sheet, labels, index);
    if (!source.cells.length) continue;
    rowCount += 1;
    const key = migrationText(row[mapping.leads.reference]);
    if (!key) { leftovers.push({ reason: "No reference in this row", row: source }); continue; }
    if (key.length > 120) { leftovers.push({ reason: "The reference is too long", row: source }); continue; }
    if (taken.has(key.toLowerCase())) { leftovers.push({ reason: `The reference ${key} is in this sheet twice. The first row was used.`, row: source }); continue; }
    taken.set(key.toLowerCase(), key);
    const person = migrationText(pick(row, mapping.leads.person));
    leads.push({ key, row: source, startedAt: migrationDate(pick(row, mapping.leads.startedAt)), title: migrationText(pick(row, mapping.leads.title)), person,
      cells: row.flatMap((cell, column) => cell != null && !inBlock.has(column) ? [{ label: labels[column] ?? "", cell }] : []) });
    for (const [at, block] of blocks.entries()) {
      const planned = migrationDate(row[block.planned]); const actual = migrationDate(row[block.actual]);
      if (!planned && !actual) continue;
      entries.push({ key, row: null, at: actual ?? planned, order: index * 100 + at, stage: block.stage, status: migrationText(pick(row, block.status)), person: migrationText(pick(row, block.doer)) || person,
        remark: migrationText(pick(row, block.remark)), next: planned, open: !actual, cells: row.slice(block.from, block.to + 1).flatMap((cell, column) => cell != null ? [{ label: labels[block.from + column] ?? "", cell }] : []) });
    }
  }
  const history = mapping.history;
  if (history.kind !== "rows") return { leads, entries, leftovers, rowCount };
  const from = sheets.find((item) => item.name === history.sheet);
  if (!from) return { leads, entries, leftovers, rowCount };
  const heads = headerOf(from, history.header); const find = recordFinder(taken.values());
  for (let index = history.header + 1; index < from.rows.length; index += 1) {
    const row = from.rows[index]!; const source = sourceRow(from, heads, index);
    if (!source.cells.length) continue;
    rowCount += 1;
    const reference = migrationText(row[history.reference]);
    if (!reference) { leftovers.push({ reason: "No reference in this row", row: source }); continue; }
    const next = migrationDate(pick(row, history.nextDate));
    const hour = next ? hourOf(next) : 0;
    entries.push({ key: find(reference) ?? `\u0000${orphanKey(reference)}`, row: source, at: migrationDate(row[history.at]), order: index, stage: migrationText(pick(row, history.stage)) || "Follow-up",
      status: migrationText(pick(row, history.status)), person: migrationText(pick(row, history.person)), remark: migrationText(pick(row, history.remark)),
      next: next && mapping.afternoon && hour >= 1 && hour <= 7 ? shiftHours(next, 12) : next, open: false, cells: row.flatMap((cell, column) => cell != null ? [{ label: heads[column] ?? "", cell }] : []) });
  }
  return { leads, entries, leftovers, rowCount };
}

// ---- Suggestions -----------------------------------------------------------------------------------------------------

const PERSON_STEPS = new Set(["form", "task", "approval"]);
export const migrationWorkSteps = (target: MigrationTarget) => { const start = startStep(target); return target.steps.filter((step) => PERSON_STEPS.has(step.type) && step !== start); };
export const migrationEndSteps = (target: MigrationTarget) => target.steps.filter((step) => step.type === "end");
const startStep = (target: MigrationTarget) => { const first = [...target.steps].sort((a, b) => a.order - b.order)[0]; return target.startMode === "form" && first?.type === "form" ? first : null; };
function firstWorkStep(target: MigrationTarget): string {
  const start = startStep(target); const steps = migrationWorkSteps(target);
  return steps.find((step) => step.key === start?.next)?.key ?? steps.find((step) => start?.routes.some((route) => route.to === step.key))?.key ?? steps[0]?.key ?? "";
}
const isFollowUp = (step: MigrationStep) => /follow\s*-?\s*up\s*\d*$/i.test(step.name.trim());
const targets = (step: MigrationStep) => [...step.routes.map((route) => route.to), step.next].filter((key): key is string => Boolean(key));

/** A step and the follow-ups that repeat it, in the order the workflow goes through them. */
export function migrationChain(target: MigrationTarget, key: string): { steps: string[]; loop: number } {
  const byKey = new Map(target.steps.map((step) => [step.key, step])); const steps = [key]; const main = byKey.get(key);
  for (let current = main; current;) {
    const next = targets(current).map((to) => byKey.get(to)!).find((step) => step && isFollowUp(step) && step.formTemplateId === main!.formTemplateId);
    if (!next) return { steps, loop: steps.length - 1 };
    const seen = steps.indexOf(next.key);
    if (seen >= 0) return { steps, loop: seen };
    steps.push(next.key); current = next;
  }
  return { steps, loop: 0 };
}
const chainStep = (chain: { steps: string[]; loop: number }, visit: number) => visit < chain.steps.length ? chain.steps[visit]! : chain.steps[chain.loop + (visit - chain.loop) % (chain.steps.length - chain.loop)]!;

const STOP = new Set(["the", "and", "call", "with", "for", "step", "instagram", "leads", "lead", "product"]);
const wordsOf = (value: string) => new Set(norm(value).split(" ").filter((word) => word.length > 3 && !STOP.has(word)).map((word) => word.slice(0, 7)));
const overlap = (a: string, b: string) => { const other = wordsOf(b); return [...wordsOf(a)].filter((word) => other.has(word)).length; };

/** What an old status says, in any of these sheets. */
type Meaning = "won" | "lost" | "missed" | "pending" | "follow" | "price" | "yes" | "";
export function migrationMeaning(status: string): Meaning {
  const value = norm(status);
  if (!value) return "";
  if (/not interested|declin|enquiry close|lost|cancel|reject|drop/.test(value)) return "lost";
  if (/did not buy|not bought|decision pending/.test(value)) return "pending";
  if (/order close|bought|purchased|order confirm|deliver|^won$|^sold$/.test(value)) return "won";
  if (/price inq|price enq|get back/.test(value)) return "price";
  if (/follow|another|call ?back|call later|reschedul/.test(value)) return "follow";
  if (/^no$|busy|not reach|not connect|no answer|switch|not pick|unreach|ringing/.test(value)) return "missed";
  if (/interested|^yes|done|complete|approved|^ok$/.test(value)) return "yes";
  return "";
}
function suggestAnswer(step: MigrationStep, status: string, meaning: Meaning): string {
  const field = routeField(step);
  if (!field) return "";
  const exact = field.options.find((option) => norm(option.label) === norm(status));
  if (exact) return exact.value;
  const by = (test: (label: string) => boolean) => field.options.find((option) => test(norm(option.label)))?.value ?? "";
  switch (meaning) {
    case "won": return by((label) => migrationMeaning(label) === "won") || by((label) => migrationMeaning(label) === "yes" && !/follow/.test(label));
    case "lost": return by((label) => migrationMeaning(label) === "lost");
    case "missed": return by((label) => migrationMeaning(label) === "missed") || by((label) => migrationMeaning(label) === "follow");
    case "pending": return by((label) => /decision pending/.test(label)) || by((label) => migrationMeaning(label) === "price") || by((label) => migrationMeaning(label) === "follow");
    case "price": return by((label) => migrationMeaning(label) === "price") || by((label) => migrationMeaning(label) === "follow");
    case "follow": return by((label) => migrationMeaning(label) === "follow");
    case "yes": return by((label) => migrationMeaning(label) === "yes");
    default: return "";
  }
}
/** The question that decides where a step goes. */
const routeField = (step: MigrationStep) => step.fields.find((field) => step.routes.some((route) => route.field === field.key)) ?? null;

function suggestRule(target: MigrationTarget, status: string, stageStep: string, closing: boolean): MigrationRule {
  const byKey = new Map(target.steps.map((step) => [step.key, step])); const meaning = migrationMeaning(status);
  const end = (outcome: FmsTerminalOutcome) => migrationEndSteps(target).find((item) => item.outcome === outcome)?.key;
  const step = byKey.get(stageStep);
  const won = end("won"); const lost = end("lost");
  if (meaning === "lost" && lost) return { step: closing ? "" : stageStep, answer: closing || !step ? "" : suggestAnswer(step, status, meaning), then: `end:${lost}`, sure: true };
  if (closing && meaning === "won" && won) return { step: stageStep, answer: step ? suggestAnswer(step, status, meaning) : "", then: `end:${won}`, sure: true };
  if (!step) return { step: "", answer: "", then: "stay", sure: false };
  const answer = suggestAnswer(step, status, meaning); const field = routeField(step);
  const route = step.routes.find((item) => item.field === field?.key && item.values.includes(answer))?.to ?? (step.routes.length ? null : step.next);
  const to = route ? byKey.get(route) : undefined;
  // A purchase written at an earlier stage is a sale, whatever paperwork step follows it here.
  if (meaning === "won" && won) return { step: stageStep, answer, then: `end:${won}`, sure: false };
  if (meaning === "missed" || meaning === "follow") return { step: stageStep, answer, then: "stay", sure: Boolean(answer) || !field };
  if (!meaning && (status || field)) return { step: stageStep, answer, then: "stay", sure: false };
  if (!to) return { step: stageStep, answer, then: "stay", sure: false };
  if (to.type === "end") return { step: stageStep, answer, then: `end:${to.key}`, sure: true };
  return isFollowUp(to) ? { step: stageStep, answer, then: "stay", sure: Boolean(answer) } : PERSON_STEPS.has(to.type) ? { step: stageStep, answer, then: `step:${to.key}`, sure: Boolean(answer) || !field } : { step: stageStep, answer, then: "stay", sure: false };
}

/** Every stage and status the file holds, with how often and the newest examples. */
export function migrationStatuses(sheets: readonly MigrationSheet[], mapping: Pick<MigrationMapping, "leads" | "history" | "afternoon">) {
  const found = new Map<string, { key: string; stage: string; status: string; count: number }>();
  for (const entry of readFile(sheets, mapping).entries) {
    if (entry.open) continue;
    const key = migrationRuleKey(entry.stage, entry.status);
    const item = found.get(key) ?? { key, stage: entry.stage, status: entry.status, count: 0 };
    item.count += 1; found.set(key, item);
  }
  return [...found.values()].sort((a, b) => a.stage.localeCompare(b.stage, "en", { numeric: true }) || b.count - a.count);
}
/** The step for each old stage: by name, and otherwise by its place in the order. */
function suggestStages(target: MigrationTarget, stages: readonly string[]): Map<string, { step: string; closing: boolean }> {
  const mains = migrationWorkSteps(target).filter((step) => !isFollowUp(step)).sort((a, b) => a.order - b.order);
  const result = new Map<string, { step: string; closing: boolean }>();
  for (const stage of stages) {
    const closing = /\b(closer|closing|closure|close)\b/i.test(stage);
    const wonKey = migrationEndSteps(target).find((step) => step.outcome === "won")?.key;
    const beforeWon = mains.find((step) => targets(step).includes(wonKey ?? "\u0000"));
    const scored = mains.map((step) => ({ step, score: overlap(stage, step.name) })).sort((a, b) => b.score - a.score || a.step.order - b.step.order)[0];
    const related = /qualif|interaction|first call/i.test(stage) ? mains[0] : /demonstrat|proposal/i.test(stage) ? mains.find((step) => /present|demonstrat|proposal/i.test(step.name)) : undefined;
    result.set(stage, { step: closing ? beforeWon?.key ?? "" : scored?.score ? scored.step.key : related?.key ?? "", closing });
  }
  return result;
}
export function suggestMigrationRules(target: MigrationTarget, statuses: readonly Readonly<{ key: string; stage: string; status: string }>[], keep: MigrationMapping["rules"] = {}): Record<string, MigrationRule> {
  const stages = suggestStages(target, [...new Set(statuses.map((item) => item.stage))]);
  const keys = new Set(target.steps.map((step) => step.key));
  const valid = (rule: MigrationRule | undefined) => rule && (!rule.step || keys.has(rule.step)) && (rule.then === "stay" || keys.has(rule.then.replace(/^(step|end):/, "")));
  return Object.fromEntries(statuses.map((item) => {
    const old = keep[item.key]; const place = stages.get(item.stage)!;
    return [item.key, valid(old) ? old! : suggestRule(target, item.status, place.step, place.closing)];
  }));
}

export function migrationNames(sheets: readonly MigrationSheet[], mapping: Pick<MigrationMapping, "leads" | "history" | "afternoon">) {
  const file = readFile(sheets, mapping); const counts = new Map<string, number>();
  for (const name of [...file.leads.map((lead) => lead.person), ...file.entries.map((entry) => entry.person)]) if (name) counts.set(name, (counts.get(name) ?? 0) + 1);
  return [...counts].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count);
}
export function suggestMigrationPeople(target: MigrationTarget, names: readonly Readonly<{ name: string }>[], keep: MigrationMapping["people"] = {}): Record<string, string> {
  return Object.fromEntries(names.map(({ name }) => {
    if (keep[name] !== undefined && (!keep[name] || target.people.some((person) => person.id === keep[name]))) return [name, keep[name]!];
    const same = target.people.filter((person) => norm(person.name) === norm(name));
    const parts = norm(name).split(" ");
    const near = same.length || parts.length < 3 ? [] : target.people.filter((person) => norm(person.name) === `${parts[0]} ${parts.at(-1)}`);
    const found = [...same, ...near]; const active = found.filter((person) => person.active);
    return [name, active.length === 1 ? active[0]!.id : found.length === 1 ? found[0]!.id : ""];
  }));
}

const column = (labels: readonly string[], ...tests: RegExp[]) => { for (const test of tests) { const at = labels.findIndex((label) => test.test(label)); if (at >= 0) return at; } return null; };
export const migrationColumns = (sheet: MigrationSheet, header: number) => headerOf(sheet, header).map((label, index) => ({ index, label: label || `Column ${index + 1}` }));

export function suggestLeads(sheet: MigrationSheet, header = migrationHeader(sheet)): MigrationLeads {
  const labels = headerOf(sheet, header).map(norm); const body = sheet.rows.slice(header + 1);
  const distinct = (index: number) => { const values = body.map((row) => migrationText(row[index])).filter(Boolean); return values.length > 1 && new Set(values).size >= values.length * 0.98 ? values.length : 0; };
  const named = column(labels, /^reference (number|no)$/, /^(ref|reference|order|work order|ticket|lead|enquiry)( (no|number|id|code))?$/);
  const reference = named !== null && distinct(named) ? named : labels.map((label, index) => ({ index, n: /time|date|http/.test(label) ? 0 : distinct(index) })).sort((a, b) => b.n - a.n)[0]?.index ?? named ?? 0;
  const startedAt = column(labels, /^timestamp$/, /received date|^date$|order date|enquiry date|created/, /date/);
  return { sheet: sheet.name, header, reference, startedAt, title: column(labels, /^(customer|client) name$/, /customer|client/, /^name$/, /title/), person: column(labels, /^assigned (to|by)$/, /^(crm|crm name|doer|employee|sales person|salesperson)( name)?$/, /assigned/) };
}
function suggestHistory(sheets: readonly MigrationSheet[], leads: MigrationLeads): MigrationHistory {
  const home = sheets.find((sheet) => sheet.name === leads.sheet)!;
  const find = recordFinder(home.rows.slice(leads.header + 1).map((row) => migrationText(row[leads.reference])).filter(Boolean));
  let best: { history: Extract<MigrationHistory, { kind: "rows" }>; rows: number } | null = null;
  for (const sheet of sheets) {
    if (sheet.name === leads.sheet) continue;
    const header = migrationHeader(sheet); const labels = headerOf(sheet, header).map(norm);
    const at = column(labels, /^timestamp$/, /^(date|call date|follow up date|followup date)$/); const references = labels.flatMap((label, index) => /reference|order no|ticket|lead id/.test(label) ? [index] : []);
    if (at === null || !references.length) continue;
    const body = sheet.rows.slice(header + 1);
    const scored = references.map((reference) => ({ reference, rows: body.filter((row) => { const text = migrationText(row[reference]); return text && find(text) !== null; }).length })).sort((a, b) => b.rows - a.rows)[0]!;
    const repeated = new Set(body.map((row) => find(migrationText(row[scored.reference]))).filter(Boolean)).size;
    const stage = column(labels, /^(work )?stage$/, /stage/); const status = column(labels, /^status$/, /^(call )?status\b/, /result|outcome/);
    if (scored.rows < 2 || (stage === null && status === null) || (scored.rows === repeated && stage === null)) continue;
    if (!best || scored.rows > best.rows) best = { rows: scored.rows, history: { kind: "rows", sheet: sheet.name, header, reference: scored.reference, at, stage, status,
      person: column(labels, /name of crm/, /^(doer|crm|employee|followed by)( name)?$/, /following up/), remark: column(labels, /^remarks?$/, /remark|comment|note/), nextDate: column(labels, /call at a later time|next (follow ?up|call)|scheduled date/) } };
  }
  return best?.history ?? (migrationBlocks(home, leads.header).length ? { kind: "blocks" } : { kind: "none" });
}

/** Reads the file's layout. Everything it chooses can be changed on the page. */
export function suggestMigration(sheets: readonly MigrationSheet[], target: MigrationTarget, previous?: Partial<MigrationMapping> | null): MigrationMapping {
  const fits = (sheet: string, header: number, columns: readonly (number | null)[]) => { const found = sheets.find((item) => item.name === sheet); return Boolean(found && columns.every((index) => index === null || (found.rows[header]?.length ?? 0) > index)); };
  const old = previous?.leads && previous.history && fits(previous.leads.sheet, previous.leads.header, [previous.leads.reference, previous.leads.startedAt, previous.leads.title, previous.leads.person])
    && (previous.history.kind !== "rows" || fits(previous.history.sheet, previous.history.header, [previous.history.reference, previous.history.at, previous.history.stage, previous.history.status])) ? previous : null;
  const candidates = sheets.filter((sheet) => sheet.rows.length > 1).map((sheet) => {
    const leads = suggestLeads(sheet); const body = sheet.rows.slice(leads.header + 1);
    const values = body.map((row) => migrationText(row[leads.reference])).filter(Boolean); const labels = headerOf(sheet, leads.header);
    const named = /ref|order|ticket|lead|enquir|number|no\b|id\b/i.test(labels[leads.reference] ?? "");
    return { leads, score: new Set(values).size >= values.length * 0.98 && !LEFT.test(values[0] ?? "") && named ? values.length * (leads.startedAt !== null ? 1 : 0.5) * (leads.title !== null ? 1 : 0.5) : 0 };
  }).sort((a, b) => b.score - a.score);
  const leads = old?.leads ?? candidates[0]?.leads ?? suggestLeads(sheets[0]!);
  const history = old?.history ?? suggestHistory(sheets, leads);
  const layout = { leads, history, afternoon: false };
  const nexts = readFile(sheets, layout).entries.flatMap((entry) => entry.next && history.kind === "rows" ? [hourOf(entry.next)] : []);
  const afternoon = old?.afternoon ?? (nexts.length > 20 && nexts.filter((hour) => hour >= 1 && hour <= 7).length > nexts.length * 0.05);
  return { leads, history, afternoon, rules: suggestMigrationRules(target, migrationStatuses(sheets, layout), old?.rules), people: suggestMigrationPeople(target, migrationNames(sheets, layout), old?.people),
    openOwner: old?.openOwner && target.people.some((person) => person.id === old.openOwner && person.active) ? old.openOwner : "", orphans: old?.orphans ?? "", perDay: old?.perDay ?? 10, endings: old?.endings ?? {} };
}

// ---- The plan --------------------------------------------------------------------------------------------------------

const YES = /^(yes|true|1)$/i;
function answersFor(step: MigrationStep, cells: Entry["cells"], people: MigrationMapping["people"], skip: string | null, next: string | null): Record<string, unknown> {
  const answers: Record<string, unknown> = {};
  for (const field of step.fields) {
    if (field.key === skip || ["section_header", "divider", "file", "signature"].includes(field.type)) continue;
    const name = norm(field.label);
    const match = cells.find((item) => norm(item.label) === name) ?? (name.length >= 8 ? cells.find((item) => { const label = norm(item.label); return label.length >= 8 && (label.includes(name) || name.includes(label)); }) : undefined);
    const text = migrationText(match?.cell);
    if ((field.type === "datetime" || field.type === "date") && /follow/.test(name) && next) { answers[field.key] = field.type === "date" ? next.slice(0, 10) : next.slice(0, 16); continue; }
    if (!match || !text || /^(na|n\/a|-)$/i.test(text) && field.type !== "checkbox") continue;
    if (field.type === "date" || field.type === "datetime") { const at = migrationDate(match.cell); if (at) answers[field.key] = field.type === "date" ? at.slice(0, 10) : at.slice(0, 16); }
    else if (field.type === "user_dropdown") { const id = people[text]; if (id) answers[field.key] = id; }
    else if (field.type === "phone") { const digits = text.replace(/\.0$/, "").replace(/[^\d+]/g, ""); if (digits.length >= 8 && digits.length <= 16) answers[field.key] = digits; }
    else if (field.type === "number" || field.type === "currency" || field.type === "decimal") { const amount = Number(text.replace(/[₹,\s]/g, "")); if (Number.isFinite(amount)) answers[field.key] = amount; }
    else if (field.type === "checkbox" && !field.options.length) answers[field.key] = YES.test(text);
    else if (field.options.length) {
      if (field.type === "checkbox" || field.type === "multiselect") { const chosen = field.options.filter((option) => norm(text) === norm(option.label) || (norm(option.label).length > 3 && norm(text).includes(norm(option.label)))).map((option) => option.value); if (chosen.length) answers[field.key] = chosen; }
      else { const option = field.options.find((item) => norm(item.label) === norm(text)); if (option) answers[field.key] = option.value; }
    } else if (["text", "textarea", "email", "url"].includes(field.type)) answers[field.key] = text.slice(0, 4000);
  }
  return answers;
}

export function planMigration(sheets: readonly MigrationSheet[], target: MigrationTarget, mapping: MigrationMapping, now: Date): MigrationPlan {
  const file = readFile(sheets, mapping); const leftovers = [...file.leftovers]; const issues: MigrationIssue[] = []; const blockers = new Set<string>();
  const byKey = new Map(target.steps.map((step) => [step.key, step])); const activePeople = new Set(target.people.filter((person) => person.active).map((person) => person.id));
  const chains = new Map<string, { steps: string[]; loop: number }>();
  const chain = (key: string) => { let found = chains.get(key); if (!found) chains.set(key, found = migrationChain(target, key)); return found; };
  const first = firstWorkStep(target); const start = startStep(target);
  if (!first) blockers.add("This workflow has no step a person does.");
  const byLead = new Map<string, Entry[]>(); const orphans = new Map<string, Entry[]>();
  for (const entry of file.entries) { const home = entry.key.startsWith("\u0000") ? orphans : byLead; const key = entry.key.replace("\u0000", ""); const list = home.get(key) ?? []; list.push(entry); home.set(key, list); }

  const leads: Lead[] = [...file.leads];
  if (orphans.size) {
    const rows = [...orphans.values()].reduce((sum, list) => sum + list.length, 0);
    if (!mapping.orphans) blockers.add(`Choose what happens to ${rows} entries whose record is not in the records sheet.`);
    for (const [key, list] of orphans) {
      const text = `${key} · ${list.length} ${list.length === 1 ? "entry" : "entries"}, last "${list.at(-1)!.status || "no status"}"`;
      issues.push({ kind: "orphan", key, text });
      if (mapping.orphans === "create" && key) { leads.push({ key, row: list[0]!.row!, startedAt: null, title: key, person: list.find((entry) => entry.person)?.person ?? "", cells: [] }); byLead.set(key, list); }
      else for (const entry of list) leftovers.push({ reason: `${key || "This reference"} is not in the records sheet`, row: entry.row! });
    }
  }

  const records: MigrationRecord[] = []; const counts = { open: 0, won: 0, lost: 0, other: 0, openByStep: {} as Record<string, number> };
  const waiting: { index: number; person: string | null; recent: string }[] = []; const nowText = migrationDate(new Date(now.getTime() + 5.5 * 3_600_000))!;
  const unknownRules = new Map<string, string>(); let entryCount = 0; let unowned = 0;
  for (const lead of leads) {
    const own = file.leads.includes(lead);
    const entries = [...(byLead.get(lead.key) ?? [])].sort((a, b) => (a.at ?? "").localeCompare(b.at ?? "") || a.order - b.order);
    const firstAt = entries.find((entry) => entry.at)?.at ?? null;
    let startedAt = lead.startedAt ?? firstAt;
    if (!startedAt) { issues.push({ kind: "date", key: lead.key, text: `${lead.key} has no date. Today is used.` }); startedAt = nowText; }
    if (firstAt && firstAt < startedAt) startedAt = firstAt;
    const person = mapping.people[lead.person] || null;
    const visits: MigrationVisit[] = []; const seen = new Map<string, number>(); const endings = new Set<string>(); let held: string[] = [];
    let last: { rule: MigrationRule; main: string; entry: Entry; text: string; person: string | null } | null = null; let open: Entry | null = null; let main = first; let at = startedAt;
    for (const entry of entries) {
      if (entry.open) { open ??= entry; continue; }
      entryCount += 1;
      const rule = mapping.rules[migrationRuleKey(entry.stage, entry.status)];
      if (!rule) { unknownRules.set(migrationRuleKey(entry.stage, entry.status), `${entry.stage} · ${entry.status || "no status"}`); continue; }
      const doer = entry.person || lead.person; const doerId = mapping.people[doer] || null;
      at = entry.at && entry.at > at ? entry.at : at;
      const text = [`${entry.stage}${entry.status ? ` · ${entry.status}` : ""}`, doer && !doerId ? `Done by ${doer}` : "", entry.remark].filter(Boolean).join("\n");
      if (rule.then.startsWith("end:")) endings.add(rule.then.slice(4));
      if (rule.step && byKey.has(rule.step)) {
        main = rule.step; const visit = seen.get(main) ?? 0; seen.set(main, visit + 1);
        const key = chainStep(chain(main), visit); const step = byKey.get(key)!; const route = routeField(step);
        const answers = answersFor(step, entry.cells, mapping.people, route?.key ?? null, entry.next);
        if (route && rule.answer && route.options.some((option) => option.value === rule.answer)) answers[route.key] = rule.answer;
        visits.push({ step: key, at, person: doerId, outcome: entry.status.slice(0, 200) || null, remark: [...held, text].join("\n\n") || null, answers });
        held = [];
      } else held.push(text);
      last = { rule, main, entry, text, person: doerId };
    }
    const rows = [...(own ? [lead.row] : []), ...entries.flatMap((entry) => entry.row ? [entry.row] : [])];
    // Two different endings in one record: the newest counts, unless the page chose the other.
    const chosen = mapping.endings[lead.key];
    if (endings.size > 1) issues.push({ kind: "endings", key: lead.key, text: `${lead.key}: ${entries.filter((entry) => mapping.rules[migrationRuleKey(entry.stage, entry.status)]?.then.startsWith("end:")).map((entry) => `${entry.status} (${(entry.at ?? "").slice(0, 10)})`).join(", ")}`, options: [...endings] });
    let state: MigrationState;
    const ending = open ? null : chosen && endings.has(chosen) ? chosen : last?.rule.then.startsWith("end:") ? last.rule.then.slice(4) : null;
    if (ending) {
      state = { kind: "ended", step: ending, at, person: last!.person, remark: held.join("\n\n") || null };
      const outcome = byKey.get(ending)?.outcome; if (outcome === "won" || outcome === "lost") counts[outcome] += 1; else counts.other += 1;
    } else {
      const goal = open ? mapping.rules[migrationRuleKey(open.stage, open.status)]?.step || [...Object.entries(mapping.rules)].find(([key]) => key.startsWith(`${norm(open!.stage)}\u0001`))?.[1].step || suggestStages(target, [open.stage]).get(open.stage)?.step || main
        : last?.rule.then.startsWith("step:") ? last.rule.then.slice(5) : last ? last.main : first;
      const step = chainStep(chain(goal), seen.get(goal) ?? 0);
      const wanted = mapping.people[open?.person || lead.person] || null; const owner = wanted && activePeople.has(wanted) ? wanted : mapping.openOwner || null;
      if (!owner) { unowned += 1; issues.push({ kind: "owner", key: lead.key, text: `${lead.key} is open and ${lead.person || "nobody"} is not active in JewelOS.` }); }
      if (held.length && visits.length) { const tail = visits.pop()!; visits.push({ ...tail, remark: [tail.remark, ...held].filter(Boolean).join("\n\n") }); held = []; }
      const due = open?.next ?? last?.entry.next ?? null;
      state = { kind: "open", step, person: owner, due: due && due > nowText ? due : null };
      if (!state.due) waiting.push({ index: records.length, person: owner, recent: at });
      counts.open += 1; counts.openByStep[step] = (counts.openByStep[step] ?? 0) + 1;
    }
    const startAnswers = start ? answersFor(start, lead.cells, mapping.people, null, null) : {};
    if (start && person) for (const field of start.fields) if (field.type === "user_dropdown" && answerMissing(startAnswers, field.key) && /assign|crm|employee/i.test(field.label)) startAnswers[field.key] = person;
    const note = [lead.person && !person ? `Assigned to ${lead.person}` : "", state.kind === "open" && held.length ? held.join("\n\n") : ""].filter(Boolean).join("\n") || null;
    records.push({ key: lead.key, title: (lead.title || lead.key).slice(0, 200), startedAt, person, start: { answers: startAnswers, remark: note }, visits, state, rows });
  }
  if (unowned) blockers.add(`Under People, choose who takes ${unowned} open ${unowned === 1 ? "record" : "records"} whose employee is not active in JewelOS.`);
  for (const [key, text] of unknownRules) issues.push({ kind: "rule", key, text });
  if (unknownRules.size) blockers.add(`${unknownRules.size} statuses are not matched yet.`);
  if (!records.length) blockers.add("No records were found. Check the records sheet and its reference column.");

  // Overdue and undated work is shared out over the coming days, the most recently handled first.
  const given = new Map<string, number>(); const today = nowText.slice(0, 10);
  for (const item of waiting.sort((a, b) => b.recent.localeCompare(a.recent))) {
    const place = given.get(item.person ?? "") ?? 0; given.set(item.person ?? "", place + 1);
    const day = new Date(Date.parse(`${today}T00:00:00Z`) + (1 + Math.floor(place / Math.max(1, mapping.perDay))) * 86_400_000).toISOString().slice(0, 10);
    const record = records[item.index]!;
    if (record.state.kind === "open") records[item.index] = { ...record, state: { ...record.state, due: `${day}T19:00:00.000+05:30` } };
  }
  return { records, leftovers, rowCount: file.rowCount, entryCount, counts, issues, blockers: [...blockers] };
}
const answerMissing = (answers: Record<string, unknown>, key: string) => answers[key] === undefined || answers[key] === "";

/** Chunks for the server, by size: a record with a long history is large. */
export function* migrationChunks<T>(items: readonly T[], most = 200, bytes = 700_000): Generator<{ first: number; items: T[] }> {
  let chunk: T[] = []; let size = 0; let first = 1;
  for (const item of items) {
    const length = JSON.stringify(item).length * 1.3;
    if (chunk.length && (chunk.length >= most || size + length > bytes)) { yield { first, items: chunk }; first += chunk.length; chunk = []; size = 0; }
    chunk.push(item); size += length;
  }
  if (chunk.length) yield { first, items: chunk };
}
