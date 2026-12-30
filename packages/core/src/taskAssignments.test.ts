import { describe, expect, it } from "vitest";
import { assignedTaskWhen, filterAssignmentPeople, parseAssignmentPeople, parsePersonTaskList, type AssignedTask, type AssignmentPerson } from "./taskAssignments";
import { taskTypeLabel } from "./taskType";

const person = (name: string, recurring: number, one_time: number, as_needed: number, department_id = "d1"): AssignmentPerson =>
  ({ id: name, name, branch_id: "b1", branch: "Main", department_id, department: "Sales", can_receive: true, recurring, one_time, as_needed });
const people = [person("ASHA PATEL", 3, 1, 9), person("BINA SHAH", 0, 0, 0), person("CHIRAG ROY", 0, 0, 4, "d2")];
const all = { show: "all", search: "", branchId: "", departmentId: "" } as const;
const task = (patch: Partial<AssignedTask>): AssignedTask => ({
  kind: "recurring", item_id: "t", task_id: null, title: "Open the shop", schedule_kind: "daily", recurrence_rule: "FREQ=DAILY", starts_on: "2026-12-01", planned_time: "10:00:00", due_time: "11:00:00",
  trigger_label: null, priority: "medium", due_at: null, status: null, requires_upload: false, requires_form: false, shown: true, ...patch,
});

describe("who has which tasks", () => {
  it("keeps people with nothing in the list and finds them", () => {
    expect(filterAssignmentPeople(people, all)).toHaveLength(3);
    expect(filterAssignmentPeople(people, { ...all, show: "none" }).map((row) => row.name)).toEqual(["BINA SHAH"]);
    expect(filterAssignmentPeople(people, { ...all, show: "recurring" }).map((row) => row.name)).toEqual(["BINA SHAH", "CHIRAG ROY"]);
  });
  it("narrows by name, store and department", () => {
    expect(filterAssignmentPeople(people, { ...all, search: " pat ash" }).map((row) => row.name)).toEqual(["ASHA PATEL"]);
    expect(filterAssignmentPeople(people, { ...all, departmentId: "d2" }).map((row) => row.name)).toEqual(["CHIRAG ROY"]);
    expect(filterAssignmentPeople(people, { ...all, branchId: "other" })).toEqual([]);
  });
  it("says when each kind is done", () => {
    const now = new Date("2026-12-30T06:30:00Z");
    expect(assignedTaskWhen(task({}), now)).toBe("Every day · 10:00 AM to 11:00 AM");
    expect(assignedTaskWhen(task({ due_time: null }), now)).toBe("Every day · 10:00 AM");
    expect(assignedTaskWhen(task({ kind: "as_needed", schedule_kind: "as_required", recurrence_rule: null, trigger_label: "After Visit" }), now)).toBe("After Visit");
    expect(assignedTaskWhen(task({ kind: "as_needed", trigger_label: null }), now)).toBe("As needed");
    expect(assignedTaskWhen(task({ kind: "one_time", task_id: "t", schedule_kind: null, recurrence_rule: null, due_at: "2026-12-31T04:30:00Z" }), now)).toBe("Due tomorrow, 10:00 am");
  });
  it("refuses an answer it cannot count with", () => {
    expect(parseAssignmentPeople({ people })).toHaveLength(3);
    expect(() => parseAssignmentPeople({ people: [{ ...people[0], recurring: null }] })).toThrow();
    expect(() => parseAssignmentPeople(null)).toThrow();
    expect(parsePersonTaskList({ person: { id: "a", name: "ASHA" }, tasks: [task({})] }).tasks).toHaveLength(1);
    expect(() => parsePersonTaskList({ person: { id: "a", name: "ASHA" }, tasks: [{ ...task({}), kind: "other" }] })).toThrow();
  });
});

describe("a card's type", () => {
  it("uses the owner's three words, with how often a recurring task comes", () => {
    expect(taskTypeLabel({ task_type: "checklist", task_template_id: "t", schedule_kind: "daily" })).toBe("Recurring · Daily");
    expect(taskTypeLabel({ task_type: "checklist", task_template_id: "t", schedule_kind: "nth_weekday" })).toBe("Recurring · Monthly");
    expect(taskTypeLabel({ task_type: "checklist", task_template_id: "t", schedule_kind: null })).toBe("Recurring");
    expect(taskTypeLabel({ task_type: "delegation", task_template_id: null, schedule_kind: null })).toBe("One-time");
    expect(taskTypeLabel({ task_type: "checklist", task_template_id: "t", schedule_kind: "one_time" })).toBe("One-time");
    expect(taskTypeLabel({ task_type: "checklist", task_template_id: "t", schedule_kind: "as_required" })).toBe("As needed");
    expect(taskTypeLabel({ task_type: "checklist", source: "crm" })).toBe("CRM follow-up");
    expect(taskTypeLabel({ task_type: "fms" })).toBe("FMS");
  });
});
