import type { ClientBriefRow } from "./activityBrief";
import { usualHabit, type ClientPersona } from "./clientPersona";
import { visitResultLabel } from "./activityBrief";
import { calmName, calmText, daysAway, nearDay, plainDate, plainNote, wantedThings } from "./plainWords";

/**
 * The client in plain sentences (owner, 2026-12-28), in four short paragraphs of a fixed order: who they are to us, what they
 * like and want now, how they shop and were reached, what to do next. Enough for someone who has never met them to start the
 * talk. Rules over recorded facts, no AI: a fact nobody recorded is left out, and every bold part says where it comes from.
 */
export type SummaryProof =
  | Readonly<{ kind: "tab"; tab: "timeline" | "visits" | "purchases" | "follow_ups" }>
  | Readonly<{ kind: "contact"; code: string }>
  | Readonly<{ kind: "likes" }>
  | Readonly<{ kind: "field"; key: string }>;
export type SummaryPart = string | Readonly<{ text: string; proof: SummaryProof }>;
export type SummarySentence = Readonly<{ key: "relationship" | "likes" | "shops" | "said" | "next"; parts: readonly SummaryPart[] }>;

type Event = Readonly<{ occurred_at: string; interaction_code: string; branch?: string | null; outcome?: string | null }> | null;
export type ClientSummaryInput = Readonly<{
  client: Readonly<{ name: string | null; segment: string | null; do_not_call: boolean | null; archived: boolean; archive_reason: string | null; first_seen_at: string | null; original_source: string | null; city?: string | null; locality?: string | null; state?: string | null }>;
  journey: Readonly<{ total: number; first_interaction_at: string | null; latest_interaction_at: string | null; last_purchase_at: string | null; counts: Readonly<{ purchase: number; visit: number; call: number; message: number }> }>;
  recent_visit: Event; latest_purchase: Event;
  next_follow_up: Readonly<{ kind: string; due_at: string; reason: string | null; assigned_to?: string | null }> | null;
  categories: readonly Readonly<{ category: string; seen: number; bought: number }>[];
  /** Null until it is read, or when it cannot be. */
  persona: ClientPersona | null;
  /** The newest value of each fact in the contacts (clientBrief). */
  brief: readonly ClientBriefRow[];
}>;

const times = (n: number) => n === 1 ? "once" : `${n} times`;
const list = (items: readonly string[]) => items.length < 2 ? items[0] ?? "" : `${items.slice(0, -1).join(", ")} and ${items.at(-1)!}`;
/** In the middle of a sentence: "Old chain" as "old chain"; "CZ set" and "WhatsApp" keep their capitals. */
const inside = (text: string) => /^[A-Z][a-z]+(?![A-Za-z])/.test(text) ? text.charAt(0).toLowerCase() + text.slice(1) : text;
const thing = (text: string) => inside(calmText(text.trim()));
const NO_NAME = /^(unknown|no name|name not given|client|customer|not known|n\/?a|nil|null|test)$/i;
const HONORIFIC = /^(mr|mrs|ms|miss|dr|smt|shri|prof|ca|adv)\.?$/i;

/** The name to say: the first one, or with the title before it ("Mrs Shah"). Null when there is none worth saying. */
export function spokenName(name: string | null): string | null {
  const clean = (name ?? "").trim();
  if (!clean || NO_NAME.test(clean) || /\d{4,}/.test(clean) || !/[A-Za-z\u0900-\u0AFF]{2}/.test(clean)) return null;
  const parts = calmName(clean).split(/\s+/);
  return HONORIFIC.test(parts[0]!) && parts[1] ? `${parts[0]} ${parts[1]}` : parts[0]!;
}

/** An answer that says there is nothing to say. */
const NONE = /^(n\/?a|no|nil|null|none|not?[ _](asked|interested|applicable|recorded|given|required|needed)|not[ _]?interested|client[ _]not[ _]interested|other|others|[-._\s]*)$/i;

