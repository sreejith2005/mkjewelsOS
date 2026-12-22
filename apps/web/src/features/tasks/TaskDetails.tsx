import type { ReactNode } from "react";
import {
  formatIndiaDateTime,
  taskEvidenceLabel,
  taskFrequencyLabel,
  taskVerificationLabel,
} from "@jewelos/core";
import type { TaskBundle } from "./api";
import { TaskAttachmentList } from "./TaskAttachmentList";

const REVIEW_LABEL: Readonly<Record<string, string>> = { pending: "Waiting for review", verified: "Approved", rejected: "Returned for rework" };

// The labels live in @jewelos/core so every surface reads the same words.
export { formatIndiaDateTime };

/**
 * The few facts the card header does not already say. The header carries the
 * title, status, assignee, due time, priority and category, and the checklist
 * shows its own progress, so none of those repeat here. A fact appears only
 * when it changes what the doer has to do: a repeat
 * schedule, a moved deadline, required evidence or verification, the core task.
 * Every value comes from the bounded task feed, so expanding a card never
 * issues an extra request, and identifiers and raw recurrence rules are never shown.
 */
export function TaskDetails({ task }: { task: TaskBundle }) {
  const revised = formatIndiaDateTime(task.revised_datetime);
  const originalDue = formatIndiaDateTime(task.due_datetime);
  const paused = Boolean(task.task_template_id) && !task.is_active;
  const details: Array<{ label: string; value: ReactNode } | null> = [
    task.schedule_kind ? { label: "Repeats", value: paused ? `${taskFrequencyLabel(task.schedule_kind)} · paused` : taskFrequencyLabel(task.schedule_kind) } : null,
    revised ? { label: "Deadline moved", value: originalDue ? `${revised} (was ${originalDue})` : revised } : null,
    task.requires_upload ? { label: "Evidence", value: taskEvidenceLabel(task, task.hasAttachment) } : null,
    // A delegated task is reviewed by the person who delegated it (0599); In Loop people do not review.
    task.task_type === "delegation" && task.verification_status && task.verification_status !== "not_required"
      ? { label: "Review", value: `${REVIEW_LABEL[task.verification_status] ?? taskVerificationLabel(task)}${task.assignerName ? ` · ${task.assignerName}` : ""}` }
      : task.task_type !== "delegation" && task.verification_status && task.verification_status !== "not_required" ? { label: "Verification", value: task.verifierName ? `${taskVerificationLabel(task)} · ${task.verifierName}` : taskVerificationLabel(task) } : null,
    task.core_task_label ? { label: "Core task", value: task.core_task_label } : null,
  ];
  const shown = details.flatMap((detail) => detail ? [detail] : []);
  const attachments = task.hasAttachment && task.id;
  if (shown.length === 0 && !attachments) return null;

  return <div className="flex flex-col gap-3">
    {shown.length ? <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
      {shown.map(({ label, value }) =>
        <div key={label}>
          <dt className="text-[11px] font-semibold tracking-wide text-task-text-muted">{label}</dt>
          <dd className="mt-0.5 text-sm text-task-text">{value}</dd>
        </div>)}
    </dl> : null}
    {attachments ? <TaskAttachmentList taskId={task.id ?? ""} /> : null}
  </div>;
}
