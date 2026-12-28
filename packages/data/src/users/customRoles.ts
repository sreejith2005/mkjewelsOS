import { getSupabase as db } from "@jewelos/api-client/client";
import { USER_ROLES, type Json, type PermissionKey, type UserRole } from "@jewelos/core";

/** A role the company made (migration 0631), and who has it. */
export type CustomRoleChoice = Readonly<{ id: string; name: string; baseRole: UserRole; /** The signed-in person may give it to someone they add. */ canGive: boolean }>;
export type CustomRoleList = Readonly<{ roles: readonly CustomRoleChoice[]; /** Custom role id by person. */ people: Readonly<Record<string, string>> }>;
export const NO_CUSTOM_ROLES: CustomRoleList = { roles: [], people: {} };

const isRole = (value: unknown): value is UserRole => typeof value === "string" && (USER_ROLES as readonly string[]).includes(value);

export async function loadCustomRoles(): Promise<CustomRoleList> {
  const { data, error } = await db().rpc("custom_role_list");
  if (error) throw error;
  const value = (data ?? {}) as Record<string, unknown>;
  return {
    roles: (Array.isArray(value.roles) ? value.roles as Record<string, unknown>[] : []).flatMap((row) => typeof row.id === "string" && typeof row.name === "string" && isRole(row.base_role)
      ? [{ id: row.id, name: row.name, baseRole: row.base_role, canGive: row.can_give === true }] : []),
    people: Object.fromEntries(Object.entries((value.people ?? {}) as Record<string, unknown>).filter((entry): entry is [string, string] => typeof entry[1] === "string")),
  };
}

export type SalaryAccessLevel = "none" | "see" | "change";
export type CustomRoleInput = Readonly<{ name: string; description: string; base_role: UserRole; permissions: Readonly<Partial<Record<PermissionKey, boolean>>>; salary: SalaryAccessLevel }>;

/** Makes a role (no id) or changes one; refused with PT409 when somebody changed it since it was read. Answers its id. */
export async function saveCustomRole(id: string | null, input: CustomRoleInput, version: number | null): Promise<string> {
  const { data, error } = await db().rpc("save_custom_role_with_audit", { p_id: id, p: input as unknown as Json, ...(version === null ? {} : { p_expected_version: version }) });
  if (error) throw error;
  return data;
}
/** Its people go back to the system role it worked like. Answers how many there were. */
export async function removeCustomRole(id: string): Promise<number> {
  const { data, error } = await db().rpc("remove_custom_role_with_audit", { p_id: id });
  if (error) throw error;
  return data;
}
/** Gives a person a custom role, or takes it away (null). */
export async function setUserCustomRole(profileId: string, roleId: string | null): Promise<void> {
  const { error } = await db().rpc("set_user_custom_role_with_audit", { p_profile_id: profileId, p_role_id: roleId });
  if (error) throw error;
}
/** Gives a person a system role (0650); Staff takes them out of the one they have. Answers the role they have now: Staff of a CRM department are CRM. */
export async function setUserSystemRole(profileId: string, role: UserRole): Promise<UserRole> {
  const { data, error } = await db().rpc("set_user_system_role_with_audit", { p_profile_id: profileId, p_role: role });
  if (error) throw error;
  return data;
}
