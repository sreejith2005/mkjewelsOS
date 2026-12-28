import { PageTitle } from "@/components/shell/sectionChrome";
import { UserSectionAccess } from "@/features/permissions/UserSectionAccess";
import { SectionAccessMatrix } from "@/features/permissions/SectionAccessMatrix";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Building2, FileText, KeyRound, Network, Pencil, Phone, Plus, Search, ShieldCheck, UserCog } from "@/components/icons";
import { hasPermission, isActiveEmployee, isFormerEmployee, isSharedAdminAccount, type MyOrgScope } from "@jewelos/core";
import { supabase } from "@jewelos/api-client";
import { loadOrganization, type OrganizationData } from "@jewelos/data/users/organization";
import { loadDirectorScopes, loadMyOrgScope, type DirectorScope } from "@jewelos/data/users/franchise";
import { loadCustomRoles, NO_CUSTOM_ROLES, type CustomRoleList } from "@jewelos/data/users/customRoles";
import { RolesManager } from "@/features/permissions/RolesPanel";
import { updateUserProfile } from "@jewelos/data/users/api";
import { useAuth } from "@/auth/AuthContext";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { useTenantRealtimeRefresh } from "@/features/realtime/useTenantRealtimeRefresh";
import { Button, Notice } from "@/components/ui";
import { PersonAvatar } from "@/features/profile/PersonAvatar";
import { titleCase, roleTitle } from "@/lib/format";
import { AddUserForm, EditUser, type Data as UserManagementData } from "@/pages/UserManagementPage";
import { OrganizationManager } from "@/features/users/OrganizationManager";
import { ProcessCoordinatorManager } from "@/features/users/ProcessCoordinatorManager";
import { OfficialNumbers } from "@/features/users/OfficialNumbers";
import { FormAccessManager } from "@/features/users/FormAccessManager";
import { FranchiseManager, LocationsManager } from "@/features/users/FranchiseManager";
import type { Branch, Department, DropdownMaster, UserProfile } from "@/types";
import { useFeature } from "@/lib/features";

type Employee = UserProfile;
type Franchise = { id: string; name: string; is_active: boolean };
type ReferenceData = { employees: Employee[]; branches: Branch[]; departments: Department[]; designations: DropdownMaster[]; franchises: Franchise[]; scope: MyOrgScope | null; directors: ReadonlyMap<string, DirectorScope>; customRoles: CustomRoleList };
const EMPTY: ReferenceData = { employees: [], branches: [], departments: [], designations: [], franchises: [], scope: null, directors: new Map(), customRoles: NO_CUSTOM_ROLES };

/**
 * Active or Inactive, the only two account states offered in Users. Former
 * employees (Left) come only from the resignation workflow and stay a label.
 * Older Invited or Suspended accounts cannot sign in, so they read as Inactive.
 */
function AccountStatus({ value, name, onToggle, busy }: { value: Employee["account_status"]; name: string; onToggle?: ((active: boolean) => void) | undefined; busy?: boolean }) {
  const active = value === "active";
  if (value === "left") return <span className="rounded-full bg-task-muted px-2 py-0.5 text-xs font-semibold uppercase text-task-text-muted">{titleCase(value)}</span>;
  if (!onToggle) return <span className={`rounded-full px-2 py-0.5 text-xs font-semibold uppercase ${active ? "bg-tint-green text-tint-green-ink" : "bg-task-muted text-task-text-muted"}`}>{active ? "Active" : "Inactive"}</span>;
  return <button aria-checked={active} aria-label={`${name} account active`} className="inline-flex min-h-9 items-center gap-2 rounded-full disabled:cursor-wait disabled:opacity-60" disabled={busy} onClick={(event) => { event.stopPropagation(); onToggle(!active); }} role="switch" type="button">
    <span className={`relative h-5 w-9 shrink-0 rounded-full transition ${active ? "bg-success" : "bg-task-border"}`}><span className={`absolute top-0.5 size-4 rounded-full bg-task-bg shadow transition-all ${active ? "left-[1.125rem]" : "left-0.5"}`} /></span>
    <span className={`max-[359px]:sr-only text-xs font-semibold uppercase ${active ? "text-success" : "text-task-text-muted"}`}>{active ? "Active" : "Inactive"}</span>
  </button>;
}

