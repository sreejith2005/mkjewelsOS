/**
 * Review duplicates by rule (migration 0537). Every open "One number,
 * different names" and "Same name, different numbers" case falls under one
 * rule with a proposal. Deciding records the decision and closes the case; it
 * never merges, separates or splits customers.
 */

export const CUSTOMER_REVIEW_RULES = ["R1", "R2", "R3", "R4", "R5", "N1", "S1", "S2", "S3", "S4"] as const;
export type CustomerReviewRule = (typeof CUSTOMER_REVIEW_RULES)[number];

/** What a case can be decided as. */
export type CustomerReviewDecision = "same" | "different" | "not_a_person" | "family";

export const CUSTOMER_REVIEW_DECISION_LABELS: Record<CustomerReviewDecision, string> = {
  same: "Same person",
  different: "Different people",
  not_a_person: "Not a person",
  family: "Family member",
};

/**
 * Family relations (migration 0571, customer.family_relations()): what the second person is to the first.
 * "unknown" is "same family, relation not known".
 */
export const CUSTOMER_FAMILY_RELATIONS = [
  "unknown", "husband", "wife", "father", "mother", "son", "daughter", "brother", "sister",
  "father_in_law", "mother_in_law", "son_in_law", "daughter_in_law", "brother_in_law", "sister_in_law",
  "grandfather", "grandmother", "grandson", "granddaughter", "uncle", "aunt", "nephew", "niece", "cousin", "other_relative",
] as const;
export type CustomerFamilyRelation = (typeof CUSTOMER_FAMILY_RELATIONS)[number];

export const CUSTOMER_FAMILY_RELATION_LABELS: Record<CustomerFamilyRelation, string> = {
  unknown: "Relation not known", husband: "Husband", wife: "Wife", father: "Father", mother: "Mother", son: "Son", daughter: "Daughter",
  brother: "Brother", sister: "Sister", father_in_law: "Father-in-law", mother_in_law: "Mother-in-law", son_in_law: "Son-in-law",
  daughter_in_law: "Daughter-in-law", brother_in_law: "Brother-in-law", sister_in_law: "Sister-in-law", grandfather: "Grandfather",
  grandmother: "Grandmother", grandson: "Grandson", granddaughter: "Granddaughter", uncle: "Uncle", aunt: "Aunt", nephew: "Nephew",
  niece: "Niece", cousin: "Cousin", other_relative: "Other relative",
};

/** The family details of a "family" decision. sure: false is a best guess; ignored when the relation is unknown. */
export type CustomerFamilyDetails = Readonly<{ relation: CustomerFamilyRelation; sure: boolean }>;
export const CUSTOMER_FAMILY_UNKNOWN: CustomerFamilyDetails = { relation: "unknown", sure: true };

/** "Seema Mehta is Rakesh Mehta's wife (not sure)", or "same family, relation not known". */
export function familyPhrase(other: string, of: string, relation: CustomerFamilyRelation, sure: boolean | null): string {
  if (relation === "unknown") return `${other} and ${of}: same family, relation not known`;
  const label = CUSTOMER_FAMILY_RELATION_LABELS[relation].toLowerCase();
  return `${other} is ${of}'s ${label}${sure === false ? " (not sure)" : ""}`;
}

/** A family link stored on a customer (customer_family_links, migration 0571). */
export type CustomerFamilyLink = Readonly<{
  id: string; relation: CustomerFamilyRelation; sure: boolean | null;
  /** true: the relation says what the other person is to this customer; false: what this customer is to them. */
  of_this: boolean;
  other_code: string | null; other_name: string | null;
  /** The other person is only a name written with this customer's number. */
  on_this_number: boolean;
  made_by: string | null; made_at: string; edited_at: string | null;
}>;
export type CustomerFamilyLinks = Readonly<{ can_edit: boolean; links: readonly CustomerFamilyLink[] }>;

export type CustomerReviewRuleInfo = Readonly<{
  rule: CustomerReviewRule;
  list: "shared_phone" | "same_name";
  title: string;
  /** One line: what the rule catches. */
  catches: string;
  /** null: no proposal, a person decides (N1). */
  proposal: CustomerReviewDecision | null;
}>;

