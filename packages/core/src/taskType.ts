/**
 * The kind of a task in the words the owner uses (2026-12-30): recurring, one-time or as needed. The same words are on
 * the task cards, in Supervising and in Task Control > Assigned.
 */
export type AssignedKind = "recurring" | "one_time" | "as_needed";
export const ASSIGNED_KINDS: readonly AssignedKind[] = ["recurring", "one_time", "as_needed"];
export const ASSIGNED_KIND_LABELS: Readonly<Record<AssignedKind, string>> = { recurring: "Recurring", one_time: "One-time", as_needed: "As needed" };

const REPEATS: Readonly<Record<string, string>> = {
  daily: "Daily", weekly: "Weekly", monthly: "Monthly", nth_weekday: "Monthly", quarterly: "Quarterly", yearly: "Yearly",
};

export type TypedTask = Readonly<{ task_type?: string | null; source?: string | null; task_template_id?: string | null; schedule_kind?: string | null }>;

/** A card's type: "Recurring · Daily", "One-time", "As needed", "FMS" or "CRM follow-up". */
export function taskTypeLabel(task: TypedTask): string {
  if (task.task_type === "fms") return "FMS";
  if (task.source === "crm" || task.source === "crm_walkin") return "CRM follow-up";
  if (task.schedule_kind === "as_required") return ASSIGNED_KIND_LABELS.as_needed;
  if (!task.task_template_id || task.schedule_kind === "one_time") return ASSIGNED_KIND_LABELS.one_time;
  const often = REPEATS[task.schedule_kind ?? ""];
  return often ? `${ASSIGNED_KIND_LABELS.recurring} · ${often}` : ASSIGNED_KIND_LABELS.recurring;
}
