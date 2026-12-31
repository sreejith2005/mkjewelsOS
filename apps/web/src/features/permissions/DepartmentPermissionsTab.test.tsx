// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ save: vi.fn() }));
vi.mock("./api", () => ({ saveDepartmentPermissions: mocks.save }));
vi.mock("@jewelos/data/attendance/salary", () => ({ loadSalaryAccess: vi.fn(async () => { throw new Error("no"); }), removeSalaryAccess: vi.fn(), saveSalaryAccess: vi.fn() }));
import { DepartmentPermissionsTab } from "./DepartmentPermissionsTab";
import type { PermissionAdminContext } from "./api";
afterEach(() => { cleanup(); vi.resetAllMocks(); });
const context: PermissionAdminContext = { crmByDepartment: true, roles: [], rolePermissions: {}, designations: [], designationOverrides: {}, users: [], departments: [{ id: "a", name: "Sales", branchName: "Branch A", isCrm: false }, { id: "b", name: "Sales", branchName: "Branch B", isCrm: false }], departmentOverrides: { a: { "crm.view": "grant" } } };
const open = (name: RegExp, section: string) => { fireEvent.click(screen.getByRole("button", { name })); fireEvent.click(screen.getByRole("button", { name: `Rights in ${section}` })); };
const CRM = "CRM section (clients and walk-ins)";
const pick = (right: string, answer: string) => within(screen.getByRole("group", { name: right })).getByRole("button", { name: answer });
const pressed = (right: string) => within(screen.getByRole("group", { name: right })).getAllByRole("button").find((item) => item.getAttribute("aria-pressed") === "true")?.textContent;
const save = async () => { fireEvent.click(screen.getByRole("button", { name: "Save 1 change" })); await act(async () => {}); };
it("disambiguates departments and saves a department denial", async () => {
  render(<DepartmentPermissionsTab context={context} onSaved={vi.fn()} />);
  expect(screen.getByRole("button", { name: /^Sales · Branch B/ })).toBeTruthy();
  open(/^Sales · Branch A/, CRM); fireEvent.click(pick("Use CRM for Sales · Branch A", "Off")); await save();
  expect(mocks.save).toHaveBeenCalledWith("a", { "crm.view": "deny" });
});
it("letting the role decide removes a saved grant", async () => {
  render(<DepartmentPermissionsTab context={context} onSaved={vi.fn()} />);
  open(/^Sales · Branch A/, CRM); expect(pressed("Use CRM for Sales · Branch A")).toBe("On");
  fireEvent.click(pick("Use CRM for Sales · Branch A", "Role decides")); await save();
  expect(mocks.save).toHaveBeenCalledWith("a", { "crm.view": null });
});
it("keeps a change through a refresh and asks before another department is opened", () => {
  const ask = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValue(true);
  const view = render(<DepartmentPermissionsTab context={context} onSaved={vi.fn()} />);
  open(/^Sales · Branch A/, CRM); fireEvent.click(pick("Use CRM for Sales · Branch A", "Off"));
  view.rerender(<DepartmentPermissionsTab context={{ ...context }} onSaved={vi.fn()} />);
  expect(pressed("Use CRM for Sales · Branch A")).toBe("Off");
  fireEvent.click(screen.getByRole("button", { name: "Departments" })); expect(pressed("Use CRM for Sales · Branch A")).toBe("Off");
  fireEvent.click(screen.getByRole("button", { name: "Departments" })); expect(ask).toHaveBeenCalledTimes(2);
  open(/^Sales · Branch B/, CRM); expect(pressed("Use CRM for Sales · Branch B")).toBe("Role decides");
});

const person = (id: string, over: Partial<PermissionAdminContext["users"][number]>): PermissionAdminContext["users"][number] =>
  ({ id, employeeName: `Person ${id}`, employeeCode: id, role: "crm", designationId: null, departmentId: "c1", accountStatus: "active", dashboardAuthority: null, overrideCount: 0, ...over });
const crm: PermissionAdminContext = { ...context,
  departments: [...context.departments, { id: "c1", name: "CRM", branchName: "Branch A", isCrm: true }, { id: "c2", name: "CRM", branchName: "Branch B", isCrm: true }],
  users: [person("1", {}), person("2", { departmentId: "a" }), person("3", { departmentId: "a", accountStatus: "inactive" }), person("4", { departmentId: "a", role: "staff" })] };
it("shows every store's CRM department as one, first, with what CRM has by default, and sets any action (0572)", async () => {
  render(<DepartmentPermissionsTab context={crm} onSaved={vi.fn()} />);
  expect(within(screen.getByRole("navigation", { name: "Departments" })).getAllByRole("button").map((item) => item.querySelector("span span")?.textContent)).toEqual(["CRM · all stores (2 departments)", "Sales · Branch A", "Sales · Branch B"]);
  open(/^CRM · all stores/, CRM);
  const name = "CRM · all stores (2 departments)";
  expect(screen.getByRole("group", { name: `Register walk-ins and fill walk-in forms for ${name}` }).closest("li")!.textContent).toContain("Default: on");
  expect(screen.getByRole("group", { name: `Export customers for ${name}` }).closest("li")!.textContent).toContain("Default: off");
  fireEvent.click(pick(`Export customers for ${name}`, "On")); await save();
  expect(mocks.save).toHaveBeenCalledWith("c1", { "customers.export": "grant" });
  // Quick delegation is given person by person only.
  fireEvent.click(screen.getByRole("button", { name: "Rights in Tasks" })); expect(screen.queryByRole("group", { name: /^Quick delegation/ })).toBeNull();
});
it("names who still has CRM access outside the CRM department", () => {
  render(<DepartmentPermissionsTab context={crm} onSaved={vi.fn()} />);
  fireEvent.click(screen.getByRole("button", { name: /^CRM · all stores/ }));
  expect(screen.getByText(/1 person has CRM access outside the CRM department: Person 2\./)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Departments" })); fireEvent.click(screen.getByRole("button", { name: /^Sales · Branch A/ }));
  expect(screen.queryByText(/outside the CRM department/)).toBeNull();
});
it("offers only sections and assigning before migration 0572", () => {
  render(<DepartmentPermissionsTab context={{ ...context, crmByDepartment: false }} onSaved={vi.fn()} />);
  open(/^Sales · Branch A/, "Tasks"); fireEvent.click(screen.getByRole("button", { name: `Rights in ${CRM}` }));
  expect(screen.getByRole("group", { name: "Assign tasks to other users for Sales · Branch A" })).toBeTruthy();
  expect(screen.queryByRole("group", { name: /^Export customers/ })).toBeNull();
});
