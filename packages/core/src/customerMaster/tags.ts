/**
 * Customer categories shown as coloured tags on the customer master list and
 * page. The keys come from customer.client_tags (migration 0428); this is the
 * only place that names them and gives them a colour.
 */

/** A colour family from the JewelOS theme. */
export type CustomerTagTone = "client" | "lead" | "danger" | "warning" | "gold" | "neutral" | "tier_top" | "tier_high" | "tier_mid" | "tier_base";

export type CustomerTag = Readonly<{ key: string; label: string; tone: CustomerTagTone }>;

const TAGS: Record<string, Omit<CustomerTag, "key">> = {
  do_not_contact: { label: "Do not contact", tone: "danger" },
  // A lead contacted once, by call, message or anything else (owner, 2026-11-28; migration 0455).
  new_lead: { label: "New lead", tone: "gold" },
  wrong_number: { label: "Wrong number", tone: "danger" },
  number_not_exist: { label: "Number does not exist", tone: "danger" },
  invalid_number: { label: "Invalid number", tone: "warning" },
  abroad: { label: "Abroad", tone: "gold" },
  do_not_call: { label: "Do not call", tone: "danger" },
  not_customer: { label: "Not a customer", tone: "warning" },
  staff: { label: "Staff", tone: "warning" },
  // One of their numbers is an employee's in Users (migration 0479); buyers keep the tag but stay in the list.
  employee: { label: "Staff", tone: "warning" },
  wrong_data: { label: "Wrong data", tone: "danger" },
  referred: { label: "Referred", tone: "neutral" },
  // Two records share a name and appeared together on one sheet row (migration 0436).
  possible_duplicate: { label: "Possibly same person", tone: "warning" },
  // A lead some sheet or JewelOS marked a buyer; only the billing data decides (owner, 2026-12-03; migration 0501).
  marked_buyer: { label: "Marked buyer elsewhere", tone: "gold" },
};

/**
 * Ticket-size categories from ALL BUYER LIST, highest first (owner, 2026-11-18):
 * ROCKET, DIAMOND, GOLD, SILVER.
 */
export const CUSTOMER_TIERS = ["ROCKET", "DIAMOND", "GOLD", "SILVER"] as const;
const TIER_TONE: Record<(typeof CUSTOMER_TIERS)[number], CustomerTagTone> = {
  ROCKET: "tier_top", DIAMOND: "tier_high", GOLD: "tier_mid", SILVER: "tier_base",
};

/** The tag for one key from the database. Store tags ("store:Bandra") show the store's name; "tier:ROCKET" shows Rocket. */
export function customerTag(key: string): CustomerTag {
  if (key.startsWith("store:")) return { key, label: key.slice("store:".length), tone: "neutral" };
  // The franchise a customer belongs to, shown when both franchises are on screen (migration 0433).
  if (key.startsWith("franchise:")) return { key, label: key.slice("franchise:".length), tone: "gold" };
  if (key.startsWith("tier:")) {
    const tier = key.slice("tier:".length).toUpperCase();
    const tone = (CUSTOMER_TIERS as readonly string[]).includes(tier) ? TIER_TONE[tier as (typeof CUSTOMER_TIERS)[number]] : "gold";
    return { key, label: tier.charAt(0) + tier.slice(1).toLowerCase(), tone };
  }
  const known = TAGS[key];
  return known ? { key, ...known } : { key, label: key.replace(/_/g, " "), tone: "neutral" };
}

/**
 * "Client", "Probable buyer" or "Lead" (owner 2026-12-14, migrations 0554 and 0555): a probable buyer is not a
 * client in the billing data but was marked a buyer elsewhere, such as the billing software account list.
 */
export function customerTypeLabel(segment: string | null | undefined, probableBuyer?: boolean | null): "Client" | "Probable buyer" | "Lead" {
  return segment === "buyer" ? "Client" : probableBuyer ? "Probable buyer" : "Lead";
}

/**
 * Client, probable buyer or lead first, then the categories in the order the database gives them.
 * A probable buyer carries the "marked_buyer" category (0501); it is shown as the type, not as a tag.
 */
export function customerTags(segment: string | null | undefined, keys: readonly string[] | null | undefined): CustomerTag[] {
  const possible = segment !== "buyer" && (keys ?? []).includes("marked_buyer");
  const type: CustomerTag = segment === "buyer"
    ? { key: "segment", label: "Client", tone: "client" }
    : possible ? { key: "segment", label: customerTypeLabel(segment, true), tone: "gold" }
    : { key: "segment", label: "Lead", tone: "lead" };
  return [type, ...(keys ?? []).filter((key) => !(possible && key === "marked_buyer")).map(customerTag)];
}
