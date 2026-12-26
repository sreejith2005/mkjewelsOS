import { getSupabase as db } from "@jewelos/api-client/client";
import {
  DASHBOARD_AUTHORITIES,
  ORG_SCOPE_AUTHORITIES,
  USER_ROLES,
  isPermissionKey,
  type AudienceRules,
  type DashboardAuthority,
  type OrgScopeAuthority,
  type PermissionAudience,
  type PermissionEffect,
  type PermissionKey,
  type PermissionOverrides,
  type RolePermissionMatrix,
  type UserRole,
} from "@jewelos/core";

/**
 * Permission management, shared by both clients. This is the web
 * `features/permissions/api.ts` contract on the shared client; every write is
 * an audited, Super Admin-only RPC and the database stays the authority.
 */

const isRole = (value: unknown): value is UserRole => typeof value === "string" && (USER_ROLES as readonly string[]).includes(value);
const isAuthority = (value: unknown): value is DashboardAuthority => typeof value === "string" && (DASHBOARD_AUTHORITIES as readonly string[]).includes(value);
const isEffect = (value: unknown): value is PermissionEffect => value === "grant" || value === "deny";
const asRecord = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {});
const asArray = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const asString = (value: unknown): string | null => (typeof value === "string" ? value : null);

export type PermissionAdminUser = Readonly<{
  id: string;
  employeeName: string;
  employeeCode: string;
  role: UserRole;
  designationId: string | null;
  departmentId: string | null;
  accountStatus: string;
  dashboardAuthority: DashboardAuthority | null;
  overrideCount: number;
  customRoleId?: string | null;
}>;

/** A role the company made (0631), with what it says for each permission. */
export type CustomRole = Readonly<{ id: string; name: string; description: string; baseRole: UserRole; version: number; salary: "none" | "see" | "change"; permissions: Readonly<Partial<Record<PermissionKey, boolean>>> }>;

export type PermissionDepartment = Readonly<{ id: string; name: string; branchName: string | null; /** A CRM team department: all of them share one set of permissions (0572). */ isCrm: boolean }>;

export type Designation = Readonly<{ id: string; label: string }>;

export type PermissionAdminContext = Readonly<{
  /** Migration 0572: the CRM role follows the department, and a department can set every action. */
  crmByDepartment: boolean;
  departments: readonly PermissionDepartment[];
  departmentOverrides: Readonly<Record<string, PermissionOverrides>>;
  roles: readonly UserRole[];
  rolePermissions: RolePermissionMatrix;
  designations: readonly Designation[];
  designationOverrides: Readonly<Record<string, PermissionOverrides>>;
  users: readonly PermissionAdminUser[];
  /** Absent before migration 0631. */
  customRoles?: readonly CustomRole[];
}>;

export type UserAccessRow = Readonly<{
  key: PermissionKey;
  roleDefault: boolean;
  roleConfigured: boolean;
  department: PermissionEffect | null;
  designation: PermissionEffect | null;
  user: PermissionEffect | null;
  effective: boolean;
}>;

export type UserAccessBreakdown = Readonly<{
  profileId: string;
  employeeName: string;
  employeeCode: string;
  baseRole: UserRole;
  designationId: string | null;
  designationLabel: string | null;
  departmentId: string | null;
  departmentName: string | null;
  customRoleId?: string | null;
  dashboardAuthority: DashboardAuthority | null;
  effectiveRole: UserRole;
  rows: readonly UserAccessRow[];
}>;

export type RolePermissionChanges = Readonly<Partial<Record<PermissionKey, boolean | null>>>;
export type OverrideChanges = Readonly<Partial<Record<PermissionKey, PermissionEffect | null>>>;

