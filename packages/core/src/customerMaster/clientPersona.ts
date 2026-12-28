import { visitResultLabel } from "./activityBrief";
import type { CustomerJourney } from "./view";

/**
 * Who the client is, for the top of the Client 360 timeline (owner request 2026-12-16). Plain rules over what
 * migration 0569 counts and keeps, no AI. A habit is said only when there is enough to call it one, and
 * anything nobody recorded is left out.
 */
type Counted = Readonly<{ name: string; n: number }>;
type PersonaDate = Readonly<{ month: number; day: number; year: number | null }>;
export type ClientPersonaEvent = Readonly<{
  id: string; at: string; type: "remark" | "follow_up" | "appointment" | "referral" | "gift";
  text: string | null; by: string | null; state: string | null; due_at: string | null; kind: string | null;
}>;
export type ClientPersona = Readonly<{
  facts: Readonly<Record<string, Readonly<{ label: string; value: string; at: string }>>>;
  birthday: PersonaDate | null; anniversary: PersonaDate | null;
  journey: CustomerJourney;
  bought_days: number; last_came_at: string | null; came_days: number;
  stores: readonly Counted[]; staff: readonly Counted[]; reasons: readonly Counted[];
  times: Readonly<{ n: number; weekend: number; morning: number; afternoon: number; evening: number }>;
  reached: readonly Readonly<{ channel: string; n: number; ok: number }>[];
  categories: readonly Readonly<{ name: string; seen: number; bought: number }>[];
  family: number; referred_by: string | null; referrals: number;
  do_not_call: boolean; segment: string | null;
  events: readonly ClientPersonaEvent[];
}>;

export type PersonaRow = Readonly<{ key: string; label: string; value: string }>;
export type PersonaGroup = Readonly<{ key: "about" | "likes" | "shops" | "talk"; title: string; rows: readonly PersonaRow[] }>;
/** A short word for the client, with the reason it is there. */
export type PersonaTag = Readonly<{ key: string; label: string; why: string; tone: "gold" | "success" | "warning" | "danger" | "muted" }>;

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DAY_MS = 86_400_000;
const times = (n: number) => n === 1 ? "once" : `${n} times`;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** Days from today (YYYY-MM-DD) to the next time this day of the year comes; 29 February is kept on 1 March in other years. */
function daysUntil(date: PersonaDate, today: string): number {
  const now = Date.parse(`${today}T00:00:00Z`);
  const year = Number(today.slice(0, 4));
  const next = Date.UTC(year, date.month - 1, date.day);
  return Math.round(((next < now ? Date.UTC(year + 1, date.month - 1, date.day) : next) - now) / DAY_MS);
}
function dateText(date: PersonaDate, today: string): string {
  const away = daysUntil(date, today);
  const soon = away === 0 ? " (today)" : away === 1 ? " (tomorrow)" : away <= 30 ? ` (in ${away} days)` : "";
  return `${date.day} ${MONTHS[date.month - 1]}${date.year ? ` ${date.year}` : ""}${soon}`;
}
const daysSince = (at: string | null, today: string): number | null => at === null ? null : Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(at)) / DAY_MS);

const CHANNELS: Readonly<Record<string, string>> = { call: "Phone calls", video_call: "Video calls", whatsapp: "WhatsApp", instagram: "Instagram", instagram_ads: "Instagram", website: "Website" };

/** The part of the day and the days they usually come on, only when most of at least three timed visits agree. */
export function usualHabit(t: ClientPersona["times"]): Readonly<{ part: "evening" | "afternoon" | "morning" | null; days: "weekends" | "weekdays" | null }> {
  const most = (count: number) => t.n >= 3 && count / t.n >= 0.6;
  return { part: most(t.evening) ? "evening" : most(t.afternoon) ? "afternoon" : most(t.morning) ? "morning" : null, days: most(t.weekend) ? "weekends" : most(t.n - t.weekend) ? "weekdays" : null };
}
function usualTime(t: ClientPersona["times"]): string | null {
  const habit = usualHabit(t);
  const part = habit.part ? { evening: "Evenings (after 5 pm)", afternoon: "Afternoons (1 to 5 pm)", morning: "Before 1 pm" }[habit.part] : null;
  const days = habit.days;
  if (!part && !days) return null;
  return part && days ? `${part}, ${days}` : part ?? (days === "weekends" ? "Weekends" : "Weekdays");
}
/** One answer, or several different ones under the same line, each once. */
const join = (values: readonly (string | null | undefined)[], between: string) => [...new Set(values.filter((value): value is string => !!value))].join(between);