export function TeamDirectoryPage() {
  const { access, profile } = useAuth(); const [data, setData] = useState<ReferenceData>(EMPTY); const [loading, setLoading] = useState(true); const [error, setError] = useState<string | null>(null); const [search, setSearch] = useState(""); const [branchId, setBranchId] = useState(""); const [franchiseId, setFranchiseId] = useState(""); const [departmentId, setDepartmentId] = useState(""); const [editing, setEditing] = useState<Employee | null>(null); const [inviting, setInviting] = useState(false); const [includeInactive, setIncludeInactive] = useState(false);
  const [sectionAccessEmployee, setSectionAccessEmployee] = useState<Employee | null>(null);
  const canManageSections = hasPermission(access, "permissions.manage");
  const canDelete = hasPermission(access, "users.delete");
  const [organizationData, setOrganizationData] = useState<OrganizationData | null>(null);
  const loadEpoch = useRef(0);
  const load = useCallback(async () => { const request = ++loadEpoch.current; const [employees, branches, departments, designations, franchises, scope, directors, customRoles] = await Promise.all([supabase.from("user_profiles").select("*").is("removed_at", null).order("employee_name"), supabase.from("branches").select("*").eq("is_active", true).order("name"), supabase.from("departments").select("*").eq("is_active", true).order("name"), supabase.from("dropdown_masters").select("*").eq("master_type", "designation").order("sort_order"), supabase.from("franchise_groups").select("id,name,is_active").order("name"),
    // The scope snapshot only shapes choices; every write is re-checked on the server.
    loadMyOrgScope().catch(() => null),
    // Directors are the Admin role limited to chosen franchises and stores (0397); the list only labels them.
    loadDirectorScopes().catch(() => new Map<string, DirectorScope>()),
    // Names of the company's own roles (0631); the list shows the system role without them.
    loadCustomRoles().catch(() => NO_CUSTOM_ROLES)]);
    if (request !== loadEpoch.current) return;
    const first = [employees.error, branches.error, departments.error, designations.error, franchises.error].find(Boolean); if (first) setError(first.message); else setData({ employees: employees.data ?? [], branches: branches.data ?? [], departments: departments.data ?? [], designations: designations.data ?? [], franchises: franchises.data ?? [], scope, directors, customRoles }); setLoading(false); }, []);
  const loadOrganizationData = useCallback(async () => {
    try { setOrganizationData(await loadOrganization()); }
    catch (caught) { setError(caught instanceof Error ? caught.message : "Unable to load organization units."); }
  }, []);
  const canManageOrganization = hasPermission(access, "organization.manage");
  const refreshOrganization = useCallback(async () => {
    await Promise.all([load(), loadOrganizationData()]);
  }, [load, loadOrganizationData]);
  useEffect(() => { void load(); return () => { loadEpoch.current++; }; }, [load]);
  useEffect(() => { if (canManageOrganization) void loadOrganizationData(); }, [canManageOrganization, loadOrganizationData]);
  useTenantRealtimeRefresh({ tenantId: profile?.tenant_id, topics: ["organization", "settings"], refresh: canManageOrganization ? refreshOrganization : load });
  const filteredDepartments = useMemo(() => data.departments.filter((department) => !branchId || department.branch_id === branchId), [branchId, data.departments]);
  const franchiseOfBranch = useMemo(() => new Map(data.branches.map((branch) => [branch.id, branch.franchise_group_id])), [data.branches]);
  const franchiseNames = useMemo(() => new Map(data.franchises.map((franchise) => [franchise.id, franchise.name])), [data.franchises]);
  const filteredBranches = useMemo(() => data.branches.filter((branch) => !franchiseId || branch.franchise_group_id === franchiseId), [data.branches, franchiseId]);
  const roster = useMemo(() => data.employees.filter((employee) => !isSharedAdminAccount(employee)), [data.employees]);
  const activeCount = useMemo(() => roster.filter(isActiveEmployee).length, [roster]);
  const employees = useMemo(() => roster.filter((employee) => (includeInactive || isActiveEmployee(employee)) && (!franchiseId || franchiseOfBranch.get(employee.branch_id) === franchiseId) && (!branchId || employee.branch_id === branchId) && (!departmentId || employee.department_id === departmentId) && (!search.trim() || `${employee.employee_name} ${employee.employee_code} ${employee.email} ${employee.official_email ?? ""} ${employee.official_mobile ?? ""} ${employee.personal_mobile ?? ""}`.toLowerCase().includes(search.trim().toLowerCase()))), [branchId, departmentId, franchiseId, franchiseOfBranch, includeInactive, roster, search]);
  const branchNames = useMemo(() => new Map(data.branches.map((branch) => [branch.id, branch.name])), [data.branches]); const departmentNames = useMemo(() => new Map(data.departments.map((department) => [department.id, department.name])), [data.departments]); const designationNames = useMemo(() => new Map(data.designations.map((designation) => [designation.id, designation.label])), [data.designations]);
  const designationOf = useMemo(() => new Map(data.employees.flatMap((employee) => { const name = designationNames.get(employee.designation_id ?? ""); return name ? [[employee.id, name] as const] : []; })), [data.employees, designationNames]);
  const userManagementData: UserManagementData = { profiles: data.employees, branches: data.branches, departments: data.departments, dropdowns: data.designations, franchises: data.franchises, scope: data.scope, customRoles: data.customRoles };
  // users.manage_scoped: Directors, Regional Admins, HR and Store Managers manage people in their own scope only (assert_org_user_write).
  const canManage = hasPermission(access, "users.manage") || hasPermission(access, "users.manage_scoped");
  // "/users?add=1" (Focus Today's "Add member") opens Add user once for people who may add users; the server still decides.
  useEffect(() => {
    if (!canManage) return;
    const url = new URL(window.location.href);
    if (url.searchParams.get("add") !== "1") return;
    url.searchParams.delete("add");
    window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
    setInviting(true);
  }, [canManage]);
  const [statusBusy, setStatusBusy] = useState<string | null>(null);
  // Same audited contract as Edit user; the server re-checks scope and keeps one active Super Admin.
  const setAccountActive = async (employee: Employee, active: boolean) => {
    setStatusBusy(employee.id); setError(null);
    try { await updateUserProfile(employee.id, { account_status: active ? "active" : "inactive" }); await load(); }
    catch (caught) { setError(caught instanceof Error ? caught.message : "Unable to change the account status."); }
    finally { setStatusBusy(null); }
  };
  // You cannot switch off your own account here; former employees change only through resignation.
  const statusToggle = (employee: Employee) => canManage && employee.id !== access?.profileId && !isFormerEmployee(employee) ? (active: boolean) => void setAccountActive(employee, active) : undefined;
  const canManageFranchises = hasPermission(access, "franchise.manage");
  // Admin and Directors see their franchises and add franchises / stores (0397); Super Admin gets the full panel.
  const canAddLocations = !canManageFranchises && hasPermission(access, "organization.add_locations");
  const customRoleNames = useMemo(() => new Map(data.customRoles.roles.map((role) => [role.id, role.name])), [data.customRoles]);
  const roleLabel = (employee: Employee) => customRoleNames.get(data.customRoles.people[employee.id] ?? "") ?? (data.directors.has(employee.id) ? "Director" : roleTitle(employee.user_role));
  const [franchisesOpen, setFranchisesOpen] = useState(false);
  // Section access and Roles take the place of the employee list; one at a time. "/users?tab=roles" opens Roles.
  const rolesPart = useFeature("users.roles");
  const [wholePage, setWholePage] = useState<"sections" | "roles" | null>(() => new URLSearchParams(window.location.search).get("tab") === "roles" ? "roles" : null);
  const sectionMatrixOpen = wholePage === "sections"; const rolesOpen = wholePage === "roles" && canManageSections && rolesPart;
  const showFranchise = data.franchises.length > 0;
  const franchiseLabel = (employee: Employee) => franchiseNames.get(franchiseOfBranch.get(employee.branch_id) ?? "");
  const [organizationOpen, setOrganizationOpen] = useState(false);
  // Process Coordinators (migration 0497). Presentation only; every RPC checks these permissions.
  // Process coordinators is a Developer Mode part of Users (0608).
  const coordinatorsPart = useFeature("users.coordinators");
  const canSeeCoordinators = coordinatorsPart && (hasPermission(access, "supervision.manage") || hasPermission(access, "supervision.view_all"));
  const [coordinatorsOpen, setCoordinatorsOpen] = useState(() => new URLSearchParams(window.location.search).get("tab") === "process-coordinators");
  const numbersPart = useFeature("users.numbers");
  const [numbersOpen, setNumbersOpen] = useState(false);
  // Which forms one person sees (0655); the server checks forms.manage again.
  const canSetForms = useFeature("users.forms") && hasPermission(access, "forms.manage");
  const [formsOpen, setFormsOpen] = useState(false);
  const desktop = useMediaQuery("(min-width: 1024px)");
  // Edit is the one entry point. People who may edit or delete open the employee editor, which
  // carries Section access as a tab when they may also manage sections; people who may only
  // manage sections open Section access directly.
  const canEditEmployee = canManage || canDelete;
  const sectionAccessFor = (employee: Employee) => profile && access && canManageSections ? <UserSectionAccess embedded key={employee.id} profileId={employee.id} selfId={access.profileId} tenantId={profile.tenant_id} onClose={() => setEditing(null)} onSaved={load} /> : undefined;
  if (editing) return <EditUser data={userManagementData} onClose={() => setEditing(null)} onSaved={load} sectionAccess={sectionAccessFor(editing)} superAdmin={access?.baseRole === "super_admin" && profile?.user_role === "super_admin"} user={editing} directorScope={data.directors.get(editing.id) ?? null} />;
  const phoneOf = (employee: Employee) => employee.official_mobile || employee.personal_mobile || null;
  const openEmployee = (employee: Employee) => { if (canEditEmployee) setEditing(employee); else if (canManageSections) setSectionAccessEmployee(employee); };
  const actionLabel = (employee: Employee) => canEditEmployee ? `Edit ${employee.employee_name}` : `Section access for ${employee.employee_name}`;
  const hasAction = canEditEmployee || canManageSections;
  const empty = (value: string | null | undefined) => value ? value : <span className="text-task-text-muted/70">—</span>;
  // The Users section reads in capitals (owner, 2026-12-09); emails keep their real case.
  return <section className="w-full uppercase [&_button]:uppercase [&_select]:uppercase">{sectionAccessEmployee && profile && access && canManageSections ? <UserSectionAccess key={sectionAccessEmployee.id} profileId={sectionAccessEmployee.id} selfId={access.profileId} tenantId={profile.tenant_id} onClose={() => setSectionAccessEmployee(null)} onSaved={load} /> : null}
    <header className="mb-4 flex flex-wrap items-center justify-between gap-3"><div className="flex min-w-0 items-center gap-3"><div className="min-w-0"><PageTitle>Employee Directory</PageTitle><p className="text-sm text-soft-grey tabular-nums">{activeCount} active employees{employees.length !== activeCount ? ` · ${employees.length} shown` : ""}</p></div></div>
      <div className="scroll-x no-scrollbar -mx-4 flex max-w-[100vw] items-center gap-2 px-4 [&>button]:shrink-0 md:mx-0 md:flex-wrap md:px-0">{canManageSections && profile && access ? <Button aria-pressed={sectionMatrixOpen} onClick={() => setWholePage(sectionMatrixOpen ? null : "sections")} type="button" variant="secondary">{sectionMatrixOpen ? <><ArrowLeft className="size-4" />Back to employees</> : <><KeyRound className="size-4" />Section access</>}</Button> : null}{canManageSections && rolesPart ? <Button aria-pressed={rolesOpen} onClick={() => setWholePage(rolesOpen ? null : "roles")} type="button" variant="secondary">{rolesOpen ? <><ArrowLeft className="size-4" />Back to employees</> : <><UserCog className="size-4" />Roles</>}</Button> : null}{canManageFranchises || canAddLocations ? <Button aria-expanded={franchisesOpen} onClick={() => setFranchisesOpen((open) => !open)} type="button" variant="secondary"><Network className="size-4" />Franchises</Button> : null}{canSeeCoordinators ? <Button aria-expanded={coordinatorsOpen} onClick={() => setCoordinatorsOpen((open) => !open)} type="button" variant="secondary"><ShieldCheck className="size-4" />Process Coordinators</Button> : null}{numbersPart ? <Button aria-expanded={numbersOpen} onClick={() => setNumbersOpen((open) => !open)} type="button" variant="secondary"><Phone className="size-4" />Official numbers</Button> : null}{canSetForms ? <Button aria-expanded={formsOpen} onClick={() => setFormsOpen((open) => !open)} type="button" variant="secondary"><FileText className="size-4" />Form access</Button> : null}{canManageOrganization && organizationData ? <Button aria-expanded={organizationOpen} onClick={() => setOrganizationOpen((open) => !open)} type="button" variant="secondary"><Building2 className="size-4" />Branches &amp; departments</Button> : null}{canManage ? <Button onClick={() => setInviting(true)}><Plus className="size-4" />Add user</Button> : null}</div></header>
    {error ? <div className="mb-4"><Notice tone="danger">{error}</Notice></div> : null}
    {canManageFranchises && franchisesOpen ? <FranchiseManager onChanged={load} people={data.employees} /> : null}
    {canAddLocations && franchisesOpen ? <LocationsManager onChanged={load} people={data.employees} /> : null}
    {canManageOrganization && organizationData && organizationOpen ? <OrganizationManager data={organizationData} onChanged={refreshOrganization} /> : null}
    {numbersPart && numbersOpen ? <OfficialNumbers canAdd={canManage} lists={{ people: roster, departments: data.departments, designations: data.designations, branches: data.branches }} /> : null}
    {canSetForms && formsOpen ? <FormAccessManager branchNames={branchNames} departmentNames={departmentNames} onClose={() => setFormsOpen(false)} people={roster.filter(isActiveEmployee)} /> : null}
    {canSeeCoordinators && coordinatorsOpen ? <ProcessCoordinatorManager designations={designationOf} onClose={() => setCoordinatorsOpen(false)} /> : null}
    {/* Section access replaces the employee list so it uses the whole page, with no inner scroll box. */}
    {canManageSections && profile && access && sectionMatrixOpen ? <SectionAccessMatrix branches={data.branches} departments={data.departments} onSaved={load} selfId={access.profileId} tenantId={profile.tenant_id} /> : rolesOpen ? <RolesManager onChanged={load} /> : <>
    <div className="ds-card mb-3 flex flex-col gap-2 p-3 lg:flex-row lg:items-center"><label className="relative block flex-1"><Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-soft-grey" /><input aria-label="Search employees" className="field rounded-full pl-9" enterKeyHint="search" onChange={(event) => setSearch(event.target.value)} placeholder="Search employee, code, phone or email" type="search" value={search} /></label><div className={`grid gap-2 lg:flex ${showFranchise ? "grid-cols-3" : "grid-cols-2"}`}>{showFranchise ? <select aria-label="Filter franchise" className="field lg:w-48" onChange={(event) => { setFranchiseId(event.target.value); setBranchId(""); setDepartmentId(""); }} value={franchiseId}><option value="">All franchises</option>{data.franchises.map((franchise) => <option key={franchise.id} value={franchise.id}>{franchise.name}</option>)}</select> : null}<select aria-label="Filter branch" className="field lg:w-48" onChange={(event) => { setBranchId(event.target.value); setDepartmentId(""); }} value={branchId}><option value="">All branches</option>{filteredBranches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}</select><select aria-label="Filter department" className="field lg:w-48" onChange={(event) => setDepartmentId(event.target.value)} value={departmentId}><option value="">All departments</option>{filteredDepartments.map((department) => <option key={department.id} value={department.id}>{department.name}</option>)}</select></div>{roster.length > activeCount ? <label className="flex min-h-11 shrink-0 items-center gap-2 text-sm text-soft-grey"><input checked={includeInactive} onChange={(event) => setIncludeInactive(event.target.checked)} type="checkbox" />Include inactive employees</label> : null}</div>
    {loading ? <div className="grid gap-2" aria-label="Loading employees"><div className="skeleton h-12 rounded-xl" /><div className="skeleton h-12 rounded-xl" /><div className="skeleton h-12 rounded-xl" /></div> : employees.length === 0 ? <p className="ds-card p-10 text-center text-soft-grey">No employees match the selected filters.</p> : <>
      {/* Desktop: one spreadsheet-like table across every branch; branch and department are columns and filters. */}
      {desktop ? <div className="ds-card overflow-x-auto">
        <table className="w-full min-w-[60rem] border-separate border-spacing-0 text-left text-sm">
          <thead className="text-xs text-task-text-muted"><tr>{["Employee", ...(showFranchise ? ["Franchise"] : []), "Branch", "Department", "Designation", "Role", "Phone", "Status"].map((heading) => <th className="border-b border-task-border px-3 py-3 font-semibold first:pl-5" key={heading} scope="col">{heading}</th>)}{hasAction ? <th className="sticky right-0 z-10 border-b border-task-border bg-task-bg px-3 py-3 text-right font-semibold" scope="col"><span className="sr-only">Actions</span></th> : null}</tr></thead>
          <tbody>{employees.map((employee) => <tr className="group hover:bg-task-muted" key={employee.id}>
            <td className="border-b border-task-border py-2.5 pl-5 pr-3"><div className="flex min-w-0 items-center gap-3"><PersonAvatar id={employee.id} name={employee.employee_name} size={38} viewable /><div className="min-w-0"><p className="truncate font-semibold text-task-text">{employee.employee_name}</p><p className="truncate text-xs text-task-text-muted">{employee.employee_code} · <span className="normal-case">{employee.email}</span></p></div></div></td>
            {showFranchise ? <td className="border-b border-task-border px-3 py-2 text-task-text">{empty(franchiseLabel(employee))}</td> : null}
            <td className="border-b border-task-border px-3 py-2 text-task-text">{empty(branchNames.get(employee.branch_id))}</td>
            <td className="border-b border-task-border px-3 py-2 text-task-text">{empty(departmentNames.get(employee.department_id))}</td>
            <td className="border-b border-task-border px-3 py-2 text-task-text">{empty(designationNames.get(employee.designation_id ?? ""))}</td>
            <td className="border-b border-task-border px-3 py-2 text-xs font-semibold text-gold-secondary">{roleLabel(employee)}</td>
            <td className="whitespace-nowrap border-b border-task-border px-3 py-2 text-task-text tabular-nums">{empty(phoneOf(employee))}</td>
            <td className="border-b border-task-border px-3 py-2"><AccountStatus busy={statusBusy === employee.id} name={employee.employee_name} onToggle={statusToggle(employee)} value={employee.account_status} /></td>
            {hasAction ? <td className="sticky right-0 border-b border-task-border bg-task-bg px-3 py-2 text-right group-hover:bg-task-muted"><Button aria-label={actionLabel(employee)} className="min-h-9 px-3" onClick={() => openEmployee(employee)} type="button" variant="secondary">{canEditEmployee ? <><Pencil className="size-4" />Edit</> : <><KeyRound className="size-4" />Section access</>}</Button></td> : null}
          </tr>)}</tbody>
        </table>
      </div> : null}
      {/* Phones and tablets: one compact row per person; tap to open what the account may edit. */}
      {desktop ? null : <ul className="ds-card divide-y divide-task-border/70 overflow-hidden">{employees.map((employee) => {
        const toggle = statusToggle(employee);
        const body = <><span className="min-w-0 flex-1"><span className="flex min-w-0 items-center gap-2"><span className="truncate text-sm font-semibold text-task-text">{employee.employee_name}</span>{toggle ? null : <AccountStatus name={employee.employee_name} value={employee.account_status} />}</span><span className="block truncate text-xs text-task-text-muted">{designationNames.get(employee.designation_id ?? "") ?? "No designation"} · {roleLabel(employee)}</span><span className="block truncate text-xs text-task-text-muted">{showFranchise && franchiseLabel(employee) ? `${franchiseLabel(employee)} · ` : ""}{branchNames.get(employee.branch_id) ?? "Unassigned branch"} · {departmentNames.get(employee.department_id) ?? "Unassigned department"}</span></span></>;
        const row = hasAction ? <button aria-label={actionLabel(employee)} className="flex min-h-16 w-full min-w-0 flex-1 items-center gap-3 py-2.5 pr-3 text-left transition hover:bg-task-muted" onClick={() => openEmployee(employee)} type="button">{body}<Pencil aria-hidden className="size-4 shrink-0 text-gold-secondary" /></button> : <div className="flex min-h-16 min-w-0 flex-1 items-center gap-3 py-2.5 pr-3">{body}</div>;
        return <li className="flex items-center gap-3 pl-3" key={employee.id}><PersonAvatar id={employee.id} name={employee.employee_name} size={44} viewable />{row}{toggle ? <span className="shrink-0 pr-3"><AccountStatus busy={statusBusy === employee.id} name={employee.employee_name} onToggle={toggle} value={employee.account_status} /></span> : null}</li>;
      })}</ul>}
    </>}
    </>}
    {inviting && profile ? <AddUserForm data={userManagementData} role={profile.user_role} onClose={() => setInviting(false)} onDone={load} /> : null}</section>;
}
