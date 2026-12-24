// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const api = vi.hoisted(() => ({ fetchPcWorkList: vi.fn(), revisePcTask: vi.fn(), recordSupervisionActivity: vi.fn(), fetchPcHomeWork: vi.fn() }));
vi.mock("@jewelos/data/tasks/pcHome", () => api);
vi.mock("@jewelos/data/users/processCoordinators", () => ({ recordSupervisionActivity: api.recordSupervisionActivity }));

import { PcWorkPage } from "./PcWorkPage";

const list = (over: Record<string, unknown> = {}) => ({
  isCoordinator: true, category: "fms", view: "today", timezone: "Asia/Kolkata", today: "2026-01-05",
  tabs: { today: 3, overdue: 2, pending: 1, overall: 4 }, follow: "1", sections: { "1": 1, "2": 2, "3": 0, done: 0, mine: 0, other: 1 },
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
    fireEvent.change(screen.getByRole("combobox", { name: "Person" }), { target: { value: "u1" } });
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

  it("splits the list into Follow-up 1, 2 and 3 and keeps the choice in the address", async () => {
    api.fetchPcWorkList.mockResolvedValue(list());
    const onNavigate = vi.fn();
    const { rerender } = render(<PcWorkPage onNavigate={onNavigate} search="?type=fms" />);
    expect((await screen.findByRole("button", { name: /^Follow-up 1/ })).getAttribute("aria-pressed")).toBe("true");
    expect(api.fetchPcWorkList).toHaveBeenLastCalledWith(expect.objectContaining({ follow: "auto" }), { offset: 0, limit: 50 }, expect.anything());
    // Follow-up 3 stays although it is empty; the other sections show only when they hold work.
    expect(screen.getByRole("button", { name: /^Follow-up 3/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /^Nothing to follow up/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Your own tasks/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^Follow-up 2/ }));
    expect(onNavigate).toHaveBeenCalledWith("/tasks/coordinator?type=fms&follow=2");
    api.fetchPcWorkList.mockResolvedValue(list({ follow: "2" }));
    rerender(<PcWorkPage onNavigate={onNavigate} search="?type=fms&follow=2" />);
    await waitFor(() => expect(screen.getByRole("button", { name: /^Follow-up 2/ }).getAttribute("aria-pressed")).toBe("true"));
    fireEvent.click(screen.getByRole("tab", { name: /Overdue/ }));
    expect(onNavigate).toHaveBeenLastCalledWith("/tasks/coordinator?type=fms&view=overdue&follow=2");
  });

  it("shows the whole list when the database has no sections yet", async () => {
    api.fetchPcWorkList.mockResolvedValue(list({ follow: undefined, sections: undefined }));
    render(<PcWorkPage onNavigate={vi.fn()} search="?type=fms" />);
    expect(await screen.findByText("Repair · Collect piece")).toBeTruthy();
    expect(screen.queryByRole("group", { name: "Follow-up" })).toBeNull();
  });

  it("tells someone who is not a coordinator", async () => {
    api.fetchPcWorkList.mockResolvedValue({ ...list(), isCoordinator: false, rows: [], flows: [], people: [] });
    render(<PcWorkPage onNavigate={vi.fn()} search="?type=fms" />);
    expect(await screen.findByText("This list is for Process Coordinators.")).toBeTruthy();
  });
});
