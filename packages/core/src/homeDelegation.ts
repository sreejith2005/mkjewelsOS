import { kolkataDateKey } from "./recurrence";
import { taskDelayedScore, taskPendingScore } from "./taskControlView";

/**
 * Home quick delegation: a leader's own ordered list of pinned people, each with
 * a microphone that records a task for that person. The server
 * (save_home_pinned_employees, migration 0515) enforces the same limit and
 * rules; these helpers keep the screen from offering a change it would refuse.
 */
export const HOME_PIN_LIMIT = 20;

export type HomeDelegationRange = "today" | "week" | "month";
/** The Quick delegation count ranges (get_home_delegation_counts, 0519); Overall includes work due later. */
export type HomeDelegationCountRange = "overall" | HomeDelegationRange;

export const HOME_DELEGATION_COUNT_RANGES: readonly Readonly<{ id: HomeDelegationCountRange; label: string }>[] = [
  { id: "overall", label: "Overall" },
  { id: "today", label: "Today" },
  { id: "week", label: "This week" },
  { id: "month", label: "This month" },
];

export const HOME_DELEGATION_RANGES: readonly Readonly<{ id: HomeDelegationRange; label: string }>[] = [
  { id: "today", label: "Today" },
  { id: "week", label: "This week" },
  { id: "month", label: "This month" },
];

function addDays(dateKey: string, days: number): string {
  const date = new Date(`${dateKey}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/**
 * The get_employee_task_progress context for a range, in the company calendar
 * (Asia/Kolkata). A week starts on Monday. Ranges end today: Home answers
 * "how is it going so far", and future-dated work is in Tasks.
 */
export function homeDelegationRangeContext(range: HomeDelegationRange, now: Date = new Date()): Readonly<{ from: string; to: string }> {
  const today = kolkataDateKey(now);
  if (range === "today") return { from: today, to: today };
  if (range === "month") return { from: `${today.slice(0, 8)}01`, to: today };
  const weekday = new Date(`${today}T00:00:00Z`).getUTCDay();
  const sinceMonday = (weekday + 6) % 7;
  return { from: addDays(today, -sinceMonday), to: today };
}

/** Adds a person to the end of the list, unless already pinned or the list is full. */
export function pinPerson(list: readonly string[], id: string): readonly string[] {
  if (list.includes(id) || list.length >= HOME_PIN_LIMIT) return list;
  return [...list, id];
}

export function unpinPerson(list: readonly string[], id: string): readonly string[] {
  return list.filter((value) => value !== id);
}

/** Moves a pinned person one place up (-1) or down (+1); out-of-range moves are ignored. */
export function movePinnedPerson(list: readonly string[], id: string, direction: -1 | 1): readonly string[] {
  const from = list.indexOf(id);
  const to = from + direction;
  if (from < 0 || to < 0 || to >= list.length) return list;
  const next = [...list];
  next[from] = list[to] as string;
  next[to] = id;
  return next;
}

export type HomeDelegationCounts = Readonly<{
  assigned: number;
  completed: number;
  remaining: number;
  overdue: number;
  on_time_completed?: number | undefined;
}>;

export type HomeDelegationStats = Readonly<{
  assigned: number;
  pending: number;
  completed: number;
  overdue: number;
  /** Whole-number completion percentage, null when nothing was assigned. */
  completionPercent: number | null;
  /** The existing Task Control scores (spec 2026-09-18), never a new formula. */
  pendingScore: number | null;
  delayedScore: number | null;
}>;

/**
 * Turns one get_employee_task_progress row into what a Home row shows. A person
 * with no row in the range had no work due in it: zero counts and "No data"
 * scores, never a failing score.
 */
export function homeDelegationStats(row: HomeDelegationCounts | null | undefined): HomeDelegationStats {
  const assigned = row?.assigned ?? 0;
  const completed = row?.completed ?? 0;
  const counts = { assigned, completed, onTimeCompleted: row?.on_time_completed ?? 0 };
  return {
    assigned,
    pending: row?.remaining ?? 0,
    completed,
    overdue: Number.isFinite(row?.overdue) ? row?.overdue ?? 0 : 0,
    completionPercent: assigned > 0 ? Math.round((completed / assigned) * 100) : null,
    pendingScore: taskPendingScore(counts),
    delayedScore: row?.on_time_completed === undefined ? null : taskDelayedScore(counts),
  };
}

/** Matches people by name, employee code, department or designation; case and spacing do not matter. */
export function matchesPersonSearch(search: string, fields: readonly (string | null | undefined)[]): boolean {
  const terms = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return true;
  const haystack = fields.filter((field): field is string => Boolean(field)).join(" ").toLowerCase();
  return terms.every((term) => haystack.includes(term));
}
