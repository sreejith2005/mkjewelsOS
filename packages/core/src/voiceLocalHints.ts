/**
 * Free reading of a spoken task (owner, 2026-12-10: "only use credits on
 * complex tasks"). Most voice tasks are one short sentence - "count the
 * display stock by tomorrow 5 pm, urgent" - and need no AI model to become a
 * task. This reads the deadline words, the priority and the person, and keeps
 * what is left as the title. It reports `complex` when a note is long, lists
 * steps, names several people or is not in Latin script; only those notes are
 * worth the paid model.
 *
 * It only finds the deadline words. `resolveVoiceDeadline` still decides which
 * day they mean, exactly as it does for the model's answer.
 */
import type { VoiceTaskHints, VoiceTaskPriority } from "./voiceTaskDraft.ts";

export type LocalVoiceReading = Readonly<{
  hints: VoiceTaskHints;
  /** Long, several steps, several people or non-Latin script: worth the AI reader. */
  complex: boolean;
}>;

export type LocalVoiceContext = Readonly<{
  peopleNames: readonly string[];
}>;

const WEEKDAY = "(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)";
const MONTH = "(?:january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)";
const DAY_NUMBER = "(?:\\d{1,2}(?:st|nd|rd|th)?)";

/** Hindi and Hinglish words for days and times, said in an Indian English note. */
const HINGLISH: ReadonlyArray<readonly [RegExp, string]> = [
  [/\baaj raat\b/gi, "tonight"],
  [/\b(?:parso|parson|parsoon|parsho)\b/gi, "day after tomorrow"],
  [/\baaj\b/gi, "today"],
  [/\bkal\b/gi, "tomorrow"],
  [/\b(?:shaam|sham)\b/gi, "evening"],
  [/\b(?:subah|subha)\b/gi, "morning"],
  [/\b(?:dopahar|dopehar)\b/gi, "afternoon"],
  [/\braat\b/gi, "night"],
  [/\b(?:agle|agla|next)\s+(hafte|hafta)\b/gi, "next week"],
  [/\b(?:is|iss)\s+(hafte|hafta)\b/gi, "this week"],
];

/** Deadline day phrases, longest first so "day after tomorrow" beats "tomorrow". */
const DAY_PATTERNS: readonly RegExp[] = [
  /\bday after (?:tomorrow|tomorow|tommorow|tmrw)\b/i,
  new RegExp(`\\b(?:first|second|third|fourth|last) ${WEEKDAY} of (?:this|next) month\\b`, "i"),
  new RegExp(`\\b(?:start|beginning|middle|mid|end) of (?:the )?(?:this |next |coming )?(?:week|month|${MONTH})\\b`, "i"),
  /\b(?:end of (?:the )?day|eod)\b/i,
  /\b(?:in|after|within) (?:\d+|a|an|one|two|three|four|five|six|seven|ten) (?:days?|weeks?|months?|hours?|hrs?|minutes?|mins?)\b/i,
  new RegExp(`\\b(?:next|this|coming) ${WEEKDAY}\\b`, "i"),
  new RegExp(`\\b${WEEKDAY} (?:of )?(?:this|next) week\\b`, "i"),
  /\b(?:next|this|coming) (?:week|weekend|month)\b/i,
  new RegExp(`\\b${DAY_NUMBER} (?:of )?${MONTH}\\b`, "i"),
  new RegExp(`\\b${MONTH} ${DAY_NUMBER}\\b`, "i"),
  /\b\d{1,2}[/.-]\d{1,2}(?:[/.-]\d{2,4})?\b/i,
  /\b(?:today|tonight|tomorrow|tomorow|tommorow|tommorrow|tmrw)\b/i,
  new RegExp(`\\b${WEEKDAY}\\b`, "i"),
];

/** Time of day phrases. */
const TIME_PATTERNS: readonly RegExp[] = [
  /\b(?:half past|quarter past|quarter to) \d{1,2}(?: ?(?:am|pm))?\b/i,
  /\b\d{1,2}(?:[:.]\d{2})? ?(?:am|pm|a\.m\.|p\.m\.)(?: in the (?:morning|afternoon|evening))?/i,
  /\b\d{1,2}(?:[:.]\d{2})? ?o'?clock\b/i,
  /\b\d{1,2}(?:[:.]\d{2})? (?:in the )?(?:morning|afternoon|evening|night)\b/i,
  /\bat \d{1,2}(?:[:.]\d{2})?\b/i,
  /\b(?:in the |this )?(?:morning|afternoon|evening|noon|midnight)\b/i,
];

const HIGH_PRIORITY = /\b(?:urgent(?:ly)?|asap|as soon as possible|high priority|top priority|very important|jaldi|immediately|right away)\b/i;
const LOW_PRIORITY = /\b(?:low priority|no rush|no hurry|whenever (?:you can|possible)|when free)\b/i;
const MEDIUM_PRIORITY = /\b(?:medium priority|normal priority)\b/i;

/** Words that only lead into the instruction. */
const LEAD_INS: readonly RegExp[] = [
  /^(?:ok(?:ay)?|hi|hello|hey|so|please|pls|kindly|ji)\b[\s,]*/i,
  /^(?:can you|could you|i want you to|i need you to|you have to|you need to|need to|make sure (?:to|that)?|remember to|don'?t forget to)\b[\s,]*/i,
  /^(?:assign|give|create)(?: (?:a|this|the))?(?: task)?(?: to)?\b[\s,:]*/i,
  /^(?:task|new task)(?: for)?\b[\s,:]*/i,
  /^(?:ask|tell|remind)\b[\s,]*/i,
];
const TRAILERS = /[\s,]*(?:please|pls|thanks|thank you|ok(?:ay)?|karo|kar do|kardo|karna hai|kar dena|ji)[\s.!]*$/i;
const DANGLING = /(?:^|[\s,]+)(?:by|on|at|till|until|before|for|and|to|the|of|in|within|due|deadline|ko|se|tak)\s*$/i;
const CHECKLIST_CUES = /\b(?:first(?:ly)?|second(?:ly)?|third(?:ly)?|then|after that|next step|steps?|checklist|finally|lastly)\b|(?:^|\s)\d[.)]\s/g;

