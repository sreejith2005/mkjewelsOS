// The form of an FMS step opens with what the call to its client already says (owner request 2026-12-28, migration 0655).
// Fixed rules, no AI: a question of the call's own form with the same wording comes first, then how the call went, its
// note and its next follow-up. Only a question that clearly asks for it is filled, every answer stays editable, and
// nothing is guessed: whether a client is interested comes only from what the caller saved.
import type { CallInterest, CallOutcome } from "../calling/calling.ts";
import { resolveFieldOptions, type FormMasterOption } from "./options.ts";
import type { FormAnswer, FormFieldDefinition, FormOption } from "./types.ts";

export type FmsStepCall = Readonly<{
  id: string;
  at: string;
  direction: "outbound" | "inbound";
  channel: "phone" | "whatsapp";
  answered: boolean;
  durationSeconds: number | null;
  outcome: CallOutcome | null;
  interest: CallInterest | null;
  notes: string | null;
  followUpAt: string | null;
  /** Who made the call, when it was not the signed-in person. */
  staff: string | null;
  /** The call's own form: question, type, the stored answer and how people read it. */
  answers: readonly Readonly<{ label: string; type: string; value: unknown; text: string | null }>[];
}>;

const words = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const CHOICE = new Set(["select", "radio"]);
const TEXT = new Set(["text", "textarea"]);
const NOT_REACHED: ReadonlySet<CallOutcome> = new Set(["no_answer", "busy", "switched_off", "not_reachable"]);
const NOT_REACHED_TEXT: Readonly<Partial<Record<CallOutcome, string>>> = { no_answer: "not answered", busy: "busy", switched_off: "switched off", not_reachable: "not reachable" };

const NOT_CONNECTED = /\b(not connect(ed)?|unable to connect|(could|did|can) ?(no|n) ?t connect|not reached|unanswered|not (answered|picked|received)|(did|does|is) not (pick|answer|receiv)\w*|no (answer|response))\b/;
/** Wordings of an option for each result, the exact one first. */
const OPTION_WORDS: Readonly<Record<string, readonly RegExp[]>> = {
  no_answer: [/\b(no answer|not answered|unanswered|not pick\w*|ringing)\b/, NOT_CONNECTED],
  busy: [/\bbusy\b/, NOT_CONNECTED],
  switched_off: [/\bswitch(ed)? off\b/, NOT_CONNECTED],
  not_reachable: [/\b(not reachable|unreachable|out of (reach|coverage|network))\b/, NOT_CONNECTED],
  wrong_number: [/\b(wrong|invalid|incorrect) (no|num|number)\b/],
  not_interested: [/^(client |customer )?not interested$/, /\bnot interested\b/],
  interested: [/^(client |customer )?interested$/],
  call_back: [/^(client |customer )?(call back|call later|asked to call( back)?( later)?|call back later|call back requested)$/],
  interested_follow_up: [/^interested.*\bfollow ?up\b/, /^follow ?up( required| needed)?$/],
  connected: [/^(call )?(connected|answered|picked( up)?|received)$/],
};

/** How the call went, as the option groups to look for: the most telling first. */
function results(call: FmsStepCall): readonly string[] {
  if (call.outcome) {
    if (NOT_REACHED.has(call.outcome) || call.outcome === "wrong_number") return [call.outcome];
    if (call.interest === "not_interested") return ["not_interested", "connected"];
    const interested = call.interest === "hot" || call.interest === "warm";
    if (call.outcome === "call_back") return [...(interested ? ["interested_follow_up"] : []), "call_back", "connected"];
    return [...(interested ? [call.followUpAt ? "interested_follow_up" : "interested", "interested"] : []), "connected"];
  }
  // No after-call sheet yet: only what the phone itself knows. A missed call, and WhatsApp (which does not say), prove nothing.
  if (call.channel !== "phone") return [];
  if (call.answered) return ["connected"];
  return call.direction === "outbound" ? ["no_answer"] : [];
}
const notReached = (call: FmsStepCall) => ["no_answer", "busy", "switched_off", "not_reachable"].includes(results(call)[0] ?? "");

function optionFor(options: readonly FormOption[], call: FmsStepCall): string | undefined {
  for (const result of results(call)) {
    for (const pattern of OPTION_WORDS[result] ?? []) {
      const matches = options.filter((option) => pattern.test(words(option.label)));
      // Exactly one option says it, or none: never the first of several.
      if (matches.length === 1) return matches[0]!.value;
      if (matches.length > 1) break;
    }
  }
  return undefined;
}

