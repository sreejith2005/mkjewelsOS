import { titleCase } from "@/lib/format";
import { CUSTOMER_STAGE_LABELS, formatPhone, type CustomerLifecycleStage } from "@jewelos/core";
import type { CustomerAnswer, CustomerClientPage, CustomerFieldStandard } from "./api";
import { formatDate, formatProfileDate } from "./format";
import type { EarlierValue } from "./parts";

/**
 * How a customer page's answers become labelled facts. Presentation only: the
 * values, their sources and history all come from customer_get_client_page,
 * and the same facts serve the full page, the preview and the duplicate
 * comparison, so a field reads the same everywhere.
 */

export type FieldSpec = Readonly<{ key: string; label: string }>;
export type GroupSpec = Readonly<{ id: string; title: string; fields: readonly FieldSpec[]; open?: boolean }>;

/** Every customer page has the same groups; answers not listed in any go to Other details. */
export const PROFILE_GROUPS: readonly GroupSpec[] = [
  { id: "personal", title: "Personal", open: true, fields: [
    { key: "gender", label: "Gender" }, { key: "dob", label: "Date of birth" }, { key: "anniversary", label: "Anniversary" },
    { key: "marital_status", label: "Marital status" }, { key: "wedding_month", label: "Wedding month" }, { key: "wedding_year", label: "Wedding year" },
    { key: "community", label: "Community" }, { key: "occupation", label: "Occupation" },
  ] },
  { id: "address", title: "Address", open: true, fields: [
    { key: "address", label: "Address" }, { key: "locality", label: "Locality / area" }, { key: "city", label: "City" },
    { key: "district", label: "District" }, { key: "state", label: "State" }, { key: "country", label: "Country" }, { key: "pincode", label: "Pincode" },
  ] },
  { id: "sales", title: "Store and sales", open: true, fields: [
    { key: "client_category", label: "Ticket size" }, { key: "store", label: "Store" }, { key: "salesperson", label: "Salesperson" },
    { key: "acquisition_source", label: "How they found us" }, { key: "lead_source", label: "How they came (as written)" },
    { key: "first_interaction_source", label: "First contact through" }, { key: "buyer_status", label: "Buyer status (as written)" },
    // As a sheet wrote them; the purchases themselves come from the billing data (migration 0501).
    { key: "first_purchase_date", label: "First purchase (as written)" }, { key: "recent_purchase_date", label: "Latest purchase (as written)" },
    { key: "last_interaction_date", label: "Last interaction (as written)" },
    { key: "client_bought_any_product", label: "Bought any product" }, { key: "not_bought_reasons", label: "Why not bought" },
  ] },
  { id: "interests", title: "Product interests", open: true, fields: [
    { key: "seen_categories", label: "Seen categories" }, { key: "bought_categories", label: "Bought categories" },
    { key: "seen_tags", label: "Seen tags" }, { key: "bought_tags", label: "Bought tags" },
  ] },
  { id: "hospitality", title: "Hospitality", open: true, fields: [
    { key: "beverage", label: "Beverage" }, { key: "sugar", label: "Sugar" }, { key: "snack", label: "Snack" }, { key: "gift_given", label: "Gift given" },
  ] },
  { id: "feedback", title: "Feedback and reviews", open: true, fields: [
    { key: "google_review", label: "Google review" }, { key: "testimonial", label: "Testimonial" }, { key: "feedback", label: "Feedback" },
    { key: "thank_you_note", label: "Thank-you note" }, { key: "referrals_given", label: "Referrals given" },
  ] },
  { id: "calling", title: "Calling", open: true, fields: [
    { key: "do_not_contact_reason", label: "Do not contact, why" }, { key: "do_not_contact_date", label: "Do not contact since" },
    { key: "do_not_contact_noted_by", label: "Do not contact, noted by" },
    { key: "wrong_number_reason", label: "Wrong number, why" }, { key: "wrong_number_call_status", label: "Wrong number, call status" },
    { key: "wrong_number_remark", label: "Wrong number, remark" }, { key: "wrong_number_date", label: "Wrong number, noted on" },
  ] },
  { id: "checks", title: "Data checks", open: true, fields: [
    { key: "data_status", label: "Data status" }, { key: "contact_type", label: "Script status" },
  ] },
];
/** Shown with the contact details, not in Other details. */
export const CONTACT_KEYS = ["email", "communication_preference", "marketing_message"];

