import { activityAnswerRow, type ActivityAnswerInput } from "./activityRecord";

/**
 * The short summary a CRM reads before attending a client (owner request 2026-12-15). Plain rules over
 * what was recorded, no AI: each form question is recognised by its key or its wording, only facts that
 * help to attend the client are kept, and anything left empty is left out.
 */
export type ActivityBriefKey =
  | "remark" | "result" | "looking_for" | "wants_more" | "bought" | "ordered" | "not_bought_reason" | "budget" | "occasion"
  | "potential" | "refreshments" | "instagram" | "google_review" | "other_store" | "next_visit" | "contact_by"
  | "instagram_id" | "lead_source" | "assigned_to" | "attended_by";
export type ActivityBriefRow = Readonly<{ key: ActivityBriefKey; label: string; value: string }>;

type BriefProduct = Readonly<{ code: string | null; category: string | null; interest: string | null }>;
export type ActivityBriefInput = Readonly<{
  kind?: string | null | undefined; purpose: string; outcome: string | null; non_contact_reason: string | null; notes: string | null;
  staff: string | null; attended_by?: string | null | undefined; recorded_by?: string | null | undefined;
  products: readonly BriefProduct[];
}>;

const LABELS: Readonly<Record<ActivityBriefKey, string>> = {
  remark: "Remark", result: "Result", looking_for: "Looking for", wants_more: "Wants to see more", bought: "Bought", ordered: "Ordered",
  not_bought_reason: "Why not bought", budget: "Budget", occasion: "Occasion", potential: "Potential", refreshments: "Beverage & snack",
  instagram: "Instagram", google_review: "Google review", other_store: "Wants to visit", next_visit: "Next visit", contact_by: "Prefers contact by",
  instagram_id: "Instagram ID", lead_source: "Came through", assigned_to: "Assigned to", attended_by: "Attended by",
};
const ORDER = Object.keys(LABELS) as ActivityBriefKey[];

type Topic =
  | "remark" | "status" | "reason" | "reason_other" | "seen" | "seen_other" | "requirement" | "wants_more" | "bought" | "bought_other"
  | "ordered" | "ordered_other" | "budget" | "occasion" | "bridal" | "wedding_month" | "wedding_year" | "potential" | "potential_reason"
  | "beverage" | "beverage_other" | "sugar" | "sugar_other" | "snack" | "snack_other" | "instagram" | "instagram_reason"
  | "review" | "review_reason" | "other_store" | "next_visit" | "contact_by" | "instagram_id" | "source" | "source_other" | "reference" | "assigned_to";

