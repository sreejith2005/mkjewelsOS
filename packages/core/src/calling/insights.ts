/**
 * Reading a call's transcript without an AI model (JewelOS Calling, migration 0590). Fixed rules in Hindi, Hinglish
 * and English find what the client said: interested or not, a visit and when, call back, wrong number, price or
 * budget, already bought. Used by the call-insights worker after the recording is turned into text; no tokens are
 * spent here. Dependency-free on purpose: the Edge Function imports this file directly.
 */

export type InsightInterest = "hot" | "warm" | "cold" | "not_interested" | "unknown";
export type InsightOutcome = "connected" | "call_back" | "wrong_number" | "unknown";
export type InsightSignal =
  | "interested" | "visit" | "details" | "price" | "not_interested" | "not_now" | "call_back" | "busy"
  | "wrong_number" | "budget" | "already_bought";

export type CallInsight = Readonly<{
  interest: InsightInterest;
  outcome: InsightOutcome;
  visitIntent: boolean;
  /** The day or time the client named for a visit, as said ("kal", "Sunday", "shaam"). */
  visitWhen: string | null;
  signals: readonly InsightSignal[];
  /** Up to three short lines of what the client said that the reading is based on. */
  evidence: readonly string[];
  summary: string;
}>;

// Phrases are matched on lower-cased text with punctuation removed. Devanagari and the Latin spellings people use
// for Hinglish are both listed. Longer phrases first where one contains another.
const PHRASES: Readonly<Record<InsightSignal, readonly string[]>> = {
  not_interested: [
    "not interested", "no interest", "no need", "dont need", "don't need", "do not need", "dont call", "don't call", "do not call",
    "nahi chahiye", "nahin chahiye", "nai chahiye", "nahi chaiye", "nahi chahie", "zarurat nahi", "jarurat nahi", "zaroorat nahi",
    "interest nahi", "interested nahi", "call mat karo", "call mat karna", "phone mat karo", "mat karo call", "band karo",
    "नहीं चाहिए", "नहीं चाहिये", "ज़रूरत नहीं", "जरूरत नहीं", "रुचि नहीं", "इंटरेस्ट नहीं", "कॉल मत", "फोन मत",
  ],
  already_bought: ["already bought", "already purchased", "le liya", "le li hai", "kharid liya", "kharid li", "ले लिया", "ले ली", "खरीद लिया", "खरीद ली"],
  not_now: [
    "not now", "next time", "later dekhenge", "baad mein dekhenge", "abhi nahi", "abhi nahin", "abhi nai", "dekhte hain", "soch ke batata",
    "soch kar batata", "sochenge", "अभी नहीं", "बाद में देखेंगे", "सोच के बताता", "सोचकर बताता", "देखते हैं",
  ],
  wrong_number: ["wrong number", "galat number", "number galat", "गलत नंबर", "रॉन्ग नंबर", "no such person", "yahan koi nahi"],
  call_back: [
    "call back", "call me later", "call later", "baad mein call", "baad me call", "thodi der mein call", "shaam ko call", "kal call karo",
    "बाद में कॉल", "बाद में फोन", "थोड़ी देर में",
  ],
  busy: ["busy hoon", "busy hu", "abhi busy", "meeting mein", "meeting me hoon", "driving", "gaadi chala", "व्यस्त हूँ", "बिजी हूँ", "मीटिंग में"],
  budget: ["mehenga", "mehnga", "bahut costly", "too costly", "expensive", "budget nahi", "budget kam", "out of budget", "महंगा", "बजट"],
  visit: [
    "i will come", "i'll come", "will come", "will visit", "come to the store", "come to store", "aaunga", "aaungi", "aaenge", "aayenge",
    "aa jaunga", "aa jaungi", "aa jayenge", "aate hain", "visit karunga", "visit karungi", "visit karenge", "dekhne aa", "showroom aa", "store aa",
    "आऊंगा", "आऊँगा", "आऊंगी", "आऊँगी", "आएंगे", "आएँगे", "आ जाऊंगा", "आ जाऊँगा", "आ जाएंगे", "देखने आ", "शोरूम आ",
  ],
  details: [
    "send details", "send me details", "send photos", "send pictures", "share details", "whatsapp karo", "whatsapp kar do", "whatsapp pe bhejo",
    "details bhejo", "details bhej do", "photo bhejo", "photos bhejo", "pic bhejo", "catalogue bhejo", "catalog bhejo",
    "भेज दो", "भेजो", "फोटो भेज", "व्हाट्सएप कर",
  ],
  price: ["price", "rate kya", "rate batao", "kitne ka", "kitne ki", "kitna hai", "kya rate", "making charge", "discount", "offer kya", "कितने का", "कितने की", "रेट", "डिस्काउंट"],
  interested: [
    "interested", "i am interested", "i like", "liked it", "pasand aaya", "pasand aayi", "pasand hai", "accha hai", "achha hai", "book kar",
    "booking", "order kar", "reserve kar", "rakh do", "rakh lo", "पसंद आया", "पसंद आई", "पसंद है", "अच्छा है", "बुक कर",
  ],
};

