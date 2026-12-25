import { isClientPhoneQuestion } from "./clientAutofill.ts";
import { resolveFieldOptions, type FormMasterOption } from "./options.ts";
import type { FormAnswer, FormAnswers, FormFieldDefinition, FormPrefill } from "./types.ts";
import { formUserMatchesFilter, type FormUserFilterPerson } from "./userFilter.ts";
import { isMaskedPhone, phoneKey } from "../phone.ts";

/** What each source is called in Form Builder (Advanced settings, "Autofill from"). */
export const FORM_PREFILL_LABELS: Readonly<Record<FormPrefill, string>> = {
  current_datetime: "Current date and time (IST)",
  profile_branch: "Signed-in person's store",
  profile_user: "Signed-in person",
  call_phone: "The call's phone number",
  call_client_name: "The call's client name",
};

/** The sources a question can open with (kept in step with normalize_form_fields, migrations 0570 and 0624). */
export function supportedFormPrefills(field: FormFieldDefinition): FormPrefill[] {
  switch (field.type) {
    case "datetime": return ["current_datetime"];
    case "select": return ["profile_branch"];
    case "branch_dropdown": return ["profile_branch"];
    case "user_dropdown": return ["profile_user"];
    case "phone": return ["call_phone"];
    case "text": return isClientPhoneQuestion(field) ? ["call_phone", "call_client_name"] : ["call_client_name"];
    default: return [];
  }
}

/** Whether `prefill` can fill this question. */
export function formPrefillFits(field: FormFieldDefinition, prefill: FormPrefill | undefined): prefill is FormPrefill {
  return prefill !== undefined && supportedFormPrefills(field).includes(prefill);
}

/** The first source a question can open with (kept for older callers). */
export function supportedFormPrefill(field: FormFieldDefinition): FormPrefill | undefined {
  return supportedFormPrefills(field)[0];
}

type ProfileBranch = Readonly<{ id: string; code: string; name: string }>;

function branchChoice(field: FormFieldDefinition, masters: readonly FormMasterOption[], branch: ProfileBranch, branches: readonly Readonly<{ id: string }>[] | undefined): string | undefined {
  // A Branch question stores the branch itself, when the form lists it.
  if (field.type === "branch_dropdown") return branches?.some((item) => item.id === branch.id) ? branch.id : undefined;
  const options = resolveFieldOptions(field, masters);
  const key = (value: string) => value.trim().toLowerCase();
  for (const identity of [branch.id, branch.code, branch.name]) {
    if (!identity.trim()) continue;
    const matches = options.filter(option => key(option.value) === key(identity)
      || (identity === branch.name && key(option.label) === key(identity)));
    // Exactly one choice, or none: never the first of several.
    if (matches.length) return matches.length === 1 ? matches[0]?.value : undefined;
  }
  return undefined;
}

function indiaDateTime(now: Date): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(now);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find(item => item.type === type)?.value;
  return `${part("year")}-${part("month")}-${part("day")}T${part("hour")}:${part("minute")}`;
}

/** A call's number as a phone answer ("+<country><number>"); nothing for a masked, withheld or invalid number. */
export function callPhoneAnswer(stored: string | null | undefined): string | undefined {
  const raw = (stored ?? "").trim();
  if (!raw || isMaskedPhone(raw)) return undefined;
  const key = phoneKey(/^\d+$/.test(raw) && raw.length > 10 ? `+${raw}` : raw);
  return key ? `+${key}` : undefined;
}

/** The signed-in employee, as the form's Users list shows them. */
export type FormOpeningPerson = FormUserFilterPerson & Readonly<{ id: string }>;

/** What a form may open with besides its own settings (0624). Every part is optional. */
export type FormOpeningContext = Readonly<{
  /** The signed-in employee, only when they are in the form's list of people. */
  person?: FormOpeningPerson | undefined;
  /** Branches the form lists, for a Branch question. */
  branches?: readonly Readonly<{ id: string }>[] | undefined;
  /** The call that opened the form (after-call sheet). */
  call?: Readonly<{ phone: string | null; clientName: string | null }> | undefined;
  /** Which source each question opens with, decided for this call (callFormSources); a question's own setting otherwise. */
  sources?: Readonly<Record<string, FormPrefill>> | undefined;
}>;

/** The question's source for this opening: the call's choice, else its own setting, when it fits the question. */
export function formOpeningSource(field: FormFieldDefinition, context: FormOpeningContext = {}): FormPrefill | undefined {
  const chosen = context.sources?.[field.key] ?? field.validation?.prefill;
  return formPrefillFits(field, chosen) ? chosen : undefined;
}

export function openingFormAnswers(
  fields: readonly FormFieldDefinition[], initial: FormAnswers, masters: readonly FormMasterOption[],
  branch: ProfileBranch | undefined, now: Date, context: FormOpeningContext = {},
): Record<string, FormAnswer> {
  const answers = Object.fromEntries(Object.entries(initial).filter((entry): entry is [string, FormAnswer] => entry[1] != null));
  let dateTime: string | undefined;
  for (const field of fields) {
    const prefill = formOpeningSource(field, context);
    // A saved answer, a hidden or locked question always wins over an opening value.
    if (!prefill || field.shown === false || field.editable === false || Object.hasOwn(initial, field.key)) continue;
    let value: string | undefined;
    switch (prefill) {
      case "current_datetime": value = dateTime ??= indiaDateTime(now); break;
      case "profile_branch": value = branch ? branchChoice(field, masters, branch, context.branches) : undefined; break;
      case "profile_user": value = context.person && formUserMatchesFilter(field.validation?.userFilter, context.person) ? context.person.id : undefined; break;
      case "call_phone": value = callPhoneAnswer(context.call?.phone); break;
      case "call_client_name": value = context.call?.clientName?.trim() || undefined; break;
    }
    if (value !== undefined) answers[field.key] = value;
  }
  return answers;
}
