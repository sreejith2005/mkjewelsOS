/**
 * Home for a Process Coordinator (migration 0598, owner brief 2026-12-22).
 *
 * A PC sees their own work and the work of the departments they supervise together, by type
 * (Daily Checklist, Delegation, FMS) and by tab (Today, Overdue, Pending, Overall), and follows
 * up each supervised item up to three times a day. The slot rule here is the one in the
 * database (`pc_follow_up_slots_due`, `pc_follow_up_slot_of`, `pc_follow_up_slot_plan`); the
 * shared cases in pcHome.test.ts and 0598's pgTAP test keep them in step.
 */
import { fmsAssignedWorkPath } from "./fms/assignedWork";
import { taskListPath } from "./taskLinks";

export const PC_HOME_TABS = ["today", "overdue", "pending", "overall"] as const;
export type PcHomeTab = (typeof PC_HOME_TABS)[number];
export const PC_HOME_TAB_LABELS: Readonly<Record<PcHomeTab, string>> = {
  today: "Today",
  overdue: "Overdue",
  pending: "Pending",
  overall: "Overall",
};

export const PC_HOME_CATEGORIES = ["checklist", "delegation", "fms"] as const;
export type PcHomeCategory = (typeof PC_HOME_CATEGORIES)[number];

export const FOLLOW_UP_SLOTS = ["morning", "afternoon", "evening"] as const;
export type FollowUpSlot = (typeof FOLLOW_UP_SLOTS)[number];
export const FOLLOW_UP_SLOT_LABELS: Readonly<Record<FollowUpSlot, string>> = {
  morning: "Follow-up 1 (morning)",
  afternoon: "Follow-up 2 (afternoon)",
  evening: "Follow-up 3 (evening)",
};
/** The number shown on each follow-up circle (owner 2026-12-22: Follow-up 1, 2, 3). */
export const FOLLOW_UP_SLOT_NUMBER: Readonly<Record<FollowUpSlot, string>> = { morning: "1", afternoon: "2", evening: "3" };
/** Quick notes for "Followed up"; the PC can write their own. */
export const FOLLOW_UP_QUICK_NOTES = ["Called", "Met in person", "WhatsApp message", "No answer"] as const;
/** Minutes after midnight (company timezone): when each slot opens and closes. */
export const FOLLOW_UP_SLOT_HOURS: Readonly<Record<FollowUpSlot, Readonly<{ opens: number; closes: number }>>> = {
  morning: { opens: 9 * 60, closes: 13 * 60 },
  afternoon: { opens: 13 * 60, closes: 17 * 60 },
  evening: { opens: 17 * 60, closes: 21 * 60 },
};

/**
 * Where a task stands among today's follow-ups (0613, `pc_follow_up_section`, worked out by the server): waiting for
 * Follow-up 1, 2 or 3; all made and still open; the coordinator's own work; or nothing to follow up (completed, due later).
 */
export const PC_FOLLOW_SECTIONS = ["1", "2", "3", "done", "mine", "other"] as const;
export type PcFollowSection = (typeof PC_FOLLOW_SECTIONS)[number];
export const PC_FOLLOW_SECTION_LABELS: Readonly<Record<PcFollowSection, Readonly<{ label: string; hint: string }>>> = {
  "1": { label: "Follow-up 1", hint: "Until 1 pm" },
  "2": { label: "Follow-up 2", hint: "1 pm to 5 pm" },
  "3": { label: "Follow-up 3", hint: "From 5 pm" },
  done: { label: "Follow-ups done", hint: "Still open" },
  mine: { label: "Your own tasks", hint: "Assigned to you" },
  other: { label: "Nothing to follow up", hint: "Completed or due later" },
};

export type PcHomeBucket = "overdue" | "today" | "upcoming" | "no_date" | "done";
export type PcHomeResult = "on_time" | "late" | "untimed";

/** One follow-up recorded today by the coordinator (its time is when it was saved). */
export type PcFollowUpEntry = { slot: FollowUpSlot; at: string; action: string; remark: string | null; revised_to: string | null };

export type PcHomeRow = {
  work_id: string;
  kind: "task" | "fms";
  category: PcHomeCategory;
  task_id: string | null;
  stage_id: string | null;
  instance_id: string | null;
  title: string;
  reference_number: string | null;
  due: string | null;
  status: string;
  priority: string | null;
  done_at: string | null;
  bucket: PcHomeBucket;
  result: PcHomeResult | null;
  days_late: number | null;
  mine: boolean;
  supervised: boolean;
  supervised_since: string | null;
  doer_ids: string[];
  doer_names: string | null;
  department_names: string | null;
  followed_slots: FollowUpSlot[];
  last_follow_up_at: string | null;
  /** 0599: who delegated it, today's follow-ups, all follow-ups, revisions, and the FMS workflow and step. */
  assigner_name?: string | null;
  follow_ups_today?: PcFollowUpEntry[];
  follow_ups_total?: number;
  revisions?: number;
  flow_id?: string | null;
  flow_name?: string | null;
  stage_key?: string | null;
  stage_name?: string | null;
};

