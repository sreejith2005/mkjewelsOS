/**
 * AI suggestions for Clean up data (migration 0462, owner 2026-11-30).
 *
 * The customer-std-ai Edge Function hands one batch of spellings, as
 * customer_std_ai_start returns them, to the model with the prompt built here,
 * and parses the reply with parseStdAiReply. The database checks every answer
 * again (customer_std_ai_finish); nothing changes until a person approves.
 * Only spellings, counts, sheet names and the field's correct values are sent:
 * never a customer's name, phone or notes.
 */

export type StdAiValue = Readonly<{ code: string; label: string; kind: string | null; path: string | null }>;

export type StdAiItem = Readonly<{
  input_key: string;
  customers: number;
  answers: number;
  status: string;
  examples: readonly string[];
  sheets: readonly string[];
  candidates: readonly StdAiValue[];
  similar: readonly StdAiValue[];
}>;

export type StdAiBatch = Readonly<{
  run_id: string | null;
  field: string;
  label?: string;
  policy?: "place" | "reference";
  domain?: string;
  sensitive?: boolean;
  multi?: boolean;
  items: readonly StdAiItem[];
  values?: readonly StdAiValue[];
  left: number;
}>;

export type StdAiAnswer =
  | Readonly<{ input_key: string; action: "map"; code: string; confidence: number; reason: string }>
  | Readonly<{ input_key: string; action: "new"; label: string; kind: string | null; parent: string | null; confidence: number; reason: string }>
  | Readonly<{ input_key: string; action: "status"; status: "missing" | "invalid" | "ambiguous" | "other"; confidence: number; reason: string }>;

export const STD_AI_SURE = 0.9;

const PLACE_RULES = `This field holds places. The correct values are a hierarchy: country > state > district > city > locality (an area of a city).
- Map a spelling to the most specific place it names. "SOUTH MUMBAI" or "SION, MUMBAI" is a locality of Mumbai: map to that locality if it is listed, else action "new" with kind "locality" and parent the city's code. The city, state and country are filled in from the hierarchy, so never also map the city.
- A state or country written as a city (or the other way round) is still mapped to that place: the app moves it to the right field.
- Old and local names are the same place: Bombay = Mumbai, Bangalore = Bengaluru, Navi Mumbai and "Navimumbai" are one city.
- A new city needs its state (or its country if outside India) as parent; a new state needs its country; a new country has parent null. Use only parent codes from the lists you were given.
- Two different places in one answer ("MUMBAI, NASIK"), or a name shared by several places with no hint which one: status "ambiguous".
- A person's name, a company, "Test", single letters, numbers or anything that is not a place: status "invalid". Words meaning "not given" ("NA", "-", "no"): status "missing". A value that clearly belongs to another kind of field (a community, a product): status "other".`;

const REFERENCE_RULES = `This field holds a short list of correct values.
- Map spelling, case, spacing and plural differences, and obvious synonyms, to the listed value they mean.
- When several spellings mean a value that is not listed and it is a real value of this field, use action "new" with a clean label (Title Case, the commonest correct spelling). Give every spelling of that new value the same label.
- A place (city, state, country) written here: map it with its place code if one is listed, else status "other". Never guess a value that was not written.
- Not a value of this field (a person's name, "Test", single letters): status "invalid". Words meaning "not given": status "missing". Two values in one answer that cannot be told apart, or unclear: status "ambiguous".`;

/** The fixed system prompt (cached by the provider). */
export function stdAiSystemPrompt(): string {
  return `You clean up a jewellery retailer's customer database in India (MK Jewels, Mumbai and Ahmedabad).
Sales staff typed answers into Google Sheets and Forms, so one value is written many ways.
For each spelling you are given, say what it means. You only see the spelling, a few examples as written, how many customers wrote it and which sheet it came from.

Answer with JSON only: {"answers": [ ... ]}, one object per spelling, in this shape:
{"input_key": "<exactly as given>", "action": "map", "code": "<a code from the lists>", "confidence": 0.0-1.0, "reason": "<at most 12 words>"}
{"input_key": "...", "action": "new", "label": "<clean name>", "kind": "<for places: country|state|district|city|locality, else null>", "parent": "<code or null>", "confidence": 0.0-1.0, "reason": "..."}
{"input_key": "...", "action": "status", "status": "missing|invalid|ambiguous|other", "confidence": 0.0-1.0, "reason": "..."}

Rules:
- Use only codes that appear in the lists you were given (the field's values, or a spelling's "candidates" and "similar"). Never invent a code.
- Prefer an existing value over "new". Use "new" only for a real value missing from the lists.
- confidence is how sure you are that a careful person would agree: 0.95+ only when it is obvious (case, spacing, a clear typo, a well-known old name). Use 0.6-0.85 when you had to guess.
- Never decide anything about a person's community, religion or caste from a place, a name or anything else; only clean what was written in the community field itself.
- Keep reasons short and plain, in English.`;
}