const ASKS_RESULT = /\b(status|outcome|result|response|disposition|call)\b/;
const ASKS_CONNECTED = /\b(connected|answer(ed)?|pick(ed)?|received)\b/;
const ASKS_REMARK = /^((call|client|customer|follow ?up|crm) )?(remarks?|notes?|comments?|feedback|conversation|discussion)( if any)?$/;
const ASKS_FOLLOW_UP = /\b(next (follow ?up|call)|follow ?up (date|on)|call back (date|on|time))\b/;
const ASKS_CALL_TIME = /^((date|time|date and time|date time) of (the )?call|call (date|time|date and time|date time)|called (on|at))$/;

/** India's clock, as a date or a date and time answer. */
function indiaAnswer(at: string, type: string): string | undefined {
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return undefined;
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(date);
  const part = (name: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === name)?.value;
  const day = `${part("year")}-${part("month")}-${part("day")}`;
  return type === "date" ? day : type === "datetime" ? `${day}T${part("hour")}:${part("minute")}` : undefined;
}

/** The call's own form asked the same question: its answer, when this question can hold it. */
function sameQuestion(field: FormFieldDefinition, options: readonly FormOption[], call: FmsStepCall): FormAnswer | undefined {
  const label = words(field.label);
  const matches = label ? call.answers.filter((answer) => words(answer.label) === label) : [];
  const found = matches.length === 1 ? matches[0]! : undefined;
  if (!found || found.value === null || found.value === undefined || found.value === "") return undefined;
  if (CHOICE.has(field.type)) {
    const wanted = [found.text, typeof found.value === "string" ? found.value : null].flatMap((text) => text ? [words(text)] : []);
    const same = options.filter((option) => wanted.includes(words(option.label)) || wanted.includes(words(option.value)));
    return same.length === 1 ? same[0]!.value : undefined;
  }
  if (TEXT.has(field.type)) return TEXT.has(found.type) || CHOICE.has(found.type) ? (found.text ?? "").trim() || undefined : undefined;
  if (found.type !== field.type) return undefined;
  if (["date", "datetime", "time", "user_dropdown", "branch_dropdown", "department_dropdown"].includes(field.type)) return typeof found.value === "string" ? found.value : undefined;
  if (["number", "currency"].includes(field.type)) return typeof found.value === "number" || typeof found.value === "string" ? found.value : undefined;
  return undefined;
}

/** What the call says when nobody wrote a note: only for a call that did not reach the client. */
function plainNote(call: FmsStepCall): string | undefined {
  if (!notReached(call)) return undefined;
  const when = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true }).format(new Date(call.at));
  return `Called ${when}: ${NOT_REACHED_TEXT[call.outcome ?? "no_answer"] ?? "not answered"}`;
}

/** The answers the step's form can open with. A question that already has an answer (`taken`) is left alone. */
export function fmsCallAnswers(fields: readonly FormFieldDefinition[], masters: readonly FormMasterOption[], call: FmsStepCall | null, now: Date, taken: Readonly<Record<string, unknown>> = {}): Record<string, FormAnswer> {
  const answers: Record<string, FormAnswer> = {};
  if (!call) return answers;
  for (const field of fields) {
    if (field.shown === false || field.editable === false || (taken[field.key] !== undefined && taken[field.key] !== null && taken[field.key] !== "")) continue;
    const label = words(field.label);
    const options = CHOICE.has(field.type) ? resolveFieldOptions(field, masters) : [];
    let value = sameQuestion(field, options, call);
    if (value === undefined && CHOICE.has(field.type)) {
      const yesNo = (["yes", "no"] as const).map((text) => options.find((option) => words(option.label) === text)?.value);
      if (options.length === 2 && yesNo[0] !== undefined && yesNo[1] !== undefined) {
        const first = results(call)[0];
        if (first && /\bcall\b/.test(label) && ASKS_CONNECTED.test(label) && !/\bnot\b/.test(label)) value = notReached(call) ? yesNo[1] : first === "wrong_number" ? undefined : yesNo[0];
      } else if (ASKS_RESULT.test(label)) value = optionFor(options, call);
    } else if (value === undefined && TEXT.has(field.type) && ASKS_REMARK.test(label)) value = call.notes?.trim() || plainNote(call);
    else if (value === undefined && (field.type === "date" || field.type === "datetime")) {
      if (ASKS_FOLLOW_UP.test(label)) value = call.followUpAt && new Date(call.followUpAt) > now ? indiaAnswer(call.followUpAt, field.type) : undefined;
      else if (ASKS_CALL_TIME.test(label)) value = indiaAnswer(call.at, field.type);
    }
    const limit = field.validation?.maxLength;
    if (typeof value === "string" && TEXT.has(field.type) && typeof limit === "number" && value.length > limit) value = value.slice(0, limit);
    if (value !== undefined) answers[field.key] = value;
  }
  return answers;
}