// The walk-in visit form's own keys (crmForms.ts), then how the same thing is worded on a form someone made
// in the Form Builder. Both are compared as plain lower-case words; the first match wins.
const TOPICS: ReadonlyArray<readonly [Topic, RegExp]> = [
  ["instagram_reason", /^(engagement instagram reason|instagram follow no reason)$/],
  ["instagram_id", /^(client |customer )?(instagram|insta) (id|handle|username|user name|profile)$/],
  ["instagram", /^engagement instagram$|^(instagram|insta)\b.*\bfollow|\bfollow\w*\b.*\b(instagram|insta)\b/],
  ["review_reason", /^(engagement google review reason|google review no reason)$/],
  ["review", /^(engagement )?google review( given| done)?$/],
  ["reason_other", /^(not bought other|other reason)$/],
  ["reason", /^not bought reasons?$|^reasons? (for|of) not (buying|purchas\w+|bought)|^why .*\bnot\b.*\b(buy|bought|purchase\w*)\b/],
  ["status", /^visit status$|^(did )?(the )?(client|customer) (buy|bought|purchased?)\b.*\bproducts?$/],
  ["wants_more", /^categories client wants more$|\bwants? to see more$/],
  ["seen_other", /^(seen|came for) other( [bx])?$|^other (seen|came for) category$/],
  ["seen", /^(seen|came for) categories( [bx])?$|^product categories (seen|client came for)\b|^products? (seen|category|categories|interested in)$|\b(looking for|interested in)$/],
  ["requirement", /^((product|client|customer) )?requirements?$/],
  ["bought_other", /^bought other$|^other bought category$/],
  ["bought", /^bought categories$|^(bought product categories|products? (bought|purchased))$/],
  ["ordered_other", /^(order|new things) other( x)?$|^other (order|new buy order) category$/],
  ["ordered", /^(order|new things) categories( x)?$|^(order new things|new buy order) categories$|^products? ordered$/],
  ["budget", /^((client|customer|approx|approximate) )?budget( range)?$/],
  ["occasion", /^occasion$|^purpose of (buying|purchase)$/],
  ["bridal", /^bridal( or)? non bridal$/],
  ["wedding_month", /^wedding month$/],
  ["wedding_year", /^wedding year$/],
  ["potential_reason", /^(high potential reason|why high potential)$/],
  ["potential", /^(client )?potential( category)?$/],
  ["beverage_other", /^(beverage other|other beverage)$/],
  ["beverage", /^(preferred )?(beverages?|drinks?)( preferred| preference)?$/],
  ["sugar_other", /^(sugar other|other sugar preference)$/],
  ["sugar", /^sugar( preference)?$/],
  ["snack_other", /^(snack other|other snack)$/],
  ["snack", /^(preferred )?snacks?( preferred| preference)?$/],
  ["other_store", /^other store client wants to visit$/],
  ["next_visit", /^next visit( date)?( other)?$/],
  ["contact_by", /^(communication preference|preferred communication|contact preference)$/],
  ["source_other", /^(source of lead other|source other)$/],
  ["source", /^(source of (the )?lead|lead source)$/],
  ["reference", /^reference name$/],
  ["assigned_to", /^assigned to$/],
  ["remark", /^((crm|client|customer|visit|staff|last) )?(remarks?|notes?|comments?|discussion)$/],
];

const words = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const EMPTY = /^(n\/?a|nil|null|none|not applicable|[-._\s]+)$/i;
const CHOICES: ReadonlySet<string> = new Set(["select", "radio", "multiselect", "checkbox"]);
/** Files, photos, numbers of people and repeat lists are not summary facts. */
const SKIPPED: ReadonlySet<string> = new Set(["file", "crm_photo", "phone", "repeat", "section_header", "divider"]);

