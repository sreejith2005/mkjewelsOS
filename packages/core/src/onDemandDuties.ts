/**
 * On-demand duties: assigned `as_required` templates (As Required, Per Customer,
 * After Visit, ...). They have no calendar date, so they are standing,
 * low-priority work listed below the employee's dated tasks every day. The
 * employee starts an occurrence whenever they like (low priority, due tonight);
 * a manager who enforces one with Assign now creates a high-priority occurrence.
 * The database (`get_my_on_demand_duties`, `start_on_demand_task_with_audit`) is
 * the source of truth; this module only parses and labels its answers.
 */

export type OnDemandDuty = Readonly<{
  templateId: string;
  title: string;
  description: string | null;
  triggerLabel: string;
  taskType: "checklist" | "delegation";
  priority: string;
  dueTime: string | null;
  requiresUpload: boolean;
  startedToday: number;
  completedToday: number;
  openCount: number;
  /** The open occurrence Start should continue (an enforced one first), if any. */
  openTaskId: string | null;
  /** Since 0629: today's occurrences the employee chose to do ("Anytime" in the list; a manager's "Assign now" is not one). */
  anytimeTaskIds: readonly string[];
}>;

/** What the list shows on an anytime duty, in plain words (0629). */
export const ANYTIME_TAG = "Anytime";
export const ANYTIME_HINT = "Only if needed today";

/** The ids of today's anytime tasks across duties, to tag them in the task list. */
export function anytimeTaskIds(duties: readonly Pick<OnDemandDuty, "anytimeTaskIds">[]): ReadonlySet<string> {
  return new Set(duties.flatMap((duty) => duty.anytimeTaskIds));
}

/** Duties shown as their own card after the list: those with no open task today (an open one is already in the list). */
export function anytimeDutiesToOffer<T extends Pick<OnDemandDuty, "openTaskId">>(duties: readonly T[]): T[] {
  return duties.filter((duty) => duty.openTaskId === null);
}

/** Shown when an imported duty has no sheet wording (older imports). */
export const ON_DEMAND_FALLBACK_TRIGGER = "As needed";

export function isOnDemandSchedule(template: Readonly<{ schedule_kind?: string | null }>): boolean {
  return template.schedule_kind === "as_required";
}

export function onDemandTriggerLabel(label: string | null | undefined): string {
  const trimmed = label?.trim();
  return trimmed ? trimmed : ON_DEMAND_FALLBACK_TRIGGER;
}

/** "Done 2 today · 1 open", or "Not done today". */
export function onDemandDutyProgress(duty: Pick<OnDemandDuty, "completedToday" | "openCount">): string {
  if (duty.completedToday === 0 && duty.openCount === 0) return "Not done today";
  const parts = duty.completedToday > 0 ? [`Done ${duty.completedToday} today`] : [];
  if (duty.openCount > 0) parts.push(`${duty.openCount} open`);
  return parts.join(" · ");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function count(value: unknown): number {
  const parsed = typeof value === "number" ? value : typeof value === "string" ? Number(value) : Number.NaN;
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : 0;
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

export function parseOnDemandDuties(value: unknown): OnDemandDuty[] {
  if (!isRecord(value) || !Array.isArray(value.duties)) throw new Error("On-demand duties response is invalid");
  return value.duties.flatMap((row): OnDemandDuty[] => {
    if (!isRecord(row)) return [];
    const templateId = text(row.template_id);
    const title = text(row.title);
    if (!templateId || !title) return [];
    return [{
      templateId,
      title,
      description: text(row.description),
      triggerLabel: onDemandTriggerLabel(text(row.trigger_label)),
      taskType: row.task_type === "checklist" ? "checklist" : "delegation",
      priority: text(row.priority) ?? "medium",
      dueTime: text(row.due_time),
      requiresUpload: row.requires_upload === true,
      startedToday: count(row.started_today),
      completedToday: count(row.completed_today),
      openCount: count(row.open_count),
      openTaskId: text(row.open_task_id),
      anytimeTaskIds: Array.isArray(row.anytime_task_ids) ? row.anytime_task_ids.filter((id): id is string => typeof id === "string" && id !== "") : [],
    }];
  });
}
