// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

const api = vi.hoisted(() => ({ fetchPcHomeWork: vi.fn(), recordSupervisionActivity: vi.fn(), revisePcTask: vi.fn() }));
vi.mock("@jewelos/data/tasks/pcHome", () => ({ fetchPcHomeWork: api.fetchPcHomeWork, revisePcTask: api.revisePcTask }));
vi.mock("@jewelos/data/users/processCoordinators", () => ({ recordSupervisionActivity: api.recordSupervisionActivity }));

import { HomePcWork } from "./HomePcWork";

const row = (over: Record<string, unknown>) => ({
  work_id: "w1", kind: "task", category: "delegation", task_id: "w1", stage_id: null, instance_id: null, title: "Send quotation", reference_number: null,
  due: "2026-01-04T15:00:00+05:30", status: "overdue", priority: "medium", done_at: null, bucket: "overdue", result: null, days_late: 1,
  mine: false, supervised: true, supervised_since: "2026-01-01T10:00:00+05:30", doer_ids: ["u1"], doer_names: "Asha", department_names: "Sales",
  followed_slots: ["morning"], last_follow_up_at: null, revisions: 1,
  follow_ups_today: [{ slot: "morning", at: "2026-01-05T10:42:00+05:30", action: "follow_up", remark: "Called, sending today", revised_to: null }], ...over,
});
const page = (view = "today") => ({
  isCoordinator: true, view, timezone: "Asia/Kolkata", today: "2026-01-05",
  tabs: { today: 3, overdue: 1, pending: 2, overall: 4 },
  summary: { total: 3, done: 1, on_time: 0, late: 1, untimed: 0, pending: 1, overdue: 1, mine: 1, supervised: 2 },
  slots: { due: 4, done: 1 },
  categories: { checklist: { total: 1, overdue: 0 }, delegation: { total: 2, overdue: 1 }, fms: { total: 0, overdue: 0 } },
  rows: [
    row({}),
    row({ work_id: "w2", task_id: "w2", title: "Close the till", category: "checklist", bucket: "today", status: "pending", days_late: 0, mine: true, supervised: false, doer_names: null, followed_slots: [], follow_ups_today: [], revisions: 0 }),
    row({ work_id: "w3", task_id: "w3", title: "Stock count", bucket: "done", status: "completed", result: "late", done_at: "2026-01-05T11:00:00+05:30", days_late: null, followed_slots: [], follow_ups_today: [], revisions: 0 }),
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

  it("shows Follow-up 1 done with its time and note, and the actions only on open supervised work", async () => {
    api.fetchPcHomeWork.mockResolvedValue(page());
    render(<HomePcWork onNavigate={vi.fn()} refreshSignal={0} />);
    expect(await screen.findByRole("img", { name: /Follow-up 1 \(morning\): done at 10:42/ })).toBeTruthy();
    expect(screen.getByText(/Called, sending today/)).toBeTruthy();
    expect(screen.getByText("Revised 1×")).toBeTruthy();
    // One open supervised row: the coordinator's own work and finished work get no buttons.
    expect(screen.getAllByRole("button", { name: "Follow up" })).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: "Revise" })).toHaveLength(1);
  });

  it("needs a note for a follow-up, then saves it and reloads", async () => {
    api.fetchPcHomeWork.mockResolvedValue(page());
    api.recordSupervisionActivity.mockResolvedValue(1);
    render(<HomePcWork onNavigate={vi.fn()} refreshSignal={0} />);
    fireEvent.click(await screen.findByRole("button", { name: "Follow up" }));
    expect(screen.getByRole("button", { name: "Save follow-up" }).hasAttribute("disabled")).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Called" }));
    fireEvent.change(screen.getByLabelText("What was done"), { target: { value: "Called; will send by 4 pm" } });
    fireEvent.click(screen.getByRole("button", { name: "Save follow-up" }));
    await waitFor(() => expect(api.recordSupervisionActivity).toHaveBeenCalledWith({ taskId: "w1" }, { action: "follow_up", remark: "Called; will send by 4 pm" }));
    expect(await screen.findByText("Followed up: Send quotation")).toBeTruthy();
    expect(api.fetchPcHomeWork).toHaveBeenCalledTimes(2);
  });

  it("revises a delegated task with a new date and a reason", async () => {
    api.fetchPcHomeWork.mockResolvedValue(page());
    api.revisePcTask.mockResolvedValue(undefined);
    render(<HomePcWork onNavigate={vi.fn()} refreshSignal={0} />);
    fireEvent.click(await screen.findByRole("button", { name: "Revise" }));
    fireEvent.change(screen.getByLabelText("New due date"), { target: { value: "2026-01-07T16:00" } });
    fireEvent.change(screen.getByLabelText("Reason"), { target: { value: "Customer travelling" } });
    fireEvent.click(screen.getByRole("button", { name: "Save revised date" }));
    await waitFor(() => expect(api.revisePcTask).toHaveBeenCalledWith("w1", "2026-01-07T10:30:00.000Z", "Customer travelling"));
  });

  it("links each card to its All list", async () => {
    api.fetchPcHomeWork.mockResolvedValue(page());
    const onNavigate = vi.fn();
    render(<HomePcWork onNavigate={onNavigate} refreshSignal={0} />);
    fireEvent.click(await screen.findByRole("link", { name: /All FMS Tasks/ }));
    expect(onNavigate).toHaveBeenCalledWith("/tasks/coordinator?type=fms");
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

it("shows how many FMS steps are the coordinator's own and opens them (0640)", async () => {
  const data = page();
  api.fetchPcHomeWork.mockResolvedValue({ ...data, categories: { ...data.categories, fms: { total: 81, overdue: 0, mine: 81, follow: { "1": 0, "2": 0, "3": 0 } } } });
  const onNavigate = vi.fn();
  render(<HomePcWork onNavigate={onNavigate} refreshSignal={0} />);
  const own = await screen.findByRole("link", { name: /Your own tasks\s*81/ });
  fireEvent.click(own);
  expect(onNavigate).toHaveBeenCalledWith(expect.stringMatching(/type=fms&follow=mine$/));
});
