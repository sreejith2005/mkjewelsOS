/**
 * Family and referrals with evidence (migration 0547). Each family member says how it is linked
 * (confirmed by a person, imported from sheets) and the evidence; possible members are linked by
 * the data but sit in another family. A person's family or referral decision holds against imports.
 */

export type CustomerRelationEvidence = Readonly<{
  type: "person" | "family_id" | "sheet" | "created" | "form" | "review";
  what?: string;
  by?: string | null;
  at?: string | null;
  reason?: string | null;
  code?: string;
  source?: string;
  row?: number | null;
  column?: string;
  rule?: string | null;
}>;

export type CustomerFamilyStatus = "self" | "confirmed" | "imported";

export type CustomerFamilyMember = Readonly<{
  client_code: string;
  name: string | null;
  self: boolean;
  main: boolean;
  phone: string | null;
  segment: string | null;
  status: CustomerFamilyStatus;
  evidence: readonly CustomerRelationEvidence[];
}>;

export type CustomerPossibleMember = Readonly<{
  client_code: string;
  name: string | null;
  household_code: string | null;
  family_size: number;
  why: readonly CustomerRelationEvidence[];
}>;

export type CustomerFamilyIdCheck = Readonly<{ code: string; customers: number; in_this_family: number; in_other_families: number; merged_or_archived: number }>;

export type CustomerReferralLink = Readonly<{
  client_code: string | null;
  name: string | null;
  /** Referred by: whether this is the referrer on record now. */
  current?: boolean;
  /** Referred: whether the referred customer's record names this customer. */
  linked?: boolean;
  evidence: readonly CustomerRelationEvidence[];
}>;

export type CustomerRelationshipEditKind = "family_add" | "family_remove" | "family_confirm" | "referrer_set" | "referrer_clear";

export type CustomerRelationshipEdit = Readonly<{
  id: string;
  kind: CustomerRelationshipEditKind;
  at: string;
  reason: string | null;
  change: string | null;
  other_code: string | null;
  member_code: string | null;
  by: string | null;
  undone_at: string | null;
  can_undo: boolean;
}>;

export type CustomerRelationships = Readonly<{
  client_code: string;
  household_code: string | null;
  can_edit: boolean;
  members: readonly CustomerFamilyMember[];
  counts: Readonly<{ total: number; others: number; confirmed: number; imported: number; possible: number; archived_hidden: number }>;
  possible: readonly CustomerPossibleMember[];
  family_ids: readonly CustomerFamilyIdCheck[];
  referred_by: readonly CustomerReferralLink[];
  referred: readonly CustomerReferralLink[];
  history: readonly CustomerRelationshipEdit[];
}>;

export const CUSTOMER_EVIDENCE_MISSING = "Original source evidence is not available.";

/** One line of evidence, in words. */
export function customerEvidenceText(e: CustomerRelationEvidence): string {
  switch (e.type) {
    case "family_id":
      return `${e.what ?? "Same Family ID on a sheet"}: ${e.code ?? ""}${e.source ? ` (${e.source})` : ""}`;
    case "sheet":
      return `${e.what ? `${e.what}: ` : ""}${e.source ?? "Sheet"}${e.row ? `, row ${e.row}` : ""}${e.column ? `, column "${e.column}"` : ""}`;
    case "review":
      return `${e.what ?? "Review duplicates"}${e.rule ? ` (${e.rule})` : ""}`;
    default:
      return [e.what, e.source ? `(${e.source})` : null, e.by ? `by ${e.by}` : null].filter(Boolean).join(" ");
  }
}

/** Why a Family ID search can find more (or other) customers than the family on the page. */
export function customerFamilyIdNote(check: CustomerFamilyIdCheck): string | null {
  const parts: string[] = [];
  if (check.in_other_families) parts.push(`${check.in_other_families} in another family`);
  if (check.merged_or_archived) parts.push(`${check.merged_or_archived} merged or archived`);
  if (!parts.length) return null;
  return `Searching ${check.code} finds ${check.customers} customers: ${check.in_this_family} in this family, ${parts.join(", ")}.`;
}

export const CUSTOMER_RELATIONSHIP_EDIT_LABELS: Record<CustomerRelationshipEditKind, string> = {
  family_add: "Added to the family",
  family_remove: "Taken out of the family",
  family_confirm: "Confirmed in the family",
  referrer_set: "Referrer set",
  referrer_clear: "Referrer cleared",
};