export function answerValue(answer: CustomerAnswer): string {
  if (answer.field_key === "dob" || answer.field_key === "anniversary") {
    const match = /^--(\d{2})-(\d{2})$/.exec(answer.value);
    return (match ? formatProfileDate(`1904-${match[1]}-${match[2]}`, false) : formatProfileDate(answer.value, true)) ?? answer.value;
  }
  if (/_date$/.test(answer.field_key) && /^\d{4}-\d{2}-\d{2}$/.test(answer.value)) return formatProfileDate(answer.value, true) ?? answer.value;
  return answer.value;
}

/** The current answer for a field and the different values seen before it. */
export function fieldOf(answers: readonly CustomerAnswer[], key: string): { current: CustomerAnswer | null; earlier: EarlierValue[] } {
  const all = answers.filter((answer) => answer.field_key === key);
  const current = all.find((answer) => answer.is_current) ?? null;
  const seen = new Set(current ? [answerValue(current).toLowerCase()] : []);
  const earlier: EarlierValue[] = [];
  for (const answer of all) {
    const value = answerValue(answer);
    if (answer === current || seen.has(value.toLowerCase())) continue;
    seen.add(value.toLowerCase());
    earlier.push({ value, source: answer.source_label, date: formatDate(answer.observed_at) });
  }
  return { current, earlier };
}

/** What a reading of a standardized field was taken as (migration 0455). */
const READING_STATUS: Record<string, string> = {
  standardized: "standardized", unmapped: "not standardized yet", missing: "not recorded", invalid: "not valid",
  wrong_field: "belongs to another field", cross_field: "from another field", ambiguous: "unclear, waiting for review", other: "other",
};
const RESULT_STATUS: Record<string, string> = {
  standardized: "Standardized", derived: "Worked out from the city", verified: "Verified", unmapped: "As written, not standardized yet",
  cross_field: "Taken from another field", conflict: "Differs from the city's state; check", cleared: "Removed on request", other: "Other",
};

/** One labelled fact: the value used now, where it came from, and every other value seen. */
export type ProfileFact = Readonly<{ key: string; label: string; value: string | null; current: string | null; earlier: readonly EarlierValue[] }>;

/**
 * A value as text, or null when nothing is recorded. "No", "false" and 0 are values, not gaps
 * (owner 2026-12-12): only null, undefined, an empty text or an empty list are empty.
 */
export function factText(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (Array.isArray(value)) return value.length ? value.map((item) => factText(item) ?? "").filter((item) => item !== "").join(", ") || null : null;
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "number") return Number.isFinite(value) ? value.toLocaleString("en-IN") : null;
  if (typeof value === "string") return value.trim() === "" ? null : value;
  return null;
}

function standardFact(field: FieldSpec, standard: CustomerFieldStandard): ProfileFact {
  const shown = factText(standard.value);
  return {
    key: field.key, label: field.label, value: shown,
    current: standard.status ? RESULT_STATUS[standard.status] ?? standard.status : null,
    // The value as each source wrote it, what it was standardized to, and how it was read.
    earlier: standard.readings.map((reading) => ({
      value: `${reading.raw}${reading.value && reading.value !== shown ? ` → ${reading.value}` : ""} (${READING_STATUS[reading.status] ?? reading.status})`,
      source: reading.source ?? "",
      date: formatDate(reading.observed_at),
    })),
  };
}

export function profileFact(page: Pick<CustomerClientPage, "answers" | "standards">, field: FieldSpec): ProfileFact {
  const standard = page.standards?.[field.key];
  if (standard) return standardFact(field, standard);
  const { current, earlier } = fieldOf(page.answers, field.key);
  return { key: field.key, label: field.label, value: current ? factText(answerValue(current)) : null, current: current ? `${current.source_label}, ${formatDate(current.observed_at)}` : null, earlier };
}

/**
 * Answers and cleaned (standardized-only) fields that belong to no group, as facts (labels as the sheets
 * name them): a field the profile layout does not know yet is still shown.
 */
