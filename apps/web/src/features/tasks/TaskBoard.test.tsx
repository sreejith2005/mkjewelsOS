// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ page: vi.fn() }));
vi.mock("./api", () => ({ loadTaskPage: mocks.page }));
import { deriveTaskMutationCapability } from "@jewelos/core";
import { TaskBoard } from "./TaskBoard";

const capabilityFor = (task: { assignees: Array<{ id: string }> }) => deriveTaskMutationCapability({ assigneeIds: task.assignees.map((person) => person.id), isWatcher: false, viewerId: "me", viewerRole: "staff" });
const board = { actorId: "me", capabilityFor, categoryName: () => undefined, onAction: vi.fn(), refreshKey: 0, tenantId: "t" } as const;

afterEach(() => { cleanup(); mocks.page.mockReset(); });
const row = (id: string, title: string, status: string) => ({ id, title, status, task_type: "delegation", priority: "medium", checklists: [], assignees: [{ id: "u", name: "Asha Demo" }], assigneeName: "Asha Demo", actual_datetime: null, planned_datetime: "2999-01-01T10:00:00Z", revised_datetime: null, category_id: null, requires_form: false, requires_upload: false });
const result = (tasks: unknown[], total = tasks.length) => ({ tasks, total, counts: {} });

it("puts tasks under the statuses they already have and opens the task itself", async () => {
  mocks.page.mockImplementation((_viewer: string, _tenant: string, _view: string, status: string) => Promise.resolve(status === "overdue" ? result([row("1", "Late work", "pending")]) : status === "completed" ? result([row("4", "Finished", "completed")], 30) : status === "started" ? result([row("3", "Begun", "in_progress")], 61) : result([row("2", "Waiting", "pending")], 75)));
  const onStatus = vi.fn();
  render(<TaskBoard {...board} onStatus={onStatus} renderTask={(task) => <p>Full card of {task.title}</p>} scope="overall" view="delegated" />);
  expect(within(await screen.findByRole("region", { name: "Overdue, 1" })).getByText("Late work")).toBeTruthy();
  expect(within(screen.getByRole("region", { name: "To do, 75" })).getByText("Waiting")).toBeTruthy();
  expect(within(screen.getByRole("region", { name: "Started, 61" })).getByText("Begun")).toBeTruthy();
  // Each column's number is the server's own count, never the length of a loaded page.
  expect(mocks.page.mock.calls.map((call) => call[3])).toEqual(["overdue", "todo", "started", "completed"]);
  expect(screen.getByText("136 open")).toBeTruthy();
  fireEvent.click(within(screen.getByRole("region", { name: "Done, 30" })).getByRole("button", { name: "29 more" }));
  expect(onStatus).toHaveBeenCalledWith("completed");
  fireEvent.click(screen.getByRole("button", { name: /Begun/ }));
  expect(within(screen.getByRole("dialog")).getByText("Full card of Begun")).toBeTruthy();
});

it("says so when it cannot load and tries again", async () => {
  mocks.page.mockRejectedValueOnce(new Error("Offline")).mockResolvedValue(result([]));
  render(<TaskBoard {...board} onStatus={vi.fn()} renderTask={() => null} scope="today" view="mine" />);
  expect(await screen.findByText("Offline")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(await screen.findByText("Nothing for today")).toBeTruthy();
});

it("gives no room to statuses without tasks and says when the day is done", async () => {
  mocks.page.mockImplementation((_viewer: string, _tenant: string, _view: string, status: string) => Promise.resolve(result(status === "completed" ? [{ ...row("4", "Finished", "completed"), task_type: "checklist", task_template_id: "t", schedule_kind: "daily", actual_datetime: "2026-10-19T05:42:00Z" }] : [])));
  render(<TaskBoard {...board} onStatus={vi.fn()} renderTask={() => null} scope="today" type="repeating" view="mine" />);
  const done = await screen.findByRole("region", { name: "Done, 1" });
  expect(screen.getAllByRole("region")).toHaveLength(1);
  expect(screen.getByText("Everything for today is done")).toBeTruthy();
  expect(within(done).getByText("Recurring · Daily")).toBeTruthy();
  expect(within(done).getByText(/^Done 19 Oct/)).toBeTruthy();
  expect(mocks.page.mock.calls.every((call) => call[6] === "repeating")).toBe(true);
});

const step = (done = false) => ({ id: "item", item_text: "Call the client", is_completed: done, is_required: true, sort_order: 1, task_instance_id: "7", completed_at: null, completed_by: null, deleted_at: null });
const mine = (overrides: Record<string, unknown> = {}) => ({ ...row("7", "Reference calls", "pending"), description: "Ask about the necklace.", assignees: [{ id: "me", name: "Asha Demo" }], checklists: [step()], ...overrides });
const one = (task: unknown) => mocks.page.mockImplementation((_viewer: string, _tenant: string, _view: string, status: string) => Promise.resolve(result(status === "todo" ? [task] : [])));

it("shows the task's words, status and date on the card, and never a button inside a button", async () => {
  one(mine());
  const { container } = render(<TaskBoard {...board} onStatus={vi.fn()} renderTask={() => null} scope="today" view="mine" />);
  expect(await screen.findByText("Ask about the necklace.")).toBeTruthy();
  expect(screen.getByRole("button", { name: /^Reference calls\. To do\. .*Open task$/ })).toBeTruthy();
  expect(container.querySelector("button button")).toBeNull();
});

it("completes a one-step task from the board without opening it", async () => {
  one(mine());
  const onAction = vi.fn().mockResolvedValue({ outcome: "completed", gates: [], review: false });
  render(<TaskBoard {...board} onAction={onAction} onStatus={vi.fn()} renderTask={() => <p>Opened</p>} scope="today" view="mine" />);
  fireEvent.click(await screen.findByRole("checkbox", { name: /Call the client.*Tick to complete Reference calls/ }));
  expect(onAction).toHaveBeenCalledWith(expect.objectContaining({ id: "7" }), { kind: "complete_item", checklistId: "item" });
  expect(await screen.findByText("Task completed")).toBeTruthy();
  expect(screen.queryByText("Opened")).toBeNull();
});

it("offers the tick to nobody but an active doer", async () => {
  one(mine({ assignees: [{ id: "someone", name: "Bina" }] }));
  render(<TaskBoard {...board} onStatus={vi.fn()} renderTask={() => null} scope="today" view="mine" />);
  expect(await screen.findByText("Call the client")).toBeTruthy();
  expect(screen.queryByRole("checkbox")).toBeNull();
});
