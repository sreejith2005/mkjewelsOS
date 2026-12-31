import { describeDue } from "./dueLabel";
import { onDemandTriggerLabel } from "./onDemandDuties";
import { describeScheduleRule } from "./recurrenceBuilder";
import { prettyTemplateTime } from "./taskControlView";
import { ASSIGNED_KINDS, type AssignedKind } from "./taskType";

/**
 * Who has which tasks (migration 0666): Task Control > Assigned and "My task list" in Tasks. These are the things given
 * to a person (running schedules, standing duties, open one-time tasks), not the dated work the scores count
 * (docs/TASK_COUNTS.md). The database counts and lists them with one function; this module only reads its answers.
 */
export type AssignmentPerson = Readonly<{
  id: string; name: string; branch_id: string | null; branch: string | null; department_id: string | null; department: string | null;
  /** False when a new task for them would be refused (their branch or department is switched off). */
  can_receive: boolean;
}> & Readonly<Record<AssignedKind, number>>;

export type AssignedTask = Readonly<{
  kind: AssignedKind; item_id: string;
  /** Set for a one-time task: the task itself. Null for a schedule or duty (item_id is the template). */
  task_id: string | null;
  title: string; schedule_kind: string | null; recurrence_rule: string | null; starts_on: string | null; planned_time: string | null; due_time: string | null;
  trigger_label: string | null; priority: string | null; due_at: string | null; status: string | null; requires_upload: boolean; requires_form: boolean;
  /** False: a repeating task of another branch, or a duty of another branch or department; the person does not get it on their Tasks page. */
  shown: boolean;
}>;
/** A repeating task that makes no work now: switched off, or past its last day (0674). */
export type OffTask = Pick<AssignedTask, "item_id" | "title" | "schedule_kind" | "recurrence_rule" | "starts_on" | "planned_time" | "due_time"> & Readonly<{ is_active: boolean }>;
export type PersonTaskList = Readonly<{ person: Readonly<{ id: string; name: string }>; tasks: readonly AssignedTask[]; off?: readonly OffTask[] }>;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

export function parseAssignmentPeople(value: unknown): AssignmentPerson[] {
  const ok = isRecord(value) && Array.isArray(value.people) && value.people.every((row) => isRecord(row) && typeof row.id === "string" && typeof row.name === "string"
    && typeof row.can_receive === "boolean" && ASSIGNED_KINDS.every((kind) => typeof row[kind] === "number"));
  if (!ok) throw new Error("The assigned tasks could not be read");
  // Every field the screen counts with was checked above; the rest is nullable display text.
  return (value as { people: AssignmentPerson[] }).people;
}

/** People who are switched off or have left and still have tasks; an older database does not say. */
export function parseFormerPeople(value: unknown): AssignmentPerson[] {
  return isRecord(value) && Array.isArray(value.former) ? parseAssignmentPeople({ people: value.former }) : [];
}

export function parsePersonTaskList(value: unknown): PersonTaskList {
  const ok = isRecord(value) && isRecord(value.person) && typeof value.person.id === "string" && typeof value.person.name === "string" && Array.isArray(value.tasks)
    && value.tasks.every((row) => isRecord(row) && typeof row.item_id === "string" && typeof row.title === "string" && typeof row.shown === "boolean" && (ASSIGNED_KINDS as readonly unknown[]).includes(row.kind));
  if (!ok) throw new Error("The task list could not be read");
  return value as PersonTaskList;
}

export const assignmentTotal = (person: Readonly<Record<AssignedKind, number>>): number => person.recurring + person.one_time + person.as_needed;

/** "none" is people without any task; a kind is people who have none of that kind. */
export type AssignmentShow = "all" | "none" | AssignedKind;
export type AssignmentFilter = Readonly<{ show: AssignmentShow; search: string; branchId: string; departmentId: string }>;

export function filterAssignmentPeople(people: readonly AssignmentPerson[], filter: AssignmentFilter): AssignmentPerson[] {
  const words = filter.search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return people.filter((person) => (!filter.branchId || person.branch_id === filter.branchId) && (!filter.departmentId || person.department_id === filter.departmentId)
    && (filter.show === "all" || (filter.show === "none" ? assignmentTotal(person) === 0 : person[filter.show] === 0))
    && words.every((word) => person.name.toLowerCase().includes(word)));
}

export const offTaskWhen = (task: OffTask): string => [task.is_active ? "Ended" : "Switched off", scheduleWhen(task)].filter(Boolean).join(" · ");
function scheduleWhen(task: OffTask | AssignedTask): string {
  const often = describeScheduleRule(task.recurrence_rule, task.starts_on);
  const hours = task.planned_time && task.due_time ? `${prettyTemplateTime(task.planned_time)} to ${prettyTemplateTime(task.due_time)}`
    : task.planned_time ?? task.due_time ? prettyTemplateTime(task.planned_time ?? task.due_time) : "";
  return [often, hours].filter(Boolean).join(" · ");
}
/** When it is done: "Every day · 10:00 AM to 11:00 AM", "Due tomorrow, 10:00 am", "After Visit". */
export function assignedTaskWhen(task: AssignedTask, now: Date = new Date()): string {
  if (task.kind === "as_needed") return onDemandTriggerLabel(task.trigger_label);
  if (task.task_id) return describeDue(task.due_at, now).label;
  return scheduleWhen(task);
}