export function otherFacts(page: Pick<CustomerClientPage, "answers" | "standards">): ProfileFact[] {
  const listed = new Set([...PROFILE_GROUPS.flatMap((group) => group.fields.map((field) => field.key)), ...CONTACT_KEYS]);
  const keys = [...new Set([
    ...page.answers.filter((answer) => !listed.has(answer.field_key)).map((answer) => answer.field_key),
    ...Object.keys(page.standards ?? {}).filter((key) => !listed.has(key)),
  ])];
  return keys.map((key) => profileFact(page, { key, label: page.answers.find((answer) => answer.field_key === key)?.label ?? titleCase(key) }));
}

/** A text field of the client record, or null. */
export function clientText(page: CustomerClientPage, key: string): string | null {
  const value = page.client[key];
  return typeof value === "string" && value ? value : null;
}
export function clientCount(page: CustomerClientPage, key: string): number {
  const value = page.client[key];
  return typeof value === "number" ? value : 0;
}

/** The customer's first source as people know it: the real origin, else the sheet's name. */
export function firstSourceLabel(page: CustomerClientPage): string | null {
  const firstSource = clientText(page, "first_source");
  return clientText(page, "first_origin")
    ?? (firstSource ? page.sheet_rows.find((item) => item.source === firstSource)?.label ?? titleCase(firstSource) : null);
}

/** The headline facts used by the comparison, in display text. */
export function summaryFacts(page: CustomerClientPage): Record<string, string | null> {
  // The database constrains lifecycle_stage to these values (migration 0405 check constraint).
  const stage = clientText(page, "lifecycle_stage") as CustomerLifecycleStage | null;
  const fact = (key: string, label = key) => profileFact(page, { key, label }).value;
  return {
    stage: stage ? CUSTOMER_STAGE_LABELS[stage] : null,
    email: fact("email"),
    other_phones: page.phones.filter((item) => item.kind !== "primary").map((item) => formatPhone(item.phone)).join(", ") || null,
    family: page.family?.household_code ?? null,
    referred_by: page.referred_by ? `${page.referred_by.name ?? "Unnamed"} (${page.referred_by.client_code})` : null,
    first_purchase: formatDate(clientText(page, "first_purchase_at")) || null,
    last_purchase: formatDate(clientText(page, "last_purchase_at")) || null,
    dob: fact("dob"), anniversary: fact("anniversary"), gender: fact("gender"), occupation: fact("occupation"), community: fact("community"),
    address: fact("address"), locality: fact("locality"), city: fact("city"), state: fact("state"), pincode: fact("pincode"),
    ticket_size: fact("client_category"), store: fact("store"), salesperson: fact("salesperson"), acquisition_source: fact("acquisition_source"),
    sheets: page.sheet_rows.map((item) => `${item.label} (${item.rows})`).join(", ") || null,
  };
}

/* ---------------------------------------------------------------------------
 * The whole record on the one client profile (migration 0648). Every key the
 * server sends has a place below or a reason not to be shown; anything new
 * goes to Other details by itself, and clientProfile.test.tsx fails until it
 * has been given its place.
 * ------------------------------------------------------------------------- */

