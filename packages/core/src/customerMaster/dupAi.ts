/**
 * AI suggestions for Review duplicates (migration 0538, owner 2026-12-11).
 *
 * Only on request: a person ticks cases no rule decides ("No rule fits" or a
 * rejected suggestion) and presses "Ask AI". The customer-dup-ai Edge Function
 * hands each batch, as customer_dup_ai_start returns it, to the model with the
 * prompt built here and parses the reply with parseDupAiReply. The database
 * checks every answer again (customer_dup_ai_finish) and stores it as a
 * suggestion: nothing is decided until a person accepts it.
 * Sent: the names, how they relate, the sheet a name came from, the city and
 * same/different flags. Never a phone number, customer code, address or email.
 */

export type DupAiOneNumberItem = Readonly<{
  id: string; kind: "one_number"; main_name: string | null; other_name: string | null; relation: string | null;
  other_name_sheet: string | null; names_on_this_number: number; client_or_lead: "client" | "lead"; city: string | null;
}>;
export type DupAiSameNameItem = Readonly<{
  id: string; kind: "same_name"; name_a: string | null; name_b: string | null; city_a: string | null; city_b: string | null;
  first_sheet_a: string | null; first_sheet_b: string | null; evidence: Readonly<Record<string, unknown>> | null;
  client_or_lead_a: "client" | "lead"; client_or_lead_b: "client" | "lead";
}>;
export type DupAiItem = DupAiOneNumberItem | DupAiSameNameItem;
export type DupAiBatch = Readonly<{ run_id: string | null; left_today: number; items: readonly DupAiItem[] }>;

export type DupAiSuggestion = "same" | "different" | "not_a_person" | "family" | "unsure";
export type DupAiAnswer = Readonly<{ id: string; suggestion: DupAiSuggestion; confidence: "high" | "low"; reason: string }>;

/** Cases a company may send in one India day (customer.dup_ai_daily_limit). */
export const DUP_AI_DAILY_LIMIT = 1000;
/** Cases in one model call (customer_dup_ai_start hands out at most this many). */
export const DUP_AI_BATCH = 40;

/**
 * A rough cost before asking, in US dollars: about 1,000 tokens of instructions
 * per call, about 70 tokens in and 45 out per case, at USD 3 / USD 15 per
 * million input / output tokens. The real tokens of each run are recorded.
 */
export function dupAiCostEstimate(cases: number): number {
  if (cases <= 0) return 0;
  const calls = Math.ceil(cases / DUP_AI_BATCH);
  const input = calls * 1000 + cases * 70;
  const output = cases * 45;
  return (input * 3 + output * 15) / 1_000_000;
}

export function dupAiSystemPrompt(): string {
  return `You help a jewellery retailer in India tidy its customer database. Each case is a possible duplicate the rules could not decide. Answer only from what is given; never invent facts.

Two kinds of case:
1. "one_number": one phone number was written down with two names: main_name (the customer) and other_name (also written with this number).
   - "same": the same person written differently (nickname, short form, spelling, a title, the same person's other name).
   - "family": a different person of the same household sharing the number (spouse, parent, child, sibling: often the same surname, or a woman's married or maiden surname).
   - "not_a_person": other_name is not a person (a shop, company, address, staff note, product, "self", "wife of", a date).
   - "different": an unrelated person (a reused or mistyped number, a salesperson's name, a reference).
2. "same_name": two customers with the same name and different numbers. evidence says, per field, whether both have it and it is "same" or "different", or "missing".
   - "same": one person with two numbers (only with real support: a same date of birth, anniversary, email or address, or a very rare full name with the same city).
   - "different": two people (common names, different cities, a conflicting date of birth/anniversary/email, or no support).

Indian names: surname often last; "Kumar", "Bhai", "Ben", "Devi" can be middle names or honorifics; Gujarati and Marwari families often share surnames (Shah, Mehta, Jain, Patel) so a shared surname alone does not make two people the same.

When the facts do not support an answer, say "unsure". Use confidence "high" only when the answer is clear.

Reply with JSON only: {"answers":[{"id":"<case id>","suggestion":"same|different|family|not_a_person|unsure","confidence":"high|low","reason":"<at most 20 words>"}]}. One answer per case, ids exactly as given. "family" and "not_a_person" are for one_number cases only.`;
}

export function dupAiUserPrompt(batch: DupAiBatch): string {
  return JSON.stringify({ cases: batch.items });
}

const SUGGESTIONS: readonly DupAiSuggestion[] = ["same", "different", "not_a_person", "family", "unsure"];

/** The answers of a reply for the given ids; anything else is dropped. */
export function parseDupAiReply(text: string, ids: readonly string[]): DupAiAnswer[] {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return [];
  let parsed: unknown;
  try { parsed = JSON.parse(text.slice(start, end + 1)); } catch { return []; }
  const list = (parsed as { answers?: unknown }).answers;
  if (!Array.isArray(list)) return [];
  const wanted = new Set(ids);
  const seen = new Set<string>();
  const answers: DupAiAnswer[] = [];
  for (const raw of list) {
    if (!raw || typeof raw !== "object") continue;
    const item = raw as Record<string, unknown>;
    const id = typeof item.id === "string" ? item.id : "";
    const suggestion = item.suggestion as DupAiSuggestion;
    if (!wanted.has(id) || seen.has(id) || !SUGGESTIONS.includes(suggestion)) continue;
    seen.add(id);
    answers.push({
      id, suggestion,
      confidence: item.confidence === "high" ? "high" : "low",
      reason: typeof item.reason === "string" ? item.reason.trim().slice(0, 300) : "",
    });
  }
  return answers;
}
