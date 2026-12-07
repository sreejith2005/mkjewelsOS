/**
 * The CRM workspace's shared business rules (owner brief 2026-12-07): the
 * walk-in visit status classification, the Not Bought lifecycle boundary,
 * ageing buckets, gift entry validation and referral rows.
 *
 * The database is the authority. Migration 0513 holds the same sets in
 * customer.visit_status_classes(); crmWorkspace.test.ts and the pgTAP test
 * 0513_crm_workspace.test.sql check that both give every known status the
 * same classes, so a dashboard card, its drill-down and this file never
 * disagree.
 */

/** A visit status as the legacy dashboard compared it: upper case, every run of other characters one "_". */
export function normalizeVisitStatus(raw: string | null | undefined): string {
  return (raw ?? "").toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_+|_+$/g, "");
}

/**
 * The classes a visit counts in. They are not exclusive: ORDER_PLACED_AND_BUYING_NEW_PRODUCT
 * is an order placed and an upsale. "Bought" is the legacy completed purchase only; an order
 * placed or picked up is a commercial outcome counted on its own card.
 */
export const VISIT_STATUS_CLASSES = ["bought", "not_bought", "order_placed", "order_pickup", "repair_placed", "repair_pickup", "upsale", "product_return"] as const;
export type VisitStatusClass = (typeof VISIT_STATUS_CLASSES)[number];

// Plain arrays, not Sets: this module must stay free of top-level work so the
// web build leaves it out of the startup bundle (core has no sideEffects flag).
const SETS: Readonly<Record<VisitStatusClass, readonly string[]>> = {
  bought: ["YES", "YES_AND_ORDER_PLACED", "ORDER_PICKUP_AND_BUYING_NEW_PRODUCT", "REPAIR_PICKUP_AND_BUYING_NEW_PRODUCT", "REPAIR_PLACED_AND_BUYING_NEW_PRODUCT"],
  // The operational Not Bought list's four spellings (legacy isNotBoughtStatusMumbai_).
  not_bought: ["NO", "NOT_BOUGHT", "NOT_BOUGHT_ANY_PRODUCT", "CLIENT_NOT_BOUGHT_ANY_PRODUCT"],
  order_placed: ["ORDER_PLACED", "ORDER_PLACED_AND_BUYING_NEW_PRODUCT", "ORDER_PLACED_AND_MAKING_NEW_ORDER", "YES_AND_ORDER_PLACED"],
  order_pickup: ["ORDER_PICKUP", "ORDER_PICKUP_AND_BUYING_NEW_PRODUCT", "ORDER_PICKUP_AND_MAKING_NEW_ORDER"],
  repair_placed: ["REPAIR_PLACED", "REPAIR_PLACED_AND_BUYING_NEW_PRODUCT", "REPAIR_PLACED_AND_MAKING_NEW_ORDER"],
  repair_pickup: ["REPAIR_PICKUP", "REPAIR_PICKUP_AND_BUYING_NEW_PRODUCT", "REPAIR_PICKUP_AND_MAKING_NEW_ORDER"],
  upsale: [
    "REPAIR_PLACED_AND_BUYING_NEW_PRODUCT", "REPAIR_PLACED_AND_MAKING_NEW_ORDER",
    "REPAIR_PICKUP_AND_BUYING_NEW_PRODUCT", "REPAIR_PICKUP_AND_MAKING_NEW_ORDER",
    "ORDER_PLACED_AND_BUYING_NEW_PRODUCT", "ORDER_PLACED_AND_MAKING_NEW_ORDER",
    "ORDER_PICKUP_AND_BUYING_NEW_PRODUCT", "ORDER_PICKUP_AND_MAKING_NEW_ORDER",
  ],
  product_return: ["PRODUCT_RETURN"],
};

/** Statuses that count in no class but are known: a visit, not an unknown answer. */
const NEUTRAL: readonly string[] = ["PRODUCT_EXCHANGE", "STORE_VISIT", "PRICE_CALCULATION"];

/** Every status the classification knows, for fixtures and the parity test. */
export function knownVisitStatuses(): string[] {
  return [...new Set([...Object.values(SETS).flat(), ...NEUTRAL])].sort();
}

export function visitStatusClasses(raw: string | null | undefined): VisitStatusClass[] {
  const status = normalizeVisitStatus(raw);
  return VISIT_STATUS_CLASSES.filter((name) => SETS[name].includes(status));
}

/** A status no class or neutral list knows: shown as "Unclassified", never guessed. */
export function isUnknownVisitStatus(raw: string | null | undefined): boolean {
  const status = normalizeVisitStatus(raw);
  return !!status && !NEUTRAL.includes(status) && visitStatusClasses(status).length === 0;
}

/** The legacy Not Bought tracking start (CRM_CONFIG.NOT_BOUGHT_TRACKING_START); the server setting crm.not_bought_from wins. */
export const DEFAULT_NOT_BOUGHT_FROM = "2026-09-09";

