import { getSupabase as db } from "@jewelos/api-client/client";
import type { Json, Tables } from "@jewelos/core";

export type OrganizationBranch = Pick<Tables<"branches">, "id" | "name" | "code" | "address" | "city" | "state" | "pincode" | "manager_id" | "is_active">;
export type OrganizationDepartment = Pick<Tables<"departments">, "id" | "name" | "code" | "branch_id" | "head_id" | "is_active">;
export type OrganizationPerson = Pick<Tables<"user_profiles">, "id" | "employee_name" | "branch_id" | "department_id" | "account_status">;
export type OrganizationData = Readonly<{
  branches: OrganizationBranch[];
  departments: OrganizationDepartment[];
  people: OrganizationPerson[];
  /** Deleted branches and departments, which can be put back (0676). */
  deleted?: readonly DeletedUnit[];
}>;
export type UnitKind = "branch" | "department";
export type DeletedUnit = Readonly<{ kind: UnitKind; id: string; name: string }>;

function fail(label: string, error: { message: string } | null): asserts error is null {
  if (error) throw new Error(`${label}: ${error.message}`);
}

export async function loadOrganization(): Promise<OrganizationData> {
  const [branches, departments, people] = await Promise.all([
    db().from("branches").select("*").order("name"),
    db().from("departments").select("*").order("name"),
    db().from("user_profiles").select("id,employee_name,branch_id,department_id,account_status").is("removed_at", null).order("employee_name"),
  ]);
  fail("Load branches", branches.error);
  fail("Load departments", departments.error);
  fail("Load people", people.error);
  // Deleted ones (0676) are kept apart; before that migration there is no such column and nothing is deleted.
  const kept = <T extends { removed_at?: string | null }>(rows: readonly T[]) => rows.filter((row) => !row.removed_at);
  return { branches: kept(branches.data), departments: kept(departments.data), people: people.data,
    deleted: [...branches.data.map((row) => ({ kind: "branch" as const, id: row.id, name: row.name, gone: row.removed_at })), ...departments.data.map((row) => ({ kind: "department" as const, id: row.id, name: row.name, gone: row.removed_at }))].filter((row) => row.gone).map(({ kind, id, name }) => ({ kind, id, name })) };
}

export type BranchChanges = Readonly<{
  name: string;
  code: string;
  address?: string | null;
  city?: string | null;
  state?: string | null;
  pincode?: string | null;
  manager_id?: string | null;
  is_active: boolean;
}>;

export type DepartmentChanges = Readonly<{
  name: string;
  code: string;
  branch_id?: string | null;
  head_id?: string | null;
  is_active: boolean;
}>;

export async function saveBranch(id: string | null, changes: BranchChanges): Promise<void> {
  const { error } = await db().rpc("save_branch_with_audit", { p_branch_id: id, p_payload: changes as Json });
  fail("Save branch", error);
}

export async function saveDepartment(id: string | null, changes: DepartmentChanges): Promise<void> {
  const { error } = await db().rpc("save_department_with_audit", { p_department_id: id, p_payload: changes as Json });
  fail("Save department", error);
}

/** Hides a branch or department; the people of a department move to `moveTo` first. Answers how many moved. */
export async function deleteOrganizationUnit(kind: UnitKind, id: string, moveTo: string | null): Promise<number> {
  const { data, error } = await db().rpc("delete_org_unit_with_audit", { p_kind: kind, p_id: id, ...(moveTo ? { p_move_to: moveTo } : {}) });
  fail(`Delete ${kind}`, error);
  return data;
}
export async function restoreOrganizationUnit(kind: UnitKind, id: string): Promise<void> {
  const { error } = await db().rpc("restore_org_unit_with_audit", { p_kind: kind, p_id: id });
  fail(`Put back ${kind}`, error);
}
