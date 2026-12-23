/**
 * Delay penalty points (owner, 2026-12-08; migration 0517). A display figure
 * beside performance numbers: nothing here touches salary or payroll.
 *
 * Penalty points = work completed after its deadline × points per late task
 *                + work still open past its deadline × points per overdue task.
 * The counts are the canonical performance buckets (`late`, `overdue`), so the
 * points always agree with the Dashboard and Task Control figures they sit beside.
 */
export type TaskPenaltySettings = Readonly<{ pointsPerLateTask: number; pointsPerOverdueTask: number }>;

export const DEFAULT_TASK_PENALTY_SETTINGS: TaskPenaltySettings = { pointsPerLateTask: 1, pointsPerOverdueTask: 1 };
export const TASK_PENALTY_MAX_POINTS = 100;

export function taskPenaltyPoints(counts: Readonly<{ late: number; overdue: number }>, settings: TaskPenaltySettings): number {
  const late = Math.max(0, counts.late || 0);
  const overdue = Math.max(0, counts.overdue || 0);
  return late * settings.pointsPerLateTask + overdue * settings.pointsPerOverdueTask;
}

/** True when the person has any delayed work: completed late or still overdue. */
export function hasDelayedWork(counts: Readonly<{ late: number; overdue: number }>): boolean {
  return (counts.late || 0) > 0 || (counts.overdue || 0) > 0;
}

/** Validates the settings an admin types: whole numbers from 0 to 100. */
export function validateTaskPenaltySettings(input: Readonly<{ pointsPerLateTask: unknown; pointsPerOverdueTask: unknown }>): TaskPenaltySettings | string {
  const ok = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= TASK_PENALTY_MAX_POINTS;
  if (!ok(input.pointsPerLateTask) || !ok(input.pointsPerOverdueTask)) return `Points must be whole numbers from 0 to ${TASK_PENALTY_MAX_POINTS}.`;
  return { pointsPerLateTask: input.pointsPerLateTask, pointsPerOverdueTask: input.pointsPerOverdueTask };
}

export type TeamDelaySummary = Readonly<{
  /** People with any work due in the period. */
  withWork: number;
  /** Of those, nobody late and nothing overdue. */
  onTrack: number;
  /** Of those, at least one task late or overdue. */
  withDelays: number;
  /** Everything completed on time across the team. */
  onTime: number;
  late: number;
  overdue: number;
  penaltyPoints: number;
}>;

/** The director's one-line answer: how many people are on track and how many are not. */
export function teamDelaySummary(
  rows: readonly Readonly<{ assigned: number; on_time: number; late: number; overdue: number }>[],
  settings: TaskPenaltySettings,
): TeamDelaySummary {
  let withWork = 0, onTrack = 0, withDelays = 0, onTime = 0, late = 0, overdue = 0, penaltyPoints = 0;
  for (const row of rows) {
    if (row.assigned <= 0 && row.overdue <= 0) continue;
    withWork += 1;
    if (hasDelayedWork(row)) withDelays += 1; else onTrack += 1;
    onTime += row.on_time;
    late += row.late;
    overdue += row.overdue;
    penaltyPoints += taskPenaltyPoints(row, settings);
  }
  return { withWork, onTrack, withDelays, onTime, late, overdue, penaltyPoints };
}

/** "Delegated by you" (get_my_delegated_work, migration 0517). */
export type DelegatedWorkRow = Readonly<{
  task_id: string;
  title: string;
  status: string;
  priority: string | null;
  due: string | null;
  completed_at: string | null;
  overdue: boolean;
  late: boolean;
  assignees: string | null;
  /** 0599: completed, waiting for your review. */
  review_pending?: boolean;
}>;
export type DelegatedWork = Readonly<{
  open: number;
  overdue: number;
  completed_recent: number;
  completed_late: number;
  completed_days: number;
  /** 0599: completed work waiting for your review. */
  review_pending?: number;
  rows: readonly DelegatedWorkRow[];
}>;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const optionalText = (value: unknown) => value === null || typeof value === "string";

export function parseDelegatedWork(value: unknown): DelegatedWork {
  const ok = isRecord(value)
    && ["open", "overdue", "completed_recent", "completed_late", "completed_days"].every((key) => typeof value[key] === "number")
    && Array.isArray(value.rows)
    && value.rows.every((row) => isRecord(row) && typeof row.task_id === "string" && typeof row.title === "string" && typeof row.status === "string"
      && typeof row.overdue === "boolean" && typeof row.late === "boolean"
      && optionalText(row.priority) && optionalText(row.due) && optionalText(row.completed_at) && optionalText(row.assignees));
  if (!ok) throw new Error("Invalid delegated work");
  // Every field was checked above.
  return value as unknown as DelegatedWork;
}
