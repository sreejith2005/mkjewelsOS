// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TaskTemplateDirectoryRow } from "@/features/taskTemplates/api";
import { PersonTasksBar } from "./PersonTasksBar";

// Only the fields the bar reads; the directory row has many more.
const row = (id: string, kind: string, active = true) => ({ id, schedule_kind: kind, is_active: active }) as unknown as TaskTemplateDirectoryRow;
const users = [{ id: "u2", employee_name: "Akash Shah" }, { id: "u1", employee_name: "Riya Mehta" }];

afterEach(cleanup);

describe("PersonTasksBar", () => {
  it("picks a person, counts their tasks and narrows by how often", () => {
    const onPerson = vi.fn(); const onFrequency = vi.fn(); const onAdd = vi.fn();
    render(<PersonTasksBar adding={false} frequency={null} onAdd={onAdd} onFrequency={onFrequency} onPerson={onPerson} personId="u1" rows={[row("a", "daily"), row("b", "daily", false), row("c", "weekly")]} users={users} />);
    expect(screen.getByText(/for Riya Mehta/)).toBeTruthy();
    expect(screen.getByText(/2 active/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Show the tasks of"), { target: { value: "u2" } });
    expect(onPerson).toHaveBeenCalledWith("u2");
    fireEvent.click(screen.getByRole("button", { name: /weekly/i }));
    expect(onFrequency).toHaveBeenCalledWith("WEEKLY");
    fireEvent.click(screen.getByRole("button", { name: "Add a task for Riya" }));
    expect(onAdd).toHaveBeenCalled();
  });

  it("offers no second Add button for everyone", () => {
    render(<PersonTasksBar adding={false} frequency={null} onAdd={() => undefined} onFrequency={() => undefined} onPerson={() => undefined} personId="" rows={[]} users={users} />);
    expect(screen.queryByRole("button", { name: /Add a task/ })).toBeNull();
  });
});