type Words = Readonly<{ they: string; them: string; their: string; has: string; do: (verb: string) => string }>;
function pronouns(gender: string | null | undefined): Words {
  const said = (gender ?? "").trim().toLowerCase();
  const she = /^(f|female|woman|lady)$/.test(said), he = /^(m|male|man)$/.test(said);
  return she || he ? { they: she ? "She" : "He", them: she ? "her" : "him", their: she ? "Her" : "His", has: "has", do: (verb) => `${verb}s` } : { they: "They", them: "them", their: "Their", has: "have", do: (verb) => verb };
}

/** What they want now: words from the newest contact that says it, and only while nothing was bought since. */
function wantsNow(input: ClientSummaryInput, liked: readonly string[], today: string) {
  const row = input.brief.find((item) => item.key === "looking_for");
  if (!row?.at) return null;
  if (input.journey.last_purchase_at && daysAway(row.at, today) <= daysAway(input.journey.last_purchase_at, today)) return null;
  const known = new Set(liked.map((item) => item.toLowerCase()));
  const things = wantedThings(row.value).map((item) => item.words).filter((item) => item && !known.has(inside(item).toLowerCase())).slice(0, 3).map(inside);
  return things.length ? { text: list(things), at: row.at, recent: daysAway(row.at, today) >= -180, code: row.code } : null;
}

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
/** "February 2027", only when the month and year are known and still to come. */
function wedding(persona: ClientPersona | null, today: string): string | null {
  const said = (persona?.facts.wedding_month?.value ?? "").trim().toLowerCase().slice(0, 3);
  const month = said.length === 3 ? MONTHS.findIndex((item) => item.startsWith(said)) : -1;
  const year = /^\d{4}$/.exec((persona?.facts.wedding_year?.value ?? "").trim())?.[0];
  if (month < 0 || !year || `${year}-${String(month + 1).padStart(2, "0")}` < today.slice(0, 7)) return null;
  return `${MONTHS[month]!.charAt(0).toUpperCase()}${MONTHS[month]!.slice(1)} ${year}`;
}

