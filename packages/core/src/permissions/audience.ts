import type { UserRole } from "../roleMenu.ts";
import type { OrgScopeAuthority } from "../organization/franchiseScope.ts";
import { EXPLICIT_GRANT_ONLY, getPermissionDefinition, isDepartmentConfigurablePermission, type DashboardAuthority, type PermissionKey } from "./catalog.ts";
import { explainPermission, type PermissionEffect, type PermissionExplanation } from "./resolve.ts";

/**
 * Who has one permission, and "Only these" / "Everyone except" (owner 2026-12-24, migration 0614).
 *
 * Nothing here is a new kind of rule. A permission is decided, for each person, by their own setting, then their
 * designation's, their department's, then their role's (permission_effective_for in the database, explainPermission
 * here). "Everyone except" is every role allowed plus "Not allowed" for the chosen groups and people; "Only these" is
 * no role allowed plus "Allowed" for them. The screen edits those same rules and shows the result for every person
 * before saving; the database decides again on save.
 */

export type AudienceRole = Readonly<{ role: UserRole; configured: boolean | null }>;
/** A role the company made (0631); it answers in place of the system role it works like. */
export type AudienceCustomRole = Readonly<{ id: string; name: string; baseRole: UserRole; configured: boolean | null }>;
export type AudienceGroup = Readonly<{ id: string; name: string; effect: PermissionEffect | null; members: number; isCrm: boolean }>;
export type AudiencePerson = Readonly<{
  id: string; name: string; code: string | null; role: UserRole; authority: DashboardAuthority | null; branchId: string | null;
  /** Only when the department / designation is active: an inactive one decides nothing. */
  departmentId: string | null; designationId: string | null;
  effect: PermissionEffect | null; scopeAuthorities: readonly OrgScopeAuthority[]; customRoleId?: string | null;
  /** What the database decided (permission_effective_for). */
  allowed: boolean;
}>;
export type PermissionAudience = Readonly<{
  key: PermissionKey; revision: string;
  /** False when the section is switched off in Developer Mode: closed to all but Super Admins, whatever is set here. */
  sectionEnabled: boolean | null;
  scopeEnforced: boolean;
  customRoles?: readonly AudienceCustomRole[];
  roles: readonly AudienceRole[]; departments: readonly AudienceGroup[]; designations: readonly AudienceGroup[]; people: readonly AudiencePerson[];
}>;

/** The editable rules of one permission. null = not set (the role's default, or inherit). */
export type AudienceRules = Readonly<{
  roles: Readonly<Partial<Record<UserRole, boolean | null>>>;
  customRoles?: Readonly<Record<string, boolean | null>>;
  departments: Readonly<Record<string, PermissionEffect | null>>;
  designations: Readonly<Record<string, PermissionEffect | null>>;
  people: Readonly<Record<string, PermissionEffect | null>>;
}>;

export type AudienceMode = "everyone" | "only" | "by_role";

/** Roles whose default is set here. Super Admin always has everything; the CRM role follows the CRM department. */
export const AUDIENCE_ROLES: readonly UserRole[] = ["admin", "manager", "hr", "staff", "doer", "housekeeping"];

export function rulesOf(audience: PermissionAudience): AudienceRules {
  const byId = (items: readonly { id: string; effect: PermissionEffect | null }[]) => Object.fromEntries(items.map((item) => [item.id, item.effect]));
  return {
    roles: Object.fromEntries(audience.roles.map((item) => [item.role, item.configured])),
    ...(audience.customRoles?.length ? { customRoles: Object.fromEntries(audience.customRoles.map((item) => [item.id, item.configured])) } : {}),
    departments: byId(audience.departments), designations: byId(audience.designations), people: byId(audience.people),
  };
}

export function roleAllows(key: PermissionKey, role: UserRole, rules: AudienceRules): boolean {
  return rules.roles[role] ?? (getPermissionDefinition(key)?.defaultRoles ?? []).includes(role);
}

/** What a custom role gives: its own answer, or that of the system role it works like. */
export const customRoleAllows = (key: PermissionKey, role: AudienceCustomRole, rules: AudienceRules): boolean => rules.customRoles?.[role.id] ?? roleAllows(key, role.baseRole, rules);

/** Whether the rules can be edited here: module and action permissions; protected and authority ones cannot. */
export function audienceEditable(key: PermissionKey): boolean {
  const kind = getPermissionDefinition(key)?.kind;
  return kind === "module" || kind === "action";
}

/** Person-only permissions are given to named people only (no role, department or designation). */
export const isPersonOnly = (key: PermissionKey): boolean => EXPLICIT_GRANT_ONLY.has(key);

export function audienceMode(key: PermissionKey, rules: AudienceRules, customRoles: readonly AudienceCustomRole[] = []): AudienceMode {
  if (isPersonOnly(key)) return "only";
  const allowed = AUDIENCE_ROLES.filter((role) => roleAllows(key, role, rules)).length + customRoles.filter((role) => customRoleAllows(key, role, rules)).length;
  return allowed === AUDIENCE_ROLES.length + customRoles.length ? "everyone" : allowed === 0 ? "only" : "by_role";
}