const clean = (text: string | null | undefined): string | null => {
  const value = (text ?? "").trim();
  return !value || EMPTY.test(value) ? null : value;
};
/** A stored choice without its wording ("masala_tea", "REPAIR_PLACED") reads as words; other text stays as written. */
function readable(text: string): string {
  if (!text.includes("_") && text !== text.toLowerCase()) return text;
  const plain = text.replaceAll("_", " ").trim();
  const lower = plain === plain.toUpperCase() ? plain.toLowerCase() : plain;
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

function topicOf(answer: ActivityAnswerInput): Topic | null {
  const asked = [words(answer.key), words(answer.label ?? "")];
  // The key decides first: it is the CRM's own name for the question, whatever the wording.
  for (const text of asked) if (text) for (const [topic, wording] of TOPICS) if (wording.test(text)) return topic;
  return null;
}

function readTopics(answers: readonly ActivityAnswerInput[]): Map<Topic, string[]> {
  const found = new Map<Topic, string[]>();
  answers.forEach((answer, index) => {
    if (answer.type && SKIPPED.has(answer.type)) return;
    const topic = topicOf(answer);
    if (!topic) return;
    const display = activityAnswerRow(answer, index).display;
    const parts = answer.type && CHOICES.has(answer.type) ? (Array.isArray(answer.value) ? display.split(", ") : [display]).map(readable) : [display];
    const values = parts.map(clean).filter((part): part is string => part !== null);
    if (values.length) found.set(topic, [...found.get(topic) ?? [], ...values]);
  });
  return found;
}

/** One visit's "Client bought any product?" answer in plain words; anything else is shown as it was written. */
export function visitResultLabel(outcome: string | null | undefined): string | null {
  const value = clean(outcome);
  if (!value) return null;
  switch (words(value)) {
    case "yes": return "Bought";
    case "no": case "not bought": case "not bought any product": case "client not bought any product": return "Did not buy";
    case "yes and order placed": return "Bought and placed an order";
    default: return readable(value);
  }
}

function followLabel(value: string | undefined, reason: string | undefined, says: Readonly<{ yes: string; no: string; already: string }>): string | null {
  if (!value) return null;
  const text = words(value);
  if (/\balready\b/.test(text)) return says.already;
  if (/\bnot interested\b/.test(text)) return "Not interested";
  if (text === "yes") return says.yes;
  if (text === "no") return reason ? `${says.no} (${reason})` : says.no;
  return value;
}

/** The choices with "Other" replaced by what was written for it, each once. */
function withOther(values: readonly string[] = [], other: readonly string[] = []): string[] {
  const kept = other.length ? values.filter((value) => !/^others?\b/i.test(value)) : values;
  return unique([...kept, ...other]);
}
function unique(values: readonly string[]): string[] {
  const seen = new Set<string>();
  return values.filter((value) => { const key = words(value) || value; if (seen.has(key)) return false; seen.add(key); return true; });
}
/** Categories from the form and the entry's products, each once; a product's tag is kept beside its category. */
function productList(fromForm: readonly string[], products: readonly BriefProduct[]): string[] {
  const tagged = products.filter((item) => clean(item.code)).map((item) => ({ category: clean(item.category), code: item.code!.trim() }));
  const covered = new Set(tagged.map((item) => item.category ? words(item.category) : ""));
  const plain = [...fromForm, ...products.filter((item) => !clean(item.code)).flatMap((item) => clean(item.category) ? [readable(item.category!.trim())] : [])];
  return unique([
    ...plain.filter((value) => !covered.has(words(value))),
    ...tagged.map((item) => item.category ? `${readable(item.category)} (tag ${item.code})` : `Tag ${item.code}`),
  ]);
}
const join = (values: readonly (string | null | undefined)[], between = ", "): string | null => values.filter(Boolean).join(between) || null;

/** One timeline entry's useful facts, in the order a CRM needs them. Empty facts are left out. */
export function activityBrief(activity: ActivityBriefInput, answers: readonly ActivityAnswerInput[] = []): readonly ActivityBriefRow[] {
  const topics = readTopics(answers);
  const all = (topic: Topic) => topics.get(topic) ?? [];
  const one = (topic: Topic) => topics.get(topic)?.[0];
  const visit = activity.kind === "visit" || activity.kind === "purchase";
  const purchase = activity.kind === "purchase" || activity.purpose === "purchase";
  const isBought = (item: BriefProduct) => item.interest === "bought" || (purchase && item.interest !== "ordered" && item.interest !== "seen");
  const outcome = clean(activity.outcome);
  const unreached = clean(activity.non_contact_reason);
  const result = one("status") ? visitResultLabel(one("status")) : visit ? visitResultLabel(outcome) : outcome ?? (unreached ? `Not reached (${unreached})` : null);
  const bought = productList(withOther(all("bought"), all("bought_other")), activity.products.filter(isBought));
  const source = withOther(all("source"), all("source_other"));
  const staff = clean(activity.attended_by) ?? clean(activity.staff);
  const crm = clean(activity.recorded_by);

  const values: Readonly<Record<ActivityBriefKey, string | null>> = {
    remark: clean(activity.notes) ?? join(unique(all("remark")), "; "),
    result,
    looking_for: join([...unique(all("requirement")),
      ...productList(withOther(all("seen"), all("seen_other")), activity.products.filter((item) => !isBought(item) && item.interest !== "ordered"))]),
    wants_more: join(unique(all("wants_more"))),
    bought: join(bought),
    ordered: join(productList(withOther(all("ordered"), all("ordered_other")), activity.products.filter((item) => item.interest === "ordered"))),
    not_bought_reason: purchase || bought.length ? null : join(withOther(all("reason"), all("reason_other"))),
    budget: one("budget") ?? null,
    occasion: join(unique([...all("occasion"), ...all("bridal"), ...(one("wedding_month") || one("wedding_year") ? [`Wedding ${join([one("wedding_month"), one("wedding_year")], " ")}`] : [])])),
    potential: one("potential") ? `${one("potential")}${one("potential_reason") ? ` (${one("potential_reason")})` : ""}` : one("potential_reason") ?? null,
    refreshments: join([
      ...withOther(all("beverage"), all("beverage_other")),
      ...withOther(all("sugar"), all("sugar_other")).map((value) => /sugar/i.test(value) ? value : `Sugar: ${value}`),
      ...withOther(all("snack"), all("snack_other")),
    ], " · "),
    instagram: followLabel(one("instagram"), one("instagram_reason"), { yes: "Follows us", no: "Not following", already: "Already follows us" }),
    google_review: followLabel(one("review"), one("review_reason"), { yes: "Given", no: "Not given", already: "Already given" }),
    other_store: one("other_store") ?? null,
    next_visit: one("next_visit") ?? null,
    contact_by: one("contact_by") ?? null,
    instagram_id: one("instagram_id") ?? null,
    lead_source: source.length ? `${source.join(", ")}${one("reference") ? ` (${one("reference")})` : ""}` : null,
    assigned_to: one("assigned_to") ?? null,
    attended_by: join([staff, crm && crm !== staff ? `CRM ${crm}` : null], " · "),
  };
  return ORDER.flatMap((key) => values[key] ? [{ key, label: LABELS[key], value: values[key] }] : []);
}

export type ClientBriefEntry = Readonly<{ /** The contact, so a fact can be traced to it. */ code?: string | undefined; at: string; date_given?: boolean | undefined; visit: boolean; purchase: boolean; rows: readonly ActivityBriefRow[] }>;
export type ClientBriefRow = ActivityBriefRow & Readonly<{ at: string | null; code?: string | undefined }>;

const CLIENT_LABELS: Partial<Record<ActivityBriefKey, string>> = { remark: "Last remark", result: "Last visit", attended_by: "Last attended by" };
/** Facts about one contact, not about the client. */
const ENTRY_ONLY: ReadonlySet<ActivityBriefKey> = new Set(["lead_source"]);
/** At most this many purchases are named under Bought. */
const BOUGHT_SHOWN = 3;

/**
 * The client in a few lines: for each fact the newest entry that holds it (entries newest first), with its
 * day. A reason for not buying goes once they buy, and a planned visit goes once they come again.
 */
export function clientBrief(entries: readonly ClientBriefEntry[]): readonly ClientBriefRow[] {
  const firstVisit = entries.findIndex((entry) => entry.visit || entry.purchase);
  const firstPurchase = entries.findIndex((entry) => entry.purchase || entry.rows.some((row) => row.key === "bought"));
  return ORDER.flatMap((key): ClientBriefRow[] => {
    if (ENTRY_ONLY.has(key)) return [];
    const inStore = entries.findIndex((entry) => (entry.visit || entry.purchase) && entry.rows.some((row) => row.key === key));
    // The last visit's result only; who met the client in the store comes before who sent a form or called.
    const index = key === "result" || (key === "attended_by" && inStore >= 0) ? inStore : entries.findIndex((entry) => entry.rows.some((row) => row.key === key));
    if (index < 0) return [];
    if (key === "not_bought_reason" && firstPurchase >= 0 && firstPurchase < index) return [];
    if (key === "next_visit" && firstVisit >= 0 && firstVisit < index) return [];
    const entry = entries[index]!;
    const row = entry.rows.find((item) => item.key === key)!;
    const value = key === "bought"
      ? unique(entries.flatMap((item) => item.rows.filter((found) => found.key === "bought").map((found) => found.value))).slice(0, BOUGHT_SHOWN).join("; ")
      : row.value;
    return [{ key, label: CLIENT_LABELS[key] ?? row.label, value, at: entry.date_given === false ? null : entry.at, ...(entry.code ? { code: entry.code } : {}) }];
  });
}

/**
 * Which entries to open for their form answers: the newest few contacts, then older visits and purchases,
 * since those hold preferences such as beverages and Instagram.
 */
export function clientBriefReads<T extends Readonly<{ kind?: string | null | undefined; purpose: string }>>(entries: readonly T[], limit = 6): readonly T[] {
  const newest = entries.slice(0, Math.ceil(limit / 2));
  const visits = entries.slice(newest.length).filter((entry) => entry.kind === "visit" || entry.kind === "purchase");
  return [...newest, ...visits].slice(0, limit);
}
