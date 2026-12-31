// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { PermissionAdminContext } from "./api";
const api = vi.hoisted(() => ({ saveCustomRole: vi.fn(), removeCustomRole: vi.fn(), setUserCustomRole: vi.fn(), setUserSystemRole: vi.fn(), saveRolePermissions: vi.fn() }));
vi.mock("@jewelos/data/users/customRoles", () => api);
vi.mock("./api", () => ({ fetchPermissionAdminContext: vi.fn(), saveRolePermissions: api.saveRolePermissions }));
vi.mock("@/lib/useMediaQuery", () => ({ useMediaQuery: () => true }));
import { RolesPanel } from "./RolesPanel";

const user = (id: string, employeeName: string, over = {}) => ({ id, employeeName, employeeCode: id, role: "staff" as const, designationId: null, departmentId: null, accountStatus: "active", dashboardAuthority: null, overrideCount: 0, customRoleId: null, ...over });
const context: PermissionAdminContext = {
  crmByDepartment: true, departments: [{ id: "sales", name: "Sales", branchName: null, isCrm: false }], departmentOverrides: { sales: { "crm.upload_calls": "deny" } }, roles: ["super_admin", "staff"], rolePermissions: {}, designations: [], designationOverrides: {},
  users: [user("a", "Asha", { customRoleId: "mis", departmentId: "sales" }), user("b", "Bina")],
  customRoles: [{ id: "mis", name: "MIS", description: "", baseRole: "staff", version: 3, salary: "none", permissions: { "calls.view": true, "crm.upload_calls": true } }],
};
const rights = (section: string) => fireEvent.click(screen.getByRole("button", { name: `Rights in ${section}` }));
const level = (section: string, name: string) => within(screen.getByRole("group", { name: `${section} for MIS` })).getByRole("button", { name });
const on = (name: string) => screen.getByRole("switch", { name }).getAttribute("aria-checked") === "true";
const saved = vi.fn(async () => undefined);
beforeEach(() => { vi.spyOn(window, "confirm").mockReturnValue(true); api.saveCustomRole.mockResolvedValue("new"); api.setUserCustomRole.mockResolvedValue(undefined); });
afterEach(() => { cleanup(); vi.clearAllMocks(); });

it("adds a role that starts with everything the role it works like has, and then keeps its own answers", async () => {
  render(<RolesPanel context={context} onSaved={saved} />);
  fireEvent.click(screen.getByRole("button", { name: "Add role" }));
  fireEvent.change(screen.getByLabelText("Role name"), { target: { value: " HR Executive " } });
  fireEvent.change(screen.getByLabelText(/^Works like/), { target: { value: "hr" } });
  rights("People"); fireEvent.click(screen.getByRole("switch", { name: "Create and edit users for HR Executive" }));
  fireEvent.click(within(screen.getByRole("group", { name: "Reports for HR Executive" })).getByRole("button", { name: "No access" }));
  fireEvent.click(within(screen.getByRole("group", { name: "Salary of every store" })).getByRole("button", { name: "Change" }));
  fireEvent.click(screen.getAllByRole("button", { name: "Add role" }).at(-1)!);
  await waitFor(() => expect(api.saveCustomRole).toHaveBeenCalled());
  const [id, input, version] = api.saveCustomRole.mock.calls[0]!;
  expect([id, version]).toEqual([null, null]); expect(input).toMatchObject({ name: "HR Executive", base_role: "hr", salary: "change" });
  expect(input.permissions).toMatchObject({ "users.manage": true, "reports.view": false, "attendance.review": true, "crm.upload_calls": false });
  expect(input.permissions).not.toHaveProperty(["permissions.manage"]); expect(input.permissions).not.toHaveProperty(["tasks.view_all"]); expect(input.permissions).not.toHaveProperty(["tasks.quick_delegation"]);
});