const VISIT_WHEN: readonly string[] = [
  "today", "tomorrow", "day after", "this weekend", "weekend", "sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday",
  "evening", "morning", "aaj", "kal", "parso", "parson", "shaam", "subah", "dopahar", "itwar", "ravivar", "somvar", "shanivar",
  "आज", "कल", "परसों", "शाम", "सुबह", "रविवार", "सोमवार", "शनिवार",
];

// A word just before a phrase that turns it around ("not interested" is listed; "interested nahi" too).
const NEGATIONS = ["not", "no", "nahi", "nahin", "nai", "mat", "na", "नहीं", "मत", "ना"];

function normalize(text: string): string {
  return text.toLowerCase().replace(/[’']/g, "'").replace(/[^\p{L}\p{M}\p{N}' ]+/gu, " ").replace(/\s+/g, " ").trim();
}

/** Lines of a transcript, so one line saying "no" does not cancel another saying "yes". */
export function transcriptLines(transcript: string): string[] {
  return transcript.split(/(?<=[.!?।|\n])\s+|\n+/).map((line) => line.trim()).filter(Boolean);
}

function hasPhrase(line: string, phrase: string): boolean {
  return ` ${line} `.includes(` ${phrase} `);
}

/** "not interested" / "interested nahi": a negation just before or after the phrase. */
function negatedAround(line: string, phrase: string): boolean {
  const words = line.split(" ");
  const parts = phrase.split(" ");
  for (let i = 0; i + parts.length <= words.length; i += 1) {
    if (parts.every((part, j) => words[i + j] === part)) {
      const before = words.slice(Math.max(0, i - 2), i);
      const after = words.slice(i + parts.length, i + parts.length + 2);
      if ([...before, ...after].some((word) => NEGATIONS.includes(word))) return true;
    }
  }
  return false;
}

const POSITIVE: ReadonlySet<InsightSignal> = new Set(["interested", "visit", "details", "price"]);

/** What the client said, read by fixed rules. A transcript too short to read is "unknown". */
export function readCallTranscript(transcript: string): CallInsight {
  const lines = transcriptLines(transcript);
  const found = new Set<InsightSignal>();
  const evidence: string[] = [];
  let visitWhen: string | null = null;
  for (const raw of lines) {
    const line = normalize(raw);
    if (!line) continue;
    let matched = false;
    for (const [signal, phrases] of Object.entries(PHRASES) as [InsightSignal, readonly string[]][]) {
      for (const phrase of phrases) {
        const normalized = normalize(phrase);
        if (!hasPhrase(line, normalized)) continue;
        // A positive phrase with a negation next to it means the opposite.
        if (POSITIVE.has(signal) && negatedAround(line, normalized)) found.add(signal === "visit" ? "not_now" : "not_interested");
        else found.add(signal);
        matched = true;
        break;
      }
    }
    if (found.has("visit") && !visitWhen) visitWhen = VISIT_WHEN.find((word) => hasPhrase(line, normalize(word))) ?? null;
    if (matched && evidence.length < 3) evidence.push(raw.length > 140 ? `${raw.slice(0, 137)}…` : raw);
  }

  const words = normalize(transcript).split(" ").filter(Boolean).length;
  const outcome: InsightOutcome = found.has("wrong_number") ? "wrong_number"
    : found.has("call_back") || (found.has("busy") && words < 40) ? "call_back"
    : words >= 8 ? "connected" : "unknown";

  let interest: InsightInterest = "unknown";
  if (outcome === "wrong_number") interest = "unknown";
  else if (found.has("not_interested") || found.has("already_bought")) interest = found.has("visit") ? "warm" : "not_interested";
  else if (found.has("visit")) interest = "hot";
  else if (found.has("interested") || found.has("details") || found.has("price")) interest = found.has("budget") || found.has("not_now") ? "cold" : "warm";
  else if (found.has("not_now") || found.has("budget")) interest = "cold";

  const parts: string[] = [];
  if (interest === "hot") parts.push(visitWhen ? `Plans to visit (${visitWhen})` : "Plans to visit");
  else if (interest === "warm") parts.push("Interested");
  else if (interest === "cold") parts.push("Not now");
  else if (interest === "not_interested") parts.push(found.has("already_bought") ? "Already bought" : "Not interested");
  if (found.has("details")) parts.push("asked for details");
  if (found.has("price")) parts.push("asked about price");
  if (found.has("budget")) parts.push("price or budget concern");
  if (outcome === "call_back") parts.push("asked to call back");
  if (outcome === "wrong_number") parts.push("Wrong number");
  const summary = parts.length ? `${parts.join("; ")}.` : words < 8 ? "Too little was said to read." : "Nothing clear about interest was said.";
  const signals = [...found].sort();
  return { interest, outcome, visitIntent: found.has("visit") && interest === "hot", visitWhen: interest === "hot" ? visitWhen : null, signals, evidence, summary };
}

/** The AI reading's interest in words, for the insights screen. */
export function insightInterestLabel(interest: InsightInterest | null | undefined): string {
  switch (interest) {
    case "hot": return "Hot";
    case "warm": return "Interested";
    case "cold": return "Not now";
    case "not_interested": return "Not interested";
    default: return "Unclear";
  }
}
