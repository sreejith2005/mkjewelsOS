import { resolveFieldOptions, type FormMasterOption } from "./options.ts";
import type { FormAnswer, FormAnswers, FormFieldDefinition, FormPrefill } from "./types.ts";

export function supportedFormPrefill(field: FormFieldDefinition): FormPrefill | undefined {
  if (field.type === "datetime") return "current_datetime";
  if (field.type === "select" && field.optionSource?.masterType.trim()) return "profile_branch";
  return undefined;
}

type ProfileBranch = Readonly<{ id: string; code: string; name: string }>;

function branchChoice(field: FormFieldDefinition, masters: readonly FormMasterOption[], branch: ProfileBranch): string | undefined {
  const options = resolveFieldOptions(field, masters);
  const key = (value: string) => value.trim().toLowerCase();
  for (const identity of [branch.id, branch.code, branch.name]) {
    if (!identity.trim()) continue;
    const matches = options.filter(option => key(option.value) === key(identity)
      || (identity === branch.name && key(option.label) === key(identity)));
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

export function openingFormAnswers(
  fields: readonly FormFieldDefinition[], initial: FormAnswers, masters: readonly FormMasterOption[],
  branch: ProfileBranch | undefined, now: Date,
): Record<string, FormAnswer> {
  const answers = Object.fromEntries(Object.entries(initial).filter((entry): entry is [string, FormAnswer] => entry[1] != null));
  let dateTime: string | undefined;
  for (const field of fields) {
    const prefill = field.validation?.prefill;
    if (!prefill || prefill !== supportedFormPrefill(field) || field.shown === false ||
        field.editable === false || Object.hasOwn(initial, field.key)) continue;
    const value = prefill === "current_datetime" ? (dateTime ??= indiaDateTime(now))
      : branch ? branchChoice(field, masters, branch) : undefined;
    if (value !== undefined) answers[field.key] = value;
  }
  return answers;
}
