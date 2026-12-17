/**
 * Marketing calculations used on screen. Totals come from the database (migration 0575); these only combine rows
 * already loaded and follow the same rules: work is counted at its leaves, and no data is never shown as zero.
 */
export type ActivityRow = Readonly<{
  id: string; parent_id: string | null; name: string; ref: string; channel_id: string | null; workstream_id: string | null; agency_id: string | null; sort_order: number;
  is_leaf: boolean; is_eligible: boolean; is_overdue: boolean; execution_status: string; approval_status: string; budget?: number | null; actual?: number | null;
}>;

export function percent(part: number | null | undefined, whole: number | null | undefined): number | null {
  return part === null || part === undefined || !whole ? null : Math.round((part * 1000) / whole) / 10;
}

export type TreeNode = Readonly<{
  key: string; label: string; kind: "campaign" | "channel" | "workstream" | "agency" | "activity"; activityId: string | null; status: string | null;
  planned: number; approved: number; completed: number; inProgress: number; pending: number; overdue: number; completion: number | null; budget: number | null; actual: number | null; children: readonly TreeNode[];
}>;

/** Counts of a set of activities: approved leaves only, whatever headings the set contains. */
export function countActivities(rows: readonly ActivityRow[]) {
  const leaves = rows.filter((row) => row.is_leaf && row.execution_status !== "cancelled");
  const eligible = leaves.filter((row) => row.is_eligible);
  const completed = eligible.filter((row) => row.execution_status === "completed").length;
  const inProgress = eligible.filter((row) => row.execution_status === "in_progress").length;
  const money = (key: "budget" | "actual") => leaves.some((row) => typeof row[key] === "number") ? leaves.reduce((sum, row) => sum + (row[key] ?? 0), 0) : null;
  return { planned: leaves.length, approved: eligible.length, completed, inProgress, pending: eligible.length - completed - inProgress, overdue: eligible.filter((row) => row.is_overdue).length, completion: percent(completed, eligible.length), budget: money("budget"), actual: money("actual") };
}

/** Campaign → channel → workstream → agency → activity. Every leaf is in exactly one place. */
export function campaignTree(campaign: string, rows: readonly ActivityRow[], name: (id: string | null) => string): TreeNode {
  const leaves = rows.filter((row) => row.is_leaf && row.execution_status !== "cancelled");
  const group = (items: readonly ActivityRow[], prefix: string, kind: TreeNode["kind"], key: (row: ActivityRow) => string | null, empty: string, next: (items: readonly ActivityRow[], prefix: string) => readonly TreeNode[]): readonly TreeNode[] => {
    const groups = new Map<string | null, ActivityRow[]>();
    for (const row of items) groups.set(key(row), [...(groups.get(key(row)) ?? []), row]);
    return [...groups].map(([id, members]) => ({ key: `${prefix}/${id ?? "none"}`, label: id ? name(id) : empty, kind, activityId: null, status: null, ...countActivities(members), children: next(members, `${prefix}/${id ?? "none"}`) }))
      .sort((left, right) => right.planned - left.planned || left.label.localeCompare(right.label));
  };
  const activities = (items: readonly ActivityRow[], prefix: string): readonly TreeNode[] => [...items].sort((left, right) => left.sort_order - right.sort_order || left.name.localeCompare(right.name))
    .map((row) => ({ key: `${prefix}/${row.id}`, label: row.name, kind: "activity", activityId: row.id, status: row.approval_status === "approved" ? row.execution_status : "not_approved", ...countActivities([row]), children: [] }));
  return {
    key: "campaign", label: campaign, kind: "campaign", activityId: null, status: null, ...countActivities(rows),
    children: group(leaves, "campaign", "channel", (row) => row.channel_id, "Channel not set", (a, p) => group(a, p, "workstream", (row) => row.workstream_id, "Workstream not set", (b, q) => group(b, q, "agency", (row) => row.agency_id, "Internal team", activities))),
  };
}

