import { customerActivityTier } from "./activity";
import { visitResultLabel } from "./activityBrief";
import { callDurationLabel, type CustomerCallLog } from "./calls";
import { calmName, calmText, plainNote } from "./plainWords";

/**
 * A contact on the client's timeline as someone reads it (owner, 2026-12-29): what happened in a few plain words, what the
 * client said, and in one quiet line how, with whom and where. How it was recorded (form, process, sheet, neutral result)
 * is not said here: it opens under the entry. Rules only; the stored text never changes.
 */
export type TimelineLineEntry = Readonly<{
  occurred_at: string; channel: string; direction: string; purpose: string; outcome: string | null; result: string; successful: boolean; non_contact_reason: string | null;
  notes: string | null; staff: string | null; attended_by: string | null; branch: string | null; kind?: string | undefined; source: string; date_given?: boolean | undefined;
  products: readonly Readonly<{ code: string | null; category: string | null; interest: string }>[];
  follow_ups: readonly Readonly<{ status: string }>[]; appointments: readonly Readonly<{ status: string }>[];
  call?: CustomerCallLog | null; process_name?: string | null | undefined; fms_stage?: string | null | undefined;
  fms?: Readonly<{ name: string | null; reference: string | null; stage: string | null }> | null | undefined;
}>;
export type TimelineFact = Readonly<{ key: string; label: string; value: string }>;
export type TimelineLine = Readonly<{
  title: string;
  /** Milestones stand out; a try that did not reach them is quiet. */
  tone: "milestone" | "good" | "bad" | "quiet" | "plain";
  /** How a visit ended. */
  result: string | null;
  /** What the client said, or what was written about it. */
  said: string | null;
  products: readonly TimelineFact[];
  /** How long, with whom, where. */
  meta: readonly string[];
  /** A call or message about which nothing was written: several in a row are one line. */
  routine: boolean;
}>;

const PURPOSE: Readonly<Record<string, string>> = {
  enquiry: "Enquiry", offer: "Told about an offer", exhibition: "About an exhibition", kit: "Kept in touch", birthday: "Birthday wishes", anniversary: "Anniversary wishes",
  follow_up: "Follow-up", not_bought: "Asked why they did not buy", referral: "Referral", order: "Order", repair: "Repair", visit: "About a visit", purchase: "Purchase",
};
const words = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const clean = (text: string | null | undefined) => text?.replace(/\s+/g, " ").trim() || null;
/** The outcomes that only say whether the call went through. */
const THROUGH = /^(reached|answered|connected|contacted|completed|call log|neutral)$/;
const NOT_THROUGH = /^(not (contacted|answered|connected|reached)|un ?answered|missed|rejected|no answer|busy|not reachable)$/;
/** A remark that says no more than that nobody answered. */
const NO_NEWS = /^(rnr|nr|na|n a|dnp|not? (answer(ing|ed)?|pick(ing|ed)?( up)?|reachable|response|connected|contacted)|busy|ringing|switch(ed)? off|call (not )?(cut|connected|answered|received|picked)|did not (pick|answer).*|(phone|number|call)( is)? (busy|switched off|not reachable))$/;
const FIX: readonly (readonly [RegExp, string])[] = [[/exhibhition/gi, "exhibition"], [/followup/gi, "follow-up"]];
function sentence(text: string): string {
  let out = calmText(text.trim());
  // "Invited To Store" is a choice of a list: only its first word needs the capital.
  if (/^[A-Z][a-z]*([ -]+([A-Z][a-z]*|to|of|for|in|at|the|and))+$/.test(out)) out = out.charAt(0) + out.slice(1).toLowerCase();
  for (const [wrong, right] of FIX) out = out.replace(wrong, right);
  return out.charAt(0).toUpperCase() + out.slice(1);
}
/** "Step: 10. UPDATE TO CLIENT (READY)" as "Update to client (ready)". */
const step = (text: string) => sentence(text.replace(/^\s*(step\s*:?\s*)?\d+\s*[.):-]\s*/i, ""));

function titleOf(entry: TimelineLineEntry): string {
  const outcome = clean(entry.outcome), said = outcome ? words(outcome) : "";
  const stage = clean(entry.fms?.stage ?? entry.fms_stage), form = entry.source === "app_fms" || entry.source === "app_form";
  if (entry.kind === "purchase" || entry.purpose === "purchase") return said === "first purchase date" ? "First purchase" : "Purchase";
  if (entry.kind === "visit") return entry.channel === "exhibition" ? "Exhibition visit" : "Store visit";
  if (entry.purpose === "order" || entry.purpose === "repair") {
    const more = stage ? step(stage) : outcome && !THROUGH.test(said) ? sentence(outcome) : null, what = PURPOSE[entry.purpose]!;
    return !more ? entry.kind === "call" ? `Call about ${entry.purpose === "order" ? "an order" : "a repair"}` : what : words(more).startsWith(entry.purpose) ? more : `${what}: ${more.charAt(0).toLowerCase()}${more.slice(1)}`;
  }
  if (form) return outcome ? sentence(outcome) : stage ? step(stage) : sentence(clean(entry.process_name) ?? clean(entry.fms?.name) ?? "Form filled");
  const purpose = PURPOSE[entry.purpose] ?? null;
  if (entry.kind === "call") {
    if (entry.result === "not_connected" || NOT_THROUGH.test(said)) return `${entry.direction === "inbound" ? "Missed their call" : "Did not answer"}${entry.non_contact_reason ? `: ${sentence(entry.non_contact_reason).toLowerCase()}` : ""}`;
    if (!outcome || THROUGH.test(said)) return purpose ?? (entry.direction === "inbound" ? "They called" : entry.successful || entry.result === "neutral" ? "Spoke on the phone" : "Call");
  }
  return outcome ? sentence(outcome) : purpose ?? (entry.kind === "message" ? "Message" : "Contact");
}