export const NOT_BOUGHT_AGE_BUCKETS = [
  { key: "d0to30", label: "0–30 days", max: 30 },
  { key: "d31to60", label: "31–60 days", max: 60 },
  { key: "d61to90", label: "61–90 days", max: 90 },
  { key: "d90plus", label: "Over 90 days", max: Number.POSITIVE_INFINITY },
] as const;
export type NotBoughtAgeBucket = (typeof NOT_BOUGHT_AGE_BUCKETS)[number]["key"];

export function notBoughtAgeBucket(days: number): NotBoughtAgeBucket {
  return NOT_BOUGHT_AGE_BUCKETS.find((bucket) => Math.max(0, days) <= bucket.max)!.key;
}

/** The dashboard's periods; days are Asia/Kolkata business days. */
export const CRM_DASHBOARD_PERIODS = ["today", "yesterday", "this_week", "last_week", "this_month", "last_month", "all", "custom"] as const;
export type CrmDashboardPeriod = (typeof CRM_DASHBOARD_PERIODS)[number];
export const CRM_DASHBOARD_PERIOD_LABELS: Readonly<Record<CrmDashboardPeriod, string>> = {
  today: "Today", yesterday: "Yesterday", this_week: "This week", last_week: "Last week",
  this_month: "This month", last_month: "Last month", all: "All data", custom: "Custom dates",
};

/** The dashboard's cards; each opens the visits behind it (crm_dashboard_drill). */
export const CRM_DASHBOARD_CARDS = [
  { key: "walkins", label: "Walk-ins" },
  { key: "bought", label: "Bought" },
  { key: "not_bought", label: "Not bought" },
  { key: "order_placed", label: "Order placed" },
  { key: "order_pickup", label: "Order pickup" },
  { key: "repair_placed", label: "Repair placed" },
  { key: "repair_pickup", label: "Repair pickup" },
  { key: "upsale", label: "Upsale" },
  { key: "product_return", label: "Product return" },
  { key: "unclassified", label: "Unclassified status" },
] as const;
export type CrmDashboardCard = (typeof CRM_DASHBOARD_CARDS)[number]["key"];

/** The lifecycle drill-downs. */
export const CRM_LIFECYCLE_DRILLS = ["open_today", "open_total", "converted", "cohort", "repeat_buyers", "age_d0to30", "age_d31to60", "age_d61to90", "age_d90plus"] as const;
export type CrmLifecycleDrill = (typeof CRM_LIFECYCLE_DRILLS)[number];

/** A certificate number as stored for uniqueness: upper case, no spaces. */
export function normalizeCertificate(raw: string): string {
  return raw.toUpperCase().replace(/\s+/g, "");
}

export const GIFT_CERTIFICATE_MAX_LENGTH = 40;
export const GIFT_MAX_COUNT = 100;

export type GiftEntryDraft = Readonly<{ clientName: string; phone: string; salespersonId: string; branchId: string; amount: string; certificates: readonly string[] }>;

/** The same checks the database makes (crm_gift_save), so a person sees them before saving. */
export function validateGiftEntry(entry: GiftEntryDraft): string[] {
  const problems: string[] = [];
  if (!entry.clientName.trim()) problems.push("Enter the client's name.");
  if (entry.phone.replace(/\D/g, "").length < 10) problems.push("Enter a valid phone number.");
  if (!entry.salespersonId) problems.push("Choose the salesperson.");
  if (!entry.branchId) problems.push("Choose the branch.");
  const amount = Number(entry.amount);
  if (entry.amount.trim() === "" || !Number.isFinite(amount) || amount < 0) problems.push("The amount must be zero or more.");
  const count = entry.certificates.length;
  if (count < 1 || count > GIFT_MAX_COUNT) problems.push(`Give between 1 and ${GIFT_MAX_COUNT} gifts.`);
  const seen = new Set<string>();
  entry.certificates.forEach((raw, index) => {
    const value = normalizeCertificate(raw);
    if (!value) problems.push(`Enter certificate number ${index + 1}.`);
    else if (value.length > GIFT_CERTIFICATE_MAX_LENGTH) problems.push(`Certificate number ${index + 1} is longer than ${GIFT_CERTIFICATE_MAX_LENGTH} characters.`);
    else if (seen.has(value)) problems.push(`Certificate ${value} is entered twice.`);
    seen.add(value);
  });
  return problems;
}

export const REFERRAL_MAX_ROWS = 20;
export type ReferralRowDraft = Readonly<{ name: string; phone: string }>;

/** Rows that will be sent: trimmed, blank rows dropped. The database checks again. */
export function referralRowProblems(rows: readonly ReferralRowDraft[]): string[] {
  const filled = rows.filter((row) => row.name.trim() || row.phone.trim());
  const problems: string[] = [];
  if (filled.length === 0) problems.push("Add at least one referral.");
  if (filled.length > REFERRAL_MAX_ROWS) problems.push(`Add up to ${REFERRAL_MAX_ROWS} referrals at a time.`);
  filled.forEach((row, index) => {
    if (!row.name.trim()) problems.push(`Enter the name of referral ${index + 1}.`);
    if (row.phone.replace(/\D/g, "").length < 10) problems.push(`Enter a valid phone number for referral ${index + 1}.`);
  });
  return problems;
}