export function clientSummary(input: ClientSummaryInput, today: string): readonly SummarySentence[] {
  const { client, journey, persona, categories } = input;
  const counts = journey.counts;
  const name = spokenName(client.name);
  const who = pronouns(persona?.facts.gender?.value);
  const past = (at: string | null | undefined) => at && daysAway(at, today) <= 0 ? at : null;
  const out: SummarySentence[] = [];
  const bold = (text: string, proof: SummaryProof): SummaryPart => ({ text, proof });

  // 1. The relationship.
  const first: SummaryPart[] = [];
  const subject = name ?? "This client";
  const visited = past(input.recent_visit?.occurred_at);
  const visitProof: SummaryProof = { kind: "tab", tab: "visits" };
  if (counts.purchase > 0) {
    const last = past(journey.last_purchase_at);
    first.push(`${subject} has `, bold(`bought ${times(counts.purchase)}`, { kind: "tab", tab: "purchases" }), last ? `, ${counts.purchase > 1 ? "last " : ""}on ${plainDate(last)}.` : ".");
  } else if (counts.visit > 0) {
    first.push(`${subject} has `, bold(`come to the store ${times(counts.visit)}`, visitProof), `${visited ? `, ${counts.visit > 1 ? "last " : ""}on ${plainDate(visited)}` : ""}${client.segment === "buyer" ? ". The records mark a buyer, but no purchase is written down." : `${visited ? "," : ""} but has not bought yet.`}`);
  } else if (client.segment === "buyer") {
    first.push(`${subject} is marked as a buyer, but no purchase or store visit is written down.`);
  } else {
    const since = past(journey.first_interaction_at) ?? past(client.first_seen_at);
    const from = client.original_source ? ` from ${calmText(client.original_source)}` : "";
    first.push(`${since && daysAway(since, today) >= -30 ? "New lead" : "Lead"}${from}${since ? ` ${from ? "on" : "since"} ${plainDate(since)}` : ""}.`);
    if (counts.call > 0) {
      const reached = persona ? Math.min(persona.journey.calls_reached, counts.call) : null;
      first.push(" ", bold(`Called ${times(counts.call)}`, { kind: "tab", tab: "timeline" }), reached === null ? "." : reached === 0 ? ", not reached yet." : `, reached ${times(reached)}. Has not come to the store yet.`);
    } else if (counts.message > 0) first.push(" ", bold(`Only ${counts.message === 1 ? "one message" : `${counts.message} messages`} so far`, { kind: "tab", tab: "timeline" }), ".");
    else if (!journey.total) first.push(" No contact is written down yet.");
  }
  const quiet = past(journey.latest_interaction_at) ? -daysAway(journey.latest_interaction_at!, today) : 0;
  if (quiet > 365) first.push(" The last contact was ", bold(quiet > 730 ? `${Math.floor(quiet / 365)} years ago` : "over a year ago", { kind: "tab", tab: "timeline" }), ".");
  // How the last visit ended, and where: the visit itself was named above only for someone who has not bought.
  const field = (key: string, field_key = key): SummaryProof => ({ kind: "field", key: field_key });
  const fact = (key: string) => { const value = persona?.facts[key]?.value.trim(); return value && !NONE.test(value) ? value : null; };
  const seen = input.recent_visit;
  if (visited && seen) {
    const result = seen.outcome ? visitResultLabel(seen.outcome) : null;
    const place = seen.branch ? ` at ${calmName(seen.branch)}` : "";
    if (counts.purchase > 0) first.push(` ${who.their} last store visit was on `, bold(plainDate(visited), visitProof), `${place}${result ? `: ${thing(result)}` : ""}.`);
    else if (place) first.push(` ${counts.visit > 1 ? "The last visit" : "That visit"} was${place}.`);
  }
  const home = [client.locality, client.city, client.city?.toLowerCase() === client.state?.toLowerCase() ? null : client.state].filter(Boolean).map((item) => calmName(item!)).join(", ");
  const work = fact("occupation");
  if (home) first.push(` ${who.they} ${who.do("live")} in ${home}.`);
  if (work) first.push(` ${who.their} work: `, bold(calmText(work), field("occupation")), ".");
  const known = past(journey.first_interaction_at) ?? past(client.first_seen_at);
  if (counts.purchase + counts.visit > 0 || client.segment === "buyer") {
    const source = fact("lead_source") ?? fact("acquisition_source") ?? client.original_source;
    const came = source ? calmText(source) : null;
    if (known && daysAway(known, today) <= -30) first.push(` ${who.they} ${who.has} been with us since ${plainDate(known)}${came ? ` and first came through: ${came}` : ""}.`);
    else if (came) first.push(` ${who.they} came through: ${came}.`);
  }
  const people = [persona?.family ? `${persona.family} other family ${persona.family === 1 ? "member is" : "members are"} also with us` : null, persona?.referred_by ? `${who.they.toLowerCase()} ${who.they === "They" ? "were" : "was"} referred by ${calmName(persona.referred_by)}` : null,
    persona?.referrals ? `${who.they.toLowerCase()} ${who.has} referred ${persona.referrals} ${persona.referrals === 1 ? "person" : "people"}` : null].filter((item): item is string => item !== null);
  if (people.length) { const text = list(people); first.push(` ${text.charAt(0).toUpperCase()}${text.slice(1)}.`); }
  out.push({ key: "relationship", parts: first });

  // The subject of the next sentences: the pronoun, once the name has been said.
  const they = name || counts.purchase + counts.visit > 0 ? who.they : "They";
  const plural = who.they === "They";

  // 2. What they like and want now.
  const calm = categories.map((item) => ({ ...item, text: thing(item.category) }));
  const likes = calm.filter((item) => item.bought > 0 || item.seen >= 2).sort((a, b) => b.bought - a.bought || b.seen - a.seen).slice(0, 3).map((item) => item.text);
  const looked = likes.length ? [] : calm.filter((item) => item.seen > 0).slice(0, 3).map((item) => item.text);
  const wants = wantsNow(input, [...likes, ...looked], today);
  const day = wedding(persona, today);
  const second: SummaryPart[] = [];
  if (likes.length) second.push(`${they} ${who.do("like")} `, bold(list(likes), { kind: "likes" }));
  else if (looked.length) second.push(`${they} ${who.has} looked at `, bold(list(looked), { kind: "likes" }));
  if (wants) {
    const proof: SummaryProof = wants.code ? { kind: "contact", code: wants.code } : { kind: "tab", tab: "timeline" };
    second.push(second.length ? " and " : `${they} `, wants.recent ? `${plural ? "are" : "is"} now looking for ` : `asked for `, bold(wants.text, proof), wants.recent ? "" : ` on ${plainDate(wants.at)}`);
  }
  if (second.length) second.push(".");
  if (day) second.push(second.length ? " " : "", "The wedding is in ", bold(day, { kind: "field", key: "wedding_month" }), ".");
  const say = (before: string, value: string | null, key: string) => { if (value) second.push(`${second.length ? " " : ""}${before}`, bold(value, field(key)), "."); };
  const need = fact("product_requirement");
  const told = second.map(summaryPartText).join("").toLowerCase();
  say("Asked for: ", need && !told.includes(thing(need).toLowerCase()) ? thing(need) : null, "product_requirement");
  const more = fact("categories_wanted");
  say("Wants to see more: ", more && !told.includes(thing(more).toLowerCase()) ? thing(more) : null, "categories_wanted");
  say("Ticket size: ", fact("client_category") ? thing(fact("client_category")!) : null, "client_category");
  const potential = fact("potential")?.replace(/[^\p{L}\p{N}\s,./()-]/gu, "").trim();
  if (potential) { second.push(`${second.length ? " " : ""}Marked as `, bold(thing(potential), field("potential")), fact("potential_reason") ? `, because: ${thing(fact("potential_reason")!)}.` : "."); }
  if (second.length) out.push({ key: "likes", parts: second.filter((part) => part !== "") });

  // 3. How they shop.
  const third: SummaryPart[] = [];
  const store = persona?.stores[0], staff = persona?.staff[0];
  const usualStore = store && store.n >= 2 && store.n > (persona!.stores[1]?.n ?? 0) ? store.name : null;
  const usualStaff = staff && staff.n >= 2 && staff.n > (persona!.staff[1]?.n ?? 0) ? calmName(staff.name) : null;
  const habit = persona ? usualHabit(persona.times) : { part: null, days: null };
  const when = habit.part || habit.days ? [habit.days ? `on ${habit.days}` : null, habit.part ? `in the ${habit.part}` : null].filter(Boolean).join(" ") : null;
  if (usualStore || when) third.push(`${they} usually ${who.do("come")} `, bold([usualStore ? `to ${usualStore}` : null, when].filter(Boolean).join(" "), visitProof));
  else if (store && counts.purchase + counts.visit > 1 && persona!.stores.length > 1) third.push(`${they} ${who.has} been to `, bold(list(persona!.stores.map((item) => calmName(item.name))), visitProof));
  if (usualStaff) third.push(third.length ? ", mostly with " : `${they} usually ${who.do("meet")} `, bold(usualStaff, visitProof));
  if (third.length) third.push(".");
  const reason = counts.purchase ? null : persona?.reasons[0]?.name ?? input.brief.find((item) => item.key === "not_bought_reason")?.value ?? null;
  const met = usualStaff ? null : staff ? staff.name : null;
  if (met) third.push(third.length ? " " : "", "Last attended by ", bold(calmName(met), visitProof), ".");
  const calls: SummaryProof = { kind: "tab", tab: "timeline" };
  const wants_by = fact("communication_preference");
  if (counts.purchase + counts.visit > 0 && persona && !client.do_not_call) {
    const reached = Math.min(persona.journey.calls_reached, counts.call);
    third.push(third.length ? " " : "", ...(counts.call ? ["Called ", bold(times(counts.call), calls), reached === counts.call ? " and always reached." : reached ? `, reached ${times(reached)}.` : ", not reached yet."] : ["No call is written down."]));
  }
  if (wants_by) third.push(third.length ? " " : "", `${who.they} ${who.do("prefer")} contact by ${thing(wants_by)}.`);
  if (reason && counts.visit > 0) third.push(third.length ? " " : "", "The reason given for not buying: ", bold(thing(reason), visitProof), ".");
  if (third.length) out.push({ key: "shops", parts: third.filter((part) => part !== "") });

  // What was said last: the remark itself, not the questions around it.
  const remark = input.brief.find((item) => item.key === "remark");
  if (remark) {
    const note = plainNote(remark.value, today);
    const text = (note.text ?? note.answers.find((item) => item.question === "Remark")?.answer ?? "").replace(/\s+/g, " ").trim();
    const short = text.length > 170 ? `${text.slice(0, 170).replace(/\s+\S*$/, "")}…` : text;
    const parts: SummaryPart[] = short ? [`Last remark${remark.at ? `, ${plainDate(remark.at)}` : ""}: `, bold(short, remark.code ? { kind: "contact", code: remark.code } : calls), /[.!?…]$/.test(short) ? "" : "."] : [];
    if (parts.length) out.push({ key: "said", parts: parts.filter((part) => part !== "") });
  }

  // 4. What to do next. Someone who asked not to be called gets no reminder to call.
  const next = input.next_follow_up;
  if (client.archive_reason === "do_not_contact") out.push({ key: "next", parts: [`Do not contact ${who.them}.`] });
  else if (client.do_not_call) out.push({ key: "next", parts: [`Do not call ${who.them}.`] });
  else if (next && !client.archived) {
    const away = daysAway(next.due_at, today);
    const about = next.reason?.trim() ? `: ${thing(next.reason).replace(/[.\s]+$/, "")}` : "";
    const proof: SummaryProof = { kind: "tab", tab: "follow_ups" };
    const call = next.kind === "call_later" ? `Call ${who.them} back ` : `Follow up with ${who.them} `;
    if (away < 0) out.push({ key: "next", parts: ["The follow-up is ", bold(away === -1 ? "1 day late" : `${-away} days late`, proof), `${about}.`] });
    else { const day = nearDay(next.due_at, today); out.push({ key: "next", parts: [call, bold(/^[TY]/.test(day) ? day.toLowerCase() : /^in /.test(day) ? day : `on ${day}`, proof), `${about}.`] }); }
  }
  else if (!client.archived && journey.total) out.push({ key: "next", parts: ["No follow-up is planned."] });
  // Something to welcome them with, only for someone who may be contacted.
  if (!client.archived && !client.do_not_call) {
    const extra: SummaryPart[] = [];
    for (const [label, date] of [["Birthday", persona?.birthday], ["Anniversary", persona?.anniversary]] as const) {
      if (!date) continue;
      const at = (year: number) => `${year}-${String(date.month).padStart(2, "0")}-${String(date.day).padStart(2, "0")}`;
      const year = Number(today.slice(0, 4)), day = at(year) < today ? at(year + 1) : at(year), away = daysAway(day, today);
      if (away <= 30) extra.push(` ${label} `, bold(away === 0 ? "today" : away === 1 ? "tomorrow" : `in ${away} days`, field(label === "Birthday" ? "dob" : "anniversary")), ".");
    }
    const offer = ["beverage", "snack"].flatMap((key) => fact(key) ? [thing(fact(key)!).replace(/\b[A-Z][a-z]+\b/g, (word) => word.toLowerCase())] : []);
    if (offer.length) extra.push(" In the store, offer ", bold(list([...new Set(offer)]), field("beverage")), ".");
    const last = out.at(-1);
    if (extra.length && last?.key === "next") out[out.length - 1] = { key: "next", parts: [...last.parts, ...extra] };
    else if (extra.length) out.push({ key: "next", parts: [String(extra[0]).trimStart(), ...extra.slice(1)] });
  }
  return out;
}

export const summaryPartText = (part: SummaryPart): string => typeof part === "string" ? part : part.text;
/** The whole summary as text. */
export const summaryText = (sentences: readonly SummarySentence[]): string => sentences.map((sentence) => sentence.parts.map(summaryPartText).join("")).join(" ");