export async function fetchPermissionAdminContext(): Promise<PermissionAdminContext> {
  const { data, error } = await db().rpc("get_permission_admin_context");
  if (error) throw error;
  const value = asRecord(data);
  const roles = asArray(value.roles).filter(isRole);
  const rolePermissions: Partial<Record<UserRole, Partial<Record<PermissionKey, boolean>>>> = {};
  for (const row of asArray(value.role_permissions).map(asRecord)) {
    if (isRole(row.role) && isPermissionKey(row.key) && typeof row.allowed === "boolean") (rolePermissions[row.role] ??= {})[row.key] = row.allowed;
  }
  const designationOverrides: Record<string, Partial<Record<PermissionKey, PermissionEffect>>> = {};
  for (const row of asArray(value.designation_overrides).map(asRecord)) {
    const designationId = asString(row.designation_id);
    if (designationId && isPermissionKey(row.key) && isEffect(row.effect)) (designationOverrides[designationId] ??= {})[row.key] = row.effect;
  }
  const designations = asArray(value.designations).map(asRecord).flatMap((row): Designation[] => {
    const id = asString(row.id);
    const label = asString(row.label);
    return id && label ? [{ id, label }] : [];
  });
  const departmentOverrides: Record<string, Partial<Record<PermissionKey, PermissionEffect>>> = {};
  for (const row of asArray(value.department_overrides).map(asRecord)) {
    const id = asString(row.department_id);
    if (id && isPermissionKey(row.key) && isEffect(row.effect)) (departmentOverrides[id] ??= {})[row.key] = row.effect;
  }
  const departments = asArray(value.departments).map(asRecord).flatMap((row): PermissionDepartment[] => {
    const id = asString(row.id); const name = asString(row.name);
    return id && name ? [{ id, name, branchName: asString(row.branch_name), isCrm: row.is_crm === true }] : [];
  });
  const users = asArray(value.users).map(asRecord).flatMap((row): PermissionAdminUser[] => {
    const id = asString(row.id);
    const employeeName = asString(row.employee_name);
    if (!id || !employeeName || !isRole(row.user_role)) return [];
    return [{
      id,
      employeeName,
      employeeCode: asString(row.employee_code) ?? "",
      role: row.user_role,
      designationId: asString(row.designation_id),
      departmentId: asString(row.department_id),
      accountStatus: asString(row.account_status) ?? "",
      dashboardAuthority: isAuthority(row.dashboard_authority) ? row.dashboard_authority : null,
      overrideCount: typeof row.override_count === "number" ? row.override_count : 0,
      customRoleId: asString(row.custom_role_id),
    }];
  });
  const customRoles = asArray(value.custom_roles).map(asRecord).flatMap((row): CustomRole[] => {
    const id = asString(row.id); const name = asString(row.name);
    return id && name && isRole(row.base_role) ? [{
      id, name, description: asString(row.description) ?? "", baseRole: row.base_role, version: typeof row.version === "number" ? row.version : 1,
      salary: row.salary === "see" || row.salary === "change" ? row.salary : "none",
      permissions: Object.fromEntries(Object.entries(asRecord(row.permissions)).filter(([key, allowed]) => isPermissionKey(key) && typeof allowed === "boolean")) as CustomRole["permissions"],
    }] : [];
  });
  const crmByDepartment = roles.length > 0 && !roles.includes("crm");
  return { crmByDepartment, departments, departmentOverrides, roles: roles.length ? roles : USER_ROLES, rolePermissions, designations, designationOverrides, users, customRoles };
}

function parseBreakdown(data: unknown): UserAccessBreakdown {
  const value = asRecord(data);
  const profile = asRecord(value.profile);
  const profileId = asString(profile.id);
  const employeeName = asString(profile.employee_name);
  if (!profileId || !employeeName || !isRole(profile.base_role) || !isRole(value.effective_role)) throw new Error("The access breakdown returned an invalid response.");
  const rows = asArray(value.rows).map(asRecord).flatMap((row): UserAccessRow[] => isPermissionKey(row.key) ? [{
    key: row.key,
    roleDefault: row.role_default === true,
    roleConfigured: row.role_configured === true,
    department: isEffect(row.department) ? row.department : null,
    designation: isEffect(row.designation) ? row.designation : null,
    user: isEffect(row.user) ? row.user : null,
    effective: row.effective === true,
  }] : []);
  return {
    profileId,
    employeeName,
    employeeCode: asString(profile.employee_code) ?? "",
    baseRole: profile.base_role,
    designationId: asString(profile.designation_id),
    designationLabel: asString(profile.designation_label),
    departmentId: asString(profile.department_id),
    departmentName: asString(profile.department_name),
    customRoleId: asString(profile.custom_role_id),
    dashboardAuthority: isAuthority(value.dashboard_authority) ? value.dashboard_authority : null,
    effectiveRole: value.effective_role,
    rows,
  };
}

export async function fetchUserAccessBreakdown(profileId: string): Promise<UserAccessBreakdown> {
  const { data, error } = await db().rpc("get_user_access_breakdown", { p_profile_id: profileId });
  if (error) throw error;
  return parseBreakdown(data);
}

