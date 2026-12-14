/**
 * Merging two customers from a customer's page (migration 0546). The two are compared side by
 * side; for a field that differs the staying record's value is kept unless the person takes the
 * other's. The merge goes through the identity journal, so it can be undone.
 */

export type CustomerMergeCandidate = Readonly<{
  client_code: string;
  name: string | null;
  phone: string | null;
  city: string | null;
  segment: string | null;
  household_code: string | null;
  same_family: boolean;
  data_problems: readonly string[] | null;
  first_seen_at: string | null;
}>;

export type CustomerMergeSide = Readonly<{
  client_code: string;
  name: string | null;
  first_seen_at: string | null;
  names: readonly string[];
  phones: readonly Readonly<{ phone: string; kind: string }>[];
  segment: string | null;
  /** Migration 0555. */
  probable_buyer?: boolean;
  verify_status: string | null;
  data_problems: readonly string[] | null;
  household_code: string | null;
  family_others: number;
  referred_by: string | null;
  referrals_given: number;
  interactions: number | null;
  purchases: number;
  last_purchase_at: string | null;
  sheets: readonly string[];
  corrections: number;
}>;

export type CustomerMergeMatch = "same" | "different" | "only_a" | "only_b" | "empty";

export type CustomerMergeField = Readonly<{
  key: string;
  label: string;
  card: string;
  choose: boolean;
  a: string | null;
  b: string | null;
  match: CustomerMergeMatch;
}>;

export type CustomerMergeCompare = Readonly<{
  a: CustomerMergeSide;
  b: CustomerMergeSide;
  fields: readonly CustomerMergeField[];
  same_franchise: boolean;
  same_family: boolean;
  both_have_family: boolean;
  /** The older record, suggested to stay. */
  stays: string;
}>;

export type CustomerMergeResult = Readonly<{ kept: string; merged: string; change: string; merge_record: string | null }>;

export type CustomerMergeEntry = Readonly<{
  merged_code: string;
  merged_name: string | null;
  at: string;
  reason: string | null;
  change: string | null;
  by: string | null;
  undone_at: string | null;
  can_undo: boolean;
}>;

export type CustomerMergeUndoResult = Readonly<{ reversed: boolean; rows?: number; conflicts?: readonly unknown[] }>;

/** Fields worth showing on the comparison: those holding a value on either side. */
export function customerMergeRows(fields: readonly CustomerMergeField[]): CustomerMergeField[] {
  return fields.filter((f) => f.match !== "empty");
}

/**
 * Field keys whose value comes from the record that goes. `keepCode` is the record that stays;
 * `pick` maps a differing field's key to the side chosen ("a" or "b"). A value only the other
 * record holds needs no choice: the merge keeps it.
 */
export function customerMergeTake(compare: CustomerMergeCompare, keepCode: string, pick: Readonly<Record<string, "a" | "b">>): string[] {
  const goes: "a" | "b" = compare.a.client_code === keepCode ? "b" : "a";
  return compare.fields.filter((f) => f.match === "different" && pick[f.key] === goes).map((f) => f.key);
}

export const CUSTOMER_MERGE_MATCH_LABELS: Record<CustomerMergeMatch, string> = {
  same: "Same",
  different: "Different",
  only_a: "Only one has it",
  only_b: "Only one has it",
  empty: "Empty",
};
