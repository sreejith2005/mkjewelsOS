// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AssignedTask, AssignmentPerson } from "@jewelos/core/taskAssignments";

const { people, list } = vi.hoisted(() => ({ people: vi.fn(), list: vi.fn() }));
vi.mock("@jewelos/data/tasks/assignments", () => ({ fetchTaskAssignments: people, fetchPersonTaskList: list }));
vi.mock("@/features/profile/PersonAvatar", () => ({ PersonAvatar: () => null }));
import { AssignedTab } from "./AssignedTab";

const person = (name: string, recurring: number, one_time: number, as_needed: number, more: Partial<AssignmentPerson> = {}): AssignmentPerson =>
  ({ id: name, name, branch_id: "b", branch: "Main", department_id: "sales", department: "Sales", can_receive: true, recurring, one_time, as_needed, ...more });
const task = (item_id: string, kind: AssignedTask["kind"], title: string, more: Partial<AssignedTask> = {}): AssignedTask => ({
  kind, item_id, task_id: null, title, schedule_kind: "daily", recurrence_rule: "FREQ=DAILY", starts_on: "2026-12-01", planned_time: "10:00", due_time: "11:00", trigger_label: null, priority: "medium",
  due_at: null, status: null, requires_upload: false, requires_form: false, shown: true, ...more,
});
beforeEach(() => {
  people.mockResolvedValue({ former: [person("GAURI OLD", 3, 0, 0, { can_receive: false })], people: [person("ASHA PATEL", 2, 1, 10), person("BINA SHAH", 0, 0, 0, { department_id: "crm", department: "CRM" }), person("CHIRAG ROY", 0, 0, 4), person("DEV SONI", 0, 0, 0, { can_receive: false })] });
  list.mockResolvedValue({ person: { id: "ASHA PATEL", name: "ASHA PATEL" }, off: [{ item_id: "o1", title: "Old round", schedule_kind: "daily", recurrence_rule: "FREQ=DAILY", starts_on: "2026-12-01", planned_time: "10:00", due_time: "11:00", is_active: false }], tasks: [task("t1", "recurring", "Open the shop"), task("t2", "recurring", "Count the trays", { requires_upload: true }), task("i1", "one_time", "Call the plumber", { task_id: "i1", schedule_kind: null, recurrence_rule: null }),
    ...Array.from({ length: 10 }, (_, n) => task(`d${n}`, "as_needed", `Duty ${n}`, { trigger_label: "After Visit", shown: n !== 0 }))] });
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("Task Control > Assigned", () => {
  it("shows everyone with their three counts, 0 included, and finds those without tasks", async () => {
    render(<AssignedTab onAdd={vi.fn()} reloadKey={0} />);
    expect(await screen.findByRole("button", { name: /^ASHA PATEL: 2 recurring, 1 one-time, 10 as needed/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /^BINA SHAH: 0 recurring, 0 one-time, 0 as needed/ })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^No tasks/ }));
    expect(screen.queryByText("ASHA PATEL")).toBeNull();
    expect(screen.queryByText("CHIRAG ROY")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^No recurring/ }));
    expect(screen.getByText("CHIRAG ROY")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Department"), { target: { value: "crm" } });
    expect(screen.getByText("BINA SHAH")).toBeTruthy();
    expect(screen.queryByText("CHIRAG ROY")).toBeNull();
    fireEvent.change(screen.getByLabelText("Search people"), { target: { value: "nobody" } });
    fireEvent.click(screen.getByRole("button", { name: "Show everyone" }));
    expect(screen.getByText("ASHA PATEL")).toBeTruthy();
  });

  it("opens a person's tasks, grouped by kind, with what each needs", async () => {
    const onEdit = vi.fn();
    render(<AssignedTab onEdit={onEdit} reloadKey={0} />);
    fireEvent.click(await screen.findByRole("button", { name: /^ASHA PATEL/ }));
    const recurring = await screen.findByRole("region", { name: "Recurring: 2" });
    expect(list).toHaveBeenCalledWith("ASHA PATEL", expect.anything());
    expect(within(recurring).getByText("Every day · 10:00 AM to 11:00 AM")).toBeTruthy();
    expect(within(recurring).getByText(/Needs a file/)).toBeTruthy();
    const duties = screen.getByRole("region", { name: "As needed: 10" });
    expect(within(duties).getAllByRole("listitem")).toHaveLength(8);
    expect(within(duties).getByText("Not on their Tasks page: other store or department")).toBeTruthy();
    fireEvent.click(within(duties).getByRole("button", { name: "Show all 10" }));
    expect(within(duties).getAllByRole("listitem")).toHaveLength(10);
    fireEvent.click(screen.getByRole("button", { name: "Edit: Call the plumber" }));
    expect(onEdit).toHaveBeenCalledWith(expect.objectContaining({ task_id: "i1" }));
    // Without the right to add tasks nothing offers it.
    expect(screen.queryByRole("button", { name: /Add/ })).toBeNull();
  });

  it("adds a task for the person from their row, or from the kind that is empty", async () => {
    const onAdd = vi.fn();
    render(<AssignedTab onAdd={onAdd} reloadKey={0} />);
    fireEvent.click(await screen.findByRole("button", { name: "Add task for BINA SHAH" }));
    expect(onAdd).toHaveBeenLastCalledWith(expect.objectContaining({ id: "BINA SHAH" }), "recurring");
    expect(screen.queryByRole("button", { name: "Add task for DEV SONI" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^BINA SHAH/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Add a task: One-time" }));
    expect(onAdd).toHaveBeenLastCalledWith(expect.objectContaining({ id: "BINA SHAH" }), "one_time");
  });

  it("uploads many tasks for one person, and offers more on what repeats or is switched off", async () => {
    const onBulk = vi.fn(); const onMore = vi.fn();
    render(<AssignedTab onBulk={onBulk} onMore={onMore} reloadKey={0} />);
    fireEvent.click(await screen.findByRole("button", { name: "Bulk upload for ASHA PATEL" }));
    expect(onBulk).toHaveBeenCalledWith(expect.objectContaining({ id: "ASHA PATEL" }));
    fireEvent.click(screen.getByRole("button", { name: /^ASHA PATEL/ }));
    const off = await screen.findByRole("region", { name: "Switched off: 1" });
    expect(within(off).getByText("Switched off · Every day · 10:00 AM to 11:00 AM")).toBeTruthy();
    fireEvent.click(within(off).getByRole("button", { name: "More: Old round" }));
    expect(onMore).toHaveBeenLastCalledWith(expect.objectContaining({ item_id: "o1" }), expect.objectContaining({ id: "ASHA PATEL" }));
    fireEvent.click(screen.getByRole("button", { name: "More: Open the shop" }));
    expect(onMore).toHaveBeenLastCalledWith(expect.objectContaining({ item_id: "t1" }), expect.anything());
    // A task of one day has no schedule to change.
    expect(screen.queryByRole("button", { name: "More: Call the plumber" })).toBeNull();
  });

  it("lists people who are not active and still have tasks apart", async () => {
    render(<AssignedTab onAdd={vi.fn()} onBulk={vi.fn()} reloadKey={0} />);
    const former = await screen.findByRole("region", { name: "Not active, with tasks" });
    expect(within(former).getByText("GAURI OLD")).toBeTruthy();
    expect(within(former).queryByRole("button", { name: /Add|Bulk/ })).toBeNull();
  });

  it("reads again after a change and says when it cannot", async () => {
    const { rerender } = render(<AssignedTab reloadKey={0} />);
    await screen.findByText("ASHA PATEL");
    people.mockRejectedValueOnce(new Error("offline"));
    rerender(<AssignedTab reloadKey={1} />);
    expect(await screen.findByText(/could not refresh/)).toBeTruthy();
    expect(screen.getByText("ASHA PATEL")).toBeTruthy();
    rerender(<AssignedTab reloadKey={2} />);
    await waitFor(() => expect(people).toHaveBeenCalledTimes(3));
  });
});