export const CUSTOMER_REVIEW_RULE_INFO: Record<CustomerReviewRule, CustomerReviewRuleInfo> = {
  R1: { rule: "R1", list: "shared_phone", title: "Same name once tidied", catches: "The two names are the same after removing dates, codes and extra words (\"12-08 ASHA SHAH INSTA\" and \"Asha Shah\").", proposal: "same" },
  R2: { rule: "R2", list: "shared_phone", title: "Same name, written differently", catches: "Spelling, spacing, word order, initials, a short form, or a middle name added or dropped.", proposal: "same" },
  R3: { rule: "R3", list: "shared_phone", title: "One name is part of the other", catches: "Only the first name, only the surname, or one word of the full name.", proposal: "same" },
  R4: { rule: "R4", list: "shared_phone", title: "The other name is not a person", catches: "A shop, an address or words that are not a name, written in the name column.", proposal: "not_a_person" },
  R5: { rule: "R5", list: "shared_phone", title: "Same surname, different first name", catches: "Almost always family sharing one number. Approving records them as family, relation not known; set the relation by deciding one by one.", proposal: "family" },
  N1: { rule: "N1", list: "shared_phone", title: "No rule fits", catches: "Completely different names, one word different, a name added, or the same first name with another surname. A person decides.", proposal: null },
  S1: { rule: "S1", list: "same_name", title: "Nothing in common but the name", catches: "No date of birth, anniversary, email, address, pincode, number or family in common.", proposal: "different" },
  S2: { rule: "S2", list: "same_name", title: "Same name, details differ", catches: "Both have a date of birth, anniversary or email, and they are different.", proposal: "different" },
  S3: { rule: "S3", list: "same_name", title: "Same name, two or more strong matches", catches: "Two or more of: date of birth, anniversary, email, full address, a shared number.", proposal: "same" },
  S4: { rule: "S4", list: "same_name", title: "Same name, weak evidence only", catches: "Only pincode, locality, family or another name in common. Strongest first.", proposal: "different" },
};

/** The order rules are shown in: each list's rules, the person's list last. */
export const CUSTOMER_REVIEW_RULE_ORDER: readonly CustomerReviewRule[] = ["R1", "R2", "R3", "R4", "R5", "N1", "S1", "S2", "S3", "S4"];

export type CustomerRuleCounts = Readonly<{ open: number; rejected: number; decided: number }>;

export type CustomerRuleReviewBatch = Readonly<{
  id: string; rule: CustomerReviewRule | null; action: "approve" | "reject" | "accept_ai" | CustomerReviewDecision;
  items: number; at: string; by: string | null; undone_at: string | null;
}>;

export type CustomerRuleReviewOverview = Readonly<{
  rules: Readonly<Partial<Record<CustomerReviewRule, CustomerRuleCounts>>>;
  /** Migration 0538: same-name pairs confirmed as one person, still two records. */
  ready_to_merge?: number;
  /** Merged here (each can be undone). */
  merged?: number;
  ai?: Readonly<{ used_today: number; daily_limit: number }>;
  /** Cases not sorted into a rule yet (the background sorts them within minutes). */
  unsorted: number;
  batches: readonly CustomerRuleReviewBatch[];
}>;

export type CustomerRuleReviewSide = Readonly<{
  client_code: string; name: string | null; other_names: readonly string[]; phones: readonly string[];
  city: string | null; pincode: string | null; segment: string | null; first_source: string | null;
  first_seen_at: string | null; interaction_count: number | null;
  /** Migration 0553: the same facts the other Review duplicates tabs show. */
  franchise?: string | null; first_origin?: string | null; last_contacted_at?: string | null; sheet_rows?: number;
  /** Migration 0555: not a client but marked a buyer elsewhere. */
  probable_buyer?: boolean;
}>;

/** Same name evidence: each field same / different / missing (one side has nothing). */
export type SameNameEvidence = Readonly<{
  dob?: string; anniversary?: string; email?: string; address?: string; pincode?: string; locality?: string;
  same_family?: boolean; share_a_number?: boolean; share_another_name?: boolean; both_buyers?: boolean; strong?: number;
  /** One number, different names: how the names relate. */
  relation?: string;
}>;

