// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const api = vi.hoisted(() => ({ fetchPcWorkList: vi.fn(), revisePcTask: vi.fn(), recordSupervisionActivity: vi.fn(), fetchPcHomeWork: vi.fn() }));
vi.mock("@jewelos/data/tasks/pcHome", () => api);
vi.mock("@jewelos/data/users/processCoordinators", () => ({ recordSupervisionActivity: api.recordSupervisionActivity }));

import { PcWorkPage } from "./PcWorkPage";

const list = (over: Record<string, unknown> = {}) => ({
  isCoordinator: true, category: "fms", view: "today", timezone: "Asia/Kolkata", today: "2026-01-05",
  tabs: { today: 3, overdue: 2, pending: 1, overall: 4 },
  flows: [{ id: "f1", name: "Repair", total: 2, overdue: 1 }, { id: "f2", name: "Custom order", total: 1, overdue: 0 }],
  stages: [], people: [{ id: "u1", name: "Asha", total: 2, overdue: 1, followed_today: 1 }],
  total: 1,
  rows: [{ work_id: "s1", kind: "fms", category: "fms", task_id: null, stage_id: "s1", instance_id: "i1", title: "Repair · Collect piece", reference_number: "R-1",
    due: "2026-01-04T15:00:00+05:30", status: "pending", priority: "medium", done_at: null, bucket: "overdue", result: null, days_late: 1, mine: false,
    supervised: true, supervised_since: null, doer_ids: ["u1"], doer_names: "Asha", department_names: "Sales", followed_slots: [], last_follow_up_at: null,
    follow_ups_today: [], revisions: 0, flow_id: "f1", flow_name: "Repair", stage_key: "collect", stage_name: "Collect piece" }],
  ...over,
});

afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("Process Coordinator All list", () => {
  it("shows FMS by workflow, then by step, and filters by person", async () => {
    api.fetchPcWorkList.mockResolvedValue(list());
    render(<PcWorkPage onNavigate={vi.fn()} search="?type=fms" />);
    expect(await screen.findByRole("heading", { name: "FMS Tasks" })).toBeTruthy();
    expect(screen.getByText("Repair · Collect piece")).toBeTruthy();
    api.fetchPcWorkList.mockResolvedValue(list({ stages: [{ key: "collect", name: "Collect piece", total: 2, overdue: 1 }] }));
    fireEvent.click(screen.getByRole("button", { name: /^Repair/ }));
    await waitFor(() => expect(api.fetchPcWorkList).toHaveBeenLastCalledWith(expect.objectContaining({ category: "fms", flow_id: "f1" }), { offset: 0, limit: 50 }, expect.anything()));
    fireEvent.click(await screen.findByRole("button", { name: /^Collect piece/ }));
    await waitFor(() => expect(api.fetchPcWorkList).toHaveBeenLastCalledWith(expect.objectContaining({ stage_key: "collect" }), { offset: 0, limit: 50 }, expect.anything()));
    fireEvent.click(screen.getByRole("button", { name: /^Asha/ }));
    await waitFor(() => expect(api.fetchPcWorkList).toHaveBeenLastCalledWith(expect.objectContaining({ doer_id: "u1" }), { offset: 0, limit: 50 }, expect.anything()));
  });

  it("switches type and tab through the address", async () => {
    api.fetchPcWorkList.mockResolvedValue(list({ category: "checklist", flows: [] }));
    const onNavigate = vi.fn();
    render(<PcWorkPage onNavigate={onNavigate} search="?type=checklist" />);
    fireEvent.click(await screen.findByRole("tab", { name: /Overdue/ }));
    expect(onNavigate).toHaveBeenCalledWith("/tasks/coordinator?type=checklist&view=overdue");
    fireEvent.click(screen.getByRole("button", { name: "Delegation" }));
    expect(onNavigate).toHaveBeenCalledWith("/tasks/coordinator?type=delegation");
  });

  it("tells someone who is not a coordinator", async () => {
    api.fetchPcWorkList.mockResolvedValue({ ...list(), isCoordinator: false, rows: [], flows: [], people: [] });
    render(<PcWorkPage onNavigate={vi.fn()} search="?type=fms" />);
    expect(await screen.findByText("This list is for Process Coordinators.")).toBeTruthy();
  });
});
