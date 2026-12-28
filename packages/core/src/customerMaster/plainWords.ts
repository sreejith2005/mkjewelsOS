/**
 * Recorded text in words that are easy to read (owner, 2026-12-28). For display only: what is stored never changes and
 * "Show as written" gives it back. Long capitals become normal text, a form's answers become question and answer.
 */

/** Short words that are written in capitals on purpose. */
const KEEP = new Set("CZ VVS VS SI IF CA IGI GIA HUID KT CT CTS GM GMS MM CM MK CRM FMS SMS OTP USA UAE UK US EU NRI ID GST PAN COD EMI VIP AD PM AM LLP DND TV PDF".split(" "));
/** Written in their own way whatever the capitals around them. */
const PROPER: Readonly<Record<string, string>> = Object.fromEntries(
  ("WhatsApp Instagram Facebook Google YouTube Gmail Zoho Runo India Indian Mumbai Ahmedabad Bandra Khar Andheri Juhu Surat Pune Delhi Diwali Navratri Christmas Eid Holi "
    + "January February April June July August September October November December Monday Tuesday Wednesday Thursday Friday Saturday Sunday I").split(" ").map((word) => [word.toLowerCase(), word]));
// "IF" is a diamond clarity, but far more often the word.
KEEP.delete("IF");

const letters = (text: string) => text.replace(/[^A-Za-z]/g, "");
/** Mostly capitals, and long enough to be a sentence or a word rather than a code. */
function shouts(text: string): boolean {
  const all = letters(text);
  if (all === "YES" || all === "NO") return true;
  return all.length >= 4 && letters(text).replace(/[a-z]/g, "").length / all.length >= 0.8;
}
/** A tag, an order or an item number: letters and digits together, such as BLE184676. */
const CODE = /^(?=[A-Z0-9/-]*\d)(?=[A-Z0-9/-]*[A-Z])[A-Z0-9/-]{4,}$/i;
/** "22kt" and "10gm" are words about the piece, not codes. */
const MEASURE = /^\d+(kt?|ct|cts|gms?|mm|cm|pcs?)$/i;

/** One word of a text in capitals. `names` are people and places known to the page, in the way to write them. */
function calmWord(word: string, names: ReadonlyMap<string, string>): string {
  return word.replace(/[A-Za-z0-9/&-]*[A-Za-z][A-Za-z0-9/&-]*/g, (part) => {
    if (/\d/.test(part) || KEEP.has(part)) return part;
    const lower = part.toLowerCase();
    return names.get(lower) ?? PROPER[lower] ?? lower;
  });
}
const nameMap = (names: readonly (string | null | undefined)[]) => new Map(names.flatMap((name) => (name ?? "").split(/[\s,]+/)).filter((part) => part.length > 2 && /^[A-Za-z]+$/.test(part)).map((part) => [part.toLowerCase(), part.charAt(0).toUpperCase() + part.slice(1).toLowerCase()]));

