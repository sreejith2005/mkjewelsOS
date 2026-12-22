// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

const api = vi.hoisted(() => ({ fetchPcHomeWork: vi.fn(), recordSupervisionActivity: vi.fn() }));
vi.mock("@jewelos/data/tasks/pcHome", () => ({ fetchPcHomeWork: api.fetchPcHomeWork }));
vi.mock("@jewelos/data/users/processCoordinators", () => ({ recordSupervisionActivity: api.recordSupervisionActivity }));

import { HomePcWork } from "./HomePcWork";

const row = (over: Record<string, unknown>) => ({
  work_id: "w1", kind: "task", category: "delegation", task_id: "w1", stage_id: null, instance_id: null, title: "Send quotation", reference_number: null,
  due: "2026-01-04T15:00:00+05:30", status: "overdue", priority: "medium", done_at: null, bucket: "overdue", result: null, days_late: 1,
  mine: false, supervised: true, supervised_since: "2026-01-01T10:00:00+05:30", doer_ids: ["u1"], doer_names: "Asha", department_names: "Sales",
  followed_slots: ["morning"], last_follow_up_at: null, ...over,
});
const page = (view = "today") => ({
  isCoordinator: true, view, timezone: "Asia/Kolkata", today: "2026-01-05",
  tabs: { today: 3, overdue: 1, pending: 2, overall: 4 },
  summary: { total: 3, done: 1, on_time: 0, late: 1, untimed: 0, pending: 1, overdue: 1, mine: 1, supervised: 2 },
  slots: { due: 4, done: 1 },
  categories: { checklist: { total: 1, overdue: 0 }, delegation: { total: 2, overdue: 1 }, fms: { total: 0, overdue: 0 } },
  rows: [
    row({}),
    row({ work_id: "w2", task_id: "w2", title: "Close the till", category: "checklist", bucket: "today", status: "pending", days_late: 0, mine: true, supervised: false, doer_names: null, followed_slots: [] }),
    row({ work_id: "w3", task_id: "w3", title: "Stock count", bucket: "done", status: "completed", result: "late", done_at: "2026-01-05T11:00:00+05:30", days_late: null, followed_slots: [] }),
  ],
});

afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("Process Coordinator Home", () => {
  it("shows today's figures, the tabs in order and the work by type", async () => {
    api.fetchPcHomeWork.mockResolvedValue(page());
    render(<HomePcWork onNavigate={vi.fn()} refreshSignal={0} />);
    const tabs = await screen.findAllByRole("tab");
    expect(tabs.map((tab) => tab.textContent)).toEqual(["Today3", "Overdue1", "Pending2", "Overall4"]);
    expect(api.fetchPcHomeWork).toHaveBeenCalledWith("today", 30, expect.anything());
    const figures = screen.getByLabelText("Today");
    expect(within(figures).getByText("1/4")).toBeTruthy();
    const delegation = screen.getByRole("article", { name: /Delegation/ });
    expect(within(delegation).getByText("T-1")).toBeTruthy();
    expect(within(delegation).getByText("Delayed")).toBeTruthy();
    expect(within(screen.getByRole("article", { name: /Daily Checklist/ })).getByText(/^You ·/)).toBeTruthy();
  });

  it("marks the morning slot done and offers the follow-up actions only on open supervised work", async () => {
    api.fetchPcHomeWork.mockResolvedValue(page());
    render(<HomePcWork onNavigate={vi.fn()} refreshSignal={0} />);
    expect(await screen.findByRole("img", { name: "Morning: followed up" })).toBeTruthy();
    // One open supervised row: the coordinator's own work and finished work get no buttons.
    expect(screen.getAllByRole("button", { name: /Followed up/ })).toHaveLength(1);
  });

  it("records a follow-up and reloads", async () => {
    api.fetchPcHomeWork.mockResolvedValue(page());
    api.recordSupervisionActivity.mockResolvedValue(1);
    render(<HomePcWork onNavigate={vi.fn()} refreshSignal={0} />);
    fireEvent.click(await screen.findByRole("button", { name: /Followed up/ }));
    await waitFor(() => expect(api.recordSupervisionActivity).toHaveBeenCalledWith({ taskId: "w1" }, { action: "follow_up" }));
    expect(await screen.findByText("Followed up: Send quotation")).toBeTruthy();
    expect(api.fetchPcHomeWork).toHaveBeenCalledTimes(2);
  });

  it("switches tabs", async () => {
    api.fetchPcHomeWork.mockResolvedValue(page());
    render(<HomePcWork onNavigate={vi.fn()} refreshSignal={0} />);
    fireEvent.click(await screen.findByRole("tab", { name: /Overdue/ }));
    await waitFor(() => expect(api.fetchPcHomeWork).toHaveBeenLastCalledWith("overdue", 30, expect.anything()));
  });

  it("shows the error when a reminder is refused", async () => {
    api.fetchPcHomeWork.mockResolvedValue(page());
    api.recordSupervisionActivity.mockRejectedValue(new Error("A reminder was sent in the last 10 minutes"));
    render(<HomePcWork onNavigate={vi.fn()} refreshSignal={0} />);
    fireEvent.click(await screen.findByRole("button", { name: "Send reminder: Send quotation" }));
    expect(await screen.findByText("A reminder was sent in the last 10 minutes")).toBeTruthy();
  });
});