export function clientPersonaGroups(p: ClientPersona, today: string): readonly PersonaGroup[] {
  const fact = (key: string) => p.facts[key]?.value ?? null;
  const usual = (list: readonly Counted[]) => list.filter((item) => item.n === list[0]!.n || item.n >= 2).slice(0, 2).map((item) => item.n > 1 ? `${item.name} (${item.n})` : item.name).join(", ");
  const bought = p.categories.filter((item) => item.bought > 0);
  const looked = p.categories.filter((item) => item.seen > item.bought);
  const tried = p.reached.filter((item) => item.n >= 2 && item.ok > 0);
  const rows: Readonly<Record<PersonaGroup["key"], readonly (readonly [string, string, string | null])[]>> = {
    about: [
      ["birthday", "Birthday", p.birthday ? dateText(p.birthday, today) : null],
      ["anniversary", "Anniversary", p.anniversary ? dateText(p.anniversary, today) : null],
      ["person", "Person", join([fact("gender"), fact("marital_status")], " · ") || null],
      ["occupation", "Occupation", fact("occupation")],
      ["community", "Community", fact("community")],
      ["family", "Family", p.family ? `${plural(p.family, "other member")} in our records` : null],
      ["referred_by", "Referred by", p.referred_by],
      ["referrals", "Referrals given", p.referrals ? String(p.referrals) : null],
      ["source", "Came through", join([fact("lead_source"), fact("acquisition_source")], "; ") || null],
    ],
    likes: [
      ["bought", "Buys", bought.length ? bought.slice(0, 4).map((item) => item.bought > 1 ? `${item.name} (${item.bought})` : item.name).join(", ") : fact("bought_categories")],
      ["looked", "Looks at", looked.length ? looked.slice(0, 4).map((item) => item.seen > 1 ? `${item.name} (${item.seen})` : item.name).join(", ") : fact("seen_categories")],
      ["requirement", "Product requirement", fact("product_requirement")],
      ["wants_more", "Wants to see more", fact("categories_wanted")],
      ["ticket", "Ticket size", fact("client_category")],
      ["potential", "Potential", fact("potential") ? `${fact("potential")}${fact("potential_reason") ? ` (${fact("potential_reason")})` : ""}` : fact("potential_reason")],
      ["occasion", "Occasion", join([fact("bridal"), fact("wedding_month") || fact("wedding_year") ? `Wedding ${join([fact("wedding_month"), fact("wedding_year")], " ")}` : null], " · ") || null],
    ],
    shops: [
      ["visits", "Store visits", p.came_days ? `Came ${times(p.came_days)}, bought ${p.bought_days ? times(p.bought_days) : "nothing yet"}` : null],
      ["store", "Usual store", p.stores.length ? usual(p.stores) : fact("store")],
      ["staff", "Usually attended by", p.staff.length ? usual(p.staff) : fact("salesperson")],
      ["time", "Usually comes", usualTime(p.times)],
      ["reasons", "Why not bought", p.reasons.length ? p.reasons.map((item) => item.n > 1 ? `${item.name} (${item.n})` : item.name).join(", ") : fact("not_bought_reasons")],
      ["other_store", "Wants to visit", fact("other_store_wanted")],
    ],
    talk: [
      ["contact", "Prefers contact by", fact("communication_preference")],
      ["answers", "Answers on", tried.length ? tried.map((item) => `${CHANNELS[item.channel] ?? item.channel.replaceAll("_", " ")} (${item.ok} of ${item.n})`).join(", ") : null],
      ["refreshments", "Beverage & snack", join([fact("beverage"), fact("sugar") ? /sugar/i.test(fact("sugar")!) ? fact("sugar") : `Sugar: ${fact("sugar")}` : null, fact("snack")], " · ") || null],
      ["marketing", "Marketing messages", fact("marketing_message")],
      ["instagram", "Instagram", fact("instagram_follow")],
      ["review", "Google review", fact("google_review")],
      ["testimonial", "Testimonial", fact("testimonial")],
      ["feedback", "Feedback", fact("feedback")],
      ["gift", "Gift given", fact("gift_given")],
    ],
  };
  const titles: Readonly<Record<PersonaGroup["key"], string>> = { about: "About the client", likes: "What they like", shops: "How they shop", talk: "How to attend them" };
  return (Object.keys(titles) as PersonaGroup["key"][]).flatMap((key) => {
    const kept = rows[key].flatMap(([id, label, value]) => value ? [{ key: id, label, value }] : []);
    return kept.length ? [{ key, title: titles[key], rows: kept }] : [];
  });
}