it("view only opens a section and changes nothing in it", async () => {
  render(<RolesPanel context={context} onSaved={saved} />);
  fireEvent.click(level("Calls", "View only")); rights("Calls");
  expect(on("Open Calls for MIS")).toBe(true); expect(on("Upload calling lists for MIS")).toBe(false);
  expect(level("Calls", "View only").getAttribute("aria-pressed")).toBe("true");
  fireEvent.click(screen.getByRole("button", { name: /^Save \d+ changes?$/ }));
  await waitFor(() => expect(api.saveCustomRole).toHaveBeenCalledWith("mis", expect.objectContaining({ permissions: expect.objectContaining({ "crm.upload_calls": false, "calls.view": true }) }), 3));
});

it("shows its people, says where another rule comes first, and gives it to one more", async () => {
  render(<RolesPanel context={context} onSaved={saved} />);
  expect(screen.getByText("Rights decided before this role")).toBeTruthy(); expect(screen.getByText("Asha: 1 by department Sales")).toBeTruthy();
  fireEvent.change(screen.getByLabelText("Give MIS to"), { target: { value: "b" } });
  await waitFor(() => expect(api.setUserCustomRole).toHaveBeenCalledWith("b", "mis"));
  fireEvent.click(screen.getByRole("button", { name: "Take MIS from Asha" }));
  await waitFor(() => expect(api.setUserCustomRole).toHaveBeenCalledWith("a", null));
});

it("changes a system role on the same page, but never Super Admin", async () => {
  api.saveRolePermissions.mockResolvedValue(undefined);
  render(<RolesPanel context={context} onSaved={saved} />);
  fireEvent.click(screen.getByRole("button", { name: /^Super Admin/ })); rights("Calls"); expect(screen.queryByRole("switch")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /^Staff/ }));
  rights("Calls"); fireEvent.click(screen.getByRole("switch", { name: "Upload calling lists for Staff" })); fireEvent.click(screen.getByRole("button", { name: "Save 1 change" }));
  await waitFor(() => expect(api.saveRolePermissions).toHaveBeenCalledWith("staff", { "crm.upload_calls": true }));
});

it("finds a right by words and has no Add role before the database update", () => {
  const { customRoles: _none, ...before } = context;
  render(<RolesPanel context={before} onSaved={saved} />);
  expect(screen.queryByRole("button", { name: "Add role" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /^Staff/ }));
  fireEvent.change(screen.getByLabelText("Find a right"), { target: { value: "upload calling" } });
  expect(screen.getAllByRole("switch")).toHaveLength(1);
});

it("shows who has a system role, adds a person to it and takes one out", async () => {
  api.setUserSystemRole.mockResolvedValue("manager");
  render(<RolesPanel context={{ ...context, roles: ["super_admin", "manager", "staff"], users: [...context.users, user("c", "Chitra", { role: "manager", departmentId: "sales" }), user("d", "Dev", { role: "crm" }), user("e", "Esha", { role: "manager", accountStatus: "inactive" })] }} onSaved={saved} />);
  fireEvent.click(screen.getByRole("button", { name: /^Manager/ }));
  expect(screen.getByRole("button", { name: /^Manager/ }).textContent).toContain("1 person");
  expect(screen.getByText("Chitra")).toBeTruthy(); expect(screen.queryByText("Esha")).toBeNull();
  fireEvent.change(screen.getByLabelText("Give Manager to"), { target: { value: "d" } });
  await waitFor(() => expect(api.setUserSystemRole).toHaveBeenCalledWith("d", "manager"));
  await waitFor(() => expect(screen.getByRole<HTMLButtonElement>("button", { name: "Take Manager from Chitra" }).disabled).toBe(false));
  api.setUserSystemRole.mockRejectedValueOnce(new Error("The last Super Admin must stay"));
  fireEvent.click(screen.getByRole("button", { name: "Take Manager from Chitra" }));
  await waitFor(() => expect(api.setUserSystemRole).toHaveBeenLastCalledWith("c", "staff"));
  expect(await screen.findByText("The last Super Admin must stay")).toBeTruthy();
  // Staff is where people go back to: nobody is taken out of it. CRM staff are Staff.
  fireEvent.click(screen.getByRole("button", { name: /^Staff/ }));
  expect(screen.getByText("Dev")).toBeTruthy(); expect(screen.queryByRole("button", { name: /^Take Staff/ })).toBeNull();
});
