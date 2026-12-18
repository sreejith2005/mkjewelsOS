import { fmsAssignedWorkPath, fmsWorkTitle, taskListPath } from "@jewelos/core";
import type { HomeSummary } from "@/features/analytics/types";
import { dueLabel } from "../HomeWorkCards";

/**
 * Focus' "Today" list: the signed-in person's open work from get_home_summary
 * (the same data and links as Classic's work cards), in one list, overdue
 * first, then by due time, undated last.
 *
 * Each row offers the one permitted next step: it opens the task, the form or
 * the FMS step. It never completes anything, because a form, checklist,
 * evidence, approval or stage may be required; completion happens on the
 * work's own screen and in its own server transaction.
 */
export type TodayRow = Readonly<{
  key: string;
  title: string;
  /** "Overdue · Yesterday, 5:00 pm" or "Today, 6:00 pm". */
  when: string;
  overdue: boolean;
  /** One clear verb: Open task, Open form, Start form, Open step. */
  action: string;
  path: string;
  /** Sort key: due time in ms, or +Infinity when undated. */
  dueAt: number;
}>;

/** get_home_summary caps each list; when a list is full there may be more. */
const TASK_LIMIT = 10;
const FMS_STAGE_LIMIT = 6;

function time(value: string | null | undefined): number {
  if (!value) return Number.POSITIVE_INFINITY;
  const parsed = new Date(value).getTime();
  return Number.isNaN(parsed) ? Number.POSITIVE_INFINITY : parsed;
}

export function buildTodayRows(data: HomeSummary, now = new Date()): { rows: TodayRow[]; capped: boolean } {
  const tz = data.timezone;
  const formTasks = new Set(data.forms_awaiting_submission.map((form) => form.task_id));
  const label = (overdue: boolean, value: string | null | undefined) => `${overdue ? "Overdue · " : ""}${dueLabel(value, tz, now)}`;
  const rows: TodayRow[] = [
    ...data.tasks.filter((task) => task.status !== "completed").map((task) => ({
      key: `task-${task.id}`,
      title: task.title,
      when: label(task.overdue, task.due_at),
      overdue: task.overdue,
      action: formTasks.has(task.id) ? "Open form" : "Open task",
      path: taskListPath({ taskId: task.id, view: "mine" }),
      dueAt: time(task.due_at),
    })),
    ...data.fms_starters.map((starter) => ({
      key: `starter-${starter.id}`,
      title: starter.flow_name,
      when: `Assigned ${dueLabel(starter.assigned_at, tz, now)}`,
      overdue: false,
      action: "Start form",
      path: fmsAssignedWorkPath({ kind: "starter_form", starterAssignmentId: starter.id, formTemplateId: starter.form_template_id }),
      // Starting forms have no due time; they sit after dated work.
      dueAt: Number.POSITIVE_INFINITY,
    })),
    ...data.fms_stages.map((stage) => ({
      key: `stage-${stage.stage_id}`,
      title: fmsWorkTitle(stage.record_name ?? `${stage.instance_title} — ${stage.stage_name}`, stage.reference_number, stage.record_name_generic ?? !stage.record_name),
      when: label(stage.sla_breached, stage.planned_datetime),
      overdue: stage.sla_breached,
      action: stage.form_template_id ? "Open form" : "Open step",
      path: stage.form_template_id
        ? fmsAssignedWorkPath({ kind: "stage_form", instanceId: stage.instance_id, instanceStageId: stage.stage_id, formTemplateId: stage.form_template_id })
        : fmsAssignedWorkPath({ kind: "stage", instanceId: stage.instance_id, instanceStageId: stage.stage_id }),
      dueAt: time(stage.planned_datetime),
    })),
  ];
  rows.sort((a, b) => Number(b.overdue) - Number(a.overdue) || a.dueAt - b.dueAt || a.title.localeCompare(b.title));
  return { rows, capped: data.tasks.length >= TASK_LIMIT || data.fms_stages.length >= FMS_STAGE_LIMIT };
}

/** "1 task left", "12 tasks left", "10+ tasks left" (when the list was capped and no exact figure is known). */
export function leftLabel(count: number, approximate = false): string {
  return `${count}${approximate ? "+" : ""} ${count === 1 && !approximate ? "task" : "tasks"} left`;
}
