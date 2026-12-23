// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ page: vi.fn() }));
vi.mock("./api", () => ({ loadTaskPage: mocks.page }));
import { TaskBoard } from "./TaskBoard";

afterEach(() => { cleanup(); mocks.page.mockReset(); });
const row = (id: string, title: string, status: string) => ({ id, title, status, task_type: "delegation", priority: "medium", checklists: [], assignees: [{ id: "u", name: "Asha Demo" }], assigneeName: "Asha Demo", actual_datetime: null, planned_datetime: "2999-01-01T10:00:00Z", revised_datetime: null, category_id: null, requires_form: false, requires_upload: false });
const result = (tasks: unknown[], total = tasks.length) => ({ tasks, total, counts: {} });

it("puts tasks under the statuses they already have and opens the task itself", async () => {
  mocks.page.mockImplementation((_viewer: string, _tenant: string, _view: string, status: string) => Promise.resolve(status === "overdue" ? result([row("1", "Late work", "pending")]) : status === "completed" ? result([row("4", "Finished", "completed")], 30) : result([row("2", "Waiting", "pending"), row("3", "Begun", "in_progress")])));
  const onStatus = vi.fn();
  render(<TaskBoard actorId="me" categoryName={() => undefined} onStatus={onStatus} refreshKey={0} renderTask={(task) => <p>Full card of {task.title}</p>} scope="overall" tenantId="t" view="delegated" />);
  expect(within(await screen.findByRole("region", { name: "Overdue, 1" })).getByText("Late work")).toBeTruthy();
  expect(within(screen.getByRole("region", { name: "To do, 1" })).getByText("Waiting")).toBeTruthy();
  expect(within(screen.getByRole("region", { name: "Started, 1" })).getByText("Begun")).toBeTruthy();
  expect(mocks.page).toHaveBeenCalledWith("me", "t", "delegated", "overdue", 0, "overall");
  fireEvent.click(within(screen.getByRole("region", { name: "Done, 30" })).getByRole("button", { name: "29 more" }));
  expect(onStatus).toHaveBeenCalledWith("completed");
  fireEvent.click(screen.getByRole("button", { name: /Begun/ }));
  expect(within(screen.getByRole("dialog")).getByText("Full card of Begun")).toBeTruthy();
});

it("says so when it cannot load and tries again", async () => {
  mocks.page.mockRejectedValueOnce(new Error("Offline")).mockResolvedValue(result([]));
  render(<TaskBoard actorId="me" categoryName={() => undefined} onStatus={vi.fn()} refreshKey={0} renderTask={() => null} scope="today" tenantId="t" view="mine" />);
  expect(await screen.findByText("Offline")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(await screen.findByText("Nothing is late.")).toBeTruthy();
});