const productText = (item: TimelineLineEntry["products"][number]) => [clean(item.category) ? sentence(item.category!) : null, clean(item.code)].filter(Boolean).join(" ");
function productsOf(entry: TimelineLineEntry): TimelineFact[] {
  const purchase = entry.kind === "purchase" || entry.purpose === "purchase";
  const kind = (interest: string) => interest === "ordered" ? "ordered" : interest === "bought" || (purchase && interest !== "seen") ? "bought" : "seen";
  return ([["bought", "Bought"], ["ordered", "Ordered"], ["seen", "Looked at"]] as const).flatMap(([key, label]) => {
    const names = [...new Set(entry.products.filter((item) => kind(item.interest) === key).map(productText).filter(Boolean))];
    return names.length ? [{ key, label, value: names.length > 4 ? `${names.slice(0, 4).join(", ")} and ${names.length - 4} more` : names.join(", ") }] : [];
  });
}

/** The words themselves: a form's remark without the questions around it, or its first two answers when it has none. */
function saidOf(entry: TimelineLineEntry, today: string): string | null {
  if (!entry.notes?.trim()) return null;
  const note = plainNote(entry.notes, today);
  const remark = note.answers.filter((item) => item.question === "Remark").map((item) => item.answer).join(" ");
  const text = clean(note.text ?? (remark || (entry.result === "not_connected" ? "" : note.answers.filter((item) => !/^(yes|no)\b.{0,3}$/i.test(item.answer)).slice(0, 2).map((item) => `${item.question}${item.question.endsWith("?") ? "" : ":"} ${item.answer}`).join(". "))));
  if (!text || NO_NEWS.test(words(text)) || words(text) === words(entry.outcome ?? "")) return null;
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function timelineLine(entry: TimelineLineEntry, today: string): TimelineLine {
  const title = titleOf(entry), said = saidOf(entry, today), products = productsOf(entry);
  const milestone = customerActivityTier({ ...entry, kind: entry.kind }) === 1 && entry.kind !== "call";
  const missed = entry.kind === "call" && (entry.result === "not_connected" || NOT_THROUGH.test(words(entry.outcome ?? "")));
  const visit = entry.kind === "visit" ? visitResultLabel(entry.outcome) : null;
  const how = missed ? entry.channel === "video_call" ? "Video call" : null : entry.kind === "call" ? `${entry.channel === "video_call" ? "Video call" : "Call"}${entry.call?.duration_seconds ? `, ${callDurationLabel(entry.call.duration_seconds)}` : ""}`
    : entry.channel === "whatsapp" ? "WhatsApp" : /^instagram/.test(entry.channel) ? "Instagram" : entry.channel === "website" ? "Website" : null;
  const people = [...new Set([entry.staff, entry.attended_by].flatMap((name) => clean(name) ? [calmName(clean(name)!)] : []))];
  const branch = clean(entry.branch);
  return {
    title, said, products, result: visit ? sentence(visit) : null,
    tone: milestone ? "milestone" : missed ? "quiet" : entry.result === "negative" ? "bad" : entry.result === "positive" ? "good" : "plain",
    meta: [how, ...people, branch && branch.length > 4 ? calmName(branch) : branch].filter((item): item is string => Boolean(item)),
    routine: entry.kind === "call" && !said && !products.length && !entry.follow_ups.length && !entry.appointments.length && /^(Did not answer|Missed their call|They called|Spoke on the phone|Call|Follow-up)/.test(title),
  };
}

/** Several calls in a row about which nothing was written, as one line. */
export function routineLabel(entries: readonly Readonly<{ result: string; outcome: string | null }>[]): string {
  const missed = entries.filter((entry) => entry.result === "not_connected" || NOT_THROUGH.test(words(entry.outcome ?? ""))).length, spoke = entries.length - missed;
  const calls = (n: number) => `${n} call${n === 1 ? "" : "s"}`;
  return !spoke ? `${calls(missed)} not answered` : !missed ? `${calls(spoke)}, nothing written down` : `${calls(entries.length)}, nothing written down: ${spoke} answered, ${missed} not`;
}
