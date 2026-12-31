// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { MyOrgScope } from "@jewelos/core";
import type { Branch, Department, DropdownMaster, UserProfile } from "@/types";

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), rpc: vi.fn(), saveDirector: vi.fn(), endDirector: vi.fn(), may: true }));
vi.mock("@/auth/AuthContext", () => ({ useAuth: () => ({ access: { permissions: { "users.manage": true, "users.franchise_access": mocks.may } } }) }));
vi.mock("@jewelos/api-client", () => ({ supabase: { functions: { invoke: mocks.invoke }, rpc: mocks.rpc } }));
vi.mock("@/lib/edgeSession", () => ({ refreshSessionForSensitiveAction: vi.fn(async () => undefined) }));
vi.mock("@jewelos/data/users/franchise", () => ({ saveDirector: mocks.saveDirector, endDirector: mocks.endDirector }));
import { AddUserForm, EditUser } from "./UserManagementPage";

const branches = [
  { id: "bandra", name: "Bandra", is_active: true, franchise_group_id: "mum" },
  { id: "andheri", name: "Andheri", is_active: true, franchise_group_id: "mum" },
  { id: "ahd1", name: "Ahmedabad CG Road", is_active: true, franchise_group_id: "ahd" },
  { id: "ahd2", name: "Ahmedabad SG Highway", is_active: true, franchise_group_id: "ahd" },
] as Branch[];
const franchises = [{ id: "mum", name: "Mumbai", is_active: true }, { id: "ahd", name: "Ahmedabad", is_active: true }];
const departments = [{ id: "sales", name: "Sales", branch_id: null, is_active: true }, { id: "leadership", name: "Leadership", branch_id: null, is_active: true }] as Department[];
const scope = (companyScope: boolean): MyOrgScope => ({ enforcementEnabled: true, companyScope, branchId: "bandra", franchiseGroupId: "mum", authorities: [], readableBranchIds: [], manageableBranchIds: ["bandra", "andheri"] });
const dropdowns = [{ id: "dir", master_type: "designation", label: "DIRECTOR", value: "director", is_active: true }, { id: "sm", master_type: "designation", label: "Store Manager", value: "sm", is_active: true }] as DropdownMaster[];
const data = (companyScope: boolean) => ({ profiles: [], branches, departments, dropdowns, franchises, scope: scope(companyScope) });
const director: UserProfile = {
  id: "yash", auth_user_id: "auth", tenant_id: "tenant", branch_id: "ahd1", department_id: "leadership", employee_name: "Yash Test", employee_code: "MK-9", email: "yash@example.in",
  user_role: "admin", account_status: "active", working_status: "active", is_login_enabled: true, week_off: [], buddy_id: null, secondary_buddy_id: null, reports_to_user_id: null, more_manager_ids: [],
  designation_id: null, first_name: null, last_name: null, username: null, personal_email: null, official_email: null, personal_mobile: null, removed_at: null, removed_by: null,
  official_mobile: null, created_at: null, updated_at: null, created_by: null, updated_by: null,
};
afterEach(() => { cleanup(); vi.clearAllMocks(); mocks.may = true; });
const access = () => screen.getByRole("switch", { name: "Give franchise access" });

it("adds a Director with the same fields as anyone else, and the chosen franchises", async () => {
  mocks.invoke.mockResolvedValue({ data: { success: true, user_profile_id: "new" }, error: null }); mocks.rpc.mockResolvedValue({ error: null });
  render(<AddUserForm data={data(true)} role="admin" onClose={() => {}} onDone={async () => {}} />);
  expect(screen.queryByRole("region", { name: "Franchise access" })).toBeNull();
  fireEvent.change(screen.getByLabelText("System role"), { target: { value: "director" } });
  fireEvent.change(screen.getByLabelText("Franchise / location"), { target: { value: "mum" } });
  fireEvent.change(screen.getByLabelText("Store / branch"), { target: { value: "bandra" } });
  fireEvent.change(screen.getByLabelText("Department"), { target: { value: "leadership" } });
  fireEvent.change(screen.getByLabelText("Designation"), { target: { value: "dir" } });
  fireEvent.click(screen.getByLabelText("Whole Ahmedabad franchise"));
  expect(screen.getByRole("status").textContent).toContain("Sees 2 stores: Ahmedabad CG Road, Ahmedabad SG Highway");
  fireEvent.change(screen.getByLabelText("First name"), { target: { value: "Yash" } });
  fireEvent.change(screen.getByLabelText("Personal email"), { target: { value: "yash@example.in" } });
  fireEvent.change(screen.getByLabelText("Set login password"), { target: { value: "abc123" } });
  fireEvent.change(screen.getByLabelText("Confirm login password"), { target: { value: "abc123" } });
  fireEvent.submit(screen.getByLabelText("First name").closest("form")!);
  await waitFor(() => expect(mocks.rpc).toHaveBeenCalledOnce());
  const [, options] = mocks.invoke.mock.calls[0] as [string, { body: Record<string, unknown> }];
  expect(options.body).toMatchObject({ user_role: "director", branch_id: "bandra", director_franchise_ids: ["ahd"], director_branch_ids: [] });
  expect(mocks.rpc).toHaveBeenCalledWith("update_user_profile_with_audit", { p_profile_id: "new", p_changes: expect.objectContaining({ branch_id: "bandra", department_id: "leadership", designation_id: "dir" }) });
});

