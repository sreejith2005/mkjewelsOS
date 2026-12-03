// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

const api = vi.hoisted(() => ({
  fetchPcManagement: vi.fn(), previewPcDepartments: vi.fn(), saveDepartmentResponsibilities: vi.fn(), fetchUncoveredWork: vi.fn(),
  addResponsibility: vi.fn(), revokeResponsibility: vi.fn(), saveCoverage: vi.fn(), endCoverage: vi.fn(), assignCoordinatorToGap: vi.fn(), saveReminderSettings: vi.fn(),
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
