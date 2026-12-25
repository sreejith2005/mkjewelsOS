/**
 * Verified customer data (migration 0527). Verified, not verified yet, wrong
 * number and do not contact are different things: a customer nobody has
 * checked keeps the ordinary display and is never shown as wrong.
 */

/** What a staff check found, for one number. */
export const CUSTOMER_VERIFY_OUTCOMES = ["confirmed", "partial", "needs_check", "wrong_number"] as const;
export type CustomerVerifyOutcome = (typeof CUSTOMER_VERIFY_OUTCOMES)[number];

export const CUSTOMER_VERIFY_OUTCOME_LABELS: Record<CustomerVerifyOutcome, string> = {
  confirmed: "Right person",
  partial: "Number right, name not confirmed",
  needs_check: "Could not confirm",
  wrong_number: "Wrong number",
};

export const CUSTOMER_VERIFY_OUTCOME_HINTS: Record<CustomerVerifyOutcome, string> = {
  confirmed: "You spoke to this customer on this number. Name and number are confirmed.",
  partial: "The number belongs to them (for example family answered), but the name was not confirmed.",
  needs_check: "No answer, or you are not sure. Someone should check again.",
  wrong_number: "This number is not this customer.",
};

/** A customer's status, worked out from the checks of each of their numbers. */
export type CustomerVerifyStatus = "verified" | "partial" | "needs_check" | "wrong_number";

export const CUSTOMER_VERIFY_STATUS_LABELS: Record<CustomerVerifyStatus, string> = {
  verified: "Verified",
  partial: "Number verified",
  needs_check: "Needs checking",
  wrong_number: "Wrong number",
};

/** Said of a customer nobody has checked: it does not mean the details are wrong. */
export const CUSTOMER_NOT_VERIFIED_LABEL = "Not verified yet";

/** Details a check or a trusted sheet can confirm. */
export const CUSTOMER_VERIFY_FIELDS = ["name", "phone", "dob", "anniversary", "address", "email", "purchase"] as const;
export type CustomerVerifyField = (typeof CUSTOMER_VERIFY_FIELDS)[number];

export const CUSTOMER_VERIFY_FIELD_LABELS: Record<CustomerVerifyField, string> = {
  name: "Name",
  phone: "Number",
  dob: "Date of birth",
  anniversary: "Anniversary",
  address: "Address",
  email: "Email",
  purchase: "Purchase",
};

/** Details a staff person can tick on top of what the result itself confirms. */
export const CUSTOMER_VERIFY_EXTRA_FIELDS: readonly CustomerVerifyField[] = ["dob", "anniversary", "address", "email"];

/**
 * What a check records as confirmed. Mirrors public.customer_verify: "Right
 * person" confirms name and number, "Number right" the number only, the other
 * results confirm nothing. Ticked details count only with "Right person" or
 * "Number right" (the name never with "Number right").
 */
export function customerVerifyFields(outcome: CustomerVerifyOutcome, ticked: readonly string[], hasNumber = true): CustomerVerifyField[] {
  const known = new Set<string>(CUSTOMER_VERIFY_FIELDS);
  const ticks = ticked.filter((field): field is CustomerVerifyField => known.has(field));
  let fields: CustomerVerifyField[];
  if (outcome === "confirmed") fields = [...ticks, "name", ...(hasNumber ? ["phone" as const] : [])];
  else if (outcome === "partial") fields = [...ticks.filter((field) => field !== "name"), "phone"];
  else fields = [];
  return [...new Set(fields)].sort();
}

/** Client database filter (customer_list p_filters.verification). */
export type CustomerVerificationFilter = "" | "verified" | "partial" | "checked" | "needs_check" | "wrong_number" | "not_checked";

export const CUSTOMER_VERIFICATION_FILTER_LABELS: Record<Exclude<CustomerVerificationFilter, "">, string> = {
  checked: "Verified or number verified",
  verified: "Verified",
  partial: "Number verified",
  needs_check: "Needs checking",
  wrong_number: "Wrong number",
  not_checked: CUSTOMER_NOT_VERIFIED_LABEL,
};

