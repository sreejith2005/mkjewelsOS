// The call's interaction form opens filled in (owner request 2026-12-25, migration 0624): the other person's number,
// the client's name the call already shows, the signed-in person's store and the signed-in person. Which question each
// source fills comes, in this order, from the question's own "Autofill from" setting, the choices saved for the linked
// form in Calls > Settings, and a safe suggestion made only when exactly one question clearly asks for it.
import { clientProfileKeyFor, isClientPhoneQuestion } from "./clientAutofill.ts";
import { formPrefillFits } from "./prefill.ts";
import type { FormFieldDefinition, FormPrefill } from "./types.ts";

export const CALL_AUTOFILL_SOURCES = ["call_phone", "call_client_name", "profile_branch", "profile_user"] as const satisfies readonly FormPrefill[];
export type CallAutofillSource = (typeof CALL_AUTOFILL_SOURCES)[number];

/** What each source is called in Calls > Settings. */
export const CALL_AUTOFILL_LABELS: Readonly<Record<CallAutofillSource, string>> = {
  call_phone: "Phone number",
  call_client_name: "Client name",
  profile_branch: "Store",
  profile_user: "Attended by",
};

/** Choices saved for the linked form: a question key, or null for "None". A source left out is suggested. */
export type CallAutofillMapping = Readonly<Partial<Record<CallAutofillSource, string | null>>>;

/** Reads the saved choices; anything unexpected is left out, so it falls back to the suggestion. */
export function parseCallAutofillMapping(raw: unknown): CallAutofillMapping {
  const record = raw !== null && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
  const mapping: Partial<Record<CallAutofillSource, string | null>> = {};
  for (const source of CALL_AUTOFILL_SOURCES) {
    const value = record[source];
    if (value === null || (typeof value === "string" && value)) mapping[source] = value;
  }
  return mapping;
}

const words = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
// Somebody else's name is not the client's (the staff member, a referrer, family).
const NOT_CLIENT_NAME = ["staff", "employee", "salesperson", "sales person", "attended", "assigned", "referred", "referrer", "reference", "father", "mother", "spouse", "husband", "wife", "nominee", "karigar", "vendor", "supplier"];
const STORE_WORDING = ["store", "branch", "showroom", "outlet", "store name", "branch name", "store branch"];
const ATTENDED_WORDING = ["attended by", "handled by", "served by", "called by", "spoken by", "attended"];

const usable = (field: FormFieldDefinition) => field.shown !== false && field.editable !== false;

function asks(field: FormFieldDefinition, source: CallAutofillSource): boolean {
  if (!usable(field) || !formPrefillFits(field, source)) return false;
  const label = words(field.label);
  switch (source) {
    case "call_phone": return isClientPhoneQuestion(field);
    case "call_client_name": return clientProfileKeyFor(field) === "primary_name" && !NOT_CLIENT_NAME.some((word) => label.includes(word));
    case "profile_branch": return field.type === "branch_dropdown" ? !label.includes("customer") : STORE_WORDING.includes(label);
    case "profile_user": return ATTENDED_WORDING.some((wording) => label === wording || label.startsWith(`${wording} `));
  }
}

/** The one question that clearly asks for each source; none when no question or several do. */
export function suggestCallAutofill(fields: readonly FormFieldDefinition[]): Partial<Record<CallAutofillSource, string>> {
  const suggested: Partial<Record<CallAutofillSource, string>> = {};
  for (const source of CALL_AUTOFILL_SOURCES) {
    const matches = fields.filter((field) => asks(field, source));
    if (matches.length === 1) suggested[source] = matches[0]!.key;
  }
  return suggested;
}

export type CallAutofillOrigin = "form" | "saved" | "suggested" | "none";
export type CallAutofillChoice = Readonly<{ source: CallAutofillSource; fieldKey: string | null; origin: CallAutofillOrigin;
  /** A saved choice that no longer fits the form (question removed or changed type); the suggestion is used instead. */
  stale: boolean }>;

/** Which question each source fills for a call, and why. */
export function callAutofillChoices(fields: readonly FormFieldDefinition[], mapping: CallAutofillMapping = {}): CallAutofillChoice[] {
  const suggested = suggestCallAutofill(fields);
  return CALL_AUTOFILL_SOURCES.map((source) => {
    const own = fields.find((field) => usable(field) && field.validation?.prefill === source && formPrefillFits(field, source));
    if (own) return { source, fieldKey: own.key, origin: "form" as const, stale: false };
    let stale = false;
    if (Object.hasOwn(mapping, source)) {
      const key = mapping[source];
      if (key === null) return { source, fieldKey: null, origin: "none" as const, stale: false };
      const field = fields.find((item) => item.key === key);
      if (field && usable(field) && formPrefillFits(field, source)) return { source, fieldKey: field.key, origin: "saved" as const, stale: false };
      stale = true;
    }
    const key = suggested[source] ?? null;
    return { source, fieldKey: key, origin: key ? "suggested" as const : "none" as const, stale };
  });
}

/**
 * The source each question opens with when a call opens the form (FormOpeningContext.sources). A question keeps its
 * own setting for any other source, and one question never takes two sources.
 */
export function callFormSources(fields: readonly FormFieldDefinition[], mapping: CallAutofillMapping = {}): Record<string, FormPrefill> {
  const sources: Record<string, FormPrefill> = {};
  for (const choice of callAutofillChoices(fields, mapping)) {
    if (!choice.fieldKey || Object.hasOwn(sources, choice.fieldKey)) continue;
    const field = fields.find((item) => item.key === choice.fieldKey);
    // A question set to another source in Form Builder keeps it.
    if (field?.validation?.prefill && field.validation.prefill !== choice.source && choice.origin !== "form") continue;
    sources[choice.fieldKey] = choice.source;
  }
  return sources;
}

/** Questions a source may fill, for choosing in Calls > Settings. */
export function callAutofillCandidates(fields: readonly FormFieldDefinition[], source: CallAutofillSource): FormFieldDefinition[] {
  return fields.filter((field) => usable(field) && formPrefillFits(field, source));
}