/** What kind of client this is, at a glance. Each tag says what it rests on. */
export function clientPersonaTags(p: ClientPersona, today: string): readonly PersonaTag[] {
  const visits = p.came_days;
  const away = daysSince(p.last_came_at, today);
  const tags: PersonaTag[] = [];
  if (p.do_not_call) tags.push({ key: "dnc", label: "Do not call", why: "Asked not to be called", tone: "danger" });
  if (p.bought_days >= 3) tags.push({ key: "regular", label: "Regular buyer", why: `Bought ${times(p.bought_days)}`, tone: "gold" });
  else if (p.bought_days === 2) tags.push({ key: "repeat", label: "Repeat buyer", why: "Bought 2 times", tone: "gold" });
  else if (p.bought_days === 1) tags.push({ key: "bought_once", label: "Bought once", why: "One visit ended in a purchase", tone: "success" });
  else if (visits >= 2) tags.push({ key: "looking", label: "Looks, not bought yet", why: `Came ${times(visits)} without buying`, tone: "warning" });
  else if (visits === 1) tags.push({ key: "first", label: "Came once, not bought", why: "One store visit, no purchase", tone: "muted" });
  else if (p.journey.calls + p.journey.messages > 0) tags.push({ key: "never_came", label: "Never came to the store", why: "Only calls and messages so far", tone: "muted" });
  if (away !== null && away > 365) tags.push({ key: "away", label: "Not seen for over a year", why: `Last came ${Math.floor(away / 30)} months ago`, tone: "warning" });
  if (p.facts.wedding_month || p.facts.wedding_year || /^bridal\b/i.test(p.facts.bridal?.value ?? "")) tags.push({ key: "bridal", label: "Bridal", why: "From the client's own answers", tone: "gold" });
  if (p.journey.calls >= 4 && p.journey.calls_reached / p.journey.calls < 0.25) tags.push({ key: "hard", label: "Hard to reach by phone", why: `Reached on ${p.journey.calls_reached} of ${p.journey.calls} calls`, tone: "warning" });
  if (p.referrals > 0) tags.push({ key: "refers", label: "Refers others", why: plural(p.referrals, "referral"), tone: "success" });
  for (const [key, label, date] of [["birthday", "Birthday", p.birthday], ["anniversary", "Anniversary", p.anniversary]] as const) {
    if (date && daysUntil(date, today) <= 30) tags.push({ key: `${key}_soon`, label: `${label} soon`, why: dateText(date, today), tone: "gold" });
  }
  return tags;
}

type TimelineFactsEntry = Readonly<{
  kind?: string | undefined; outcome: string | null; purpose: string;
  answers?: readonly Readonly<{ key: string; label: string; value: string }>[] | undefined;
}>;
/** What a visit's own answers say about that visit; tastes and family facts are in the persona above. */
const VISIT_ANSWERS: readonly string[] = ["not_bought_reasons", "product_requirement", "categories_wanted", "potential", "client_category", "other_store_wanted", "feedback"];

/** The short facts shown on a closed timeline entry: how the visit ended, then its own answers. */
export function timelineEntryFacts(entry: TimelineFactsEntry): readonly PersonaRow[] {
  const result = entry.kind === "visit" ? visitResultLabel(entry.outcome) : null;
  const answers = VISIT_ANSWERS.flatMap((key) => {
    const values = (entry.answers ?? []).filter((answer) => answer.key === key);
    return values.length ? [{ key, label: values[0]!.label, value: join(values.map((answer) => answer.value), ", ") }] : [];
  });
  return [...(result ? [{ key: "result", label: "Result", value: result }] : []), ...answers];
}