it("combines single stores and refuses a Director with nothing chosen", async () => {
  render(<AddUserForm data={data(true)} role="admin" onClose={() => {}} onDone={async () => {}} />);
  fireEvent.change(screen.getByLabelText("System role"), { target: { value: "director" } });
  fireEvent.change(screen.getByLabelText("First name"), { target: { value: "Yash" } });
  fireEvent.change(screen.getByLabelText("Personal email"), { target: { value: "yash@example.in" } });
  fireEvent.submit(screen.getByLabelText("First name").closest("form")!);
  expect(await screen.findByText("Tick at least one franchise or store, or switch Franchise access off.")).toBeTruthy();
  expect(mocks.invoke).not.toHaveBeenCalled();
  fireEvent.click(screen.getByLabelText("Bandra"));
  fireEvent.click(screen.getByLabelText("Ahmedabad SG Highway"));
  expect(screen.getByRole("status").textContent).toContain("Sees 2 stores");
  // Ticking the whole franchise covers its stores (the single-store tick is folded in).
  fireEvent.click(screen.getByLabelText("Whole Ahmedabad franchise"));
  expect((screen.getByLabelText("Ahmedabad SG Highway") as HTMLInputElement).disabled).toBe(true);
  expect(screen.getByRole("status").textContent).toContain("Sees 3 stores");
});

it("does not offer Admin or Director to a Director creating users", () => {
  render(<AddUserForm data={data(false)} role="admin" onClose={() => {}} onDone={async () => {}} />);
  const options = within(screen.getByLabelText("System role")).getAllByRole("option").map((option) => option.textContent);
  expect(options).not.toContain("Director");
  expect(options).not.toContain("Admin");
  expect(screen.getByLabelText("Department")).toBeTruthy();
});

it("never offers CRM as a role: Staff of the CRM department are CRM by themselves (0572)", async () => {
  const roles = () => within(screen.getByLabelText("System role")).getAllByRole("option").map((option) => [(option as HTMLOptionElement).value, option.textContent]);
  render(<AddUserForm data={data(true)} role="super_admin" onClose={() => {}} onDone={async () => {}} />);
  expect(roles().map(([value]) => value)).not.toContain("crm");
  cleanup();
  const crmDepartments = [...departments, { id: "crm", name: "Client care", branch_id: null, is_active: true, is_crm: true }] as Department[];
  const asha: UserProfile = { ...director, id: "asha", user_role: "crm", department_id: "crm", employee_name: "Asha Test" };
  const edit = (user: UserProfile) => render(<EditUser data={{ ...data(true), departments: crmDepartments }} onClose={() => {}} onSaved={async () => {}} superAdmin user={user} />);
  edit(asha);
  // One Staff choice, which keeps the stored role on a save.
  expect(roles().filter(([, label]) => label === "Staff")).toEqual([["crm", "Staff"]]);
  cleanup();
  edit({ ...asha, department_id: "sales" });
  expect(roles()).toContainEqual(["crm", "CRM (old role)"]);
  expect(roles()).toContainEqual(["staff", "Staff"]);
});