export type PcHomeWork = {
  isCoordinator: boolean;
  view: PcHomeTab;
  timezone: string;
  today: string;
  tabs: Record<PcHomeTab, number>;
  summary: { total: number; done: number; on_time: number; late: number; untimed: number; pending: number; overdue: number; mine: number; supervised: number };
  slots: { due: number; done: number };
  /** `follow`: how many wait for Follow-up 1, 2 and 3 (0613). `mine`: the coordinator's own open work (0641). */
  categories: Record<PcHomeCategory, { total: number; overdue: number; mine?: number; follow?: Record<"1" | "2" | "3", number> }>;
  rows: PcHomeRow[];
};

const BUCKETS: readonly string[] = ["overdue", "today", "upcoming", "no_date", "done"];
const RESULTS: readonly string[] = ["on_time", "late", "untimed"];
const SUMMARY_KEYS = ["total", "done", "on_time", "late", "untimed", "pending", "overdue", "mine", "supervised"] as const;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isStrOrNull = (v: unknown) => v === null || v === undefined || typeof v === "string";
const isSlot = (v: unknown): v is FollowUpSlot => typeof v === "string" && (FOLLOW_UP_SLOTS as readonly string[]).includes(v);

function isRow(r: unknown): r is PcHomeRow {
  return isRecord(r) && typeof r.work_id === "string" && (r.kind === "task" || r.kind === "fms")
    && typeof r.category === "string" && (PC_HOME_CATEGORIES as readonly string[]).includes(r.category)
    && typeof r.title === "string" && typeof r.status === "string" && typeof r.bucket === "string" && BUCKETS.includes(r.bucket)
    && (r.result === null || (typeof r.result === "string" && RESULTS.includes(r.result)))
    && (r.days_late === null || isNum(r.days_late)) && typeof r.mine === "boolean" && typeof r.supervised === "boolean"
    && Array.isArray(r.doer_ids) && r.doer_ids.every((id) => typeof id === "string")
    && Array.isArray(r.followed_slots) && r.followed_slots.every(isSlot)
    && isStrOrNull(r.task_id) && isStrOrNull(r.stage_id) && isStrOrNull(r.instance_id) && isStrOrNull(r.due) && isStrOrNull(r.done_at)
    && isStrOrNull(r.supervised_since) && isStrOrNull(r.doer_names) && isStrOrNull(r.department_names)
    && (r.follow_ups_today === undefined || (Array.isArray(r.follow_ups_today) && r.follow_ups_today.every(isEntry)))
    && (r.revisions === undefined || isNum(r.revisions)) && (r.follow_ups_total === undefined || isNum(r.follow_ups_total));
}

function isEntry(e: unknown): e is PcFollowUpEntry {
  return isRecord(e) && isSlot(e.slot) && typeof e.at === "string" && typeof e.action === "string" && isStrOrNull(e.remark) && isStrOrNull(e.revised_to);
}

/** Checks get_pc_home_work_v1's answer. A non-coordinator gets `isCoordinator: false` and nothing else. */
export function parsePcHomeWork(v: unknown): PcHomeWork {
  if (!isRecord(v) || typeof v.isCoordinator !== "boolean" || typeof v.view !== "string" || !(PC_HOME_TABS as readonly string[]).includes(v.view)
    || typeof v.timezone !== "string" || typeof v.today !== "string") throw new Error("Invalid coordinator work");
  const view = v.view as PcHomeTab;
  if (!v.isCoordinator) {
    return {
      isCoordinator: false, view, timezone: v.timezone, today: v.today,
      tabs: { today: 0, overdue: 0, pending: 0, overall: 0 },
      summary: { total: 0, done: 0, on_time: 0, late: 0, untimed: 0, pending: 0, overdue: 0, mine: 0, supervised: 0 },
      slots: { due: 0, done: 0 },
      categories: { checklist: { total: 0, overdue: 0 }, delegation: { total: 0, overdue: 0 }, fms: { total: 0, overdue: 0 } },
      rows: [],
    };
  }
  const tabs = v.tabs; const summary = v.summary; const slots = v.slots; const categories = v.categories;
  const ok = isRecord(tabs) && PC_HOME_TABS.every((k) => isNum(tabs[k]))
    && isRecord(summary) && SUMMARY_KEYS.every((k) => isNum(summary[k]))
    && isRecord(slots) && isNum(slots.due) && isNum(slots.done)
    && isRecord(categories) && PC_HOME_CATEGORIES.every((k) => { const c = categories[k]; return isRecord(c) && isNum(c.total) && isNum(c.overdue) && (c.mine === undefined || isNum(c.mine)) && (c.follow === undefined || (isRecord(c.follow) && [c.follow["1"], c.follow["2"], c.follow["3"]].every(isNum))); })
    && Array.isArray(v.rows) && v.rows.every(isRow);
  if (!ok) throw new Error("Invalid coordinator work");
  // Every field the screen reads was checked above.
  return v as unknown as PcHomeWork;
}

