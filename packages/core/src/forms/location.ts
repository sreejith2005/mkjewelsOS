import type { FormAnswer, FormAnswers, FormFieldDefinition, FormLocation } from "./types.ts";

export function formLocationParents(field: FormFieldDefinition, fields: readonly FormFieldDefinition[], kind: FormLocation["kind"]) {
  const parentKind = kind === "state" ? "country" : kind === "city" || kind === "district" ? "state" : undefined;
  return parentKind ? fields.filter(parent => parent.sortOrder < field.sortOrder && parent.shown !== false
    && parent.validation?.location?.kind === parentKind) : [];
}

export function formLocationScope(field: FormFieldDefinition, fields: readonly FormFieldDefinition[], answers: FormAnswers): { country?: string; state?: string } | null {
  const location = field.validation?.location;
  if (location?.kind === "country") return {};
  const parentKey = location?.parentKey;
  if (!parentKey) return null;
  const parentAnswer = answers[parentKey];
  if (typeof parentAnswer !== "string" || !parentAnswer) return null;
  if (location.kind === "state") return { country: parentAnswer };
  const countryKey = fields.find(parent => parent.key === parentKey)?.validation?.location?.parentKey;
  const country = countryKey ? answers[countryKey] : undefined;
  return typeof country === "string" && country ? { country, state: parentAnswer } : null;
}

export function clearDependentLocations(fields: readonly FormFieldDefinition[], answers: Record<string, FormAnswer>, changed: string) {
  const cleared = new Set([changed]);
  const next = { ...answers };
  for (const field of [...fields].sort((a, b) => a.sortOrder - b.sortOrder)) {
    const parent = field.validation?.location?.parentKey;
    if (!parent || !cleared.has(parent)) continue;
    delete next[field.key];
    cleared.add(field.key);
  }
  return next;
}