/** Client columns with a place of their own on the page (the profile fields come through answers and standards). */
const CLIENT_PLACED: ReadonlySet<string> = new Set([
  ...PROFILE_GROUPS.flatMap((group) => group.fields.map((field) => field.key)), ...CONTACT_KEYS,
  "client_code", "primary_name", "referral_code", "referral_relation", "segment", "lifecycle_stage", "first_source", "first_origin", "first_seen_at",
  "last_contacted_at", "last_attempt_at", "interaction_count", "successful_interaction_count", "first_purchase_at", "last_purchase_at", "buyer_marks",
  "do_not_call", "archive_reason", "archived_at", "data_problems", "data_review", "data_reviewed_at", "verify_status", "verified_at", "verified_phones", "wrong_phones",
  "dob_status", "created_at", "updated_at",
]);
/** Client columns that say nothing to a person, with why. */
export const CLIENT_TECHNICAL: Readonly<Record<string, string>> = {
  id: "row id", household_id: "shown as the Family ID", referred_by_client_id: "shown as Referred by", merged_into_client_id: "a merged client opens the one it went into",
  archived_by: "row id", source_row: "row id", franchise_group_id: "shown as the franchise", data_reviewed_by: "shown by name in the notice", book: "which CRM's store",
  dob_year_known: "the date is written without its year", anniversary_year_known: "the date is written without its year",
  std_values: "shown field by field", std_codes: "codes of the values shown", std_status: "shown in Sources & history",
};
/** Keys of the record itself that are placed or only steer the page. */
const RECORD_PLACED: ReadonlySet<string> = new Set([
  "client", "family", "phones", "names", "identifiers", "referred_by", "field_sources", "needs_review_count", "franchise", "answers", "follow_ups", "appointments", "products",
  "sheet_rows", "possibly_same_as", "decisions", "tags", "data_problems", "data_review", "data_reviewed_at", "data_reviewed_by", "can_review_data", "archived", "archive_reason", "standards", "verification",
]);

const plain = (key: string, label: string, value: unknown): ProfileFact => ({ key, label, value: factText(value), current: null, earlier: [] });
const ISO_DAY = /^\d{4}-\d{2}-\d{2}T/;

/** What the page has no place for yet, so a new field shows the day the server sends it. */
export function unplacedFacts(page: CustomerClientPage): ProfileFact[] {
  const facts = (source: Readonly<Record<string, unknown>>, known: (key: string) => boolean) => Object.entries(source).filter(([key, value]) => !known(key) && factText(value) !== null)
    .map(([key, value]) => plain(key, titleCase(key), typeof value === "string" && ISO_DAY.test(value) ? formatDate(value) : value));
  return [
    ...facts(page.client, (key) => CLIENT_PLACED.has(key) || key in CLIENT_TECHNICAL),
    ...facts(page as unknown as Record<string, unknown>, (key) => RECORD_PLACED.has(key)),
  ];
}

/** The other values a field has been given, newest source rules aside: the current one, in any spelling of case or spaces, is not repeated. */
export function otherValues(page: Pick<CustomerClientPage, "answers" | "standards">, key: string): EarlierValue[] {
  const same = (value: string) => value.trim().replace(/\s+/g, " ").toLowerCase();
  const standard = page.standards?.[key];
  const shown = standard ? standard.value : fieldOf(page.answers, key).current;
  const seen = new Set<string>();
  if (standard) {
    for (const item of Array.isArray(standard.value) ? standard.value as readonly string[] : [standard.value]) if (typeof item === "string") seen.add(same(item));
    const joined = factText(standard.value);
    if (joined) seen.add(same(joined));
  } else if (shown) seen.add(same(answerValue(shown as CustomerAnswer)));
  const out: EarlierValue[] = [];
  const add = (value: string, source: string, at: string) => { if (!value.trim() || seen.has(same(value))) return; seen.add(same(value)); out.push({ value, source, date: formatDate(at) }); };
  // Another way of writing the value shown ("Bombay" for Mumbai) is not another value.
  for (const reading of standard?.readings ?? []) if (reading.value && seen.has(same(reading.value))) seen.add(same(reading.raw));
  for (const answer of page.answers) if (answer.field_key === key) add(answerValue(answer), answer.source_label, answer.observed_at);
  // Taken from another field ("MUMBAI 50" in the address): the reading is the only record of it.
  for (const reading of standard?.readings ?? []) add(reading.raw, reading.source ?? "", reading.observed_at);
  return out;
}

export type RecordGroup = Readonly<{ id: string; title: string; facts: readonly ProfileFact[] }>;

/** One field of the record with its other values, under the name the page uses for it. */
export function recordFact(page: CustomerClientPage, key: string): ProfileFact {
  const label = PROFILE_GROUPS.flatMap((group) => group.fields).find((field) => field.key === key)?.label ?? page.answers.find((answer) => answer.field_key === key)?.label ?? titleCase(key);
  return { ...profileFact(page, { key, label }), earlier: otherValues(page, key) };
}
export const factHeld = (fact: ProfileFact): boolean => fact.value !== null || fact.earlier.length > 0;