export type CustomerVerificationEvidence = Readonly<{
  id: string;
  phone: string | null;
  outcome: CustomerVerifyOutcome;
  fields: readonly string[];
  method: "employee" | "form" | "trusted_source";
  /** The trusted sheet's name, for sheet evidence. */
  source_label: string | null;
  by: string | null;
  at: string;
  note: string | null;
  withdrawn_at: string | null;
  withdrawn_reason: string | null;
  can_withdraw: boolean;
}>;

/** What the customer page shows (customer_get_client_page.verification). */
export type CustomerVerification = Readonly<{
  status: CustomerVerifyStatus | null;
  verified_at: string | null;
  verified_phones: readonly string[];
  wrong_phones: readonly string[];
  can_verify: boolean;
  /** Per number held now: the check that counts. */
  phones: readonly Readonly<{ phone: string; outcome: CustomerVerifyOutcome; method: CustomerVerificationEvidence["method"]; at: string }>[];
  /** The latest 50 checks, withdrawn ones included. */
  evidence: readonly CustomerVerificationEvidence[];
  evidence_total: number;
}>;

/** How a piece of evidence is described in one line. */
export function customerVerificationSource(item: Pick<CustomerVerificationEvidence, "method" | "source_label" | "by">): string {
  if (item.method === "trusted_source") return `Trusted sheet: ${item.source_label ?? "sheet"}`;
  if (item.method === "form") return `Form${item.by ? ` by ${item.by}` : ""}`;
  return `Checked by ${item.by ?? "a staff member"}`;
}

/** A customer holding a number typed in a form (customer_verify_lookup, migration 0529). */
export type CustomerVerifyCandidate = Readonly<{
  client_id: string;
  client_code: string;
  name: string | null;
  /** The number as stored (normalized). */
  phone: string;
  franchise: string | null;
  other_names: readonly string[];
  status: CustomerVerifyStatus | null;
  /** What counts for this number now, when it was checked before. */
  phone_outcome: CustomerVerifyOutcome | null;
}>;

/** A check chosen in a form, recorded after the form is saved. */
export type CustomerFormCheck = Readonly<{
  clientId: string;
  phone: string;
  outcome: CustomerVerifyOutcome;
  fields: readonly CustomerVerifyField[];
  note: string;
}>;

/** Checks to record after a form is saved: the same customer and number once (the first choice wins). */
export function uniqueFormChecks(checks: readonly CustomerFormCheck[]): CustomerFormCheck[] {
  const seen = new Set<string>();
  return checks.filter((check) => { const key = `${check.clientId}|${check.phone}`; if (seen.has(key)) return false; seen.add(key); return true; });
}

// ---------------------------------------------------------------------------
// Trusted sheets
// ---------------------------------------------------------------------------
export type TrustedSourceScope = "past" | "future" | "both";

export const TRUSTED_SOURCE_SCOPE_LABELS: Record<TrustedSourceScope, string> = {
  both: "Rows already read and new rows",
  past: "Only rows already read",
  future: "Only new rows from now on",
};

/** Details a trusted sheet can vouch for besides name and number. */
export const TRUSTED_SOURCE_EXTRA_FIELDS: readonly CustomerVerifyField[] = ["purchase", "dob", "anniversary", "address", "email"];

export type TrustedSourcePreviewResult = Readonly<{
  rows: number;
  rows_without_number: number;
  customers: number;
  numbers: number;
  become_verified: number;
  already_verified: number;
  staff_checked_numbers: number;
  staff_wrong_numbers: number;
}>;

export type TrustedSourcePreview = Readonly<{
  wanted_at: string;
  counted_at: string | null;
  rows_seen: number;
  ready: boolean;
  result: TrustedSourcePreviewResult | null;
}>;