// ------------------------------------------------------------------------------- slots

type ZonedParts = { day: string; minutes: number };
function zoned(value: Date, timezone: string): ZonedParts {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(value);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "00";
  return { day: `${get("year")}-${get("month")}-${get("day")}`, minutes: Number(get("hour")) * 60 + Number(get("minute")) };
}

/** The slot a follow-up made at `at` counts for (before 1 pm morning, from 5 pm evening). Mirrors pc_follow_up_slot_of. */
export function followUpSlotAt(at: Date, timezone: string): FollowUpSlot {
  const { minutes } = zoned(at, timezone);
  return minutes < 13 * 60 ? "morning" : minutes < 17 * 60 ? "afternoon" : "evening";
}

/**
 * The slots required on `day` (YYYY-MM-DD, company timezone) for work due at `due`. Mirrors
 * pc_follow_up_slots_due: on the due day, the morning always and each later slot that opens
 * before the due time; every overdue day all three; before the due day none.
 */
export function followUpSlotsDue(due: string | null, day: string, timezone: string): FollowUpSlot[] {
  if (!due) return [];
  const at = new Date(due);
  if (Number.isNaN(at.getTime())) return [];
  const z = zoned(at, timezone);
  if (day > z.day) return [...FOLLOW_UP_SLOTS];
  if (day < z.day) return [];
  return FOLLOW_UP_SLOTS.filter((slot) => slot === "morning" || FOLLOW_UP_SLOT_HOURS[slot].opens < z.minutes);
}

/**
 * done: followed up in this slot today. now: required and open now. missed: required, closed,
 * no follow-up. later: required, not open yet. none: not required.
 */
export type FollowUpSlotState = "done" | "now" | "missed" | "later" | "none";

/** Today's slot states for one supervised row, by the same rule as the server's counts. */
export function followUpSlotStates(row: Pick<PcHomeRow, "due" | "done_at" | "supervised_since" | "followed_slots" | "supervised">, today: string, timezone: string, now: Date = new Date()): Record<FollowUpSlot, FollowUpSlotState> {
  const due = row.supervised ? followUpSlotsDue(row.due, today, timezone) : [];
  const nowMinutes = zoned(now, timezone).minutes;
  const minutesOn = (value: string | null): number | null => {
    if (!value) return null;
    const z = zoned(new Date(value), timezone);
    return z.day < today ? -1 : z.day > today ? 24 * 60 + 1 : z.minutes;
  };
  const since = minutesOn(row.supervised_since); const done = minutesOn(row.done_at);
  const result = {} as Record<FollowUpSlot, FollowUpSlotState>;
  for (const slot of FOLLOW_UP_SLOTS) {
    const { opens, closes } = FOLLOW_UP_SLOT_HOURS[slot];
    if (row.followed_slots.includes(slot)) result[slot] = "done";
    else if (!due.includes(slot) || (since !== null && closes <= since) || (done !== null && done < closes)) result[slot] = "none";
    else if (opens > nowMinutes) result[slot] = "later";
    else if (closes <= nowMinutes) result[slot] = "missed";
    else result[slot] = "now";
  }
  return result;
}

// ------------------------------------------------------------------------------- display

/** "T-1", "T-2" for work open since an earlier day; "Late today" for work due earlier today. */
export function pcDelayLabel(row: Pick<PcHomeRow, "bucket" | "days_late">): string | null {
  if (row.bucket !== "overdue") return null;
  return row.days_late && row.days_late > 0 ? `T-${row.days_late}` : "Late today";
}

/** Where a row opens: the task, or the FMS step through the one FMS work-link contract. */
export function pcHomeRowPath(row: Pick<PcHomeRow, "task_id" | "instance_id" | "stage_id" | "mine">): string {
  if (row.instance_id) return fmsAssignedWorkPath({ kind: "stage", instanceId: row.instance_id, instanceStageId: row.stage_id ?? null });
  if (row.task_id) return row.mine ? taskListPath({ taskId: row.task_id, view: "mine" }) : `/tasks?task_id=${encodeURIComponent(row.task_id)}`;
  return "/tasks";
}

// ------------------------------------------------------------------------------- the "All" list

