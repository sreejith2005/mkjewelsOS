/**
 * Editing a customer from their page (migration 0545). A correction is a value from the
 * source "Correction in the app", ranked above every sheet, so it stays the value through
 * re-imports and clean-up; a cleared field stays cleared. Cleaned fields take a value of
 * their list. Every save names the version it started from.
 */

import type { CustomerDataProblem, CustomerLifecycleStage } from "./list";

/** What a person can say about a client's data: nothing is wrong, or the one thing that is. */
export type CustomerStatus = "ok" | Exclude<CustomerDataProblem, "employee">;
export const CUSTOMER_STATUSES: readonly CustomerStatus[] = ["ok", "wrong_number", "number_not_exist", "invalid_number", "wrong_data", "not_customer", "staff"];

export type CustomerEditField = Readonly<{
  key: string;
  label: string;
  card: string;
  type: "text" | "list" | "date";
  domain: string | null;
  /** True for a cleaned field: the value is chosen from its list. */
  choose: boolean;
  multi: boolean;
  sensitive: boolean;
  value: string | null;
  code: string | null;
  sheet_value: string | null;
  correction: Readonly<{ id: string; value: string | null; cleared: boolean; at: string; reason: string | null; by: string | null }> | null;
}>;

export type CustomerEditForm = Readonly<{
  client_code: string;
  version: number;
  can_edit_identity: boolean;
  name: string | null;
  names: readonly Readonly<{ name: string; source: string; person: boolean }>[];
  phones: readonly Readonly<{ phone: string; kind: CustomerPhoneKind }>[];
  segment: "buyer" | "lead" | string | null;
  /** Migration 0555: not a client but marked a buyer elsewhere. */
  probable_buyer?: boolean;
  segment_correction: "buyer" | "lead" | null;
  billing_purchase: boolean;
  /** Migration 0661; absent before it. `problems` is what is in force, `problems_found` what the sheets and calls say. */
  status_correction?: CustomerStatus | null; problems?: readonly CustomerDataProblem[]; problems_found?: readonly CustomerDataProblem[];
  stage?: CustomerLifecycleStage; stage_correction?: CustomerLifecycleStage | null;
  buyer_marks: readonly string[] | null;
  fields: readonly CustomerEditField[];
}>;

export type CustomerPhoneKind = "primary" | "secondary" | "billing" | "other";
export const CUSTOMER_PHONE_KIND_LABELS: Record<CustomerPhoneKind, string> = { primary: "Main", secondary: "Other", billing: "Billing", other: "Alternate" };

export type CustomerEditChange =
  /** `written`: a value its list does not have, kept as written; `values`: everything a field of several values holds. */
  | Readonly<{ type: "field"; key: string; value?: string | null; code?: string | null; written?: boolean; values?: readonly Readonly<{ value: string; code?: string | null }>[] }>
  // Migration 0649. A removed value is hidden, never erased; a confirmed ("final") field hides every other value.
  | Readonly<{ type: "place"; code: string }>
  | Readonly<{ type: "remove_value"; key: string; values: readonly string[] }>
  | Readonly<{ type: "final" | "release"; key: string }>
  | Readonly<{ type: "remove_name" | "name_family"; value: string }>
  | Readonly<{ type: "final_name" | "release_name" }>
  | Readonly<{ type: "remove_phone"; phone: string }>
  | Readonly<{ type: "restore"; decision: string }>
  | Readonly<{ type: "segment"; value: "buyer" | "lead" | null }>
  // Migration 0661. Null gives the decision back to the records.
  | Readonly<{ type: "classify"; key: "status"; value: CustomerStatus | null }>
  | Readonly<{ type: "classify"; key: "lifecycle_stage"; value: CustomerLifecycleStage | null }>
  | Readonly<{ type: "name"; value: string }>
  | Readonly<{ type: "add_phone"; phone: string; kind: Exclude<CustomerPhoneKind, "primary"> }>
  | Readonly<{ type: "primary_phone"; phone: string }>
  | Readonly<{ type: "phone_kind"; phone: string; kind: Exclude<CustomerPhoneKind, "primary"> }>;

export type CustomerEditValue = Readonly<{ code: string; label: string; parent: string | null; kind?: string | null }>;

/** The levels one place lies in: Dharavi is an area of Mumbai, Maharashtra (migration 0649). */
export type CustomerPlaceLevel = "locality" | "city" | "district" | "state" | "country";
export type CustomerPlaceLevels = Readonly<Partial<Record<CustomerPlaceLevel, Readonly<{ code: string; label: string }>>>>;
export const CUSTOMER_PLACE_FIELDS: readonly string[] = ["locality", "city", "district", "state", "country"];
const PLACE_LABELS: Record<CustomerPlaceLevel, string> = { locality: "Area", city: "City", district: "District", state: "State", country: "Country" };
/** "Area: Dharavi · City: Mumbai · State: Maharashtra" */
export function customerPlaceText(levels: CustomerPlaceLevels): string {
  return (["locality", "city", "district", "state"] as const).flatMap((level) => levels[level] ? [`${PLACE_LABELS[level]}: ${levels[level].label}`] : []).join(" · ");
}

/** What people decided about a client's values (migration 0649): what is confirmed, and what is hidden and why. */
export type CustomerFinal = Readonly<{ id: string; kind: "field" | "name" | "phone"; field_key: string; value: string | null; by: string | null; at: string; reason: string | null }>;
export type CustomerHiddenValue = Readonly<{
  decision: string; kind: "field" | "name" | "phone"; field_key: string; label: string; value: string; source_label: string | null; observed_at: string | null;
  how: "removed" | "final"; by: string | null; at: string; reason: string | null; arrived_later: boolean;
}>;
export type CustomerDecisions = Readonly<{ version: number; final: readonly CustomerFinal[]; hidden: readonly CustomerHiddenValue[] }>;

export type CustomerEditHistoryItem = Readonly<{
  id: string; kind: "field" | "classification" | "name" | "phone" | "removed" | "final"; field: string; label: string;
  from: string | null; to: string | null; cleared: boolean; sheet_value: string | null; reason: string | null;
  by: string | null; at: string; in_force: boolean; reverted_at: string | null; reverted_by: string | null; can_undo: boolean;
}>;
export type CustomerEditHistory = Readonly<{ version: number; items: readonly CustomerEditHistoryItem[] }>;