export type CustomerRuleReviewItem = Readonly<{
  id: string;
  kind: "shared_phone" | "same_name";
  rule: CustomerReviewRule;
  proposal: CustomerReviewDecision | null;
  evidence: SameNameEvidence | null;
  other_name: string | null;
  other_name_source: string | null;
  a: CustomerRuleReviewSide;
  b: CustomerRuleReviewSide | null;
  /** Migration 0538: the AI's suggestion, when someone asked for one. */
  ai?: Readonly<{ suggestion: "same" | "different" | "not_a_person" | "family" | "unsure"; confidence: "high" | "low"; reason: string | null; at: string }> | null;
}>;

export type CustomerRuleReviewPage = Readonly<{ total: number; items: readonly CustomerRuleReviewItem[] }>;

const RELATION_LABELS: Record<string, string> = {
  same_after_cleanup: "same once tidied", spacing: "spacing", word_order: "word order", initials: "initials", spelling: "spelling",
  short_form: "short form", middle_name_added_or_dropped: "middle name added or dropped", first_name_only: "first name only",
  surname_only: "surname only", one_word_inside: "one word of the name", other_address_or_shop: "shop or address",
  other_not_a_name: "not a name", main_not_a_name: "main name is not a name", other_two_people: "two people",
  same_surname_other_first_name: "same surname", same_first_name_other_surname: "same first name, other surname",
  words_added_or_dropped: "words added or dropped", one_word_different: "one word, different", different: "different names",
};

/** How two names on one number relate, in words. */
export function reviewRelationLabel(relation: string | null | undefined): string | null {
  return relation ? RELATION_LABELS[relation] ?? relation.replace(/_/g, " ") : null;
}

const EVIDENCE_LABELS: readonly (readonly [keyof SameNameEvidence, string])[] = [
  ["dob", "Date of birth"], ["anniversary", "Anniversary"], ["email", "Email"], ["address", "Address"], ["pincode", "Pincode"], ["locality", "Locality"],
];

/** The evidence of a same-name pair as short facts, strongest kinds first; missing fields are left out. */
export function sameNameEvidenceFacts(evidence: SameNameEvidence | null): { label: string; tone: "same" | "different" }[] {
  if (!evidence) return [];
  const facts: { label: string; tone: "same" | "different" }[] = [];
  for (const [key, label] of EVIDENCE_LABELS) {
    const value = evidence[key];
    if (value === "same") facts.push({ label: `${label} same`, tone: "same" });
    else if (value === "different") facts.push({ label: `${label} differs`, tone: "different" });
  }
  if (evidence.share_a_number) facts.push({ label: "Share a number", tone: "same" });
  if (evidence.same_family) facts.push({ label: "Same family", tone: "same" });
  if (evidence.share_another_name) facts.push({ label: "Share another name", tone: "same" });
  return facts;
}

/** Wording of a batch for the "Recent decisions" list. */
export function reviewBatchLabel(batch: Pick<CustomerRuleReviewBatch, "action" | "rule" | "items">): string {
  const what = batch.action === "approve" ? "Approved" : batch.action === "reject" ? "Rejected"
    : batch.action === "accept_ai" ? "Accepted the AI's suggestion for" : `Decided "${CUSTOMER_REVIEW_DECISION_LABELS[batch.action]}" for`;
  const rule = batch.rule ? ` ${batch.rule} (${CUSTOMER_REVIEW_RULE_INFO[batch.rule].title})` : "";
  return `${what} ${batch.items.toLocaleString("en-IN")} ${batch.items === 1 ? "case" : "cases"}${rule ? ` of${rule}` : ""}`;
}

/** A pair ready to merge, or merged here (customer_rule_merge_items). */
export type CustomerRuleMergeItem = Readonly<{
  id: string; rule: CustomerReviewRule | null; decided_via?: "rule" | "manual" | "ai" | null; evidence?: SameNameEvidence | null;
  decided_at?: string; merged_at?: string; a: CustomerRuleReviewSide; b?: CustomerRuleReviewSide; merged_code?: string | null; can_undo?: boolean;
}>;
export type CustomerRuleMergePage = Readonly<{ total: number; items: readonly CustomerRuleMergeItem[] }>;