/**
 * Sets every role's default for a mode. A role whose built-in default already gives the wanted answer is set back to
 * its default (null), as Roles does. CRM departments stand in for the CRM role: with nothing set, they are allowed in
 * "Everyone" and not allowed in "Only these" when the CRM role's default says otherwise, so the mode means what it says.
 */
export function withMode(key: PermissionKey, rules: AudienceRules, mode: Exclude<AudienceMode, "by_role">, crmDepartments: readonly string[]): AudienceRules {
  const want = mode === "everyone";
  const defaults = getPermissionDefinition(key)?.defaultRoles ?? [];
  const roles = { ...rules.roles };
  for (const role of AUDIENCE_ROLES) roles[role] = defaults.includes(role) === want ? null : want;
  const departments = { ...rules.departments };
  if (isDepartmentConfigurablePermission(key) && defaults.includes("crm") !== want) {
    for (const id of crmDepartments) if (!departments[id]) departments[id] = want ? "grant" : "deny";
  }
  // Custom roles say it themselves, so a later change to the role they work like does not move them.
  const customRoles = rules.customRoles ? Object.fromEntries(Object.keys(rules.customRoles).map((id) => [id, want])) : undefined;
  return { ...rules, roles, departments, ...(customRoles ? { customRoles } : {}) };
}

export const withCustomRole = (rules: AudienceRules, id: string, allowed: boolean): AudienceRules => ({ ...rules, customRoles: { ...rules.customRoles, [id]: allowed } });

export function withRole(rules: AudienceRules, key: PermissionKey, role: UserRole, allowed: boolean): AudienceRules {
  const builtIn = (getPermissionDefinition(key)?.defaultRoles ?? []).includes(role);
  return { ...rules, roles: { ...rules.roles, [role]: builtIn === allowed ? null : allowed } };
}

export type AudienceTarget = "departments" | "designations" | "people";
export function withEffect(rules: AudienceRules, target: AudienceTarget, id: string, effect: PermissionEffect | null): AudienceRules {
  return { ...rules, [target]: { ...rules[target], [id]: effect } };
}

/** One person's result under the given rules, with the reason, by the same resolver as everywhere else. */
export function explainAudience(key: PermissionKey, person: AudiencePerson, rules: AudienceRules, scopeEnforced: boolean): PermissionExplanation {
  const role = person.authority ?? person.role;
  const configured = rules.roles[role];
  const pick = (map: Readonly<Record<string, PermissionEffect | null>>, id: string | null) => (id ? map[id] ?? null : null);
  const only = (effect: PermissionEffect | null) => (effect ? { [key]: effect } : {});
  return explainPermission({
    role: person.role, dashboardAuthority: person.authority,
    rolePermissions: configured === null || configured === undefined ? {} : { [role]: { [key]: configured } },
    customRolePermissions: person.customRoleId && typeof rules.customRoles?.[person.customRoleId] === "boolean" ? { [key]: rules.customRoles[person.customRoleId]! } : undefined,
    departmentOverrides: only(pick(rules.departments, person.departmentId)),
    designationOverrides: only(pick(rules.designations, person.designationId)),
    userOverrides: only(rules.people[person.id] ?? null),
    scopeAuthorities: person.scopeAuthorities, scopeEnforced,
  }, key);
}

/** Only what differs from the saved rules, ready for save_permission_audience_with_audit. */
export function audienceChanges(saved: AudienceRules, next: AudienceRules): AudienceRules {
  const diff = <T,>(before: Readonly<Record<string, T | null | undefined>>, after: Readonly<Record<string, T | null | undefined>>) =>
    Object.fromEntries(Object.entries(after).filter(([id, value]) => (before[id] ?? null) !== (value ?? null)).map(([id, value]) => [id, value ?? null]));
  return {
    roles: diff(saved.roles, next.roles) as AudienceRules["roles"],
    ...(next.customRoles ? { customRoles: diff(saved.customRoles ?? {}, next.customRoles) } : {}),
    departments: diff(saved.departments, next.departments), designations: diff(saved.designations, next.designations), people: diff(saved.people, next.people),
  };
}

export const audienceChangeCount = (changes: AudienceRules): number =>
  Object.keys(changes.roles).length + Object.keys(changes.customRoles ?? {}).length + Object.keys(changes.departments).length + Object.keys(changes.designations).length + Object.keys(changes.people).length;

/** Who gains and who loses access between the saved rules and the edited ones. */
export function audienceDifference(audience: PermissionAudience, next: AudienceRules): Readonly<{ gain: readonly AudiencePerson[]; lose: readonly AudiencePerson[] }> {
  const saved = rulesOf(audience);
  const gain: AudiencePerson[] = []; const lose: AudiencePerson[] = [];
  for (const person of audience.people) {
    const before = explainAudience(audience.key, person, saved, audience.scopeEnforced).effective;
    const after = explainAudience(audience.key, person, next, audience.scopeEnforced).effective;
    if (!before && after) gain.push(person); else if (before && !after) lose.push(person);
  }
  return { gain, lose };
}
