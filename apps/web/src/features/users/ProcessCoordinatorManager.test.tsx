// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

const api = vi.hoisted(() => ({
  fetchPcManagement: vi.fn(), previewPcDepartments: vi.fn(), saveDepartmentResponsibilities: vi.fn(), fetchUncoveredWork: vi.fn(),
  addResponsibility: vi.fn(), saveWorkflowResponsibilities: vi.fn(), saveTaskRules: vi.fn(), revokeResponsibility: vi.fn(), saveCoverage: vi.fn(), endCoverage: vi.fn(), assignCoordinatorToGap: vi.fn(), saveReminderSettings: vi.fn(),
}));
vi.mock("@jewelos/data/users/processCoordinators", () => api);

import { ProcessCoordinatorManager } from "./ProcessCoordinatorManager";

const coordinator = (id: string, name: string) => ({ id, name, branch_id: null, branch_name: "Main", department_name: "Operations", designated: true, active: true, available_now: true, open_work: 2, overdue_work: 1, covering_work: 0, employees: 3 });
const rule = (coordinator_id: string, department_id: string) => ({ id: `${coordinator_id}-${department_id}`, coordinator_id, scope_kind: "department", department_id, flow_family_id: null, employee_id: null, employee_name: null, branch_id: null, responsibility: "primary", backup_rank: null, starts_on: "2026-12-01", ends_on: null, note: null, created_at: "2026-12-01T00:00:00Z", created_by_name: null, state: "active" });
const management = (canManage: boolean) => ({
  canManage, generatedAt: "2026-12-03T08:00:00Z",
  coordinators: [coordinator("c1", "Priya"), coordinator("c2", "Ravi")],
  departments: [{ id: "crm", name: "CRM", branch_id: null, branch_name: null, employees: 5 }, { id: "acc", name: "Accounts", branch_id: null, branch_name: null, employees: 2 }, { id: "hr", name: "HR", branch_id: null, branch_name: null, employees: 1 }],
  branches: [], flows: [], employees: [],
  responsibilities: [rule("c1", "crm"), rule("c2", "crm"), rule("c1", "acc")],
  coverages: [], uncovered: 2, reconciling: 0,
  settings: { auto_reminders_enabled: false, remind_before_minutes: null, remind_when_overdue: true, repeat_every_hours: 24 },
  history: [],
});

afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("Process Coordinator management", () => {
  it("loads only when opened and shows overlapping coordinators in the matrix", async () => {
    api.fetchPcManagement.mockResolvedValue(management(true));
    render(<ProcessCoordinatorManager />);
    expect(api.fetchPcManagement).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Manage" }));
    const table = await screen.findByRole("table");
    const crm = within(table).getByRole("rowheader", { name: /CRM/ }).closest("tr")!;
    expect(within(crm).getAllByText("Primary")).toHaveLength(2);
    expect(within(within(table).getByRole("rowheader", { name: /HR/ }).closest("tr")!).getByText("Not covered")).toBeTruthy();
  });

  it("previews the effect and saves one coordinator's departments", async () => {
    api.fetchPcManagement.mockResolvedValue(management(true));
    api.previewPcDepartments.mockResolvedValue({ employees: 1, open_tasks: 4, open_fms_steps: 2 });
    api.saveDepartmentResponsibilities.mockResolvedValue({ added: 1, removed: 0, queued: 6 });
    render(<ProcessCoordinatorManager />);
    fireEvent.click(screen.getByRole("button", { name: "Manage" }));
    fireEvent.click((await screen.findAllByRole("button", { name: "Departments" })).find((b) => b.getAttribute("role") !== "tab")!);
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("checkbox", { name: /HR/ }));
    expect(await within(dialog).findByText(/4 open tasks and 2 open FMS steps/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Save departments" }));
    await waitFor(() => expect(api.saveDepartmentResponsibilities).toHaveBeenCalled());
    const saved = api.saveDepartmentResponsibilities.mock.calls[0]![0];
    expect(saved.coordinatorId).toBe("c1");
    expect(saved.assignments.map((a: { department_id: string }) => a.department_id).sort()).toEqual(["acc", "crm", "hr"]);
  });

  it("hides editing from a read-only viewer", async () => {
    api.fetchPcManagement.mockResolvedValue(management(false));
    render(<ProcessCoordinatorManager />);
    fireEvent.click(screen.getByRole("button", { name: "Manage" }));
    await screen.findByRole("table");
    expect(screen.queryAllByRole("button", { name: "Departments" }).filter((b) => b.getAttribute("role") !== "tab")).toHaveLength(0);
  });
});

describe("FMS workflows of a coordinator (0641)", () => {
  const withFlows = (canManage = true) => ({
    ...management(canManage), flows: [{ id: "f1", name: "Order to delivery", live: true, open_steps: 3 }, { id: "f2", name: "Instagram", live: true, open_steps: 1 }],
    responsibilities: [rule("c1", "crm"), { ...rule("c1", "crm"), id: "w1", scope_kind: "workflow", department_id: null, flow_family_id: "f1" }],
  });
  it("shows who follows up each workflow and saves the ticks", async () => {
    api.fetchPcManagement.mockResolvedValue(withFlows());
    api.saveWorkflowResponsibilities.mockResolvedValue(undefined);
    render(<ProcessCoordinatorManager />);
    fireEvent.click(screen.getByRole("button", { name: "Manage" }));
    fireEvent.click(await screen.findByRole("tab", { name: "FMS workflows" }));
    const table = screen.getByRole("table");
    expect(within(within(table).getByRole("rowheader", { name: /Order to delivery/ }).closest("tr")!).getByText("Its coordinator")).toBeTruthy();
    expect(within(within(table).getByRole("rowheader", { name: /Instagram/ }).closest("tr")!).getByText("Department coordinator")).toBeTruthy();
    fireEvent.click(within(table).getByRole("button", { name: /Priya, Instagram/ }));
    const dialog = await screen.findByRole("dialog");
    const save = within(dialog).getByRole("button", { name: "Save workflows" });
    expect((save as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(within(dialog).getByRole("checkbox", { name: /Instagram/ }));
    fireEvent.change(within(dialog).getByLabelText("Instagram responsibility"), { target: { value: "backup" } });
    fireEvent.click(save);
    await waitFor(() => expect(api.saveWorkflowResponsibilities).toHaveBeenCalledWith("c1", [
      { id: "f1", responsibility: "primary", backup_rank: null }, { id: "f2", responsibility: "backup", backup_rank: 1 }]));
  });
  it("is read only without the permission", async () => {
    api.fetchPcManagement.mockResolvedValue(withFlows(false));
    render(<ProcessCoordinatorManager />);
    fireEvent.click(screen.getByRole("button", { name: "Manage" }));
    fireEvent.click(await screen.findByRole("tab", { name: "FMS workflows" }));
    expect(within(screen.getByRole("table")).queryAllByRole("button")).toHaveLength(0);
  });
});

describe("recurring tasks and delegations of a coordinator (0654)", () => {
  const taskRule = (kind: string, coordinatorId: string, target: string, name: string | null = null) => ({ ...rule(coordinatorId, "crm"), id: `${kind}-${coordinatorId}-${target}`, scope_kind: kind, department_id: kind === "recurring" ? target : null, employee_id: kind === "recurring" ? null : target, employee_name: name });
  const withRules = (canManage = true) => ({
    ...management(canManage), departments: management(canManage).departments.map((d) => ({ ...d, open_recurring: 7 })),
    employees: [{ id: "c1", name: "Priya", department_id: "hr", branch_id: null, given: 0, received: 0 }, { id: "boss", name: "Zzq Director", department_id: "hr", branch_id: null, given: 4, received: 1 }, { id: "peon", name: "Zzq Peon", department_id: "hr", branch_id: null, given: 0, received: 3 }, { id: "clerk", name: "Zzq Clerk", department_id: "acc", branch_id: null, given: 0, received: 2 }],
    responsibilities: [rule("c1", "crm"), rule("c2", "crm"), taskRule("recurring", "c1", "crm"), taskRule("delegation_by", "c2", "gone", "Zzq Left")],
  });
  const open = async (tab: string, canManage = true) => {
    api.fetchPcManagement.mockResolvedValue(withRules(canManage));
    api.saveTaskRules.mockResolvedValue(undefined);
    render(<ProcessCoordinatorManager designations={new Map([["boss", "Director"], ["clerk", "Office Assistant"], ["peon", "Office Assistant"]])} />);
    fireEvent.click(screen.getByRole("button", { name: "Manage" }));
    fireEvent.click(await screen.findByRole("tab", { name: tab }));
  };
  const person = (id: string, responsibility = "primary") => ({ id, responsibility, backup_rank: null });
  const row = (name: RegExp) => within(within(screen.getByRole("table")).getByRole("rowheader", { name }).closest("tr")!);

  it("shows which department's recurring tasks have a coordinator of their own, and saves them", async () => {
    await open("Recurring tasks");
    expect(row(/CRM.*7 open/).getByText("Its coordinator")).toBeTruthy();
    expect(row(/CRM/).getByRole("button", { name: /Ravi, CRM: —/ })).toBeTruthy(); // Ravi still has the department, not its recurring tasks.
    expect(row(/Accounts/).getByText("Department coordinator")).toBeTruthy();
    fireEvent.click(row(/Accounts/).getByRole("button", { name: /Priya, Accounts/ }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("checkbox", { name: /Accounts/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Save departments" }));
    await waitFor(() => expect(api.saveTaskRules).toHaveBeenCalledWith("c1", "recurring", [{ id: "crm", responsibility: "primary", backup_rank: null }, { id: "acc", responsibility: "primary", backup_rank: null }]));
    expect(api.saveDepartmentResponsibilities).not.toHaveBeenCalled();
  });

  it("gives a Director's delegations to one coordinator; somebody who left can still be removed", async () => {
    await open("Delegations");
    expect(row(/Zzq Left.*Not active/).getByRole("button", { name: /Ravi, Zzq Left: Primary/ })).toBeTruthy();
    expect(within(screen.getByRole("table")).queryByText("Zzq Clerk")).toBeNull(); // Only people with a rule are in the table.
    fireEvent.click(screen.getByRole("button", { name: "Choose people for Ravi" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "People in HR" }));
    fireEvent.click(within(dialog).getByRole("checkbox", { name: /Zzq Director.*HR · Director · 4 open/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: "People in Not active" }));
    fireEvent.click(within(dialog).getByRole("checkbox", { name: /Zzq Left/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Save people" }));
    await waitFor(() => expect(api.saveTaskRules).toHaveBeenCalledWith("c2", "delegation_by", [{ id: "boss", responsibility: "primary", backup_rank: null }]));
  });

  it("keeps what a person gives and what a person is given apart, and never offers a coordinator themselves", async () => {
    await open("Delegations");
    fireEvent.click(screen.getByRole("button", { name: "Given to a person" }));
    expect(screen.queryByRole("table")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Choose people for Priya" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("checkbox", { name: "Everyone in HR" }));
    expect(within(dialog).queryByRole("checkbox", { name: /Priya/ })).toBeNull();
    fireEvent.click(within(dialog).getByRole("checkbox", { name: "Everyone in HR" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "People in Accounts" }));
    fireEvent.click(within(dialog).getByRole("checkbox", { name: /Zzq Clerk.*Accounts · Office Assistant · 2 open/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Save people" }));
    await waitFor(() => expect(api.saveTaskRules).toHaveBeenCalledWith("c1", "delegation_to", [{ id: "clerk", responsibility: "primary", backup_rank: null }]));
  });

  it("ticks everybody of a department, then lets anyone be unticked or held differently", async () => {
    await open("Delegations");
    fireEvent.click(screen.getByRole("button", { name: "Choose people for Priya" }));
    const dialog = await screen.findByRole("dialog");
    const hr = within(dialog).getByRole<HTMLInputElement>("checkbox", { name: "Everyone in HR" });
    expect(within(dialog).queryByRole("checkbox", { name: /Zzq/ })).toBeNull(); // Departments first, people under them.
    fireEvent.click(hr);
    expect(hr.checked).toBe(true);
    expect(within(dialog).getByRole("button", { name: "People in HR" }).textContent).toBe("3 of 3");
    expect(within(dialog).getByRole("status").textContent).toBe("3 ticked");
    fireEvent.click(within(dialog).getByRole("checkbox", { name: /^Zzq Peon/ }));
    expect([hr.checked, hr.indeterminate]).toEqual([false, true]);
    fireEvent.change(within(dialog).getByRole("combobox", { name: "Zzq Director responsibility" }), { target: { value: "shared" } });
    fireEvent.click(hr); // The rest again: the Director stays shared.
    fireEvent.click(within(dialog).getByRole("checkbox", { name: /^Priya/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Save people" }));
    await waitFor(() => expect(api.saveTaskRules).toHaveBeenCalledWith("c1", "delegation_by", [person("boss", "shared"), person("peon")]));
  });

  it("ticks everybody with a designation, across departments, and keeps the ticks when the grouping changes", async () => {
    await open("Delegations");
    fireEvent.click(screen.getByRole("button", { name: "Choose people for Priya" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "By designation" }));
    expect(within(within(dialog).getByRole("list", { name: "Designations" })).getAllByRole("button").map((button) => button.getAttribute("aria-label"))).toEqual(["People in Director", "People in Office Assistant", "People in No designation", "People in Not active"]);
    fireEvent.click(within(dialog).getByRole("checkbox", { name: "Everyone in Office Assistant" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "By department" }));
    expect(within(dialog).getByRole("button", { name: "People in HR" }).textContent).toBe("1 of 3");
    expect(within(dialog).getByRole<HTMLInputElement>("checkbox", { name: "Everyone in Accounts" }).checked).toBe(true);
    fireEvent.click(within(dialog).getByRole("checkbox", { name: "Everyone in Accounts" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Save people" }));
    await waitFor(() => expect(api.saveTaskRules).toHaveBeenCalledWith("c1", "delegation_by", [person("peon")]));
  });

  it("is read only without the permission", async () => {
    await open("Delegations", false);
    expect(within(screen.getByRole("table")).queryAllByRole("button")).toHaveLength(0);
    expect(screen.queryByRole("button", { name: /Choose people/ })).toBeNull();
  });
});
