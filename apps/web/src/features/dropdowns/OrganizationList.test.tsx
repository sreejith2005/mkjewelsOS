// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { OrganizationData } from "@jewelos/data/users/organization";
const api = vi.hoisted(() => ({ deleteOrganizationUnit: vi.fn(), restoreOrganizationUnit: vi.fn(), saveBranch: vi.fn(), saveDepartment: vi.fn(), syncBranchLists: vi.fn() }));
vi.mock("@jewelos/data/users/organization", () => api);
vi.mock("@jewelos/data/dropdowns/api", () => ({ syncBranchLists: api.syncBranchLists }));
import { OrganizationList } from "./OrganizationList";

const unit = (id: string, name: string, more = {}) => ({ id, name, code: name.toUpperCase(), is_active: true, branch_id: null, head_id: null, ...more });
const person = (id: string, name: string, branch: string, department: string) => ({ id, employee_name: name, branch_id: branch, department_id: department, account_status: "active" as const });
const data = {
  branches: [unit("b1", "Bandra"), unit("b2", "Expo")], departments: [unit("d1", "Sales"), unit("d2", "Office"), unit("d3", "Expo only", { branch_id: "b2" }), unit("d4", "Empty")],
  people: [person("p1", "Asha Demo", "b1", "d1"), person("p2", "Bina Demo", "b1", "d1")], deleted: [{ kind: "department", id: "d9", name: "Old team" }, { kind: "branch", id: "b9", name: "Old shop" }],
} as unknown as OrganizationData;
const changed = vi.fn(async () => undefined);
afterEach(() => { cleanup(); vi.clearAllMocks(); });

it("deletes an empty department from the list and from its form", async () => {
  api.deleteOrganizationUnit.mockResolvedValue(0);
  render(<OrganizationList data={data} kind="department" onChanged={changed} />);
  fireEvent.click(screen.getByRole("button", { name: "Edit Empty" })); fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Delete department" }));
  fireEvent.click(within(screen.getByRole("dialog", { name: "Delete Empty?" })).getByRole("button", { name: "Delete" }));
  await waitFor(() => expect(api.deleteOrganizationUnit).toHaveBeenCalledWith("department", "d4", null)); await waitFor(() => expect(changed).toHaveBeenCalled());
  expect(api.syncBranchLists).not.toHaveBeenCalled();
});

it("asks for the new department of its people, never one of another store", async () => {
  api.deleteOrganizationUnit.mockResolvedValue(2);
  render(<OrganizationList data={data} kind="department" onChanged={changed} />);
  fireEvent.click(screen.getByRole("button", { name: "Delete Sales" }));
  const dialog = within(screen.getByRole("dialog")); const go = dialog.getByRole<HTMLButtonElement>("button", { name: "Delete" });
  expect(go.disabled).toBe(true);
  const choice = dialog.getByLabelText("New department for its 2 users");
  expect(within(choice).getAllByRole("option").map((option) => option.textContent)).toEqual(["Choose one", "Office", "Empty"]);
  fireEvent.change(choice, { target: { value: "d2" } }); fireEvent.click(go);
  await waitFor(() => expect(api.deleteOrganizationUnit).toHaveBeenCalledWith("department", "d1", "d2"));
});

it("does not delete a branch where people work; an empty one also leaves the CRM and form lists", async () => {
  api.deleteOrganizationUnit.mockResolvedValue(0); api.syncBranchLists.mockResolvedValue(["crm_branch"]);
  render(<OrganizationList data={data} kind="branch" onChanged={changed} />);
  fireEvent.click(screen.getByRole("button", { name: "Delete Bandra" }));
  expect(screen.getByText(/2 users work here: Asha Demo, Bina Demo\./)).toBeTruthy(); expect(within(screen.getByRole("dialog")).getByRole<HTMLButtonElement>("button", { name: "Delete" }).disabled).toBe(true);
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancel" }));
  fireEvent.click(screen.getByRole("button", { name: "Delete Expo" })); fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Delete" }));
  await waitFor(() => expect(api.syncBranchLists).toHaveBeenCalledWith(expect.objectContaining({ id: "b2" }), { name: "Expo", code: "EXPO", is_active: false }));
});

it("puts a deleted one back, listing only its own kind", async () => {
  api.restoreOrganizationUnit.mockResolvedValue(undefined);
  render(<OrganizationList data={data} kind="department" onChanged={changed} />);
  expect(screen.getByText("Deleted (1)")).toBeTruthy(); expect(screen.queryByText("Old shop")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Put back Old team", hidden: true }));
  await waitFor(() => expect(api.restoreOrganizationUnit).toHaveBeenCalledWith("department", "d9")); await waitFor(() => expect(changed).toHaveBeenCalled());
});
