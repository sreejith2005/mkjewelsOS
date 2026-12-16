// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ save: vi.fn() }));
vi.mock("./api", () => ({ saveDepartmentPermissions: mocks.save }));
import { DepartmentPermissionsTab } from "./DepartmentPermissionsTab";
import type { PermissionAdminContext } from "./api";
afterEach(() => { cleanup(); vi.resetAllMocks(); });
const context: PermissionAdminContext = { crmByDepartment: true, roles: [], rolePermissions: {}, designations: [], designationOverrides: {}, users: [], departments: [{ id: "a", name: "Sales", branchName: "Branch A", isCrm: false }, { id: "b", name: "Sales", branchName: "Branch B", isCrm: false }], departmentOverrides: { a: { "crm.view": "grant" } } };
it("disambiguates departments and saves a department denial", async () => {
  render(<DepartmentPermissionsTab context={context} onSaved={vi.fn()} />);
  expect(screen.getByRole("option", { name: "Sales · Branch B" })).toBeTruthy();
  fireEvent.change(screen.getByLabelText("Use CRM department access"), { target: { value: "deny" } });
  fireEvent.click(screen.getByRole("button", { name: "Save department access" })); await act(async () => {});
  expect(mocks.save).toHaveBeenCalledWith("a", { "crm.view": "deny" });
});
it("reset to Inherit removes a persisted grant", async () => {
  render(<DepartmentPermissionsTab context={context} onSaved={vi.fn()} />);
  fireEvent.change(screen.getByLabelText("Use CRM department access"), { target: { value: "inherit" } });
  fireEvent.click(screen.getByRole("button", { name: "Save department access" })); await act(async () => {});
  expect(mocks.save).toHaveBeenCalledWith("a", { "crm.view": null });
});
it("retains draft through context refresh and clears on department switch", () => {
  const view = render(<DepartmentPermissionsTab context={context} onSaved={vi.fn()} />);
  fireEvent.change(screen.getByLabelText("Use CRM department access"), { target: { value: "deny" } });
  view.rerender(<DepartmentPermissionsTab context={{ ...context }} onSaved={vi.fn()} />);
  expect((screen.getByLabelText("Use CRM department access") as HTMLSelectElement).value).toBe("deny");
  fireEvent.change(screen.getByLabelText("Department"), { target: { value: "b" } });
  expect((screen.getByLabelText("Use CRM department access") as HTMLSelectElement).value).toBe("inherit");
});

const person = (id: string, over: Partial<PermissionAdminContext["users"][number]>): PermissionAdminContext["users"][number] =>
  ({ id, employeeName: `Person ${id}`, employeeCode: id, role: "crm", designationId: null, departmentId: "c1", accountStatus: "active", dashboardAuthority: null, overrideCount: 0, ...over });
const crm: PermissionAdminContext = { ...context,
  departments: [...context.departments, { id: "c1", name: "CRM", branchName: "Branch A", isCrm: true }, { id: "c2", name: "CRM", branchName: "Branch B", isCrm: true }],
  users: [person("1", {}), person("2", { departmentId: "a" }), person("3", { departmentId: "a", accountStatus: "inactive" }), person("4", { departmentId: "a", role: "staff" })] };
it("shows every store's CRM department as one, first, with what CRM has by default, and sets any action (0572)", async () => {
  render(<DepartmentPermissionsTab context={crm} onSaved={vi.fn()} />);
  expect(screen.getAllByRole("option", { name: /·/ }).map((item) => item.textContent)).toEqual(["CRM · all stores (2 departments)", "Sales · Branch A", "Sales · Branch B"]);
  const walkin = screen.getByLabelText("Register walk-ins and fill walk-in forms department access") as HTMLSelectElement;
  expect(walkin.options[0]!.textContent).toBe("Default (Allowed)");
  expect((screen.getByLabelText("Export customers department access") as HTMLSelectElement).options[0]!.textContent).toBe("Default (Denied)");
  fireEvent.change(screen.getByLabelText("Export customers department access"), { target: { value: "grant" } });
  fireEvent.click(screen.getByRole("button", { name: "Save department access" })); await act(async () => {});
  expect(mocks.save).toHaveBeenCalledWith("c1", { "customers.export": "grant" });
  // Quick delegation is given person by person only.
  expect(screen.queryByLabelText(/^Quick delegation/)).toBeNull();
});
it("names who still has CRM access outside the CRM department", () => {
  render(<DepartmentPermissionsTab context={crm} onSaved={vi.fn()} />);
  expect(screen.getByText(/1 person has CRM access outside the CRM department: Person 2\./)).toBeTruthy();
  fireEvent.change(screen.getByLabelText("Department"), { target: { value: "a" } });
  expect(screen.queryByText(/outside the CRM department/)).toBeNull();
});
it("offers only sections and assigning before migration 0572", () => {
  render(<DepartmentPermissionsTab context={{ ...context, crmByDepartment: false }} onSaved={vi.fn()} />);
  expect(screen.getByLabelText("Assign tasks to other users department access")).toBeTruthy();
  expect(screen.queryByLabelText("Export customers department access")).toBeNull();
});