const collapse = (value: string) => value.replace(/\s+/g, " ").trim();

function take(text: string, patterns: readonly RegExp[]): { found: string[]; rest: string } {
  const found: string[] = [];
  let rest = ` ${text} `;
  for (const pattern of patterns) {
    const match = pattern.exec(rest);
    if (!match) continue;
    found.push(match[0].trim());
    rest = `${rest.slice(0, match.index)} ${rest.slice(match.index + match[0].length)}`;
  }
  return { found, rest: collapse(rest) };
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** People named in the note: a full name, or a first name only when that first name is unique. */
function namedPeople(text: string, peopleNames: readonly string[]): string[] {
  const firstCounts = new Map<string, number>();
  for (const name of peopleNames) {
    const first = name.trim().split(/\s+/)[0]?.toLowerCase();
    if (first) firstCounts.set(first, (firstCounts.get(first) ?? 0) + 1);
  }
  const found: string[] = [];
  for (const name of peopleNames) {
    const full = name.trim().toLowerCase();
    if (!full) continue;
    const first = full.split(/\s+/)[0] ?? "";
    const fullHit = new RegExp(`\\b${escapeRegExp(full)}\\b`, "i").test(text);
    const firstHit = first.length >= 3 && firstCounts.get(first) === 1 && new RegExp(`\\b${escapeRegExp(first)}\\b`, "i").test(text);
    if (fullHit || firstHit) found.push(name.trim());
  }
  return found;
}

function removeNames(text: string, names: readonly string[]): string {
  let rest = text;
  for (const name of names) {
    const full = name.toLowerCase();
    const first = full.split(/\s+/)[0] ?? "";
    rest = rest.replace(new RegExp(`\\b${escapeRegExp(full)}\\b(?:\\s+(?:ko|se|ji))?`, "gi"), " ");
    if (first.length >= 3) rest = rest.replace(new RegExp(`\\b${escapeRegExp(first)}\\b(?:\\s+(?:ko|se|ji))?`, "gi"), " ");
  }
  return collapse(rest);
}

function tidy(text: string): string {
  let rest = collapse(text.replace(/\s+([,.!?])/g, "$1"));
  for (let pass = 0; pass < 3; pass += 1) {
    for (const lead of LEAD_INS) rest = rest.replace(lead, "");
    rest = rest.replace(/^(?:to|that)\b[\s,]*/i, "");
    rest = rest.replace(TRAILERS, "").replace(DANGLING, "");
    rest = rest.replace(/^[\s,.:;-]+|[\s,:;-]+$/g, "");
  }
  return collapse(rest);
}

const sentenceCase = (value: string) => value ? value.charAt(0).toUpperCase() + value.slice(1) : value;

/** The first clause, at most 12 words: the title of a longer note. */
function shortTitle(text: string): string {
  const clause = text.split(/[.;!?]|,\s|\s(?:and then|so that|because|after that)\s/)[0] ?? text;
  const words = clause.trim().split(/\s+/);
  return words.slice(0, 12).join(" ");
}

/** Reads a spoken task without an AI model. Pure: the same words give the same task. */
export function readVoiceTaskLocally(transcript: string, context: LocalVoiceContext): LocalVoiceReading {
  const original = collapse(transcript);
  let text = ` ${original} `;
  for (const [pattern, english] of HINGLISH) text = text.replace(pattern, english);
  text = collapse(text);

  const people = namedPeople(text, context.peopleNames);
  const priority: VoiceTaskPriority | null = HIGH_PRIORITY.test(text) ? "high" : LOW_PRIORITY.test(text) ? "low" : MEDIUM_PRIORITY.test(text) ? "medium" : null;
  let rest = text.replace(HIGH_PRIORITY, " ").replace(LOW_PRIORITY, " ").replace(MEDIUM_PRIORITY, " ");

  const days = take(rest, DAY_PATTERNS);
  rest = days.rest;
  const times = take(rest, TIME_PATTERNS);
  // "tak" (until) and "tak ke" only joined the deadline to the task.
  rest = removeNames(times.rest, people).replace(/\btak(?: ke)?\b/gi, " ");

  const body = tidy(rest);
  const words = body ? body.split(/\s+/) : [];
  const long = words.length > 14 || body.length > 90;
  const title = sentenceCase(long ? tidy(shortTitle(body)) : body).slice(0, 200);
  const description = long ? sentenceCase(body).slice(0, 2_000) : "";

  const cues = original.toLowerCase().match(CHECKLIST_CUES)?.length ?? 0;
  const sentences = original.split(/[.!?]+\s/).filter((part) => part.trim()).length;
  const nonLatin = /[^\u0000-ɏ -⁯\s]/.test(original);
  const complex = nonLatin
    || original.split(/\s+/).length > 40
    || sentences >= 3
    || cues >= 2
    || people.length > 1
    || words.length < 2;

  return {
    hints: {
      title,
      description,
      assignee_hint: people.length === 1 ? people[0] ?? null : null,
      department_hint: null,
      date_expression: days.found.length ? days.found.join(" ").toLowerCase() : null,
      time_expression: times.found.length ? times.found.join(" ").toLowerCase() : null,
      priority,
      task_type: "delegation",
      checklist_items: [],
    },
    complex,
  };
}