/** Where a Home card's "All" goes: every piece of work of that type (migration 0599). */
export const PC_WORK_PATH = "/tasks/coordinator";
export function pcWorkPath(category: PcHomeCategory, view: PcHomeTab = "today", follow: PcFollowSection | null = null): string {
  return `${PC_WORK_PATH}?type=${category}${view === "today" ? "" : `&view=${view}`}${follow ? `&follow=${follow}` : ""}`;
}
export function parsePcWorkSearch(search: string): { category: PcHomeCategory; view: PcHomeTab; follow: PcFollowSection | null } {
  const params = new URLSearchParams(search);
  const type = params.get("type"); const view = params.get("view"); const follow = params.get("follow");
  return {
    category: (PC_HOME_CATEGORIES as readonly string[]).includes(type ?? "") ? type as PcHomeCategory : "checklist",
    view: (PC_HOME_TABS as readonly string[]).includes(view ?? "") ? view as PcHomeTab : "today",
    follow: isSection(follow) ? follow : null,
  };
}

export type PcWorkFilter = { category: PcHomeCategory; view: PcHomeTab; flow_id?: string | undefined; stage_key?: string | undefined; doer_id?: string | undefined; query?: string | undefined;
  /** "auto": the follow-up of this time of day, or the first with work. Left out: every row. */
  follow?: PcFollowSection | "auto" | undefined };
export type PcWorkGroup = { total: number; overdue: number };
export type PcWorkList = {
  isCoordinator: boolean;
  category: PcHomeCategory;
  view: PcHomeTab;
  timezone: string;
  today: string;
  tabs: Record<PcHomeTab, number>;
  flows: Array<PcWorkGroup & { id: string; name: string }>;
  stages: Array<PcWorkGroup & { key: string; name: string }>;
  people: Array<PcWorkGroup & { id: string; name: string; followed_today: number }>;
  /** The section shown and how many are in each (0613); absent from an older database. */
  follow?: PcFollowSection | null;
  sections?: Record<PcFollowSection, number>;
  total: number;
  rows: PcHomeRow[];
};

/** The filter as the server takes it: strings only, empty values left out. */
export function pcWorkPayload(filter: PcWorkFilter): Record<string, string> {
  const out: Record<string, string> = { category: filter.category, view: filter.view };
  for (const key of ["flow_id", "stage_key", "doer_id", "query", "follow"] as const) {
    const value = filter[key]?.trim();
    if (value) out[key] = value;
  }
  return out;
}

const isSection = (v: unknown): v is PcFollowSection => typeof v === "string" && (PC_FOLLOW_SECTIONS as readonly string[]).includes(v);
const isSections = (v: unknown) => isRecord(v) && PC_FOLLOW_SECTIONS.every((key) => isNum(v[key]));
const isGroup = (g: unknown): g is PcWorkGroup => isRecord(g) && isNum(g.total) && isNum(g.overdue);

export function parsePcWorkList(v: unknown): PcWorkList {
  if (!isRecord(v) || typeof v.isCoordinator !== "boolean" || typeof v.category !== "string" || !(PC_HOME_CATEGORIES as readonly string[]).includes(v.category)
    || typeof v.view !== "string" || !(PC_HOME_TABS as readonly string[]).includes(v.view) || typeof v.timezone !== "string" || typeof v.today !== "string") {
    throw new Error("Invalid coordinator work list");
  }
  const base = { category: v.category as PcHomeCategory, view: v.view as PcHomeTab, timezone: v.timezone, today: v.today };
  if (!v.isCoordinator) return { isCoordinator: false, ...base, tabs: { today: 0, overdue: 0, pending: 0, overall: 0 }, flows: [], stages: [], people: [], total: 0, rows: [] };
  const tabs = v.tabs;
  const ok = isRecord(tabs) && PC_HOME_TABS.every((k) => isNum(tabs[k])) && isNum(v.total)
    && (v.sections === undefined || (isSections(v.sections) && (v.follow === null || isSection(v.follow))))
    && Array.isArray(v.flows) && v.flows.every((f) => isGroup(f) && typeof (f as Record<string, unknown>).id === "string" && typeof (f as Record<string, unknown>).name === "string")
    && Array.isArray(v.stages) && v.stages.every((g) => isGroup(g) && typeof (g as Record<string, unknown>).key === "string" && typeof (g as Record<string, unknown>).name === "string")
    && Array.isArray(v.people) && v.people.every((p) => isGroup(p) && typeof (p as Record<string, unknown>).id === "string" && typeof (p as Record<string, unknown>).name === "string"
      && isNum((p as Record<string, unknown>).followed_today))
    && Array.isArray(v.rows) && v.rows.every(isRow);
  if (!ok) throw new Error("Invalid coordinator work list");
  // Checked above.
  return v as unknown as PcWorkList;
}

/** "10:42 am" in the company timezone. */
export function pcTime(value: string, timezone: string): string {
  return new Date(value).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: timezone });
}