/**
 * Details: every remaining field in its group, then what belongs to none. Other values replace the "earlier" list.
 * `placed` are the fields with a better place on the page; an empty one stays here, where it can be added.
 */
export function recordGroups(page: CustomerClientPage, placed: ReadonlySet<string> = new Set()): RecordGroup[] {
  const withOthers = (fact: ProfileFact): ProfileFact => ({ ...fact, earlier: otherValues(page, fact.key) });
  const day = (key: string, label: string) => plain(key, label, clientText(page, key) ? formatDate(clientText(page, key)) : null);
  const extra: Record<string, ProfileFact[]> = {
    personal: [plain("dob_status", "Date of birth, status", page.client.dob_status)],
    sales: [day("first_purchase_at", "First purchase (billing)"), day("last_purchase_at", "Last purchase (billing)"), plain("buyer_marks", "Marked as buyer in", page.client.buyer_marks)],
    calling: [day("last_contacted_at", "Last reached"), day("last_attempt_at", "Last tried"),
      plain("interaction_count", "Contacts", `${clientCount(page, "interaction_count").toLocaleString("en-IN")} (${clientCount(page, "successful_interaction_count").toLocaleString("en-IN")} reached)`)],
    checks: [plain("needs_review_count", "Values to check", page.needs_review_count)],
  };
  const groups = PROFILE_GROUPS.map((group) => ({ id: group.id, title: group.title, facts: [...(extra[group.id] ?? []), ...group.fields.map((field) => withOthers(profileFact(page, field)))] }));
  return [...groups, { id: "other", title: "Other details", facts: [...otherFacts(page).map(withOthers), ...unplacedFacts(page)] }]
    .map((group) => ({ ...group, facts: group.facts.filter((fact) => !placed.has(fact.key) || !factHeld(fact)) }));
}

/** What decided how a value was read. */
const READ_BY: Readonly<Record<string, string>> = { alias: "from the word list" };

/** How a source is called, for records that carry only its key. */
export function sourceName(page: CustomerClientPage, source: string | null | undefined): string {
  if (!source) return "";
  return page.sheet_rows.find((item) => item.source === source)?.label ?? page.answers.find((item) => item.source === source)?.source_label ?? titleCase(source);
}

export type EveryValue = Readonly<{ key: string; label: string; values: readonly Readonly<{ value: string; source: string; date: string; now: boolean; note: string | null }>[] }>;

/** Every value each source gave, field by field, with how a cleaned one was read. */
export function everyValue(page: CustomerClientPage): EveryValue[] {
  const keys = [...new Set([...page.answers.map((answer) => answer.field_key), ...Object.keys(page.standards ?? {})])];
  return keys.map((key) => {
    const readings = page.standards?.[key]?.readings ?? [];
    const answers = page.answers.filter((answer) => answer.field_key === key);
    const readAs = (raw: string) => readings.filter((reading) => reading.raw === raw || raw.includes(reading.raw))
      .map((reading) => `${reading.value && reading.value !== reading.raw ? `read as ${reading.value}` : READING_STATUS[reading.status] ?? reading.status}${reading.method && reading.method !== "none" ? ` (${READ_BY[reading.method] ?? titleCase(reading.method).toLowerCase()})` : ""}`);
    const values = answers.map((answer) => ({
      value: answerValue(answer), source: answer.source_label, date: formatDate(answer.observed_at), now: answer.is_current,
      note: [...new Set([...readAs(answer.value), ...(answer.needs_review ? ["to be checked"] : [])])].join(", ") || null,
    }));
    for (const reading of readings) {
      if (answers.some((answer) => answer.value === reading.raw || answer.value.includes(reading.raw))) continue;
      values.push({ value: reading.raw, source: reading.source ?? "", date: formatDate(reading.observed_at), now: false, note: READING_STATUS[reading.status] ?? reading.status });
    }
    const status = page.standards?.[key]?.status;
    return { key, label: `${answers[0]?.label ?? titleCase(key)}${status ? ` · ${RESULT_STATUS[status] ?? status}` : ""}`, values };
  }).filter((field) => field.values.length > 0).sort((a, b) => a.label.localeCompare(b.label));
}
