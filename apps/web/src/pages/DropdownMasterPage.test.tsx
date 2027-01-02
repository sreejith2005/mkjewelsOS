// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DropdownMasterPage } from "./DropdownMasterPage";

const state = vi.hoisted(() => ({ rpc: vi.fn(), deleteOption: vi.fn(), deleteList: vi.fn(), saveBranch: vi.fn(), sync: vi.fn() }));
vi.mock("@jewelos/api-client", () => ({ supabase: { rpc: state.rpc } }));
vi.mock("@/auth/AuthContext", () => ({ useAuth: () => ({ access: { permissions: ["dropdowns.manage"] }, profile: { tenant_id: "t1" } }) }));
vi.mock("@/features/realtime/useTenantRealtimeRefresh", () => ({ useTenantRealtimeRefresh: () => undefined }));
vi.mock("@jewelos/core", async (importOriginal) => ({ ...await importOriginal<typeof import("@jewelos/core")>(), hasPermission: () => true }));

const row = (id: string, master_type: string, label: string, extra: Record<string, unknown> = {}) => ({
  id, tenant_id: "t1", master_type, label, value: label.toLowerCase().replace(/\W+/g, "_"), sort_order: 0, is_active: true,
  created_by: "u1", updated_by: "u1", created_at: "2026-10-20T10:00:00Z", updated_at: "2026-10-20T10:00:00Z", ...extra,
});
vi.mock("@jewelos/data/dropdowns/api", () => ({ syncBranchLists: state.sync }));
vi.mock("@jewelos/data/users/organization", () => ({ saveBranch: state.saveBranch, saveDepartment: vi.fn(), loadOrganization: async () => ({
  branches: [{ id: "b1", name: "Bandra", code: "BAN", address: null, city: "Mumbai", state: null, pincode: null, manager_id: null, is_active: true }],
  departments: [{ id: "p1", name: "Sales", code: "SAL", branch_id: null, head_id: null, is_active: true }],
  people: [{ id: "u1", employee_name: "Asha Demo", branch_id: "b1", department_id: "p1", account_status: "active" }] }) }));
vi.mock("@/features/dropdowns/api", () => ({
  deleteMasterOption: state.deleteOption, deleteMasterList: state.deleteList,
  loadFormOnlyLists: async () => [{ key: "f9:colour", question: "Favourite colour", form: "Visit form", familyId: "f9", options: ["Red", "Green"] }],
  loadDropdownUsage: async (list: string) => ({ fixed: list === "week_off", options: new Map([
    ["d1", { id: "d1", people: [{ id: "u1", name: "Asha Demo", place: "Sales · Bandra", active: true }], settings: ["Permission management"], uses: [], codeEditable: true }], ["d2", { id: "d2", people: [], settings: [], uses: [] }],
    ["l1", { id: "l1", people: null, settings: [], uses: [{ area: "Answers in Visit form", count: 12 }] }]]) }),
  invalidateMasterOptions: () => undefined,
  loadDropdownMasterRows: async () => [
    row("d1", "designation", "Sales Executive", { created_by: null }), row("d2", "designation", "Cashier", { created_by: null }), row("d3", "designation", "Old Title", { created_by: null, is_active: false, removed_at: "2026-12-01T00:00:00Z" }),
    row("l1", "lead_source", "Walk-in"), row("l2", "lead_source", "Instagram", { is_active: false }),
    row("o1", "occasion", "Wedding"), row("o2", "occasion", "Birthday"),
  ],
  loadDropdownListInsights: async () => ({
    madeInForms: new Map([["occasion", "2026-10-28T09:00:00Z"]]),
    builtIn: new Set(["designation"]),
    usedBy: new Map([["occasion", [{ formTemplateId: "f1", name: "Visit form", lifecycle: "published", questions: ["Occasion"] }]]]),
    complete: true,
  }),
}));