// Periods ----------------------------------------------------------------------------------------------------------------
const iso = (year: number, month: number, day: number) => `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
const lastDay = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();

/** April to March: the year the financial year starts in. */
export function financialYear(day: string): number {
  return Number(day.slice(0, 4)) - (Number(day.slice(5, 7)) < 4 ? 1 : 0);
}
export const financialYearLabel = (year: number): string => `${year}-${String((year + 1) % 100).padStart(2, "0")}`;

/** "fy-2026", "q-2026-3" (October to December 2026), "m-2026-12" or "2026-12-01..2026-12-15"; null is all dates. */
export function periodRange(period: string | null | undefined): Readonly<{ from: string; to: string }> | null {
  const year = /^fy-(\d{4})$/.exec(period ?? "");
  if (year) return { from: iso(Number(year[1]), 4, 1), to: iso(Number(year[1]) + 1, 3, 31) };
  const quarter = /^q-(\d{4})-([1-4])$/.exec(period ?? "");
  if (quarter) {
    const first = Number(quarter[2]) * 3 + 1;
    const start = first > 12 ? 1 : first;
    const on = Number(quarter[1]) + (first > 12 ? 1 : 0);
    return { from: iso(on, start, 1), to: iso(on, start + 2, lastDay(on, start + 2)) };
  }
  const month = /^m-(\d{4})-(\d{2})$/.exec(period ?? "");
  if (month) return { from: iso(Number(month[1]), Number(month[2]), 1), to: iso(Number(month[1]), Number(month[2]), lastDay(Number(month[1]), Number(month[2]))) };
  const custom = /^(\d{4}-\d{2}-\d{2})\.\.(\d{4}-\d{2}-\d{2})$/.exec(period ?? "");
  return custom && custom[1]! <= custom[2]! ? { from: custom[1]!, to: custom[2]! } : null;
}

// Report templates -----------------------------------------------------------------------------------------------------------
export const TEMPLATE_FIELD_TYPES = ["text", "long_text", "number", "currency", "percent", "date", "time", "select", "multi_select", "checkbox", "url", "evidence", "table", "kpi", "derived", "signature"] as const;
export type TemplateField = Readonly<{
  key: string; label: string; type: (typeof TEMPLATE_FIELD_TYPES)[number] | "record"; required?: boolean; options?: readonly string[]; min?: number; max?: number; show_if?: Readonly<{ field: string; equals: string }>;
  editable_by?: string; source?: string; unit?: string; numerator?: string; denominator?: string; multiplier?: number; default?: string; columns?: readonly Readonly<{ key: string; label: string; type: string }>[];
}>;
export type TemplateSection = Readonly<{ title: string; stage?: "completion" | "performance"; fields: readonly TemplateField[] }>;
export type TemplateSchema = Readonly<{ sections: readonly TemplateSection[] }>;

/** The same rule as marketing.report_problems(): a question whose condition is not met is neither asked nor required. */
export function isFieldShown(field: TemplateField, data: Readonly<Record<string, unknown>>): boolean {
  return !field.show_if || String(data[field.show_if.field] ?? "") === field.show_if.equals;
}

/** A calculated field from two figures of the same report; null when either is missing or the divisor is zero. */
export function derivedValue(field: TemplateField, figure: (key: string) => number | null | undefined): number | null {
  const above = field.numerator ? figure(field.numerator) : null;
  const below = field.denominator ? figure(field.denominator) : null;
  if (above === null || above === undefined || !below) return null;
  return Math.round(((above * (field.multiplier ?? 1)) / below) * 100) / 100;
}

/** Progress towards a target, where less is better for costs. Null without a target or a figure. */
export function achievement(target: number | null | undefined, actual: number | null | undefined, direction?: string): number | null {
  if (!target || actual === null || actual === undefined) return null;
  if (direction === "lower") return actual === 0 ? null : percent(target, actual);
  return percent(actual, target);
}

/** A safe spreadsheet value: text that would run as a formula is kept as text. */
export function safeCell(value: string): string {
  return /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
}
