/**
 * Follow-ups on each assignment (migration 0613, owner 2026-12-24): how many times a Process Coordinator followed a task
 * up, and whether delayed work (completed late, or overdue) was followed up at all. The EM report counts them by
 * employee, Supervision by coordinator and by employee. The server counts; nothing is worked out again here.
 */
export type FollowUpSelector = "follow_ups_3" | "follow_ups_2" | "follow_ups_1" | "follow_ups_0" | "delayed_followed_up" | "delayed_not_followed_up";

const COUNT_KEYS = ["total", "three", "two", "one", "none", "follow_ups", "delayed", "delayed_followed_up", "delayed_not_followed_up"] as const;
export type FollowUpCounts = Record<(typeof COUNT_KEYS)[number], number>;
export type FollowUpRow = FollowUpCounts & { id: string; name: string };
export type FollowUpReport = { summary: FollowUpCounts; employees: FollowUpRow[]; coordinators: FollowUpRow[] };

/** The counts in the order of the table; each opens the tasks behind it. */
export const FOLLOW_UP_COLUMNS: ReadonlyArray<Readonly<{ key: (typeof COUNT_KEYS)[number]; label: string; selector: FollowUpSelector; tone?: "good" | "bad" | "warn" }>> = [
  { key: "three", label: "3 or more times", selector: "follow_ups_3" },
  { key: "two", label: "2 times", selector: "follow_ups_2" },
  { key: "one", label: "1 time", selector: "follow_ups_1" },
  { key: "none", label: "No follow-up", selector: "follow_ups_0", tone: "warn" },
  { key: "delayed_followed_up", label: "Delayed, followed up", selector: "delayed_followed_up" },
  { key: "delayed_not_followed_up", label: "Delayed, no follow-up", selector: "delayed_not_followed_up", tone: "bad" },
];

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isCounts = (v: unknown): v is FollowUpCounts => isObject(v) && COUNT_KEYS.every((key) => typeof v[key] === "number");
const isRow = (v: unknown): v is FollowUpRow => isCounts(v) && typeof (v as Record<string, unknown>).id === "string" && typeof (v as Record<string, unknown>).name === "string";

export function parseFollowUpReport(v: unknown): FollowUpReport {
  if (!isObject(v) || !isCounts(v.summary) || !Array.isArray(v.employees) || !v.employees.every(isRow)) throw new Error("Invalid follow-up counts");
  const coordinators = v.coordinators ?? [];
  if (!Array.isArray(coordinators) || !coordinators.every(isRow)) throw new Error("Invalid follow-up counts");
  return { summary: v.summary, employees: v.employees, coordinators };
}

/** One follow-up of a task: when, what, who and the note. */
export type FollowUpLogEntry = { at: string; action: string; by: string | null; remark: string | null; revised_to: string | null };

/** "Followed up 3 times" / "No follow-up". */
export function followedUpText(count: number): string {
  return count === 0 ? "No follow-up" : `Followed up ${count} ${count === 1 ? "time" : "times"}`;
}

/** Whether a follow-up was made before the work was due; null when it has no due time. */
export function followUpInTime(entry: Pick<FollowUpLogEntry, "at">, due: string | null): boolean | null {
  return due ? new Date(entry.at).getTime() <= new Date(due).getTime() : null;
}