it("edits a Director like anyone else, with their franchises through the Director contract", async () => {
  mocks.rpc.mockResolvedValue({ error: null });
  mocks.saveDirector.mockResolvedValue(undefined);
  const saved = vi.fn(async () => undefined);
  render(<EditUser data={data(true)} directorScope={{ franchiseGroupIds: ["ahd"], branchIds: [] }} onClose={() => {}} onSaved={saved} superAdmin={false} user={director} />);
  expect((screen.getByLabelText("System role") as HTMLSelectElement).value).toBe("director");
  expect((screen.getByLabelText("Department") as HTMLSelectElement).value).toBe("leadership");
  fireEvent.change(screen.getByLabelText("Designation"), { target: { value: "dir" } });
  expect(access().getAttribute("aria-checked")).toBe("true");
  expect((screen.getByLabelText("Whole Ahmedabad franchise") as HTMLInputElement).checked).toBe(true);
  fireEvent.click(screen.getByLabelText("Bandra"));
  fireEvent.click(screen.getByRole("button", { name: "Save user" }));
  await waitFor(() => expect(saved).toHaveBeenCalled());
  expect(mocks.saveDirector).toHaveBeenCalledWith("yash", { franchiseGroupIds: ["ahd"], branchIds: ["bandra"] }, null, "Changed in Users");
  const [name, args] = mocks.rpc.mock.calls[0] as [string, { p_changes: Record<string, unknown> }];
  expect(name).toBe("update_user_profile_with_audit"); expect(args.p_changes).toMatchObject({ department_id: "leadership", designation_id: "dir", branch_id: "ahd1" }); expect(args.p_changes).not.toHaveProperty("user_role");
});

it("switched off, a Director sees their own store only", async () => {
  mocks.rpc.mockResolvedValue({ error: null }); mocks.saveDirector.mockResolvedValue(undefined);
  const saved = vi.fn(async () => undefined);
  render(<EditUser data={data(true)} directorScope={{ franchiseGroupIds: ["ahd"], branchIds: [] }} onClose={() => {}} onSaved={saved} superAdmin user={director} />);
  fireEvent.click(access());
  expect(screen.getByText("Sees only their own store: Ahmedabad CG Road.")).toBeTruthy(); expect(screen.queryByLabelText("Whole Ahmedabad franchise")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Save user" }));
  await waitFor(() => expect(saved).toHaveBeenCalled());
  expect(mocks.saveDirector).toHaveBeenCalledWith("yash", { franchiseGroupIds: [], branchIds: ["ahd1"] }, null, "Changed in Users");
  cleanup(); mocks.saveDirector.mockClear(); saved.mockClear();
  // Read back, it is off, and a save that changes nothing about it leaves it alone.
  render(<EditUser data={data(true)} directorScope={{ franchiseGroupIds: [], branchIds: ["ahd1"] }} onClose={() => {}} onSaved={saved} superAdmin user={director} />);
  expect(access().getAttribute("aria-checked")).toBe("false");
  fireEvent.click(screen.getByRole("button", { name: "Save user" })); await waitFor(() => expect(saved).toHaveBeenCalled());
  expect(mocks.saveDirector).not.toHaveBeenCalled();
});

it("shows franchise access only to people with that right, and offers it for a Director by designation", () => {
  const manager: UserProfile = { ...director, id: "mina", user_role: "manager", department_id: "sales", designation_id: "sm" };
  const edit = (user: UserProfile, superAdmin: boolean, scopeOf: { franchiseGroupIds: string[]; branchIds: string[] } | null = null) => render(<EditUser data={data(true)} directorScope={scopeOf} onClose={() => {}} onSaved={async () => {}} superAdmin={superAdmin} user={user} />);
  mocks.may = false;
  edit(director, false, { franchiseGroupIds: ["ahd"], branchIds: [] });
  expect(screen.queryByRole("region", { name: "Franchise access" })).toBeNull(); expect(screen.getByLabelText("Department")).toBeTruthy();
  cleanup(); edit(manager, true); expect(screen.queryByRole("region", { name: "Franchise access" })).toBeNull();
  fireEvent.change(screen.getByLabelText("Designation"), { target: { value: "dir" } });
  expect(access().getAttribute("aria-checked")).toBe("false"); expect(screen.getByText("Off. Their System role decides what they see.")).toBeTruthy();
  fireEvent.click(access());
  expect((screen.getByLabelText("System role") as HTMLSelectElement).value).toBe("director"); expect(screen.getByLabelText("Whole Mumbai franchise")).toBeTruthy();
});

it("lets an Admin turn a Director into a company-wide Admin", async () => {
  mocks.rpc.mockResolvedValue({ error: null });
  mocks.endDirector.mockResolvedValue(undefined);
  const saved = vi.fn(async () => undefined);
  render(<EditUser data={data(true)} directorScope={{ franchiseGroupIds: ["ahd"], branchIds: [] }} onClose={() => {}} onSaved={saved} superAdmin={false} user={director} />);
  fireEvent.change(screen.getByLabelText("System role"), { target: { value: "admin" } });
  expect(screen.getByLabelText("Department")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Save user" }));
  await waitFor(() => expect(saved).toHaveBeenCalled());
  expect(mocks.endDirector).toHaveBeenCalledWith("yash", "Changed to Admin in Users");
  expect(mocks.saveDirector).not.toHaveBeenCalled();
});