describe("Dropdown Master overview", () => {
  beforeEach(() => { window.history.replaceState({}, "", "/dropdown-master"); state.rpc.mockReset(); state.rpc.mockResolvedValue({ error: null }); });
  afterEach(() => cleanup());

  const openList = async (name: string) => userEvent.click(await screen.findByRole("button", { name: `Open ${name}` }));

  it("sorts every list into groups, with branches, departments and choices made inside a form", async () => {
    render(<DropdownMasterPage />);
    const company = await screen.findByRole("region", { name: "Company" });
    for (const name of ["Open Branches", "Open Departments", "Open Designations"]) expect(within(company).getByRole("button", { name })).toBeTruthy();
    expect(within(screen.getByRole("button", { name: "Open Occasion" })).getByText("2 active · in 1 form")).toBeTruthy();
    expect(within(screen.getByRole("button", { name: "Open Lead source" })).getByText("1 active · 1 off")).toBeTruthy();
    expect(within(await screen.findByRole("region", { name: "Inside one form" })).getByText("Favourite colour")).toBeTruthy();
    await userEvent.click(within(screen.getByRole("group", { name: "Groups of lists" })).getByRole("button", { name: "Customers" }));
    expect(screen.queryByRole("button", { name: "Open Designations" })).toBeNull();
    expect(screen.getByRole("button", { name: "Open Lead source" })).toBeTruthy();
  });

  it("finds a list by one of its options and opens it with its forms", async () => {
    const user = userEvent.setup();
    render(<DropdownMasterPage />);
    await screen.findByRole("button", { name: "Open Occasion" });
    await user.type(screen.getByLabelText("Search lists and options"), "birth");
    expect(screen.getByText("Matches: Birthday")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Open Occasion" }));
    expect(window.location.search).toBe("?category=occasion");
    expect(screen.getByText("Visit form: Occasion")).toBeTruthy();
    expect(screen.getByText("Wedding")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "All lists" }));
    expect(window.location.search).toBe("");
  });

  it("shows who has a designation and moves them before deleting it", async () => {
    state.deleteOption.mockResolvedValue(1);
    render(<DropdownMasterPage />);
    await openList("Designations");
    await userEvent.click(await screen.findByRole("button", { name: "1 user: Sales Executive" }));
    expect(screen.getByText("Asha Demo")).toBeTruthy();
    expect(screen.getByText("Used in: Permission management")).toBeTruthy();
    expect(screen.getByText("Not used")).toBeTruthy();
    expect(screen.queryByText("Old Title")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Delete Sales Executive" }));
    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.getByRole("button", { name: "Delete" })).toHaveProperty("disabled", true);
    await userEvent.selectOptions(dialog.getByLabelText(/New designation/), "d2");
    await userEvent.click(dialog.getByRole("button", { name: "Delete" }));
    expect(state.deleteOption).toHaveBeenCalledWith("d1", "d2");
  });

  it("says where another option is used, deletes it, and puts a deleted one back", async () => {
    state.deleteOption.mockResolvedValue(0);
    render(<DropdownMasterPage />);
    await openList("Lead source");
    expect(await screen.findByText("Used in: Answers in Visit form: 12")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Delete Walk-in" }));
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Delete" }));
    expect(state.deleteOption).toHaveBeenCalledWith("l1", undefined);
    await userEvent.click(screen.getByRole("button", { name: "All lists" }));
    await openList("Designations");
    await userEvent.selectOptions(screen.getByLabelText("Status"), "deleted");
    await userEvent.click(screen.getByRole("button", { name: "Put back" }));
    expect(state.rpc).toHaveBeenLastCalledWith("change_dropdown_with_audit", expect.objectContaining({ p_record_id: "d3", p_is_active: true }));
  });

  it("saves a corrected label and code for an assigned designation", async () => {
    const user = userEvent.setup();
    render(<DropdownMasterPage />);
    await openList("Designations");
    await screen.findByText("Used in: Permission management");
    await user.click(screen.getByRole("button", { name: "Edit Sales Executive" }));
    const dialog = within(screen.getByRole("dialog"));
    await user.clear(dialog.getByLabelText("Label"));
    await user.type(dialog.getByLabelText("Label"), "Sales Specialist");
    await user.clear(dialog.getByLabelText("Value"));
    await user.type(dialog.getByLabelText("Value"), "sales_specialist");
    await user.click(dialog.getByRole("button", { name: "Save" }));
    expect(state.rpc).toHaveBeenCalledWith("change_dropdown_with_audit", expect.objectContaining({ p_record_id: "d1", p_label: "Sales Specialist", p_value: "sales_specialist" }));
  });

  it("allows a label edit without submitting a protected form value", async () => {
    const user = userEvent.setup();
    render(<DropdownMasterPage />);
    await openList("Occasion");
    await user.click(screen.getByRole("button", { name: "Edit Wedding" }));
    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.getByLabelText("Value")).toHaveProperty("readOnly", true);
    await user.clear(dialog.getByLabelText("Label"));
    await user.type(dialog.getByLabelText("Label"), "Wedding celebration");
    await user.click(dialog.getByRole("button", { name: "Save" }));
    expect(state.rpc).toHaveBeenCalledWith("change_dropdown_with_audit", expect.objectContaining({ p_record_id: "o1", p_label: "Wedding celebration" }));
    expect(state.rpc.mock.lastCall?.[1]).not.toHaveProperty("p_value");
  });

  it("offers to delete a whole list only when no form uses it and the app did not ship it", async () => {
    state.deleteList.mockResolvedValue(undefined);
    render(<DropdownMasterPage />);
    await openList("Occasion");
    expect(screen.queryByRole("button", { name: "Delete list" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "All lists" }));
    await openList("Lead source");
    await userEvent.click(await screen.findByRole("button", { name: "Delete list" }));
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Delete list" }));
    expect(state.deleteList).toHaveBeenCalledWith("lead_source");
  });

  it("adds a branch here, as Users does, and takes the CRM and form lists along", async () => {
    state.saveBranch.mockResolvedValue(undefined); state.sync.mockResolvedValue(["crm_branch"]);
    render(<DropdownMasterPage />);
    await openList("Branches");
    expect(screen.getByRole("button", { name: "1 user: Bandra" })).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Add branch" }));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("dialog")));
    await userEvent.type(screen.getByLabelText("Name"), "Pune"); await userEvent.type(screen.getByLabelText("Code"), "PUN");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(state.sync).toHaveBeenCalledWith(null, { name: "Pune", code: "PUN", is_active: true }));
    expect(state.saveBranch).toHaveBeenCalledWith(null, expect.objectContaining({ name: "Pune", code: "PUN" }));
  });

  it("shows choices made inside one form and leads to that form", async () => {
    render(<DropdownMasterPage />);
    await openList("Favourite colour");
    expect(screen.getByText("Green")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Edit in the form" }).getAttribute("href")).toBe("/forms?editForm=f9");
  });

  it("turns items off and on", async () => {
    const user = userEvent.setup();
    window.history.replaceState({}, "", "/dropdown-master?category=lead_source");
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(<DropdownMasterPage />);
    await user.click(await screen.findByRole("button", { name: "Turn off Walk-in" }));
    expect(state.rpc).toHaveBeenLastCalledWith("change_dropdown_with_audit", expect.objectContaining({ p_record_id: "l1", p_is_active: false }));
    await user.click(screen.getByRole("button", { name: "Turn on Instagram" }));
    expect(state.rpc).toHaveBeenLastCalledWith("change_dropdown_with_audit", expect.objectContaining({ p_record_id: "l2", p_is_active: true }));
  });

  it("stores a new list under the same key format forms use", async () => {
    const user = userEvent.setup();
    render(<DropdownMasterPage />);
    await screen.findByRole("button", { name: "Open Occasion" });
    await user.click(screen.getByRole("button", { name: "New list" }));
    // Modal focuses its dialog on the next animation frame. Let that finish
    // before typing so the mount focus cannot steal the remaining keystrokes.
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("dialog")));
    await user.type(screen.getByLabelText("List name"), "Gift Type");
    await user.type(screen.getByLabelText("Label"), "Coin");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(state.rpc).toHaveBeenCalledWith("change_dropdown_with_audit", expect.objectContaining({ p_operation: "create", p_master_type: "gift_type", p_label: "Coin", p_value: "coin" })));
  });
});
