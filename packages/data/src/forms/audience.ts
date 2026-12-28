import type { FormAudience, FormAudienceDepartment, PersonFormAccess } from "@jewelos/core";
import { getSupabase } from "@jewelos/api-client/client";

const fail = (message: string): never => { throw new Error(message); };
type Rule = Readonly<{ id: string; visible: boolean }>;
// The shapes below are built by migration 0653 and covered by its database test.
const audienceOf = (raw: { everyone: boolean; departments: readonly Rule[]; people: readonly Rule[] }): FormAudience => ({
  everyone: raw.everyone, departments: Object.fromEntries(raw.departments.map((rule) => [rule.id, rule.visible])), people: Object.fromEntries(raw.people.map((rule) => [rule.id, rule.visible])),
});
const rulesOf = (rules: Readonly<Record<string, boolean>>): { id: string; visible: boolean }[] => Object.entries(rules).map(([id, visible]) => ({ id, visible }));

/** Form families the signed-in person is not shown (0653). */
export async function loadHiddenFormFamilies(): Promise<ReadonlySet<string>> {
  const { data, error } = await getSupabase().rpc("form_hidden_families");
  if (error) return fail(error.message);
  return new Set(data ?? []);
}

export async function loadFormAudience(familyId: string): Promise<{ audience: FormAudience; departments: FormAudienceDepartment[] }> {
  const { data, error } = await getSupabase().rpc("form_audience_v1", { p_family: familyId });
  if (error) return fail(error.message);
  const raw = data as unknown as Parameters<typeof audienceOf>[0] & { staff: FormAudienceDepartment[] };
  return { audience: audienceOf(raw), departments: raw.staff };
}

export async function saveFormAudience(familyId: string, audience: FormAudience): Promise<FormAudience> {
  const { data, error } = await getSupabase().rpc("form_audience_save_v1", { p_family: familyId, p_everyone: audience.everyone, p_departments: rulesOf(audience.departments), p_people: rulesOf(audience.people) });
  if (error) return fail(error.message);
  return audienceOf(data as unknown as Parameters<typeof audienceOf>[0]);
}

/** Every current form and whether this person sees it. `manages`: they manage forms, so they see all of them. */
export async function loadPersonFormAccess(userId: string): Promise<{ manages: boolean; forms: PersonFormAccess[] }> {
  const { data, error } = await getSupabase().rpc("form_access_of_person_v1", { p_user: userId });
  if (error) return fail(error.message);
  return data as unknown as { manages: boolean; forms: PersonFormAccess[] };
}

/** `visible: null` takes the person's own setting away: the form's own setting counts again. */
export async function savePersonFormAccess(userId: string, choices: readonly Readonly<{ id: string; visible: boolean | null }>[]): Promise<void> {
  const { error } = await getSupabase().rpc("form_access_save_v1", { p_user: userId, p_choices: choices.map((choice) => ({ ...choice })) });
  if (error) fail(error.message);
}