export async function saveRolePermissions(role: UserRole, changes: RolePermissionChanges): Promise<void> {
  const { error } = await db().rpc("save_role_permissions_with_audit", { p_role: role, p_permissions: changes });
  if (error) throw error;
}

export async function saveDesignationPermissions(designationId: string, changes: OverrideChanges): Promise<void> {
  const { error } = await db().rpc("save_designation_permissions_with_audit", { p_designation_id: designationId, p_overrides: changes });
  if (error) throw error;
}

export type UserAuthorityChange = DashboardAuthority | "system_super_admin" | "unchanged" | null;

export async function saveUserAccess(profileId: string, authority: UserAuthorityChange, changes: OverrideChanges): Promise<UserAccessBreakdown> {
  const { data, error } = await db().rpc("save_user_access_with_audit", {
    p_profile_id: profileId,
    p_overrides: changes,
    ...(authority ? { p_dashboard_authority: authority } : {}),
  });
  if (error) throw error;
  return parseBreakdown(data);
}

/** Section-only writes cannot change dashboard authority or action overrides. */
export async function saveUserSectionAccess(profileId: string, changes: OverrideChanges): Promise<UserAccessBreakdown> {
  const { data, error } = await db().rpc("save_user_section_access_with_audit", { p_profile_id: profileId, p_overrides: changes });
  if (error) throw error;
  return parseBreakdown(data);
}

export async function saveDepartmentPermissions(departmentId: string, changes: OverrideChanges): Promise<void> {
  const { error } = await db().rpc("save_department_permissions_with_audit", { p_department_id: departmentId, p_overrides: changes });
  if (error) throw error;
}

/** One employee in Users > Section access (all employees), migration 0393. */
export type SectionAccessMatrixUser = Readonly<{
  id: string;
  employeeName: string;
  employeeCode: string;
  branchId: string | null;
  departmentId: string | null;
  accountStatus: string;
  workingStatus: string;
  effectiveRole: UserRole;
  /** Saved individual choices; a missing key means Inherit. */
  overrides: Readonly<Partial<Record<PermissionKey, PermissionEffect>>>;
  /** What each section resolves to without the individual choice. */
  inherited: Readonly<Partial<Record<PermissionKey, boolean>>>;
}>;

export type SectionAccessMatrix = Readonly<{ sections: readonly PermissionKey[]; users: readonly SectionAccessMatrixUser[] }>;

export function parseSectionAccessMatrix(input: unknown): SectionAccessMatrix {
  const value = asRecord(input);
  const users = asArray(value.users).map(asRecord).flatMap((row): SectionAccessMatrixUser[] => {
    const id = asString(row.id);
    const employeeName = asString(row.employee_name);
    if (!id || !employeeName || !isRole(row.effective_role)) return [];
    const overrides: Partial<Record<PermissionKey, PermissionEffect>> = {};
    for (const [key, effect] of Object.entries(asRecord(row.overrides))) if (isPermissionKey(key) && isEffect(effect)) overrides[key] = effect;
    const inherited: Partial<Record<PermissionKey, boolean>> = {};
    for (const [key, allowed] of Object.entries(asRecord(row.inherited))) if (isPermissionKey(key) && typeof allowed === "boolean") inherited[key] = allowed;
    return [{
      id, employeeName,
      employeeCode: asString(row.employee_code) ?? "",
      branchId: asString(row.branch_id),
      departmentId: asString(row.department_id),
      accountStatus: asString(row.account_status) ?? "",
      workingStatus: asString(row.working_status) ?? "",
      effectiveRole: row.effective_role,
      overrides, inherited,
    }];
  });
  return { sections: asArray(value.sections).filter(isPermissionKey), users };
}

export async function fetchSectionAccessMatrix(): Promise<SectionAccessMatrix> {
  const { data, error } = await db().rpc("get_section_access_matrix");
  if (error) throw error;
  return parseSectionAccessMatrix(data);
}

/**
 * Saves section choices for many employees: `{ profileId: { key: grant | deny | null } }`.
 * Each batch of up to 500 employees is one transaction on the server (one refusal
 * saves nothing in that batch); every employee gets its own audit row.
 */
