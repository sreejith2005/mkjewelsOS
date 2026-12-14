/**
 * Editing a customer from their page (migration 0545). A correction is a value from the
 * source "Correction in the app", ranked above every sheet, so it stays the value through
 * re-imports and clean-up; a cleared field stays cleared. Cleaned fields take a value of
 * their list. Every save names the version it started from.
 */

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
  buyer_marks: readonly string[] | null;
  fields: readonly CustomerEditField[];
}>;

export type CustomerPhoneKind = "primary" | "secondary" | "billing" | "other";
export const CUSTOMER_PHONE_KIND_LABELS: Record<CustomerPhoneKind, string> = { primary: "Main", secondary: "Other", billing: "Billing", other: "Alternate" };

export type CustomerEditChange =
  | Readonly<{ type: "field"; key: string; value: string | null; code?: string | null }>
  | Readonly<{ type: "segment"; value: "buyer" | "lead" | null }>
  | Readonly<{ type: "name"; value: string }>
  | Readonly<{ type: "add_phone"; phone: string; kind: Exclude<CustomerPhoneKind, "primary"> }>
  | Readonly<{ type: "primary_phone"; phone: string }>
  | Readonly<{ type: "phone_kind"; phone: string; kind: Exclude<CustomerPhoneKind, "primary"> }>;

export type CustomerEditValue = Readonly<{ code: string; label: string; parent: string | null }>;

export type CustomerEditHistoryItem = Readonly<{
  id: string; kind: "field" | "classification" | "name" | "phone"; field: string; label: string;
  from: string | null; to: string | null; cleared: boolean; sheet_value: string | null; reason: string | null;
  by: string | null; at: string; in_force: boolean; reverted_at: string | null; reverted_by: string | null; can_undo: boolean;
}>;
export type CustomerEditHistory = Readonly<{ version: number; items: readonly CustomerEditHistoryItem[] }>;

/** One row of the summary shown before saving. */
export type CustomerEditSummaryRow = Readonly<{ label: string; from: string; to: string }>;

const SEGMENT_LABEL: Record<string, string> = { buyer: "Client", lead: "Lead" };

/** What will change, in words, for the summary before saving. */
export function customerEditSummary(form: CustomerEditForm, changes: readonly CustomerEditChange[]): CustomerEditSummaryRow[] {
  const field = (key: string) => form.fields.find((item) => item.key === key);
  const blank = (value: string | null | undefined) => (value && value.trim() ? value : "—");
  return changes.map((change) => {
    switch (change.type) {
      case "field": return { label: field(change.key)?.label ?? change.key, from: blank(field(change.key)?.value), to: change.value === null ? "Cleared" : change.value };
      case "segment": return { label: "Client or lead", from: SEGMENT_LABEL[form.segment ?? ""] ?? blank(form.segment), to: change.value ? SEGMENT_LABEL[change.value]! : "As the billing data says" };
      case "name": return { label: "Name", from: blank(form.name), to: change.value };
      case "add_phone": return { label: "Number added", from: "—", to: `${change.phone} (${CUSTOMER_PHONE_KIND_LABELS[change.kind]})` };
      case "primary_phone": return { label: "Main number", from: blank(form.phones.find((item) => item.kind === "primary")?.phone), to: change.phone };
      case "phone_kind": return { label: "Kind of number", from: `${change.phone} (${CUSTOMER_PHONE_KIND_LABELS[form.phones.find((item) => item.phone === change.phone)?.kind ?? "secondary"]})`, to: CUSTOMER_PHONE_KIND_LABELS[change.kind] };
    }
  });
}

/** A date as the form writes it (YYYY-MM-DD, or --MM-DD when the year is not known) for a date input. */
export function customerEditDateInput(value: string | null): string {
  if (!value) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  return "";
}
