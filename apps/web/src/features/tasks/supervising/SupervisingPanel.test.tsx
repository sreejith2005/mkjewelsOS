// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { SupervisedWorkPage } from "@jewelos/core/processCoordinators";

const mocks = vi.hoisted(() => ({ fetch: vi.fn(), options: vi.fn(), complete: vi.fn(), list: vi.fn() }));
vi.mock("@jewelos/data/tasks/assignments", () => ({ fetchPersonTaskList: mocks.list }));
vi.mock("@/features/profile/PersonAvatar", () => ({ PersonAvatar: () => null }));
vi.mock("@jewelos/data/tasks/supervisedWork", () => ({ fetchSupervisedWork: mocks.fetch, completeSupervisedTask: mocks.complete }));
vi.mock("@jewelos/data/analytics/supervisionApi", () => ({ fetchSupervisionOptions: mocks.options }));
import { SupervisingPanel } from "./SupervisingPanel";

const counts = { open: 2, overdue: 1, today: 0, upcoming: 1, no_date: 0, completed: 0, needs_follow_up: 1, escalated: 0 };
const row = (id: string, title: string, bucket: "overdue" | "upcoming", follow_ups: number) => ({
  work_id: id, kind: "task" as const, task_id: id, stage_id: null, instance_id: null, title, reference_number: null, due: "2026-12-01T10:00:00Z",
  status: "pending", priority: "medium", done_at: null, bucket, doer_ids: ["d1"], doer_names: "Asha", department_names: "Sales", temporary: false,
  follow_ups, last_follow_up_at: null, last_action: follow_ups ? "reminder" : null, escalated: false, next_follow_up_at: null, supervised_since: null });
const page = (over: Partial<SupervisedWorkPage> = {}): SupervisedWorkPage => ({ coordinatorId: "me", canAll: false, isCoordinator: true, total: 2, counts,
  doers: [{ id: "d1", name: "Asha" }], rows: [row("t1", "Call the client", "overdue", 0), row("t2", "Send quote", "upcoming", 1)], ...over });

afterEach(() => { cleanup(); vi.resetAllMocks(); vi.useRealTimers(); });
const settle = () => act(async () => {});