function valueLine(value: StdAiValue): string {
  return `${value.code} = ${value.path ?? value.label}${value.kind ? ` (${value.kind})` : ""}`;
}

/** The user turn for one batch. */
export function stdAiUserPrompt(batch: StdAiBatch): string {
  const rules = batch.policy === "place" ? PLACE_RULES : REFERENCE_RULES;
  const values = (batch.values ?? []).map(valueLine).join("\n");
  const items = batch.items.map((item) => ({
    input_key: item.input_key,
    examples: item.examples.slice(0, 3),
    customers: item.customers,
    sheets: item.sheets.slice(0, 3),
    ...(item.candidates.length ? { candidates: item.candidates.map(valueLine) } : {}),
    ...(item.similar.length ? { similar: item.similar.map(valueLine) } : {}),
  }));
  return `Field: ${batch.label ?? batch.field}${batch.sensitive ? " (sensitive: clean only what was written)" : ""}${batch.multi ? " (each answer may hold several values separated by commas; each part is given separately)" : ""}
${rules}

Correct values of this field${batch.policy === "place" ? " (all countries and states, and the cities with most customers; more appear per spelling under similar)" : ""}:
${values || "(none yet: use \"new\" for the real values)"}

Spellings (${items.length}):
${JSON.stringify(items)}`;
}

const STATUSES = new Set(["missing", "invalid", "ambiguous", "other"]);
const KINDS = new Set(["country", "state", "district", "city", "locality"]);

function text(value: unknown, max: number): string | null {
  return typeof value === "string" && value.trim() ? value.trim().slice(0, max) : null;
}

/**
 * Reads the model's reply. Answers for spellings that were not asked, repeated
 * spellings and malformed entries are dropped; the database checks codes.
 */
export function parseStdAiReply(reply: string, asked: readonly string[]): StdAiAnswer[] {
  const start = reply.indexOf("{");
  const end = reply.lastIndexOf("}");
  if (start < 0 || end <= start) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(reply.slice(start, end + 1));
  } catch {
    return [];
  }
  const list = (parsed as { answers?: unknown } | null)?.answers;
  if (!Array.isArray(list)) return [];
  const open = new Set(asked);
  const out: StdAiAnswer[] = [];
  for (const raw of list as unknown[]) {
    if (!raw || typeof raw !== "object") continue;
    const entry = raw as Record<string, unknown>;
    const key = typeof entry.input_key === "string" ? entry.input_key : null;
    if (!key || !open.has(key)) continue;
    const confidence = typeof entry.confidence === "number" && Number.isFinite(entry.confidence) ? Math.min(Math.max(entry.confidence, 0), 1) : 0.5;
    const reason = text(entry.reason, 240) ?? "";
    if (entry.action === "map") {
      const code = text(entry.code, 120);
      if (!code || !code.includes(":")) continue;
      out.push({ input_key: key, action: "map", code, confidence, reason });
    } else if (entry.action === "new") {
      const label = text(entry.label, 80);
      const kind = text(entry.kind, 20);
      if (!label) continue;
      out.push({ input_key: key, action: "new", label, kind: kind && KINDS.has(kind) ? kind : null, parent: text(entry.parent, 120), confidence, reason });
    } else if (entry.action === "status" && typeof entry.status === "string" && STATUSES.has(entry.status)) {
      out.push({ input_key: key, action: "status", status: entry.status as "missing" | "invalid" | "ambiguous" | "other", confidence, reason });
    } else {
      continue;
    }
    open.delete(key);
  }
  return out;
}
