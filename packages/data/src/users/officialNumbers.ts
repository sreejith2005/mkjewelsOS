import { getSupabase as db } from "@jewelos/api-client/client";
import type { Json } from "@jewelos/core";

/**
 * Official phone numbers beyond the one in a person's profile (0622): a second phone of a person, or one shared by a
 * department, a designation or a team, with who uses it now and who had it before.
 */
export type OfficialNumberOwner = "person" | "department" | "designation" | "team";
export type OfficialNumber = Readonly<{
  id: string; phone: string; belongs_to: OfficialNumberOwner; user_id: string | null; department_id: string | null; designation_id: string | null;
  label: string | null; moves: boolean; note: string | null; name: string; branch: string | null; can_edit: boolean;
  users: readonly Readonly<{ id: string; name: string; since: string }>[];
  before: readonly Readonly<{ name: string; from: string; to: string }>[];
}>;
export type OfficialNumberDraft = Readonly<{
  id: string | null; phone: string; belongs_to: OfficialNumberOwner; user_id: string; department_id: string; designation_id: string;
  label: string; moves: boolean; note: string; users: readonly string[];
}>;

/** Null before migration 0622 is applied. */
export async function loadOfficialNumbers(): Promise<readonly OfficialNumber[] | null> {
  const { data, error } = await db().rpc("official_numbers_list");
  if (error) { if (error.code === "PGRST202") return null; throw error; }
  return data as unknown as readonly OfficialNumber[];
}
export async function saveOfficialNumber(draft: OfficialNumberDraft): Promise<void> {
  const { error } = await db().rpc("official_number_save", { p: { ...draft, users: [...draft.users] } as Json });
  if (error) throw error;
}
export async function removeOfficialNumber(id: string): Promise<void> {
  const { error } = await db().rpc("official_number_remove", { p_id: id });
  if (error) throw error;
}

/** The numbers a person is reached on besides their own official mobile: theirs, the ones they use now, their department's and their designation's. */
export function numbersOf(numbers: readonly OfficialNumber[], person: Readonly<{ id: string; department_id: string | null; designation_id: string | null }>): readonly OfficialNumber[] {
  const rank = (number: OfficialNumber) => number.user_id === person.id ? 0 : number.users.some((user) => user.id === person.id) ? 1
    : (number.department_id !== null && number.department_id === person.department_id) || (number.designation_id !== null && number.designation_id === person.designation_id) ? 2 : 3;
  return numbers.filter((number) => rank(number) < 3).sort((a, b) => rank(a) - rank(b));
}