it("lists supervised work with its doer, timing and follow-up state, and opens the task", async () => {
  mocks.fetch.mockResolvedValue(page());
  const navigate = vi.fn();
  render(<SupervisingPanel canAll={false} onNavigate={navigate} />); await settle();
  expect(screen.getByText("Call the client")).toBeTruthy();
  expect(screen.getAllByText("Asha").length).toBeGreaterThan(0);
  expect(screen.getByText("None yet")).toBeTruthy();
  expect(screen.getByText(/Reminder sent/)).toBeTruthy();
  expect(screen.getByRole("button", { name: "Overdue (1)" })).toBeTruthy();
  expect(screen.queryByRole("combobox", { name: "Coordinator" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Open Call the client" }));
  expect(navigate).toHaveBeenCalledWith("/tasks?task_id=t1");
});

it("puts the people with most late work first, shows one person alone and opens everything given to them", async () => {
  const doers = [{ id: "d1", name: "Asha", open: 2, overdue: 0, today: 0, needs: 1 }, { id: "d2", name: "Bina", open: 9, overdue: 4, today: 2, needs: 3 }, { id: "d3", name: "Chirag", open: 0, overdue: 0, today: 0, needs: 0 }];
  mocks.fetch.mockResolvedValue(page({ doers, rows: [{ ...row("t1", "Call the client", "overdue", 0), source: "recurring", task_template_id: "x", schedule_kind: "weekly" }] }));
  mocks.list.mockResolvedValue({ person: { id: "d2", name: "Bina" }, tasks: [] });
  render(<SupervisingPanel canAll={false} onNavigate={vi.fn()} />); await settle();
  const people = within(screen.getByRole("region", { name: "People to follow up" }));
  expect(people.getAllByRole("button").map((item) => item.getAttribute("aria-label"))).toEqual(["Bina: 4 late, 2 today", "Asha: 2 open"]);
  expect(screen.getByText("Recurring · Weekly")).toBeTruthy();
  fireEvent.click(people.getByRole("button", { name: /^Bina/ })); await settle();
  expect(mocks.fetch).toHaveBeenLastCalledWith(expect.objectContaining({ doerId: "d2" }), expect.anything(), expect.any(AbortSignal));
  fireEvent.click(screen.getByRole("button", { name: "All tasks of Bina" })); await settle();
  expect(mocks.list).toHaveBeenCalledWith("d2", expect.any(AbortSignal));
  expect(within(screen.getByRole("dialog", { name: "Tasks of Bina" })).getByText("No recurring tasks")).toBeTruthy();
});

it("asks the server for the chosen view and follow-up filter", async () => {
  mocks.fetch.mockResolvedValue(page());
  render(<SupervisingPanel canAll={false} onNavigate={vi.fn()} />); await settle();
  fireEvent.click(screen.getByRole("button", { name: "Overdue (1)" })); await settle();
  expect(mocks.fetch).toHaveBeenLastCalledWith(expect.objectContaining({ view: "overdue" }), { offset: 0, limit: 25 }, expect.any(AbortSignal));
  fireEvent.change(screen.getByRole("combobox", { name: "Follow-up" }), { target: { value: "needs" } }); await settle();
  expect(mocks.fetch).toHaveBeenLastCalledWith(expect.objectContaining({ view: "overdue", follow: "needs" }), expect.anything(), expect.any(AbortSignal));
});

it("shows the assigner, directions and completion requirements without opening the task", async () => {
  const description = "Count every display tray.\nPhotograph the trays after counting.";
  mocks.fetch.mockResolvedValue(page({ rows: [{ ...row("t1", "Count trays", "upcoming", 0), details: {
    assignedBy: "Anita Shah", description, checklistCompleted: 1, checklistTotal: 3,
    requiresUpload: true, requiresForm: true,
  } }] }));
  const navigate = vi.fn();
  render(<SupervisingPanel canAll={false} onNavigate={navigate} />); await settle();
  const card = screen.getByRole("heading", { name: "Count trays" }).closest("li")!;
  const content = within(card);
  expect(content.getByText("Anita Shah")).toBeTruthy();
  expect(content.getByText("Asha")).toBeTruthy();
  expect(content.getByText("Medium priority")).toBeTruthy();
  expect(content.getByText("Checklist 1/3")).toBeTruthy();
  expect(content.getByText("Evidence required")).toBeTruthy();
  expect(content.getByText("Form required")).toBeTruthy();
  const preview = content.getByText("Count every display tray.");
  expect(preview.closest("details")?.open).toBe(false);
  fireEvent.click(preview);
  expect(preview.closest("details")?.open).toBe(true);
  expect(content.getByText(/Photograph the trays/).textContent).toBe(description);
  expect(navigate).not.toHaveBeenCalled();
});

it("explains when the person supervises nothing", async () => {
  mocks.fetch.mockResolvedValue(page({ isCoordinator: false, total: 0, rows: [], doers: [], counts: { ...counts, open: 0, overdue: 0, upcoming: 0, needs_follow_up: 0 } }));
  render(<SupervisingPanel canAll={false} onNavigate={vi.fn()} />); await settle();
  expect(screen.getByText(/You are not supervising anyone's work/)).toBeTruthy();
});

it("lets a viewer of all supervision pick a coordinator", async () => {
  mocks.fetch.mockResolvedValue(page());
  mocks.options.mockResolvedValue({ coordinators: [{ id: "c2", name: "Ravi" }] });
  render(<SupervisingPanel canAll onNavigate={vi.fn()} />); await settle();
  fireEvent.change(screen.getByRole("combobox", { name: "Coordinator" }), { target: { value: "c2" } }); await settle();
  expect(mocks.fetch).toHaveBeenLastCalledWith(expect.objectContaining({ coordinatorId: "c2" }), expect.anything(), expect.any(AbortSignal));
});

it("shows a failed read with a retry", async () => {
  mocks.fetch.mockRejectedValueOnce(new Error("Network down")).mockResolvedValue(page());
  render(<SupervisingPanel canAll={false} onNavigate={vi.fn()} />); await settle();
  expect(screen.getByRole("alert").textContent).toContain("Network down");
  fireEvent.click(screen.getByRole("button", { name: "Retry" })); await settle();
  expect(screen.getByText("Call the client")).toBeTruthy();
});

it("requires confirmation before recording an offline completion and refreshes the list", async () => {
  mocks.fetch.mockResolvedValueOnce(page({ rows: [
    { ...row("t1", "Call the client", "overdue", 0), canCompleteOnBehalf: true },
    row("t2", "Send quote", "upcoming", 1),
  ] })).mockResolvedValue(page({ rows: [row("t2", "Send quote", "upcoming", 1)] }));
  mocks.complete.mockResolvedValue(undefined);
  render(<SupervisingPanel canAll={false} onNavigate={vi.fn()} />); await settle();

  const complete = () => screen.getByRole("button", { name: "Mark complete: Call the client" });
  fireEvent.click(complete());
  const dialog = () => within(screen.getByRole("dialog", { name: "Confirm task completion" }));
  expect(dialog().getByText("Asha")).toBeTruthy();
  expect(dialog().getByText(/outside the app/)).toBeTruthy();
  expect(mocks.complete).not.toHaveBeenCalled();
  fireEvent.click(dialog().getByRole("button", { name: "Cancel" }));
  expect(mocks.complete).not.toHaveBeenCalled();

  fireEvent.click(complete());
  fireEvent.click(dialog().getByRole("button", { name: "Confirm completion" }));
  await settle();
  expect(mocks.complete).toHaveBeenCalledExactlyOnceWith("t1", ["d1"]);
  expect(screen.queryByText("Call the client")).toBeNull();
  expect(screen.getByRole("status").textContent).toContain("Task marked complete");
});