export type TrustedSource = Readonly<{
  source: string;
  label: string;
  /** Migration 0530: the spreadsheet and the tab the rows are read from. */
  sheet?: string | null;
  tab?: string | null;
  one_time: boolean;
  franchise_code: string | null;
  rows: number | null;
  customers: number | null;
  counted_at: string | null;
  trust: Readonly<{
    id: string; fields: readonly string[]; scope: TrustedSourceScope; note: string | null; marked_at: string; marked_by: string | null;
    applied_rows: number; applied: boolean; customers: number;
  }> | null;
  /** A designation that ended is still withdrawing its checks. */
  removing: boolean;
  preview: TrustedSourcePreview | null;
}>;

export type TrustedSourcesPage = Readonly<{
  can_manage: boolean;
  sources: readonly TrustedSource[];
  history: readonly Readonly<{
    source: string; label: string; fields: readonly string[]; scope: TrustedSourceScope; note: string | null;
    marked_at: string; marked_by: string | null; removed_at: string | null; removed_by: string | null; remove_note: string | null;
  }>[];
}>;

// ---------------------------------------------------------------------------
// Progress for the directors
// ---------------------------------------------------------------------------
export type VerificationOverviewFilters = Readonly<{
  franchise: string;
  firstSource: string;
  segment: "" | "buyer" | "lead";
  method: "" | "staff" | "trusted_source";
  employee: string;
  /** YYYY-MM-DD, India days. */
  from: string;
  to: string;
}>;

export const EMPTY_VERIFICATION_OVERVIEW_FILTERS: VerificationOverviewFilters = {
  franchise: "all", firstSource: "", segment: "", method: "", employee: "", from: "", to: "",
};

export function verificationOverviewPayload(filters: VerificationOverviewFilters): Record<string, string> {
  const payload: Record<string, string> = {};
  if (filters.franchise) payload.franchise = filters.franchise;
  if (filters.firstSource) payload.first_source = filters.firstSource;
  if (filters.segment) payload.segment = filters.segment;
  if (filters.method) payload.method = filters.method;
  if (filters.employee) payload.employee = filters.employee;
  if (/^\d{4}-\d{2}-\d{2}$/.test(filters.from)) payload.from = filters.from;
  if (/^\d{4}-\d{2}-\d{2}$/.test(filters.to)) payload.to = filters.to;
  return payload;
}

export type VerificationOverview = Readonly<{
  /** True when a method, person or period is chosen: the figures then count what that evidence supports. */
  filtered_by_evidence: boolean;
  customers: number;
  numbers: number;
  verified: number;
  number_verified: number;
  needs_check: number;
  wrong_number_customers: number;
  not_verified: number;
  verified_numbers: number;
  wrong_numbers: number;
  do_not_contact: number;
  by_method: Readonly<{ staff: number; trusted_source: number }>;
  by_employee: readonly Readonly<{ id: string; name: string; customers: number; numbers: number; wrong_numbers: number; checks: number }>[];
  by_sheet: readonly Readonly<{ source: string; label: string; customers: number }>[];
  weeks: readonly Readonly<{ week: string; staff: number; trusted_source: number }>[];
  employees: readonly Readonly<{ id: string; name: string }>[];
  trusted_sheets: number;
}>;

/** How a sheet tab is named in Trusted sheets: the tab, else the source name. */
export function trustedSourceTitle(item: Pick<TrustedSource, "label" | "tab">): string {
  return item.tab ?? item.label;
}

/** Tabs that match a search: tab, spreadsheet or source name. */
export function filterTrustedSources<T extends Pick<TrustedSource, "label" | "tab" | "sheet">>(items: readonly T[], query: string): T[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [...items];
  return items.filter((item) => {
    const text = [item.tab, item.sheet, item.label].filter(Boolean).join(" ").toLowerCase();
    return words.every((word) => text.includes(word));
  });
}