/** "LIKED THE NEW COLLECTION" as "Liked the new collection". Text already written normally stays as it is. */
export function calmText(text: string, names: readonly (string | null | undefined)[] = []): string {
  const known = nameMap(names);
  return text.split("\n").map((raw) => {
    // "Client_not_interested" is a stored choice, not a word people write.
    const line = raw.replace(/\b[A-Za-z]+(?:_[A-Za-z]+)+\b/g, (word) => word.replaceAll("_", " "));
    if (!shouts(line)) return line;
    const calm = line.split(/(\s+)/).map((word) => calmWord(word, known)).join("");
    // A sentence starts with a capital: at the beginning, and after a full stop or a question mark.
    return calm.replace(/(^[^A-Za-z0-9]*|[.!?]\s+)([a-z])/g, (_all, before: string, letter: string) => before + letter.toUpperCase());
  }).join("\n");
}
/** A person's name as people write it: "ASHA MEHTA" and "asha mehta" as "Asha Mehta"; a name in mixed letters is kept. */
export function calmName(name: string): string {
  const all = letters(name);
  if (!all || (all !== all.toUpperCase() && all !== all.toLowerCase()) || (all.length <= 2 && all === all.toUpperCase())) return name;
  return name.toLowerCase().replace(/(^|[\s.'(-])([a-z])/g, (_all, before: string, letter: string) => before + letter.toUpperCase());
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sept", "Oct", "Nov", "Dec"];
/** Dates typed as 26-12-2026 14:02 as "26 Dec, 2:02 pm"; the year is left out only beside a time in this year. */
function calmDates(text: string, today: string): string {
  return text.replace(/\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})(?:[ ,T]+(\d{1,2}):(\d{2})(?::\d{2})?(?:\s*([ap]m))?)?/gi, (all: string, d: string, m: string, y: string, h?: string, min?: string, half?: string) => {
    const month = MONTHS[Number(m) - 1];
    if (!month || Number(d) < 1 || Number(d) > 31) return all;
    if (h === undefined) return `${Number(d)} ${month} ${y}`;
    const hour = Number(h);
    if (hour > 23) return all;
    const time = half ? `${hour}:${min} ${half.toLowerCase()}` : `${hour % 12 || 12}:${min} ${hour < 12 ? "am" : "pm"}`;
    return `${Number(d)} ${month}${y === today.slice(0, 4) ? "" : ` ${y}`}, ${time}`;
  });
}

const words = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
/** The forms' long questions in a few words. A question not listed is shown as it was asked, without the capitals. */
const SHORT: readonly (readonly [RegExp, string | ((match: RegExpExecArray) => string)])[] = [
  [/\bcall at a later time\b/, "Call again"],
  [/\bsend (a )?message on whatsapp\b/, "WhatsApp message sent"],
  [/^(crm |staff |client )?remarks?$/, "Remark"],
  [/\bcome for product pickup\b/, "Coming for pickup"],
  [/\bcustomer requests to see more options\b/, "Asked what else they want to see"],
  [/\bfirst time enquiries on instagram\b/, "Asked the first Instagram questions"],
  [/\bassigned to the ([a-z]+) branch\b/, (match) => `Assigned to the ${match[1]!.charAt(0).toUpperCase()}${match[1]!.slice(1)} branch`],
  [/^assigned to sales ?person$/, "Assigned to"],
  [/^crm name$/, "CRM"],
  [/^demo call status\b/, "Demo call"],
  [/\bcustomer receive the product\b/, "Gets the product by"],
  [/\bcustomer want a box\b/, "Wants a box"],
  [/\bupdate the customer about the product ready\b/, "Told that it is ready by"],
  [/^type of appointment$/, "Appointment"],
];
function shortQuestion(question: string): string {
  const asked = words(question);
  for (const [wording, label] of SHORT) { const match = wording.exec(asked); if (match) return typeof label === "string" ? label : label(match); }
  return calmText(question).replace(/\s*\?$/, "?");
}
const NOTHING = /^(n\/?a|nil|null|none|not applicable|[-._\s]*)$/i;

export type NoteAnswer = Readonly<{ question: string; answer: string }>;
/** A remark as people read it. `answers` when a form wrote it, `text` otherwise; `changed` when the original reads differently. */
export type PlainNote = Readonly<{ answers: readonly NoteAnswer[]; text: string | null; changed: boolean }>;

/** Reads "- QUESTION: ANSWER" lines, as the calling and visit forms write them. Unanswered questions are left out. */
export function plainNote(note: string, today: string, names: readonly (string | null | undefined)[] = []): PlainNote {
  const calm = (text: string) => calmDates(calmText(text.trim(), names), today);
  if (/^\s*-\s*[^:\n]{3,170}:/.test(note)) {
    const found: { question: string; answer: string }[] = [];
    // One question a line; some old rows have them behind each other.
    for (const line of note.split(/\n|\s(?=-\s+[A-Z][^:\n]{3,170}:)/)) {
      const match = /^\s*-\s*([^:]{3,170}?)\s*:\s*(.*)$/s.exec(line);
      if (match) found.push({ question: match[1]!, answer: match[2]! });
      else if (line.trim() && found.length) found.at(-1)!.answer += `\n${line.trim()}`;
    }
    const answers = found.filter((item) => !NOTHING.test(item.answer)).map((item) => ({ question: shortQuestion(item.question), answer: calm(item.answer) }));
    return { answers, text: null, changed: true };
  }
  const text = calm(note);
  return { answers: [], text, changed: text !== note.trim() };
}

export type Wanted = Readonly<{ words: string; codes: readonly string[] }>;
/** "BLE184676 ORD186411 OLD CHAIN" as the words "Old chain" and its codes; several things are separated by commas. */
export function wantedThings(value: string): readonly Wanted[] {
  const out: { words: string; codes: string[] }[] = [];
  for (const thing of value.split(/,\s+|;\s+/)) {
    const codes: string[] = [];
    const rest = thing.replace(/\(?\btag\s+([^\s)]+)\)?/gi, (_all, code: string) => { codes.push(code); return " "; })
      .split(/\s+/).filter((word) => { if (!CODE.test(word) || MEASURE.test(word)) return true; codes.push(word); return false; }).join(" ").trim();
    const text = /[A-Za-z]/.test(rest) ? calmText(rest) : "";
    const same = out.find((item) => item.words.toLowerCase() === text.toLowerCase());
    if (same) same.codes.push(...codes.filter((code) => !same.codes.includes(code)));
    else if (text || codes.length) out.push({ words: text, codes });
  }
  return out;
}

const DAY_MS = 86_400_000;
/** The day of an instant in India, YYYY-MM-DD; a plain day stays that day. */
export const indiaDayOf = (at: string): string => /^\d{4}-\d{2}-\d{2}$/.test(at) ? at : new Date(Date.parse(at) + 19_800_000).toISOString().slice(0, 10);
/** Whole days from `today` to that day: tomorrow is 1, yesterday is -1. */
export const daysAway = (at: string, today: string): number => Math.round((Date.parse(`${indiaDayOf(at)}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / DAY_MS);
/** "4 Nov 2026". */
export function plainDate(at: string): string {
  const [year, month, day] = indiaDayOf(at).split("-") as [string, string, string];
  return `${Number(day)} ${MONTHS[Number(month) - 1]} ${year}`;
}
/** A day still to come: "Today", "Tomorrow", "in 17 days", then the date. A day gone by is its date. */
export function nearDay(at: string, today: string): string {
  const away = daysAway(at, today);
  return away === 0 ? "Today" : away === 1 ? "Tomorrow" : away === -1 ? "Yesterday" : away > 1 && away <= 30 ? `in ${away} days` : plainDate(at);
}