export async function saveSectionAccessBulk(changes: Readonly<Record<string, OverrideChanges>>): Promise<number> {
  const entries = Object.entries(changes).filter(([, value]) => Object.keys(value).length > 0);
  let saved = 0;
  for (let start = 0; start < entries.length; start += 500) {
    const { data, error } = await db().rpc("save_section_access_bulk_with_audit", { p_changes: Object.fromEntries(entries.slice(start, start + 500)) });
    if (error) throw error;
    const count = asRecord(data).saved;
    saved += typeof count === "number" ? count : 0;
  }
  return saved;
}

// Who has access (migration 0614) ------------------------------------------------------------------------------------

const isScopeAuthority = (value: unknown): value is OrgScopeAuthority => typeof value === "string" && (ORG_SCOPE_AUTHORITIES as readonly string[]).includes(value);

export function parsePermissionAudience(input: unknown): PermissionAudience {
  const value = asRecord(input);
  const key = asString(value.key);
  if (!key || !isPermissionKey(key)) throw new Error("Unknown permission");
  const group = (item: unknown) => {
    const row = asRecord(item);
    return { id: asString(row.id) ?? "", name: asString(row.name) ?? "", effect: isEffect(row.effect) ? row.effect : null, members: typeof row.members === "number" ? row.members : 0, isCrm: row.is_crm === true };
  };
  return {
    key, revision: asString(value.revision) ?? "",
    sectionEnabled: typeof value.section_enabled === "boolean" ? value.section_enabled : null,
    scopeEnforced: value.scope_enforced === true,
    roles: asArray(value.roles).flatMap((item) => {
      const row = asRecord(item);
      return isRole(row.role) ? [{ role: row.role, configured: typeof row.configured === "boolean" ? row.configured : null }] : [];
    }),
    customRoles: asArray(value.custom_roles).map(asRecord).flatMap((row) => {
      const id = asString(row.id);
      return id && isRole(row.base_role) ? [{ id, name: asString(row.name) ?? "", baseRole: row.base_role, configured: typeof row.configured === "boolean" ? row.configured : null }] : [];
    }),
    departments: asArray(value.departments).map(group).filter((item) => item.id),
    designations: asArray(value.designations).map(group).filter((item) => item.id),
    people: asArray(value.people).flatMap((item) => {
      const row = asRecord(item);
      const id = asString(row.id);
      if (!id || !isRole(row.role)) return [];
      return [{
        id, name: asString(row.name) ?? "", code: asString(row.code), role: row.role, authority: isAuthority(row.authority) ? row.authority : null,
        branchId: asString(row.branch_id), departmentId: asString(row.department_id), designationId: asString(row.designation_id), customRoleId: asString(row.custom_role_id),
        effect: isEffect(row.effect) ? row.effect : null, scopeAuthorities: asArray(row.scope_authorities).filter(isScopeAuthority), allowed: row.allowed === true,
      }];
    }),
  };
}

export type PermissionAccessOverview = Readonly<{ people: number; allowed: Readonly<Partial<Record<PermissionKey, number>>> }>;

/** How many people have each permission now. */
export async function fetchPermissionAccessOverview(): Promise<PermissionAccessOverview> {
  const { data, error } = await db().rpc("permission_access_overview");
  if (error) throw error;
  const value = asRecord(data);
  return {
    people: typeof value.people === "number" ? value.people : 0,
    allowed: Object.fromEntries(asArray(value.permissions).flatMap((item) => {
      const row = asRecord(item);
      const key = asString(row.key);
      return key && isPermissionKey(key) && typeof row.allowed === "number" ? [[key, row.allowed]] : [];
    })),
  };
}

/** One permission's rules and every person's result. */
export async function fetchPermissionAudience(key: PermissionKey): Promise<PermissionAudience> {
  const { data, error } = await db().rpc("permission_audience", { p_key: key });
  if (error) throw error;
  return parsePermissionAudience(data);
}

/** Saves the changed rules of one permission in one audited transaction; refused with PT409 if they changed since read. */
export async function savePermissionAudience(key: PermissionKey, revision: string, changes: AudienceRules): Promise<PermissionAudience> {
  const { data, error } = await db().rpc("save_permission_audience_with_audit", {
    p_key: key, p_roles: changes.roles, p_departments: changes.departments, p_designations: changes.designations, p_people: changes.people, p_expected_revision: revision,
    ...(changes.customRoles && Object.keys(changes.customRoles).length ? { p_custom_roles: changes.customRoles } : {}),
  });
  if (error) throw error;
  return parsePermissionAudience(data);
}
